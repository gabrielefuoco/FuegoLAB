import crypto from "node:crypto";

/**
 * Helper di sanificazione e stato effimero per la gestione addon Stremio (ticket v6/02).
 *
 * Perché questo file:
 * - Centralizza la regola di sicurezza del contratto YACA §4.17: `transportUrl`, token
 *   Debrid/Trakt/config e `authKey` NON devono mai entrare nei payload HITL, nel database
 *   SQLite del Core, nei log o nelle risposte dei tool.
 * - Per `installa` con `url` esterno, l'URL validata da `dryRun` resta solo in memoria
 *   lato server dietro un riferimento opaco (`richiestaId`), con scadenza e vincolo di
 *   `instanceId`, così la card di conferma mostra solo metadati sanificati.
 */

export const YACA_STREMIO_ADDON_ID = "org.stremio.yaca.catalog";

const PENDING_INSTALL_TTL_MS = 24 * 60 * 60 * 1000;
const PENDING_INSTALL_MAX_ENTRIES = 200;

interface PendingInstallEntry {
  instanceId: string;
  url: string;
  createdAt: number;
}

const pendingInstallUrls = new Map<string, PendingInstallEntry>();

function prunePendingInstallUrls(now = Date.now()): void {
  for (const [key, entry] of pendingInstallUrls.entries()) {
    if (now - entry.createdAt > PENDING_INSTALL_TTL_MS) {
      pendingInstallUrls.delete(key);
    }
  }
  while (pendingInstallUrls.size > PENDING_INSTALL_MAX_ENTRIES) {
    const oldestKey = pendingInstallUrls.keys().next().value;
    if (oldestKey === undefined) break;
    pendingInstallUrls.delete(oldestKey);
  }
}

/** Memorizza un'URL manifest già validata da `dryRun` dietro un riferimento opaco. */
export function storePendingAddonInstallUrl(
  instanceId: string,
  url: string,
  now = Date.now(),
): string {
  prunePendingInstallUrls(now);
  const ref = `ref_${crypto.randomBytes(12).toString("base64url")}`;
  pendingInstallUrls.set(ref, { instanceId, url, createdAt: now });
  return ref;
}

/** Legge l'URL associata a `richiestaId` verificando `instanceId` e TTL. */
export function peekPendingAddonInstallUrl(
  instanceId: string,
  ref: string,
  now = Date.now(),
): string | null {
  const entry = pendingInstallUrls.get(ref);
  if (!entry) return null;
  if (now - entry.createdAt > PENDING_INSTALL_TTL_MS) {
    pendingInstallUrls.delete(ref);
    return null;
  }
  if (entry.instanceId !== instanceId) return null;
  return entry.url;
}

/** Rimuove il riferimento dopo la conferma riuscita dell'installazione. */
export function deletePendingAddonInstallUrl(ref: string): void {
  pendingInstallUrls.delete(ref);
}

/** Azzera la mappa in memoria (solo per isolamento nei test). */
export function clearPendingAddonInstallUrls(): void {
  pendingInstallUrls.clear();
}

export interface SanitizedStremioAddonFlags {
  official: boolean;
  protected: boolean;
  disabled: boolean;
}

export interface SanitizedStremioAddon {
  id: string;
  nome: string;
  versione: string | null;
  host: string | null;
  haConfig: boolean;
  abilitato: boolean;
  ordine: number;
  flags: SanitizedStremioAddonFlags;
}

export interface SanitizedStremioAddonHealth extends SanitizedStremioAddon {
  ok: boolean;
  versioneRemota: string | null;
  aggiornabile: boolean;
  errore?: string;
}

export interface SanitizedStremioYacaStatus {
  installato: boolean;
  versioneInstallata: string | null;
  versioneUltima: string | null;
  aggiornabile: boolean;
}

export interface SanitizedStremioSnapshot {
  id: string;
  tipo: string;
  scope: string | null;
  causa: string | null;
  creatoIl: string | null;
  riepilogo: {
    totale?: number;
    disabilitati?: number;
  } | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Maschera eventuali URL complete nei messaggi d'errore remoti così un `transportUrl`
 * riflesso per sbaglio da YACA/Stremio non finisca mai in card o risposte.
 */
export function sanitizeAddonMessage(raw: string): string {
  return raw.replace(/https?:\/\/\S+/gi, "[url-nascosto]");
}

/**
 * Estrae solo il nome host se YACA mandasse un campo `host` sporco (mai schema, path o query).
 */
export function sanitizeAddonHost(raw: unknown): string | null {
  const value = asNonEmptyString(raw);
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      return new URL(value).hostname || null;
    } catch {
      return null;
    }
  }
  const hostOnly = value.split(/[/?#]/)[0]?.trim();
  return hostOnly || null;
}

/** Vista strettamente sanificata di un addon (allowlist esplicita, zero URL/token). */
export function sanitizeAddonItem(
  raw: unknown,
  fallbackOrdine = 0,
): SanitizedStremioAddon | null {
  const rec = asRecord(raw);
  const id = asNonEmptyString(rec.id);
  if (!id) return null;
  const flagsRec = asRecord(rec.flags);
  const disabled = flagsRec.disabled === true || rec.abilitato === false;
  const flags: SanitizedStremioAddonFlags = {
    official: flagsRec.official === true,
    protected: flagsRec.protected === true,
    disabled,
  };
  const ordine =
    typeof rec.ordine === "number" && Number.isInteger(rec.ordine) && rec.ordine >= 0
      ? rec.ordine
      : fallbackOrdine;
  return {
    id,
    nome: asNonEmptyString(rec.nome) ?? id,
    versione: asNonEmptyString(rec.versione),
    host: sanitizeAddonHost(rec.host),
    haConfig: rec.haConfig === true,
    abilitato: typeof rec.abilitato === "boolean" ? rec.abilitato : !disabled,
    ordine,
    flags,
  };
}

/** Normalizza la risposta di `GET /api/agent/v1/stremio/addon`. */
export function sanitizeAddonListResponse(raw: unknown): {
  addon: SanitizedStremioAddon[];
  yaca: SanitizedStremioYacaStatus | null;
  collezioneCorrotta: boolean;
  avviso: string | null;
} {
  const rec = asRecord(raw);
  const rawList = Array.isArray(rec.addon) ? rec.addon : [];
  const addon: SanitizedStremioAddon[] = [];
  rawList.forEach((entry, index) => {
    const clean = sanitizeAddonItem(entry, index);
    if (clean) addon.push(clean);
  });
  const yacaRec = asRecord(rec.yaca);
  const yaca: SanitizedStremioYacaStatus | null =
    Object.keys(yacaRec).length > 0
      ? {
          installato: yacaRec.installato === true,
          versioneInstallata: asNonEmptyString(yacaRec.versioneInstallata),
          versioneUltima: asNonEmptyString(yacaRec.versioneUltima),
          aggiornabile: yacaRec.aggiornabile === true,
        }
      : null;
  const rawAvviso = asNonEmptyString(rec.avviso);
  return {
    addon,
    yaca,
    collezioneCorrotta: rec.collezioneCorrotta === true,
    avviso: rawAvviso ? sanitizeAddonMessage(rawAvviso) : null,
  };
}

/** Normalizza una voce di `GET /api/agent/v1/stremio/addon/salute`. */
export function sanitizeAddonHealthItem(
  raw: unknown,
  fallbackOrdine = 0,
): SanitizedStremioAddonHealth | null {
  const base = sanitizeAddonItem(raw, fallbackOrdine);
  if (!base) return null;
  const rec = asRecord(raw);
  const rawErr = asNonEmptyString(rec.errore);
  return {
    ...base,
    ok: rec.ok === true,
    versioneRemota: asNonEmptyString(rec.versioneRemota),
    aggiornabile: rec.aggiornabile === true,
    ...(rawErr ? { errore: sanitizeAddonMessage(rawErr) } : {}),
  };
}

/**
 * Vista sanificata di uno snapshot (`dati` grezzi vengono sempre scartati anche se
 * presenti per errore in un payload remoto).
 */
export function sanitizeSnapshotItem(raw: unknown): SanitizedStremioSnapshot | null {
  const rec = asRecord(raw);
  const id = asNonEmptyString(rec.id);
  if (!id) return null;
  const riepilogoRec = asRecord(rec.riepilogo);
  const riepilogo: SanitizedStremioSnapshot["riepilogo"] =
    Object.keys(riepilogoRec).length > 0
      ? {
          ...(typeof riepilogoRec.totale === "number" && Number.isFinite(riepilogoRec.totale)
            ? { totale: riepilogoRec.totale }
            : {}),
          ...(typeof riepilogoRec.disabilitati === "number" &&
          Number.isFinite(riepilogoRec.disabilitati)
            ? { disabilitati: riepilogoRec.disabilitati }
            : {}),
        }
      : null;
  const rawCausa = asNonEmptyString(rec.causa);
  return {
    id,
    tipo: asNonEmptyString(rec.tipo) ?? "addon",
    scope: asNonEmptyString(rec.scope),
    causa: rawCausa ? sanitizeAddonMessage(rawCausa) : null,
    creatoIl: asNonEmptyString(rec.creatoIl),
    riepilogo,
  };
}

/**
 * Stessa regola di shrink guard di YACA (`src/stremio/gestioneAddon.js`):
 * avvisa in anteprima se la collezione verrebbe azzerata o ridotta sotto la metà.
 */
export function violaShrinkGuard(totalePrima: number, totaleDopo: number): boolean {
  if (totalePrima <= 0) return false;
  if (totaleDopo <= 0) return true;
  return totaleDopo < Math.ceil(totalePrima / 2);
}
