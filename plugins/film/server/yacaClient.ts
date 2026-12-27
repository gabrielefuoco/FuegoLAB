import {
  SecretDecryptionError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "@core/secrets/errors";
import type { PluginSecretReader } from "@core/secrets/service";
import {
  chiaveSeme,
  parseChiaveSeme,
  type SemeMedium,
} from "../shared/cureEditing";
import {
  DEFAULT_YACA_READ_CACHE_TTL_MS,
  buildReadCacheKey,
  createReadCache,
  isCacheableReadPath,
  isWriteInvalidatingRequest,
} from "./readCache";
import {
  DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES,
  DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
  createSwrCache,
} from "./swrCache";
export { DEFAULT_YACA_READ_CACHE_TTL_MS } from "./readCache";

/**
 * Client HTTP verso l'API YACA e il login Stremio (ticket 01).
 *
 * Regole di sicurezza:
 * - Nessuna password, `stremioAuthKey` o token Bearer viene mai loggato né incluso nei
 *   messaggi d'errore.
 * - Il token Bearer si legge solo dal segreto d'istanza del Core tramite `getSecret`
 *   (`key: "token"`): il plugin non custodisce né scrive mai la tabella `instance_secrets`.
 */

export const DEFAULT_YACA_BASE_URL = "https://mate.hyena-alphard.ts.net";
export const DEFAULT_STREMIO_LOGIN_URL = "https://api.strem.io/api/login";
export const DEFAULT_YACA_TIMEOUT_MS = 10_000;
/** Timeout dedicato a `POST /compile` (coerente con il limite YACA di 20 s). */
export const DEFAULT_YACA_COMPILE_TIMEOUT_MS = 25_000;
/** Timeout dedicato a `vicini` e `spiega` (interrogano il grafo PPR e possono superare i 10 s). */
export const DEFAULT_YACA_GRAPH_TIMEOUT_MS = 30_000;
/** Timeout dedicato a `cerca` (allineato a `vicini`/`spiega` per evitare 503 timeout nei batch paralleli). */
export const DEFAULT_YACA_SEARCH_TIMEOUT_MS = 30_000;
/** Backoff breve per i retry di `cerca` su timeout/502/503/504 (max 3 tentativi). */
export const DEFAULT_YACA_SEARCH_RETRY_DELAYS_MS: readonly number[] = [350, 700];
/** Tetto di concorrenza interna per le chiamate pesanti al grafo (`vicini`/`spiega`/`cerca`). */
export const DEFAULT_YACA_GRAPH_CONCURRENCY = 2;
/** Timeout dedicato alle letture pesanti verso YACA (`stato`/`semi`/`righe`/`cura`/`libreria`/`dettaglio`). */
export const DEFAULT_YACA_READ_TIMEOUT_MS = 30_000;
/** Backoff breve per i retry di lettura su timeout/502/503/504 (max 3 tentativi). */
export const DEFAULT_YACA_READ_RETRY_DELAYS_MS: readonly number[] = [350, 700];
/** Tetto di concorrenza condiviso per le letture e le chiamate pesanti verso YACA. */
export const DEFAULT_YACA_READ_CONCURRENCY = DEFAULT_YACA_GRAPH_CONCURRENCY;
/** Etichetta del token inviata a YACA (`/api/agent/v1/auth` limita a 80 caratteri). */
const YACA_TOKEN_LABEL_MAX = 80;
export const FILM_TOKEN_SECRET_KEY = "token";
/** Limite massimo righe della home (coerente con `LIMITI.RIGHE_PER_PROFILO` in YACA). */
export const FILM_MAX_ROWS = 24;
/** Tetto massimo di card restituite da `/api/configurazione/anteprima` in YACA. */
export const FILM_PREVIEW_MAX_CARDS = 20;
/** Tetto massimo di chiavi per singola chiamata a `POST /api/agent/v1/semi/dettagli` (contratto YACA v4). */
export const YACA_SEED_DETAILS_BATCH_MAX = 100;
/** Concorrenza massima di default per le anteprime catalogo verso YACA. */
export const DEFAULT_YACA_PREVIEW_CONCURRENCY = 8;
/** TTL di default della cache anteprime per riga (strategia stale-while-revalidate). */
export const DEFAULT_YACA_PREVIEW_CACHE_TTL_MS = 60_000;
/** Numero massimo di voci nella cache anteprime in memoria. */
export const DEFAULT_YACA_PREVIEW_CACHE_MAX_ENTRIES = 200;
/** TTL breve della cache categorie preset (`GET /api/configurazione/preset`). */
export const DEFAULT_YACA_PRESET_CACHE_TTL_MS = 60_000;
/** Numero massimo di istanze tenute nella cache categorie preset. */
const DEFAULT_YACA_PRESET_CACHE_MAX_ENTRIES = 50;

export const YACA_PROFILE_TYPES = ["generale", "anime", "bambini"] as const;
export type YacaProfileTipo = (typeof YACA_PROFILE_TYPES)[number];

/** Verifica stretta del tipo profilo accettato da YACA (`generale | anime | bambini`). */
export function isYacaProfileTipo(value: unknown): value is YacaProfileTipo {
  return (
    typeof value === "string" &&
    (YACA_PROFILE_TYPES as readonly string[]).includes(value)
  );
}
export type YacaExploreGroupKey =
  | "suggerimenti"
  | "watchlist"
  | "creazioni"
  | "tutti";
export type YacaExploreTipo = "film" | "serie" | "anime" | "bambini";
export type YacaExploreFonte = "grafo" | "watchlist" | "creazione" | "preset";

export const YACA_EXPLORE_GROUP_ORDER: readonly YacaExploreGroupKey[] = [
  "suggerimenti",
  "watchlist",
  "creazioni",
  "tutti",
];

const DEFAULT_FONTE_BY_GROUP: Record<YacaExploreGroupKey, YacaExploreFonte> = {
  suggerimenti: "grafo",
  watchlist: "watchlist",
  creazioni: "creazione",
  tutti: "preset",
};

export interface YacaProfile {
  id: string;
  name: string;
  tipo: YacaProfileTipo;
  emoji?: string;
  attivo: boolean;
  /** Sotto-profilo Stremio Supporters collegato (`null` se sganciato, assente se non fornito). */
  stremioProfiloId?: string | null;
}

export interface YacaStremioSubProfile {
  id: string;
  nome: string;
  avatar: string | null;
  /** Solo booleano (`hasPin`): il valore del PIN non esce mai da YACA né dal plugin. */
  pin: boolean;
  èMaster: boolean;
}

export interface YacaStremioProfileLink {
  profileId: string;
  stremioProfiloId: string | null;
}

export interface YacaStremioProfilesResult {
  supportati: boolean;
  premium: boolean;
  profiloCorrente: string | null;
  profili: YacaStremioSubProfile[];
  collegamenti: YacaStremioProfileLink[];
}

export interface YacaSanitizedAddon {
  id: string;
  nome: string;
  versione: string | null;
  /** Solo hostname pubblico: mai `transportUrl`, path con config o token. */
  host: string | null;
  haConfig: boolean;
  abilitato: boolean;
  ordine: number | null;
  flags?: Record<string, unknown>;
}

export interface YacaStremioProfileAddonsResult {
  supportati: boolean;
  addon: YacaSanitizedAddon[];
  motivo?: string;
}

export type YacaStremioProfileAddonAction =
  | "installa"
  | "aggiorna"
  | "modifica"
  | "rimuovi";

export type YacaStremioCloneMode = "append" | "overwrite";

export interface YacaStremioAddonCloneResult {
  supportati: boolean;
  copiati?: number;
  totale?: number;
  modalita?: YacaStremioCloneMode;
  destinazione?: string | null;
  sorgente?: string | null;
  motivo?: string;
}

export interface YacaDuplicateProfileResult extends YacaProfileMutationResult {
  stremioAddon: YacaStremioAddonCloneResult;
}

export interface YacaLinkStremioProfileResult {
  profileId: string;
  stremioProfiloId: string | null;
  collegamenti?: YacaStremioProfileLink[];
}

export interface YacaAuthResponse {
  token: string;
  userId: string;
  profiles: YacaProfile[];
  activeProfileId: string | null;
}

export interface YacaProfilesResult {
  profiles: YacaProfile[];
  activeProfileId: string | null;
}

/** Lunghezza massima nome profilo (coerente con `NOME_MAX` in YACA `src/profile/anagrafica.js`). */
export const YACA_PROFILE_NAME_MAX = 40;
/** Lunghezza massima emoji profilo (coerente con `validaEmoji` in YACA). */
export const YACA_PROFILE_EMOJI_MAX = 8;

export interface YacaActivateProfileResult extends YacaProfilesResult {
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface YacaProfileMutationResult extends YacaProfilesResult {
  profilo: YacaProfile | null;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface YacaDeleteProfileResult extends YacaProfilesResult {
  profiloEliminato: string;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface YacaVersioni {
  artefatto: string | null;
  ricetta: string | null;
}

export interface YacaStateRowSummary {
  rowId: string;
  nome: string;
  ordine: number;
  origine: "motore" | "agente";
  semi: number;
  stato: "accesa" | "spenta";
}

export interface YacaStateCompileInfo {
  il: string | null;
  durataMs: number | null;
  esito: "ok" | "errore";
  errore?: { code?: string; message?: string };
}

export interface YacaIgnorato {
  chiave: string;
  titolo: string | null;
  motivo: string | null;
  il: string | null;
}

export interface YacaRisoluzioneSospettaAlternative {
  itemId?: string;
  tmdbId?: number;
  medium?: string;
  name?: string | null;
  year?: string | null;
}

export interface YacaRisoluzioneSospetta {
  itemId: string;
  rawItemId?: string | null;
  titolo: string | null;
  motivo: string | null;
  chiaveSuggerita?: string | null;
  alternative?: YacaRisoluzioneSospettaAlternative[];
  ignorato?: boolean;
  /** YACA v8 §8: `"errore"` | `"provenienza"` (opzionale finché il backend non lo espone). */
  gravita?: string | null;
  /** YACA v8 §8: true per casi che richiedono intervento reale. */
  richiedeIntervento?: boolean;
}

export interface YacaStateResult {
  versioni: YacaVersioni;
  profilo: {
    id: string;
    nome: string;
    tipo: YacaProfileTipo;
    attivo: boolean;
  } | null;
  semi: {
    totale: number;
    loved: number;
    liked: number;
    watched: number;
    libreria: number;
  };
  ignorati?: YacaIgnorato[];
  risoluzioniSospette?: YacaRisoluzioneSospetta[];
  righe: YacaStateRowSummary[];
  cura: {
    versione: number;
    operazioni: number;
    aggiornataIl: string | null;
  };
  compilata: YacaStateCompileInfo | null;
  segnaliDopo: number;
}

export interface YacaPreviewCard {
  id: string;
  titolo: string | null;
  anno: string;
  poster: string | null;
  type: "movie" | "series";
  badgeIta?: boolean;
  durata?: number | null;
  voto?: number;
  tmdbId?: number;
  anime?: boolean;
}

export interface YacaHydratedRow {
  rowId: string;
  catalog_id: string | null;
  nome: string;
  ordine: number;
  origine: "motore" | "agente";
  stato: "accesa" | "spenta";
  medium: "movie" | "series";
  semi: number[];
  /**
   * Chiavi canoniche `movie:<id>` | `tv:<id>` allineate a `semi` (stessa lunghezza e ordine).
   * YACA le manda sempre; per le risposte vecchie senza `semiChiavi` si ripiega sul
   * medium della riga con `chiaveDaMedium` (stesso ripiego dichiarato di YACA).
   */
  semiChiavi: string[];
  /** Flag esposto da YACA v5: `true` se la riga ha titoli con cui costruire l'anteprima. */
  anteprimabile?: boolean;
  /** Flag esposto da YACA v8 con `?nascoste=1`: `true` se la riga è nascosta con `riga.nascondi`. */
  nascosta?: boolean;
  card: YacaPreviewCard[];
  cardSorgente: "anteprima" | "titoli" | "vuota";
  cardNota?: string;
  cardErrore?: string;
}

/**
 * Seme come lo espone `GET /api/agent/v1/seeds` (contratto medium-esplicito di YACA).
 *
 * `medium` e `chiave` li manda YACA per ogni seme; restano opzionali perché i payload
 * dei server non aggiornati non li hanno e in quel caso il plugin ricade sulla verifica
 * incrociata sul titolo invece di indovinare il medium.
 */
export interface YacaSeed {
  tmdbId: number;
  medium?: SemeMedium;
  chiave?: string;
  titolo: string | null;
  tipo: string;
  sorgente?: string;
  peso?: number;
  at: string | null;
}

/** Metadati di un seme restituiti da `POST /api/agent/v1/semi/dettagli` (YACA v4 §4.5b). */
export interface YacaSeedDetailItem {
  chiave: string;
  tmdbId: number;
  medium: "movie" | "series";
  titolo: string | null;
  generi: string[];
  anno: string | null;
  voto: number | null;
  anime: boolean;
  trovato: boolean;
}

export interface YacaRowsResult {
  versioni: YacaVersioni;
  righe: YacaHydratedRow[];
  totaleRighe: number;
  troncato: boolean;
}

export interface YacaPreviewDiagnosis {
  candidati: number;
  entrati: number;
  tagliati: Record<string, number>;
}

export interface YacaPreviewResult {
  id: string;
  name: string | null;
  type: "movie" | "series";
  cards: YacaPreviewCard[];
  diagnosi: YacaPreviewDiagnosis;
  total: number;
  spenta?: boolean;
}

export interface YacaExploreEntry {
  id: string;
  nome: string;
  descrizione?: string;
  categoria?: string;
  tipo: YacaExploreTipo;
  media: "movie" | "series" | null;
  stremioType: "movie" | "series" | "anime";
  fonte: YacaExploreFonte;
  attivo: boolean;
  ordine: number | null;
  nomeFonte?: string | null;
  confidenza?: number | null;
  semiRappresentativi?: unknown[];
  semiMembri?: unknown[];
}

export interface YacaExploreFixedCatalog {
  id: string;
  type: "movie" | "series";
  nome: string;
}

export interface YacaExploreOrphanCatalog {
  id: string;
  motivo: string;
}

export interface YacaExploreResult {
  profiloId: string;
  tipo: YacaProfileTipo;
  gruppi: Partial<Record<YacaExploreGroupKey, YacaExploreEntry[]>>;
  configVersion: string | null;
  attivi?: string[];
  fissi?: YacaExploreFixedCatalog[];
  orfani?: YacaExploreOrphanCatalog[];
  cataloghi?: Array<{ id: string; ordine: number }>;
}

export interface YacaExploreToggleResult {
  profiloId: string;
  tipo: YacaProfileTipo;
  id: string;
  attivo: boolean;
  attivi: string[];
  cataloghi?: Array<{ id: string; ordine: number }>;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface YacaExploreOrderResult {
  profiloId: string;
  tipo: YacaProfileTipo;
  attivi: string[];
  cataloghi?: Array<{ id: string; ordine: number }>;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface YacaInstallResult {
  ready: boolean;
  manifestUrl: string | null;
  userId: string | null;
  addonUuid: string | null;
  configVersion: string | null;
  activeProfileId: string | null;
  hostUrl: string;
  hostUrlSource: "yaca" | "configured";
  missing: Array<"userId" | "configVersion">;
  message?: string;
}

/** Addon Stremio sanificato (contratto YACA v6 §4.17): mai `transportUrl`, URL o token. */
export interface YacaStremioAddonItem {
  id: string;
  nome: string;
  versione: string | null;
  host: string | null;
  haConfig: boolean;
  abilitato: boolean;
  ordine: number;
  flags: Record<string, boolean | string | number>;
}

export interface YacaStremioYacaStatus {
  installato: boolean;
  versioneInstallata: string | null;
  versioneUltima: string | null;
  aggiornabile: boolean;
}

export interface YacaStremioAddonsResult {
  addon: YacaStremioAddonItem[];
  yaca: YacaStremioYacaStatus;
  collezioneCorrotta?: boolean;
  avviso?: string;
}

export interface YacaStremioYacaActionResult {
  success: boolean;
  azione: "installato" | "aggiornato";
  id: string | null;
  nome: string | null;
  versionePrecedente: string | null;
  versione: string | null;
  snapshot: unknown;
}

export type YacaErrorKind =
  | "auth"
  | "credentials"
  | "no_account"
  | "api_disabled"
  | "unreachable"
  | "timeout"
  | "secret_missing"
  | "secret_unavailable"
  | "http";

export interface YacaErrorDiagnostic {
  versioneAttuale?: number;
  origine?: string;
  aggiornataIl?: string;
  soloId?: boolean;
  operazioniCambiate?: number;
}

export class YacaApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly kind: YacaErrorKind;
  /** Status HTTP reale ricevuto dal server (distingue 500 da 502/503/504 nei retry). */
  readonly httpStatus?: number;
  /** Campi diagnostici sicuri allegati da YACA (es. `409 conflitto_versione` v4). */
  readonly details?: YacaErrorDiagnostic;

  constructor(options: {
    code: string;
    message: string;
    status: number;
    kind: YacaErrorKind;
    httpStatus?: number;
    details?: YacaErrorDiagnostic;
  }) {
    super(options.message);
    this.name = "YacaApiError";
    this.code = options.code;
    this.status = options.status;
    this.kind = options.kind;
    if (options.httpStatus !== undefined) {
      this.httpStatus = options.httpStatus;
    }
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

export interface YacaClientOptions {
  baseUrl?: string;
  stremioLoginUrl?: string;
  timeoutMs?: number;
  graphTimeoutMs?: number;
  searchTimeoutMs?: number;
  searchRetryDelaysMs?: readonly number[];
  graphConcurrency?: number;
  readTimeoutMs?: number;
  readRetryDelaysMs?: readonly number[];
  readConcurrency?: number;
  readCacheTtlMs?: number;
  readCacheMaxEntries?: number;
  previewCacheTtlMs?: number;
  previewCacheMaxEntries?: number;
  previewConcurrency?: number;
  presetCacheTtlMs?: number;
  /** Cache SWR dei DTO normalizzati del plugin (0 = disabilitata; default 0 sul client nudo). */
  responseCacheFreshTtlMs?: number;
  responseCacheStaleMaxMs?: number;
  responseCacheMaxEntries?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  getSecret?: PluginSecretReader;
}

export type TokenReadResult =
  | { ok: true; token: string }
  | { ok: false; reason: "missing" | "unavailable"; code: string; message: string };

/** Normalizza l'URL base di YACA togliendo gli slash finali. */
export function resolveYacaBaseUrl(raw?: string): string {
  const candidate = (raw ?? process.env.YACA_BASE_URL ?? "").trim();
  const base = candidate || DEFAULT_YACA_BASE_URL;
  return base.replace(/\/+$/, "");
}

function normalizeTipo(raw: unknown): YacaProfileTipo {
  if (raw === "anime" || raw === "bambini") return raw;
  return "generale";
}

function normalizeProfile(raw: unknown, activeProfileId: string | null): YacaProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id =
    record.id !== undefined && record.id !== null
      ? String(record.id).trim()
      : record._id !== undefined && record._id !== null
        ? String(record._id).trim()
        : "";
  if (!id) return null;
  const rawName = record.name ?? record.nome;
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : id;
  const tipo = normalizeTipo(record.tipo);
  const emoji = typeof record.emoji === "string" && record.emoji.trim() ? record.emoji.trim() : undefined;
  const attivo =
    typeof record.attivo === "boolean"
      ? record.attivo
      : activeProfileId !== null && id === activeProfileId;
  const hasStremioLink = "stremioProfiloId" in record;
  const stremioProfiloId =
    typeof record.stremioProfiloId === "string" && record.stremioProfiloId.trim()
      ? record.stremioProfiloId.trim()
      : null;
  return {
    id,
    name,
    tipo,
    ...(emoji ? { emoji } : {}),
    attivo,
    ...(hasStremioLink ? { stremioProfiloId } : {}),
  };
}

function extractErrorDiagnostic(record: Record<string, unknown>): YacaErrorDiagnostic | undefined {
  const details: YacaErrorDiagnostic = {};
  if (typeof record.versioneAttuale === "number" && Number.isFinite(record.versioneAttuale)) {
    details.versioneAttuale = record.versioneAttuale;
  }
  if (typeof record.origine === "string" && record.origine.trim()) {
    details.origine = record.origine.trim();
  }
  if (typeof record.aggiornataIl === "string" && record.aggiornataIl.trim()) {
    details.aggiornataIl = record.aggiornataIl.trim();
  }
  if (typeof record.soloId === "boolean") {
    details.soloId = record.soloId;
  }
  if (typeof record.operazioniCambiate === "number" && Number.isFinite(record.operazioniCambiate)) {
    details.operazioniCambiate = record.operazioniCambiate;
  }
  return Object.keys(details).length > 0 ? details : undefined;
}

/**
 * Estrae `{ error: { code, message } }` dal contratto d'errore di YACA (e dalla forma
 * piatta `{ error, code, message }` usata da Stremio), senza mai riflettere il corpo intero.
 */
function parseRemoteError(body: unknown): {
  code?: string;
  message?: string;
  details?: YacaErrorDiagnostic;
} {
  if (!body || typeof body !== "object") return {};
  const record = body as Record<string, unknown>;
  const err = record.error;
  if (err && typeof err === "object") {
    const nested = err as Record<string, unknown>;
    const details = extractErrorDiagnostic(nested);
    return {
      code: typeof nested.code === "string" ? nested.code : undefined,
      message: typeof nested.message === "string" ? nested.message : undefined,
      ...(details ? { details } : {}),
    };
  }
  if (typeof err === "string" && err.trim()) {
    const details = extractErrorDiagnostic(record);
    return {
      code: typeof record.code === "string" ? record.code : undefined,
      message: err.trim(),
      ...(details ? { details } : {}),
    };
  }
  const details = extractErrorDiagnostic(record);
  return {
    code: typeof record.code === "string" ? record.code : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
    ...(details ? { details } : {}),
  };
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

/** True per errori transitori di lettura su cui ha senso un retry breve (mai 4xx né 500). */
function isTransientReadError(err: unknown): boolean {
  return (
    err instanceof YacaApiError &&
    (err.kind === "timeout" ||
      err.httpStatus === 502 ||
      err.httpStatus === 503 ||
      err.httpStatus === 504)
  );
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  serviceName: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (isAbortError(err)) {
      throw new YacaApiError({
        code: "timeout",
        message: `${serviceName} non ha risposto entro ${Math.round(timeoutMs / 1000)} secondi.`,
        status: 503,
        kind: "timeout",
      });
    }
    throw new YacaApiError({
      code: "motore_giu",
      message: `${serviceName} non è raggiungibile in questo momento.`,
      status: 503,
      kind: "unreachable",
    });
  } finally {
    clearTimeout(timer);
  }
}

async function safeReadJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function buildYacaTokenLabel(instanceId: string): string {
  return `fuegolab-${instanceId}`.slice(0, YACA_TOKEN_LABEL_MAX);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeMedium(raw: unknown): "movie" | "series" {
  return raw === "series" || raw === "tv" ? "series" : "movie";
}

function normalizeExploreMedia(raw: unknown): "movie" | "series" | null {
  if (raw === "movie") return "movie";
  if (raw === "series" || raw === "tv") return "series";
  return null;
}

/**
 * Normalizza un seme di `GET /api/agent/v1/seeds` portando `medium` e `chiave`.
 *
 * Perché: YACA dal contratto medium-esplicito manda entrambi su ogni seme (seguono il
 * segnale vincente nella fusione cross-medium). Il plugin li scartava e doveva rifare la
 * verifica incrociata sul titolo, che è un indovinello. `chiave` è l'identità canonica:
 * se c'è, comanda sul campo `medium` (YACA li manda coerenti).
 */
export function normalizeYacaSeed(raw: unknown): YacaSeed | null {
  const rec = asRecord(raw);
  const fromChiave = parseChiaveSeme(rec.chiave);
  const numericId =
    typeof rec.tmdbId === "number" && Number.isSafeInteger(rec.tmdbId) && rec.tmdbId > 0
      ? rec.tmdbId
      : null;
  const tmdbId = numericId ?? fromChiave?.tmdbId ?? null;
  if (tmdbId === null) return null;

  // Senza `medium` né `chiave` il medio resta ignoto: niente default "movie", che
  // mostrerebbe il poster del film omonimo a una serie.
  const medium: SemeMedium | null =
    fromChiave?.medium ?? normalizeExploreMedia(rec.medium ?? rec.type);
  const chiave = medium ? chiaveSeme(medium, tmdbId) : undefined;

  const peso =
    typeof rec.peso === "number" && Number.isFinite(rec.peso) ? rec.peso : undefined;
  const sorgente = asNonEmptyString(rec.sorgente);

  return {
    tmdbId,
    ...(medium ? { medium } : {}),
    ...(chiave ? { chiave } : {}),
    titolo: asNonEmptyString(rec.titolo),
    tipo: asNonEmptyString(rec.tipo) ?? "",
    ...(sorgente ? { sorgente } : {}),
    ...(peso !== undefined ? { peso } : {}),
    at: asNonEmptyString(rec.at),
  };
}

/** Normalizza la lista `ignorati` di `/state` e `/seeds` (`{ chiave, titolo, motivo, il }`). */
export function normalizeYacaIgnorati(raw: unknown): YacaIgnorato[] {
  if (!Array.isArray(raw)) return [];
  const out: YacaIgnorato[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    const chiave = asNonEmptyString(rec.chiave);
    if (!chiave) continue;
    out.push({
      chiave,
      titolo: asNonEmptyString(rec.titolo),
      motivo: asNonEmptyString(rec.motivo),
      il: asNonEmptyString(rec.il),
    });
  }
  return out;
}

/**
 * Normalizza `risoluzioniSospette` di `GET /api/agent/v1/state` (YACA v5 §5).
 * Tollerante verso campi opzionali (`chiaveSuggerita`, `alternative`, `ignorato`).
 */
export function normalizeYacaRisoluzioniSospette(raw: unknown): YacaRisoluzioneSospetta[] {
  if (!Array.isArray(raw)) return [];
  const out: YacaRisoluzioneSospetta[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    const itemId = asNonEmptyString(rec.itemId);
    if (!itemId) continue;
    const rawItemId = asNonEmptyString(rec.rawItemId);
    const chiaveSuggerita = asNonEmptyString(rec.chiaveSuggerita);
    const rawAlt = Array.isArray(rec.alternative) ? rec.alternative : undefined;
    const alternative: YacaRisoluzioneSospettaAlternative[] | undefined = rawAlt
      ? rawAlt
          .map((alt): YacaRisoluzioneSospettaAlternative | null => {
            const a = asRecord(alt);
            const altItemId = asNonEmptyString(a.itemId);
            const tmdbId =
              typeof a.tmdbId === "number" && Number.isFinite(a.tmdbId) ? a.tmdbId : undefined;
            const medium = asNonEmptyString(a.medium);
            const name = asNonEmptyString(a.name) ?? asNonEmptyString(a.titolo);
            const rawYear = a.year ?? a.anno;
            const year =
              typeof rawYear === "string"
                ? rawYear.trim().slice(0, 4) || null
                : typeof rawYear === "number" && Number.isFinite(rawYear)
                  ? String(rawYear)
                  : null;
            if (!altItemId && tmdbId === undefined) return null;
            return {
              ...(altItemId ? { itemId: altItemId } : {}),
              ...(tmdbId !== undefined ? { tmdbId } : {}),
              ...(medium ? { medium } : {}),
              ...(name !== null ? { name } : {}),
              ...(year !== null ? { year } : {}),
            };
          })
          .filter((item): item is YacaRisoluzioneSospettaAlternative => item !== null)
      : undefined;

    const gravita = asNonEmptyString(rec.gravita);
    out.push({
      itemId,
      ...(rawItemId ? { rawItemId } : {}),
      titolo: asNonEmptyString(rec.titolo) ?? asNonEmptyString(rec.name),
      motivo: asNonEmptyString(rec.motivo),
      ...(chiaveSuggerita ? { chiaveSuggerita } : {}),
      ...(alternative && alternative.length > 0 ? { alternative } : {}),
      ...(typeof rec.ignorato === "boolean" ? { ignorato: rec.ignorato } : {}),
      ...(gravita ? { gravita } : {}),
      ...(typeof rec.richiedeIntervento === "boolean"
        ? { richiedeIntervento: rec.richiedeIntervento }
        : {}),
    });
  }
  return out;
}

const SENSITIVE_ADDON_KEY_PATTERN = /(url|token|secret|authkey|password|cookie|header)/i;

function sanitizeAddonFlags(raw: unknown): Record<string, boolean | string | number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, boolean | string | number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    // Difesa in profondità: esclude eventuali chiavi sensibili o valori annidati dai flags.
    if (SENSITIVE_ADDON_KEY_PATTERN.test(key)) continue;
    if (
      typeof value === "boolean" ||
      typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value))
    ) {
      out[key] = value;
    }
  }
  return out;
}

function sanitizeStremioAddonItem(
  raw: unknown,
  fallbackOrdine: number,
): YacaStremioAddonItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = asNonEmptyString(rec.id);
  if (!id) return null;
  const flags = sanitizeAddonFlags(rec.flags);
  const nome = asNonEmptyString(rec.nome) ?? asNonEmptyString(rec.name) ?? id;
  const versione = asNonEmptyString(rec.versione) ?? asNonEmptyString(rec.version);
  const host = asNonEmptyString(rec.host);
  const ordine =
    typeof rec.ordine === "number" && Number.isFinite(rec.ordine)
      ? Math.trunc(rec.ordine)
      : fallbackOrdine;
  return {
    id,
    nome,
    versione,
    host,
    haConfig: rec.haConfig === true,
    abilitato: typeof rec.abilitato === "boolean" ? rec.abilitato : flags.disabled !== true,
    ordine,
    flags,
  };
}

function sanitizeSnapshotSummary(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    const summary: Record<string, unknown> = {};
    for (const key of ["id", "tipo", "causa", "creatoIl"]) {
      if (rec[key] !== undefined && rec[key] !== null) {
        summary[key] = rec[key];
      }
    }
    return Object.keys(summary).length > 0 ? summary : null;
  }
  return null;
}

/** Normalizza e sanifica la risposta di `GET /api/agent/v1/stremio/addon` (§4.17). */
export function normalizeYacaStremioAddons(raw: unknown): YacaStremioAddonsResult {
  const rec = asRecord(raw);
  const rawList = Array.isArray(rec.addon) ? rec.addon : [];
  const addon: YacaStremioAddonItem[] = [];
  rawList.forEach((item, idx) => {
    const sanitized = sanitizeStremioAddonItem(item, idx);
    if (sanitized) addon.push(sanitized);
  });
  const rawYaca = asRecord(rec.yaca);
  const yaca: YacaStremioYacaStatus = {
    installato: rawYaca.installato === true,
    versioneInstallata: asNonEmptyString(rawYaca.versioneInstallata),
    versioneUltima: asNonEmptyString(rawYaca.versioneUltima),
    aggiornabile: rawYaca.aggiornabile === true,
  };
  const collezioneCorrotta = rec.collezioneCorrotta === true;
  const avviso = asNonEmptyString(rec.avviso);
  return {
    addon,
    yaca,
    ...(collezioneCorrotta ? { collezioneCorrotta: true } : {}),
    ...(avviso ? { avviso } : {}),
  };
}

/** Normalizza e sanifica la risposta di installa/aggiorna YACA (§4.17). */
export function normalizeYacaStremioYacaAction(
  raw: unknown,
  fallbackAction: "installato" | "aggiornato",
): YacaStremioYacaActionResult {
  const rec = asRecord(raw);
  const azione =
    rec.azione === "installato" || rec.azione === "aggiornato"
      ? rec.azione
      : fallbackAction;
  return {
    success: rec.success !== false,
    azione,
    id: asNonEmptyString(rec.id),
    nome: asNonEmptyString(rec.nome),
    versionePrecedente: asNonEmptyString(rec.versionePrecedente),
    versione: asNonEmptyString(rec.versione),
    snapshot: sanitizeSnapshotSummary(rec.snapshot),
  };
}

/**
 * Estrae solo l'hostname da una stringa URL o host, così token Debrid/Trakt/config
 * contenuti in path o query string non possono mai uscire verso LLM o client web.
 */
export function extractSafeHost(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname || null;
    } catch {
      return null;
    }
  }
  const withoutPath = trimmed.split(/[/?#]/, 1)[0]?.trim() ?? "";
  return withoutPath || null;
}

/**
 * Sanifica una voce addon Stremio (§4.17): elimina `transportUrl`, `installUrl`,
 * `url`, `config`, `token`, `authKey` e mantiene solo metadati non segreti.
 */
export function sanitizeStremioAddon(raw: unknown): YacaSanitizedAddon | null {
  const rec = asRecord(raw);
  const manifest = asRecord(rec.manifest);
  const id = asNonEmptyString(rec.id) ?? asNonEmptyString(manifest.id);
  if (!id) return null;
  const nome =
    asNonEmptyString(rec.nome) ??
    asNonEmptyString(rec.name) ??
    asNonEmptyString(manifest.name) ??
    id;
  const versione =
    asNonEmptyString(rec.versione) ??
    asNonEmptyString(rec.version) ??
    asNonEmptyString(manifest.version);
  const host = extractSafeHost(rec.host ?? rec.transportUrl ?? rec.installUrl ?? rec.url);
  const rawFlags =
    rec.flags && typeof rec.flags === "object" && !Array.isArray(rec.flags)
      ? (rec.flags as Record<string, unknown>)
      : undefined;
  const abilitato =
    typeof rec.abilitato === "boolean"
      ? rec.abilitato
      : rawFlags?.disabled === true
        ? false
        : true;
  const ordine =
    typeof rec.ordine === "number" && Number.isFinite(rec.ordine)
      ? Math.trunc(rec.ordine)
      : null;
  const haConfig =
    typeof rec.haConfig === "boolean"
      ? rec.haConfig
      : Boolean(rec.config);

  return {
    id,
    nome,
    versione,
    host,
    haConfig,
    abilitato,
    ordine,
    ...(rawFlags ? { flags: { ...rawFlags } } : {}),
  };
}

/**
 * Normalizza la risposta di `GET /api/agent/v1/stremio/profili` (§4.17 §3).
 * Forza `pin` a booleano stretto per impedire qualunque fuga del valore del PIN.
 */
export function normalizeYacaStremioProfiles(raw: unknown): YacaStremioProfilesResult {
  const rec = asRecord(raw);
  const rawProfili = Array.isArray(rec.profili) ? rec.profili : [];
  const profili: YacaStremioSubProfile[] = [];
  for (const entry of rawProfili) {
    const p = asRecord(entry);
    const id = asNonEmptyString(p.id);
    if (!id) continue;
    const nome = asNonEmptyString(p.nome) ?? asNonEmptyString(p.name) ?? id;
    const avatar = asNonEmptyString(p.avatar);
    // Mai restituire il valore testuale di un PIN: solo booleano di presenza.
    const pin = p.pin === true || p.hasPin === true;
    const èMaster = p["èMaster"] === true || p.eMaster === true || p.isMaster === true;
    profili.push({ id, nome, avatar, pin, èMaster });
  }

  const rawCollegamenti = Array.isArray(rec.collegamenti) ? rec.collegamenti : [];
  const collegamenti: YacaStremioProfileLink[] = [];
  for (const entry of rawCollegamenti) {
    const link = asRecord(entry);
    const profileId = asNonEmptyString(link.profileId);
    if (!profileId) continue;
    const stremioProfiloId = asNonEmptyString(link.stremioProfiloId);
    collegamenti.push({ profileId, stremioProfiloId });
  }

  return {
    supportati: rec.supportati === true,
    premium: rec.premium === true,
    profiloCorrente: asNonEmptyString(rec.profiloCorrente),
    profili,
    collegamenti,
  };
}

/**
 * Normalizza e sanifica la risposta di `GET /api/agent/v1/stremio/profili/:id/addon`.
 * Se la forma è inattesa o non supportata ricade su `{ supportati: false, addon: [] }`.
 */
export function normalizeYacaStremioProfileAddons(
  raw: unknown,
): YacaStremioProfileAddonsResult {
  const rec = asRecord(raw);
  const supportati = rec.supportati === true;
  const rawAddon = Array.isArray(rec.addon) ? rec.addon : [];
  const addon = rawAddon
    .map((entry) => sanitizeStremioAddon(entry))
    .filter((entry): entry is YacaSanitizedAddon => entry !== null);
  const motivo = asNonEmptyString(rec.motivo);
  return {
    supportati,
    addon: supportati ? addon : [],
    ...(motivo ? { motivo } : {}),
  };
}

/** Normalizza il riepilogo `stremioAddon` restituito da `POST /api/profilo/profili/:id/duplica`. */
export function normalizeYacaStremioAddonClone(
  raw: unknown,
): YacaStremioAddonCloneResult {
  const rec = asRecord(raw);
  if (rec.supportati !== true) {
    const motivo = asNonEmptyString(rec.motivo);
    return {
      supportati: false,
      ...(motivo ? { motivo } : {}),
    };
  }
  const copiati =
    typeof rec.copiati === "number" && Number.isFinite(rec.copiati)
      ? Math.trunc(rec.copiati)
      : undefined;
  const totale =
    typeof rec.totale === "number" && Number.isFinite(rec.totale)
      ? Math.trunc(rec.totale)
      : undefined;
  const modalita: YacaStremioCloneMode | undefined =
    rec.modalita === "overwrite"
      ? "overwrite"
      : rec.modalita === "append"
        ? "append"
        : undefined;
  const destinazione =
    "destinazione" in rec ? asNonEmptyString(rec.destinazione) : undefined;
  const sorgente = "sorgente" in rec ? asNonEmptyString(rec.sorgente) : undefined;
  const motivo = asNonEmptyString(rec.motivo);
  return {
    supportati: true,
    ...(copiati !== undefined ? { copiati } : {}),
    ...(totale !== undefined ? { totale } : {}),
    ...(modalita ? { modalita } : {}),
    ...(destinazione !== undefined ? { destinazione } : {}),
    ...(sorgente !== undefined ? { sorgente } : {}),
    ...(motivo ? { motivo } : {}),
  };
}

/**
 * Rimuove ricorsivamente chiavi segrete (`transportUrl`, `installUrl`, `url`, `authKey`,
 * `token`, `config`) dalle risposte di mutazione addon dei sotto-profili, sostituendo
 * eventuali URL con il solo `host`.
 */
export function sanitizeStremioMutationPayload(raw: unknown): Record<string, unknown> {
  const SENSITIVE_KEYS = new Set([
    "transportUrl",
    "installUrl",
    "authKey",
    "stremioAuthKey",
    "token",
    "dati",
  ]);
  const cleanValue = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(cleanValue);
    if (!val || typeof val !== "object") return val;
    const obj = val as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (SENSITIVE_KEYS.has(k)) continue;
      if (k === "url" && typeof v === "string") {
        const host = extractSafeHost(v);
        if (host) out.host = host;
        continue;
      }
      if (k === "pin" && typeof v !== "boolean") {
        out.pin = Boolean(v);
        continue;
      }
      if (k === "addon" && Array.isArray(v)) {
        out.addon = v
          .map((item) => sanitizeStremioAddon(item))
          .filter((item): item is YacaSanitizedAddon => item !== null);
        continue;
      }
      out[k] = cleanValue(v);
    }
    return out;
  };
  return asRecord(cleanValue(raw));
}

/** Normalizza l'elenco dei semi scartando le voci senza `tmdbId` valido. */
export function normalizeYacaSeeds(raw: unknown): YacaSeed[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => normalizeYacaSeed(entry))
    .filter((entry): entry is YacaSeed => entry !== null);
}

/**
 * Chiavi canoniche allineate a `semi` di una riga (o di un'operazione della cura).
 *
 * YACA manda `semiChiavi` sempre allineate; se mancano (payload di
 * test) si ripiega sul medium dichiarato dalla riga, esattamente come fa YACA
 * (`chiaveDaMedium`). L'ordine è quello di `semi`, così le due liste restano affiancate.
 */
export function normalizzaSemiChiavi(entry: unknown): string[] {
  const rec = asRecord(entry);
  const semi = Array.isArray(rec.semi) ? rec.semi : [];
  const rawChiavi = Array.isArray(rec.semiChiavi) ? rec.semiChiavi : [];
  const rowMedium = normalizeExploreMedia(rec.medium) ?? "movie";
  return semi.map((id, idx) => {
    const declared = rawChiavi[idx];
    // Una chiave tipizzata valida già presente è autoritativa: nessun ricalcolo.
    if (typeof declared === "string" && parseChiaveSeme(declared)) return declared;
    if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
      return chiaveSeme(rowMedium, id);
    }
    return typeof declared === "string" ? declared : "";
  });
}

function normalizeExploreTipo(
  raw: unknown,
  media: "movie" | "series" | null,
): YacaExploreTipo {
  if (raw === "film" || raw === "serie" || raw === "anime" || raw === "bambini") {
    return raw;
  }
  return media === "series" ? "serie" : "film";
}

function normalizeExploreStremioType(
  raw: unknown,
  media: "movie" | "series" | null,
): "movie" | "series" | "anime" {
  if (raw === "movie" || raw === "series" || raw === "anime") return raw;
  if (raw === "tv") return "series";
  return media ?? "movie";
}

function normalizeExploreFonte(
  raw: unknown,
  fallback: YacaExploreFonte,
): YacaExploreFonte {
  if (
    raw === "grafo" ||
    raw === "watchlist" ||
    raw === "creazione" ||
    raw === "preset"
  ) {
    return raw;
  }
  return fallback;
}

function normalizeExploreEntry(
  raw: unknown,
  fallbackFonte: YacaExploreFonte,
): YacaExploreEntry | null {
  const r = asRecord(raw);
  const id = asNonEmptyString(r.id);
  if (!id) return null;
  const media = normalizeExploreMedia(r.media);
  const fonte = normalizeExploreFonte(r.fonte, fallbackFonte);
  const ordine =
    typeof r.ordine === "number" && Number.isFinite(r.ordine) ? r.ordine : null;
  const isGraph =
    fonte === "grafo" ||
    "nomeFonte" in r ||
    "confidenza" in r ||
    "semiRappresentativi" in r ||
    "semiMembri" in r;
  const descrizione = asNonEmptyString(r.descrizione);
  const categoria = asNonEmptyString(r.categoria);
  return {
    id,
    nome: asNonEmptyString(r.nome) ?? asNonEmptyString(r.name) ?? id,
    ...(descrizione ? { descrizione } : {}),
    ...(categoria ? { categoria } : {}),
    tipo: normalizeExploreTipo(r.tipo, media),
    media,
    stremioType: normalizeExploreStremioType(r.stremioType, media),
    fonte,
    attivo: r.attivo === true,
    ordine,
    ...(isGraph
      ? {
          nomeFonte: asNonEmptyString(r.nomeFonte),
          confidenza:
            typeof r.confidenza === "number" && Number.isFinite(r.confidenza)
              ? r.confidenza
              : null,
          semiRappresentativi: Array.isArray(r.semiRappresentativi)
            ? r.semiRappresentativi
            : [],
          semiMembri: Array.isArray(r.semiMembri) ? r.semiMembri : [],
        }
      : {}),
  };
}

/**
 * Normalizza la mappa `id -> category` restituita da `GET /api/configurazione/preset`,
 * coprendo varianti con/senza prefissi `yaca_preset_` e `preset_`.
 */
export function buildPresetCategoryMap(payload: unknown): Map<string, string> {
  const map = new Map<string, string>();
  const rec = asRecord(payload);
  const list = Array.isArray(rec.presets)
    ? rec.presets
    : Array.isArray(payload)
      ? payload
      : [];
  for (const item of list) {
    const p = asRecord(item);
    const rawId = asNonEmptyString(p.id);
    const category = asNonEmptyString(p.category);
    if (!rawId || !category) continue;

    map.set(rawId, category);
    const withoutYaca = rawId.replace(/^yaca_preset_/, "");
    map.set(withoutYaca, category);
    map.set(`yaca_preset_${withoutYaca}`, category);

    const withoutPreset = withoutYaca.replace(/^preset_/, "");
    if (withoutPreset && withoutPreset !== withoutYaca) {
      map.set(withoutPreset, category);
      map.set(`preset_${withoutPreset}`, category);
      map.set(`yaca_preset_${withoutPreset}`, category);
      map.set(`yaca_preset_preset_${withoutPreset}`, category);
    } else if (withoutYaca && !withoutYaca.startsWith("preset_")) {
      map.set(`preset_${withoutYaca}`, category);
      map.set(`yaca_preset_preset_${withoutYaca}`, category);
    }
  }
  return map;
}

/** Risolve la categoria di una entry Esplora normalizzando prefissi `yaca_preset_` / `preset_`. */
export function lookupPresetCategory(
  map: Map<string, string>,
  entryId: string,
): string | undefined {
  const cleanId = entryId.trim();
  if (!cleanId) return undefined;
  const direct = map.get(cleanId);
  if (direct) return direct;
  const withoutYaca = cleanId.replace(/^yaca_preset_/, "");
  const byNoYaca = map.get(withoutYaca);
  if (byNoYaca) return byNoYaca;
  const withoutPreset = withoutYaca.replace(/^preset_/, "");
  return map.get(withoutPreset);
}

function normalizeCataloghiList(
  raw: unknown,
): Array<{ id: string; ordine: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map((entry, idx) => {
      const rec = asRecord(entry);
      const id = asNonEmptyString(rec.id);
      if (!id) return null;
      return { id, ordine: asFiniteNumber(rec.ordine, idx) };
    })
    .filter((entry): entry is { id: string; ordine: number } => entry !== null);
}

/**
 * Normalizza gli id doppi restituiti da YACA nelle card d'anteprima
 * (`tmdb:tv:79788` -> `tv:79788`, `tmdb:movie:603` -> `movie:603`)
 * nella forma canonica `movie:<id>` | `tv:<id>` usata dal resto del plugin.
 */
export function normalizzaIdCard(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return "";
  const match = value.match(/^tmdb:(movie|tv|series):(\d+)$/i);
  if (!match) return value;
  const medium = match[1]!.toLowerCase() === "movie" ? "movie" : "tv";
  return `${medium}:${match[2]}`;
}

function normalizePreviewPayload(
  payload: unknown,
  options: { catalogId: string; fallbackType: "movie" | "series"; baseUrl: string },
): YacaPreviewResult {
  const rec = asRecord(payload);
  const rawCards = Array.isArray(rec.cards)
    ? rec.cards
    : Array.isArray(rec.items)
      ? rec.items
      : [];
  const cards: YacaPreviewCard[] = rawCards
    .slice(0, FILM_PREVIEW_MAX_CARDS)
    .map((entry, cIdx) => {
      const c = asRecord(entry);
      const titolo =
        asNonEmptyString(c.titolo) ??
        asNonEmptyString(c.title) ??
        asNonEmptyString(c.name);
      const rawAnno = c.anno ?? c.year ?? "";
      const anno =
        typeof rawAnno === "string"
          ? rawAnno.trim().slice(0, 4)
          : typeof rawAnno === "number" && Number.isFinite(rawAnno)
            ? String(rawAnno)
            : "";
      const durata =
        typeof c.durata === "number" && Number.isFinite(c.durata)
          ? c.durata
          : typeof c.duration === "number" && Number.isFinite(c.duration)
            ? c.duration
            : null;
      const voto =
        typeof c.voto === "number" && Number.isFinite(c.voto) ? c.voto : undefined;
      return {
        id: normalizzaIdCard(c.id) || `${options.catalogId}-${cIdx}`,
        titolo,
        anno,
        poster: resolvePosterUrl(c.poster, options.baseUrl),
        type: normalizeMedium(c.type ?? options.fallbackType),
        ...(typeof c.badgeIta === "boolean" ? { badgeIta: c.badgeIta } : {}),
        ...(durata !== null ? { durata } : {}),
        ...(voto !== undefined ? { voto } : {}),
        ...(typeof c.anime === "boolean" ? { anime: c.anime } : {}),
      };
    });

  const diagRec = asRecord(rec.diagnosi);
  const tagliatiRec = asRecord(diagRec.tagliati);
  const tagliati: Record<string, number> = {};
  for (const [key, value] of Object.entries(tagliatiRec)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      tagliati[key] = value;
    }
  }
  const entrati =
    typeof diagRec.entrati === "number" && Number.isFinite(diagRec.entrati)
      ? diagRec.entrati
      : cards.length;
  const candidati =
    typeof diagRec.candidati === "number" && Number.isFinite(diagRec.candidati)
      ? diagRec.candidati
      : Math.max(rawCards.length, entrati);
  const total =
    typeof rec.total === "number" && Number.isFinite(rec.total)
      ? rec.total
      : cards.length;

  return {
    id: options.catalogId,
    name: asNonEmptyString(rec.name),
    type: normalizeMedium(rec.type ?? options.fallbackType),
    cards,
    diagnosi: { candidati, entrati, tagliati },
    total,
    ...(rec.spenta === true ? { spenta: true } : {}),
  };
}

function normalizeVersioni(raw: unknown): YacaVersioni {
  const rec = asRecord(raw);
  return {
    artefatto: asNonEmptyString(rec.artefatto),
    ricetta: asNonEmptyString(rec.ricetta),
  };
}

function normalizeProfileList(
  payload: unknown,
): { profiles: YacaProfile[]; activeProfileId: string | null; record: Record<string, unknown> } {
  const record = asRecord(payload);
  const activeProfileId =
    asNonEmptyString(record.attivo) ?? asNonEmptyString(record.activeProfileId);
  const rawProfiles = Array.isArray(record.profili)
    ? record.profili
    : Array.isArray(record.profiles)
      ? record.profiles
      : [];
  const profiles = rawProfiles
    .map((entry) => normalizeProfile(entry, activeProfileId))
    .filter((entry): entry is YacaProfile => entry !== null);
  return { profiles, activeProfileId, record };
}

function resolvePosterUrl(raw: unknown, baseUrl: string): string | null {
  const value = asNonEmptyString(raw);
  if (!value) return null;
  if (value.startsWith("http://") || value.startsWith("https://")) return value;
  if (value.startsWith("//")) return `https:${value}`;
  if (value.startsWith("/")) return `${baseUrl}${value}`;
  return value;
}

function profileQuerySuffix(profileId?: string): string {
  const trimmed = profileId?.trim();
  if (!trimmed) return "";
  return `?${new URLSearchParams({ profileId: trimmed }).toString()}`;
}

/** Esegue `fn` sugli elementi con concorrenza limitata mantenendo l'ordine del risultato. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Semaforo FIFO per limitare le chiamate concorrenti verso endpoint pesanti del grafo
 * (`vicini`/`spiega`): il timeout della singola richiesta parte solo allo sblocco dello
 * slot, evitando falsi 503 dovuti alla sola attesa in coda.
 */
function createSemaphore(limit: number) {
  const max = Math.max(1, Math.floor(limit));
  let active = 0;
  const queue: Array<() => void> = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= max) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active++;
    try {
      return await fn();
    } finally {
      active--;
      const next = queue.shift();
      if (next) next();
    }
  };
}

export function createYacaClient(options: YacaClientOptions = {}) {
  const baseUrl = resolveYacaBaseUrl(options.baseUrl);
  const stremioLoginUrl = options.stremioLoginUrl ?? DEFAULT_STREMIO_LOGIN_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_YACA_TIMEOUT_MS;
  const graphTimeoutMs =
    options.graphTimeoutMs !== undefined
      ? options.graphTimeoutMs
      : options.timeoutMs !== undefined
        ? options.timeoutMs
        : DEFAULT_YACA_GRAPH_TIMEOUT_MS;
  const searchTimeoutMs =
    options.searchTimeoutMs !== undefined
      ? options.searchTimeoutMs
      : options.timeoutMs !== undefined
        ? options.timeoutMs
        : DEFAULT_YACA_SEARCH_TIMEOUT_MS;
  const searchRetryDelaysMs =
    options.searchRetryDelaysMs ?? DEFAULT_YACA_SEARCH_RETRY_DELAYS_MS;
  const readTimeoutMs =
    options.readTimeoutMs !== undefined
      ? options.readTimeoutMs
      : options.timeoutMs !== undefined
        ? options.timeoutMs
        : DEFAULT_YACA_READ_TIMEOUT_MS;
  const readRetryDelaysMs =
    options.readRetryDelaysMs ??
    options.searchRetryDelaysMs ??
    DEFAULT_YACA_READ_RETRY_DELAYS_MS;
  // Unico semaforo condiviso tra letture e chiamate pesanti al grafo così non si
  // satura YACA con richieste concorrenti provenienti dallo stesso turno o dal pannello.
  const runReadCall = createSemaphore(
    options.readConcurrency ??
      options.graphConcurrency ??
      DEFAULT_YACA_READ_CONCURRENCY,
  );
  const runGraphCall = runReadCall;
  // Semaforo dedicato alle anteprime: evita che il limite stretto di `readConcurrency`
  // (pensato per grafo/`state`/`seeds`) strozzi la prima idratazione parallela delle righe.
  const previewConcurrency = Math.max(
    1,
    Math.floor(options.previewConcurrency ?? DEFAULT_YACA_PREVIEW_CONCURRENCY),
  );
  const runPreviewCall = createSemaphore(previewConcurrency);
  const previewCacheTtlMs =
    options.previewCacheTtlMs ?? DEFAULT_YACA_PREVIEW_CACHE_TTL_MS;
  const previewCacheMaxEntries =
    options.previewCacheMaxEntries ?? DEFAULT_YACA_PREVIEW_CACHE_MAX_ENTRIES;
  const presetCacheTtlMs =
    options.presetCacheTtlMs ?? DEFAULT_YACA_PRESET_CACHE_TTL_MS;
  const nowFn = options.now ?? (() => Date.now());
  const responseCache = createSwrCache({
    freshTtlMs: options.responseCacheFreshTtlMs ?? 0,
    staleMaxMs:
      options.responseCacheStaleMaxMs ?? DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
    maxEntries:
      options.responseCacheMaxEntries ?? DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES,
    now: nowFn,
  });
  const responseProfileKey = (profileId?: string): string =>
    profileId?.trim() || "active";
  const responseCacheKey = (kind: string, profileId?: string): string =>
    `${kind}\0${responseProfileKey(profileId)}`;
  const presetCache = new Map<
    string,
    { map: Map<string, string>; expiresAt: number }
  >();
  const presetInFlight = new Map<string, Promise<Map<string, string>>>();
  const presetGenerations = new Map<string, number>();

  const currentPresetGen = (instanceId: string): number =>
    presetGenerations.get(instanceId) ?? 0;

  const invalidatePresetCache = (instanceId?: string): void => {
    if (instanceId) {
      presetGenerations.set(instanceId, currentPresetGen(instanceId) + 1);
      presetCache.delete(instanceId);
      presetInFlight.delete(instanceId);
      return;
    }
    for (const id of new Set([
      ...presetGenerations.keys(),
      ...presetCache.keys(),
      ...presetInFlight.keys(),
    ])) {
      presetGenerations.set(id, currentPresetGen(id) + 1);
    }
    presetCache.clear();
    presetInFlight.clear();
  };

  const getPresetCategoryMapForInstance = async (
    instanceId: string,
  ): Promise<Map<string, string>> => {
    if (presetCacheTtlMs > 0) {
      const cached = presetCache.get(instanceId);
      if (cached && cached.expiresAt > nowFn()) {
        // Aggiorna posizione LRU
        presetCache.delete(instanceId);
        presetCache.set(instanceId, cached);
        return cached.map;
      }
      if (cached) presetCache.delete(instanceId);
    }

    const existing = presetInFlight.get(instanceId);
    if (existing) return existing;

    const startGen = currentPresetGen(instanceId);
    let promise!: Promise<Map<string, string>>;
    promise = (async () => {
      try {
        const payload = await requestForInstance(
          instanceId,
          "/api/configurazione/preset",
          { method: "GET" },
        );
        const map = buildPresetCategoryMap(payload);
        if (presetCacheTtlMs > 0 && currentPresetGen(instanceId) === startGen) {
          if (presetCache.has(instanceId)) presetCache.delete(instanceId);
          while (presetCache.size >= DEFAULT_YACA_PRESET_CACHE_MAX_ENTRIES) {
            const oldestKey = presetCache.keys().next().value;
            if (oldestKey === undefined) break;
            presetCache.delete(oldestKey);
          }
          presetCache.set(instanceId, {
            map,
            expiresAt: nowFn() + presetCacheTtlMs,
          });
        }
        return map;
      } catch {
        // Fallback silenzioso: se `/api/configurazione/preset` non è disponibile, Esplora resta 200.
        return new Map<string, string>();
      } finally {
        if (presetInFlight.get(instanceId) === promise) {
          presetInFlight.delete(instanceId);
        }
      }
    })();
    presetInFlight.set(instanceId, promise);
    return promise;
  };
  const readCache = createReadCache({
    ttlMs: options.readCacheTtlMs ?? DEFAULT_YACA_READ_CACHE_TTL_MS,
    maxEntries: options.readCacheMaxEntries,
    now: options.now,
  });
  const fetchImpl = options.fetchImpl ?? fetch;

  // Cache anteprime per riga con strategia SWR + single-flight e generazione per istanza.
  // È separata da `readCache` perché NON va svuotata a ogni scrittura generica: si rinnova
  // via TTL/SWR in background e si svuota esplicitamente solo su `invalidateReadCache` /
  // `invalidatePreviewCache` (es. cambio segreto o disconnect).
  interface PreviewCacheEntry {
    instanceId: string;
    value: YacaPreviewResult;
    expiresAt: number;
  }
  interface PreviewInFlightEntry {
    instanceId: string;
    promise: Promise<YacaPreviewResult>;
  }
  const previewCache = new Map<string, PreviewCacheEntry>();
  const previewInFlight = new Map<string, PreviewInFlightEntry>();
  const previewGenerations = new Map<string, number>();

  const currentPreviewGen = (instanceId: string): number =>
    previewGenerations.get(instanceId) ?? 0;

  const clonePreview = (value: YacaPreviewResult): YacaPreviewResult => {
    try {
      return structuredClone(value);
    } catch {
      return value;
    }
  };

  const buildPreviewCacheKey = (
    instanceId: string,
    params: { id?: string; rowId?: string; type: "movie" | "series"; profileId?: string },
  ): string => {
    const profileKey = params.profileId?.trim() || "active";
    const rowKey = params.id ? `id:${params.id}` : `row:${params.rowId ?? ""}`;
    return `${instanceId}\0${profileKey}\0${rowKey}\0${params.type}`;
  };

  const writePreviewCache = (
    instanceId: string,
    key: string,
    value: YacaPreviewResult,
  ): void => {
    if (previewCacheTtlMs <= 0 || previewCacheMaxEntries <= 0) return;
    if (previewCache.has(key)) previewCache.delete(key);
    while (previewCache.size >= previewCacheMaxEntries) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey === undefined) break;
      previewCache.delete(oldestKey);
    }
    previewCache.set(key, {
      instanceId,
      value: clonePreview(value),
      expiresAt: nowFn() + previewCacheTtlMs,
    });
  };

  const invalidateResponseCache = (instanceId?: string): void => {
    responseCache.invalidate(instanceId);
  };

  const invalidatePreviewCache = (instanceId?: string): void => {
    // Le card delle righe vivono anche nel DTO `rows` in cache: svuota pure quello.
    invalidateResponseCache(instanceId);
    if (instanceId) {
      previewGenerations.set(instanceId, currentPreviewGen(instanceId) + 1);
      for (const [key, entry] of previewCache) {
        if (entry.instanceId === instanceId) previewCache.delete(key);
      }
      for (const [key, entry] of previewInFlight) {
        if (entry.instanceId === instanceId) previewInFlight.delete(key);
      }
      return;
    }
    const ids = new Set([
      ...previewGenerations.keys(),
      ...[...previewCache.values()].map((e) => e.instanceId),
      ...[...previewInFlight.values()].map((e) => e.instanceId),
    ]);
    for (const id of ids) {
      previewGenerations.set(id, currentPreviewGen(id) + 1);
    }
    previewCache.clear();
    previewInFlight.clear();
  };

  /**
   * Esegue una lettura attraverso un semaforo specifico e ritenta solo su errori
   * transitori (timeout/502/503/504). Lo slot viene rilasciato durante il backoff così
   * le altre richieste in coda non restano bloccate.
   */
  const executeReadWithRetryOn = async <T>(
    runCall: <R>(fn: () => Promise<R>) => Promise<R>,
    fn: () => Promise<T>,
    retryDelaysMs: readonly number[] = readRetryDelaysMs,
  ): Promise<{ payload: T; tentativi: number }> => {
    const maxAttempts = Math.max(1, retryDelaysMs.length + 1);
    let tentativi = 0;
    while (true) {
      tentativi += 1;
      try {
        const payload = await runCall(fn);
        return { payload, tentativi };
      } catch (err) {
        if (isTransientReadError(err) && tentativi < maxAttempts) {
          const delay = retryDelaysMs[tentativi - 1] ?? 0;
          if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        throw err;
      }
    }
  };

  const executeReadWithRetry = <T>(
    fn: () => Promise<T>,
    retryDelaysMs: readonly number[] = readRetryDelaysMs,
  ): Promise<{ payload: T; tentativi: number }> =>
    executeReadWithRetryOn(runReadCall, fn, retryDelaysMs);

  /**
   * Legge il token Bearer dal segreto dell'istanza senza lanciare: separa il caso
   * fisiologico «non collegato» dagli errori di configurazione (`SECRETS_KEY`).
   */
  const readToken = (instanceId: string): TokenReadResult => {
    if (!options.getSecret) {
      return {
        ok: false,
        reason: "missing",
        code: "secret_missing",
        message: "Token YACA non configurato.",
      };
    }
    try {
      const token = options.getSecret(instanceId, FILM_TOKEN_SECRET_KEY).trim();
      if (!token) {
        return {
          ok: false,
          reason: "missing",
          code: "secret_missing",
          message: "Token YACA non impostato.",
        };
      }
      return { ok: true, token };
    } catch (err) {
      if (err instanceof SecretNotSetError) {
        return {
          ok: false,
          reason: "missing",
          code: "secret_missing",
          message: "Token YACA non impostato.",
        };
      }
      if (err instanceof SecretNotConfiguredError) {
        return {
          ok: false,
          reason: "unavailable",
          code: "secrets_not_configured",
          message: err.message,
        };
      }
      if (err instanceof SecretDecryptionError) {
        return {
          ok: false,
          reason: "unavailable",
          code: "secret_decryption_failed",
          message: err.message,
        };
      }
      return {
        ok: false,
        reason: "unavailable",
        code: "secret_error",
        message: "Impossibile leggere il token YACA salvato.",
      };
    }
  };

  /**
   * Esegue il login su Stremio solo lato server per ottenere una `authKey` usa e getta.
   * Né email, né password, né `authKey` vengono salvate o loggate.
   */
  const loginStremio = async (email: string, password: string): Promise<string> => {
    const res = await fetchWithTimeout(
      fetchImpl,
      stremioLoginUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      },
      timeoutMs,
      "Stremio",
    );

    const payload = await safeReadJson(res);
    const parsedErr = parseRemoteError(payload);
    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new YacaApiError({
          code: "credenziali_stremio_non_valide",
          message: "Credenziali Stremio non valide. Controlla email e password.",
          status: 401,
          kind: "credentials",
        });
      }
      if (res.status >= 500) {
        throw new YacaApiError({
          code: "stremio_non_disponibile",
          message: "Stremio non è disponibile in questo momento. Riprova più tardi.",
          status: 503,
          kind: "unreachable",
        });
      }
      throw new YacaApiError({
        code: parsedErr.code ?? "stremio_errore",
        message: parsedErr.message ?? "Impossibile verificare le credenziali Stremio.",
        status: res.status,
        kind: "http",
      });
    }

    // L'API Stremio risponde spesso HTTP 200 anche su credenziali errate con `{ error: ... }`.
    if (parsedErr.message || parsedErr.code) {
      throw new YacaApiError({
        code: "credenziali_stremio_non_valide",
        message: "Credenziali Stremio non valide. Controlla email e password.",
        status: 401,
        kind: "credentials",
      });
    }

    const result =
      payload && typeof payload === "object"
        ? (payload as { result?: { authKey?: unknown } }).result
        : undefined;
    const authKey = typeof result?.authKey === "string" ? result.authKey.trim() : "";
    if (!authKey) {
      throw new YacaApiError({
        code: "credenziali_stremio_non_valide",
        message: "Stremio non ha restituito una chiave di accesso valida.",
        status: 401,
        kind: "credentials",
      });
    }
    return authKey;
  };

  /** Esegue una chiamata JSON verso YACA e normalizza `{ error: { code, message } }`. */
  const requestJson = async (
    pathname: string,
    init: RequestInit & { token?: string; timeoutMs?: number } = {},
  ): Promise<unknown> => {
    const { token, timeoutMs: reqTimeoutMs, headers, ...rest } = init;
    const mergedHeaders = new Headers(headers);
    if (token) mergedHeaders.set("Authorization", `Bearer ${token}`);
    if (rest.body !== undefined && !mergedHeaders.has("Content-Type")) {
      mergedHeaders.set("Content-Type", "application/json");
    }

    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${pathname}`,
      { ...rest, headers: mergedHeaders },
      reqTimeoutMs ?? timeoutMs,
      "YACA",
    );

    const payload = await safeReadJson(res);
    if (!res.ok) {
      const parsedErr = parseRemoteError(payload);
      const code = parsedErr.code ?? (res.status === 401 ? "non_autenticato" : "errore_yaca");
      if (res.status === 401) {
        throw new YacaApiError({
          code,
          message:
            parsedErr.message ??
            "Token YACA rifiutato o scaduto. Scollega e ricollega l'account.",
          status: 401,
          kind: "auth",
        });
      }
      if (res.status >= 500) {
        throw new YacaApiError({
          code: parsedErr.code ?? "motore_giu",
          message: parsedErr.message ?? "YACA ha risposto con un errore interno.",
          status: 503,
          kind: "unreachable",
          httpStatus: res.status,
        });
      }
      throw new YacaApiError({
        code,
        message: parsedErr.message ?? `Errore YACA (HTTP ${res.status}).`,
        status: res.status,
        kind: "http",
        ...(parsedErr.details ? { details: parsedErr.details } : {}),
      });
    }

    return payload;
  };

  /**
   * Chiama una rotta pubblica di YACA (es. `/:userHandle/meta/:type/:id.json` del protocollo
   * Stremio) senza header Bearer e su un URL completo (l'`hostUrl` dichiarato da YACA può
   * differire da `baseUrl`). Riusa timeout e normalizzazione degli errori di `requestJson`.
   */
  const fetchPublicJson = async (url: string): Promise<unknown> => {
    const { payload } = await executeReadWithRetry(async () => {
      const res = await fetchWithTimeout(
        fetchImpl,
        url,
        {
          method: "GET",
          headers: { accept: "application/json" },
        },
        readTimeoutMs,
        "YACA",
      );

      const body = await safeReadJson(res);
      if (!res.ok) {
        const parsedErr = parseRemoteError(body);
        if (res.status >= 500) {
          throw new YacaApiError({
            code: parsedErr.code ?? "motore_giu",
            message: parsedErr.message ?? "YACA ha risposto con un errore interno.",
            status: 503,
            kind: "unreachable",
            httpStatus: res.status,
          });
        }
        throw new YacaApiError({
          code: parsedErr.code ?? (res.status === 404 ? "non_trovato" : "errore_yaca"),
          message: parsedErr.message ?? `Errore YACA (HTTP ${res.status}).`,
          status: res.status,
          kind: "http",
        });
      }

      return body;
    });

    return payload;
  };

  /**
   * Scambia una `stremioAuthKey` con un token proprietario revocabile su YACA.
   * La risposta 401 qui indica che la chiave è già stata verificata da Stremio ma non
   * esiste ancora nessun account YACA associato.
   */
  const authenticateWithStremioKey = async (
    stremioAuthKey: string,
    label: string,
  ): Promise<YacaAuthResponse> => {
    let payload: unknown;
    try {
      payload = await requestJson("/api/agent/v1/auth", {
        method: "POST",
        body: JSON.stringify({ stremioAuthKey, label }),
      });
    } catch (err) {
      if (err instanceof YacaApiError && err.status === 401) {
        throw new YacaApiError({
          code: err.code || "account_yaca_mancante",
          message:
            "Nessun account YACA trovato per questo account Stremio. Crea prima l'account su YACA e riprova.",
          status: 401,
          kind: "no_account",
        });
      }
      if (err instanceof YacaApiError && err.status === 404) {
        throw new YacaApiError({
          code: "agent_api_spenta",
          message: "L'API agente di YACA non è attiva sul server.",
          status: 503,
          kind: "api_disabled",
        });
      }
      throw err;
    }

    const record = (payload ?? {}) as Record<string, unknown>;
    const token = typeof record.token === "string" ? record.token.trim() : "";
    const userId = typeof record.userId === "string" ? record.userId.trim() : "";
    if (!token) {
      throw new YacaApiError({
        code: "risposta_non_valida",
        message: "YACA non ha restituito un token valido.",
        status: 502,
        kind: "http",
      });
    }

    const activeProfileId =
      typeof record.activeProfileId === "string" && record.activeProfileId.trim()
        ? record.activeProfileId.trim()
        : null;
    const rawProfiles = Array.isArray(record.profiles) ? record.profiles : [];
    const profiles = rawProfiles
      .map((entry) => normalizeProfile(entry, activeProfileId))
      .filter((entry): entry is YacaProfile => entry !== null);

    return { token, userId, profiles, activeProfileId };
  };

  /** Legge i profili-persona dell'account YACA (`GET /api/profilo/profili`). */
  const listProfiles = async (token: string): Promise<YacaProfilesResult> => {
    const payload = await requestJson("/api/profilo/profili", {
      method: "GET",
      token,
    });
    const { profiles, activeProfileId } = normalizeProfileList(payload);
    return { profiles, activeProfileId };
  };

  /** Revoca il token Bearer corrente su YACA (`POST /api/agent/v1/auth/revoke`). */
  const revokeToken = async (token: string): Promise<void> => {
    await requestJson("/api/agent/v1/auth/revoke", {
      method: "POST",
      token,
    });
  };

  /** Variante interna senza semaforo/retry/cache: evita rientri nel semaforo da `vicini`/`spiega`/`cerca`. */
  const requestForInstanceRaw = async (
    instanceId: string,
    pathname: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<unknown> => {
    const read = readToken(instanceId);
    if (!read.ok) {
      throw new YacaApiError({
        code: read.code,
        message: read.message,
        status: read.reason === "missing" ? 409 : 500,
        kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
      });
    }
    return requestJson(pathname, { ...init, token: read.token });
  };

  /**
   * Wrapper unico per le chiamate verso YACA legate a un'istanza:
   * - Lettura GET: timeout 30 s, semaforo condiviso e retry breve su timeout/502/503/504;
   *   cache in memoria breve + single-flight per gli endpoint costosi autorizzati.
   * - `POST /api/configurazione/anteprima`: trattata come lettura (non invalida la cache).
   * - Scritture/compilazioni riuscite: invalidano esplicitamente tutta la cache letture
   *   dell'istanza così nessun dato resta stantio.
   */
  const requestForInstance = async (
    instanceId: string,
    pathname: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<unknown> => {
    const method = (init.method ?? "GET").toUpperCase();

    if (method === "GET") {
      // Verifica il segreto prima di toccare cache o single-flight così l'assenza del
      // token fallisce sempre subito e non condivide errori in cache.
      const read = readToken(instanceId);
      if (!read.ok) {
        throw new YacaApiError({
          code: read.code,
          message: read.message,
          status: read.reason === "missing" ? 409 : 500,
          kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
        });
      }
      const reqInit = {
        ...init,
        token: read.token,
        timeoutMs: init.timeoutMs ?? readTimeoutMs,
      };
      const load = async () => {
        const { payload } = await executeReadWithRetry(() =>
          requestJson(pathname, reqInit),
        );
        return payload;
      };
      if (isCacheableReadPath(pathname)) {
        return readCache.getOrLoad(
          instanceId,
          buildReadCacheKey(instanceId, pathname),
          load,
        );
      }
      return load();
    }

    const pathOnly = pathname.split("?", 1)[0];
    if (method === "POST" && pathOnly === "/api/configurazione/anteprima") {
      const read = readToken(instanceId);
      if (!read.ok) {
        throw new YacaApiError({
          code: read.code,
          message: read.message,
          status: read.reason === "missing" ? 409 : 500,
          kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
        });
      }
      const { payload } = await executeReadWithRetry(() =>
        requestJson(pathname, {
          ...init,
          token: read.token,
          timeoutMs: init.timeoutMs ?? readTimeoutMs,
        }),
      );
      return payload;
    }

    if (isWriteInvalidatingRequest(method, pathname)) {
      try {
        const result = await requestForInstanceRaw(instanceId, pathname, init);
        readCache.invalidateInstance(instanceId);
        responseCache.invalidate(instanceId);
        return result;
      } catch (err) {
        // Su 409 (es. `conflitto_versione`) lo stato remoto è già cambiato:
        // invalidiamo subito così il rileggi+ritenta non usa la voce stantia.
        if (err instanceof YacaApiError && err.status === 409) {
          readCache.invalidateInstance(instanceId);
          responseCache.invalidate(instanceId);
        }
        throw err;
      }
    }
    return requestForInstanceRaw(instanceId, pathname, init);
  };

  /**
   * Timeout effettivo per `POST /compile`: YACA consente fino a 20 s sul motore, quindi
   * quando il client usa il default alza la soglia a 25 s; se nei test è impostato un
   * timeout esplicito più stretto lo rispetta.
   */
  const compileTimeoutMs =
    options.timeoutMs !== undefined ? options.timeoutMs : DEFAULT_YACA_COMPILE_TIMEOUT_MS;

  /** Legge la cura corrente del profilo (`GET /api/agent/v1/cure`). */
  const getCureForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<unknown> =>
    responseCache.getOrLoad(instanceId, responseCacheKey("cure", profileId), () =>
      requestForInstance(
        instanceId,
        `/api/agent/v1/cure${profileQuerySuffix(profileId)}`,
        { method: "GET" },
      ),
    );

  /** Sostituisce la cura del profilo (`PUT /api/agent/v1/cure`) senza logica di merge. */
  const putCureForInstance = async (
    instanceId: string,
    body: Record<string, unknown>,
    profileId?: string,
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/agent/v1/cure${profileQuerySuffix(profileId)}`,
      { method: "PUT", body: JSON.stringify(body) },
    );

  /**
   * Interroga `POST /api/agent/v1/explain` con timeout da grafo (30 s di default)
   * e semaforo interno di concorrenza per non saturare il motore PPR.
   */
  const explainForInstance = async (
    instanceId: string,
    body: Record<string, unknown>,
  ): Promise<unknown> =>
    runGraphCall(() =>
      requestForInstanceRaw(instanceId, "/api/agent/v1/explain", {
        method: "POST",
        timeoutMs: graphTimeoutMs,
        body: JSON.stringify(body),
      }),
    );

  /**
   * Interroga `GET /api/agent/v1/neighbors` con timeout da grafo (30 s di default)
   * e semaforo interno di concorrenza così chiamate parallele non vanno in 503 timeout.
   */
  const neighborsForInstance = async (
    instanceId: string,
    queryString = "",
  ): Promise<unknown> =>
    runGraphCall(() =>
      requestForInstanceRaw(instanceId, `/api/agent/v1/neighbors${queryString}`, {
        method: "GET",
        timeoutMs: graphTimeoutMs,
      }),
    );

  /**
   * Interroga `GET /api/ricerca` con timeout 30 s, lo stesso semaforo di concorrenza di
   * `vicini`/`spiega` e retry breve su timeout/502/503/504. Lo slot del semaforo viene
   * rilasciato durante il backoff così le altre richieste in coda non restano bloccate.
   */
  const searchForInstance = async (
    instanceId: string,
    queryString = "",
  ): Promise<{ payload: unknown; tentativi: number }> =>
    executeReadWithRetry(
      () =>
        requestForInstanceRaw(instanceId, `/api/ricerca${queryString}`, {
          method: "GET",
          timeoutMs: searchTimeoutMs,
        }),
      searchRetryDelaysMs,
    );

  /** Avvia una compilazione sincrona (`POST /api/agent/v1/compile`). */
  const compileForInstance = async (
    instanceId: string,
    body?: Record<string, unknown>,
    profileId?: string,
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/agent/v1/compile${profileQuerySuffix(profileId)}`,
      {
        method: "POST",
        timeoutMs: compileTimeoutMs,
        ...(body && Object.keys(body).length > 0
          ? { body: JSON.stringify(body) }
          : {}),
      },
    );

  /** Legge i profili-persona dell'account YACA per una istanza (`GET /api/profilo/profili`). */
  const listProfilesForInstance = async (instanceId: string): Promise<YacaProfilesResult> =>
    responseCache.getOrLoad(
      instanceId,
      responseCacheKey("profiles"),
      async (): Promise<YacaProfilesResult> => {
        const payload = await requestForInstance(instanceId, "/api/profilo/profili", {
          method: "GET",
        });
        const { profiles, activeProfileId } = normalizeProfileList(payload);
        return { profiles, activeProfileId };
      },
    );

  /**
   * Attiva un profilo-persona su YACA (`POST /api/profilo/profili/:id/attiva`)
   * e restituisce l'elenco profili aggiornato (ticket 02).
   */
  const activateProfileForInstance = async (
    instanceId: string,
    profileId: string,
  ): Promise<YacaActivateProfileResult> => {
    const cleanId = profileId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/profili/${encodeURIComponent(cleanId)}/attiva`,
      { method: "POST" },
    );
    const { profiles, activeProfileId, record } = normalizeProfileList(payload);
    return {
      profiles,
      activeProfileId: activeProfileId ?? cleanId,
      configVersion: asNonEmptyString(record.configVersion),
      manifestChanged: Boolean(record.manifestChanged),
    };
  };

  /**
   * Crea un nuovo profilo-persona su YACA (`POST /api/profilo/profili`, ticket 12, film-v3/09).
   * Inoltra `tipo` solo se dichiarato (altrimenti YACA applica il proprio default `generale`).
   */
  const createProfileForInstance = async (
    instanceId: string,
    params: { nome: string; emoji?: string; tipo?: YacaProfileTipo },
  ): Promise<YacaProfileMutationResult> => {
    const nome = params.nome.trim();
    const emoji = params.emoji?.trim();
    const body: Record<string, unknown> = { nome };
    if (emoji) body.emoji = emoji.slice(0, YACA_PROFILE_EMOJI_MAX);
    if (params.tipo !== undefined) body.tipo = params.tipo;
    const payload = await requestForInstance(instanceId, "/api/profilo/profili", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const { profiles, activeProfileId, record } = normalizeProfileList(payload);
    return {
      profiles,
      activeProfileId,
      profilo: normalizeProfile(record.profilo, activeProfileId),
      configVersion: asNonEmptyString(record.configVersion),
      manifestChanged: Boolean(record.manifestChanged),
    };
  };

  /**
   * Cambia il tipo di un profilo-persona su YACA (`PATCH /api/profilo/profili/:id`, film-v3/09).
   * Va chiamato solo dietro conferma HITL (la cura resta invariata).
   */
  const changeProfileTypeForInstance = async (
    instanceId: string,
    profileId: string,
    params: { tipo: YacaProfileTipo },
  ): Promise<YacaProfileMutationResult> => {
    const cleanId = profileId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/profili/${encodeURIComponent(cleanId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ tipo: params.tipo }),
      },
    );
    const { profiles, activeProfileId, record } = normalizeProfileList(payload);
    return {
      profiles,
      activeProfileId,
      profilo: normalizeProfile(record.profilo, activeProfileId),
      configVersion: asNonEmptyString(record.configVersion),
      manifestChanged: Boolean(record.manifestChanged),
    };
  };

  /**
   * Aggiorna nome e/o icona (`emoji`) di un profilo-persona su YACA (`PATCH /api/profilo/profili/:id`).
   * Invia solo i campi presenti (`nome` e/o `emoji`): il tipo ha una porta dedicata dietro card di conferma.
   */
  const renameProfileForInstance = async (
    instanceId: string,
    profileId: string,
    params: { nome?: string; emoji?: string },
  ): Promise<YacaProfileMutationResult> => {
    const cleanId = profileId.trim();
    const body: Record<string, string> = {};
    if (params.nome !== undefined) {
      const nome = params.nome.trim();
      if (nome) body.nome = nome;
    }
    if (params.emoji !== undefined) {
      const emoji = params.emoji.trim().slice(0, YACA_PROFILE_EMOJI_MAX);
      if (emoji) body.emoji = emoji;
    }
    if (Object.keys(body).length === 0) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message: "Indica almeno un campo fra `nome` ed `emoji`.",
        status: 400,
        kind: "http",
      });
    }
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/profili/${encodeURIComponent(cleanId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
    const { profiles, activeProfileId, record } = normalizeProfileList(payload);
    return {
      profiles,
      activeProfileId,
      profilo: normalizeProfile(record.profilo, activeProfileId),
      configVersion: asNonEmptyString(record.configVersion),
      manifestChanged: Boolean(record.manifestChanged),
    };
  };

  /**
   * Elimina un profilo-persona su YACA (`DELETE /api/profilo/profili/:id`, ticket 12).
   * Va chiamata solo dietro conferma esplicita (dialogo pannello o card HITL).
   */
  const deleteProfileForInstance = async (
    instanceId: string,
    profileId: string,
  ): Promise<YacaDeleteProfileResult> => {
    const cleanId = profileId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/profili/${encodeURIComponent(cleanId)}`,
      { method: "DELETE" },
    );
    const { profiles, activeProfileId, record } = normalizeProfileList(payload);
    return {
      profiles,
      activeProfileId,
      profiloEliminato: asNonEmptyString(record.profiloEliminato) ?? cleanId,
      configVersion: asNonEmptyString(record.configVersion),
      manifestChanged: Boolean(record.manifestChanged),
    };
  };

  /** Legge lo stato compatto del profilo (`GET /api/agent/v1/state`). */
  const loadStateForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaStateResult> => {
    const payload = await requestForInstance(
      instanceId,
      `/api/agent/v1/state${profileQuerySuffix(profileId)}`,
      { method: "GET" },
    );
    const rec = asRecord(payload);
    const profiloRec = rec.profilo && typeof rec.profilo === "object" ? asRecord(rec.profilo) : null;
    const semiRec = asRecord(rec.semi);
    const curaRec = asRecord(rec.cura);
    const compRec =
      rec.compilata && typeof rec.compilata === "object" ? asRecord(rec.compilata) : null;
    const rawRighe = Array.isArray(rec.righe) ? rec.righe : [];
    const righe: YacaStateRowSummary[] = rawRighe.map((item, idx) => {
      const r = asRecord(item);
      return {
        rowId: asNonEmptyString(r.rowId) ?? `row-${idx}`,
        nome: asNonEmptyString(r.nome) ?? "",
        ordine: asFiniteNumber(r.ordine, idx + 1),
        origine: r.origine === "agente" ? "agente" : "motore",
        semi: asFiniteNumber(r.semi, 0),
        stato: r.stato === "spenta" ? "spenta" : "accesa",
      };
    });

    const compErrore =
      compRec?.errore && typeof compRec.errore === "object" ? asRecord(compRec.errore) : null;

    return {
      versioni: normalizeVersioni(rec.versioni),
      profilo: profiloRec
        ? {
            id: asNonEmptyString(profiloRec.id) ?? "",
            nome: asNonEmptyString(profiloRec.nome) ?? "",
            tipo: normalizeTipo(profiloRec.tipo),
            attivo: Boolean(profiloRec.attivo),
          }
        : null,
      semi: {
        totale: asFiniteNumber(semiRec.totale, 0),
        loved: asFiniteNumber(semiRec.loved, 0),
        liked: asFiniteNumber(semiRec.liked, 0),
        watched: asFiniteNumber(semiRec.watched, 0),
        libreria: asFiniteNumber(semiRec.libreria, 0),
      },
      ...(Array.isArray(rec.ignorati)
        ? { ignorati: normalizeYacaIgnorati(rec.ignorati) }
        : {}),
      ...(Array.isArray(rec.risoluzioniSospette)
        ? { risoluzioniSospette: normalizeYacaRisoluzioniSospette(rec.risoluzioniSospette) }
        : {}),
      righe,
      cura: {
        versione: asFiniteNumber(curaRec.versione, 0),
        operazioni: asFiniteNumber(curaRec.operazioni, 0),
        aggiornataIl: asNonEmptyString(curaRec.aggiornataIl),
      },
      compilata: compRec
        ? {
            il: asNonEmptyString(compRec.il),
            durataMs:
              typeof compRec.durataMs === "number" && Number.isFinite(compRec.durataMs)
                ? compRec.durataMs
                : null,
            esito: compRec.esito === "errore" ? "errore" : "ok",
            ...(compErrore
              ? {
                  errore: {
                    ...(asNonEmptyString(compErrore.code)
                      ? { code: asNonEmptyString(compErrore.code)! }
                      : {}),
                    ...(asNonEmptyString(compErrore.message)
                      ? { message: asNonEmptyString(compErrore.message)! }
                      : {}),
                  },
                }
              : {}),
          }
        : null,
      segnaliDopo: asFiniteNumber(rec.segnaliDopo, 0),
    };
  };

  const getStateForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaStateResult> =>
    responseCache.getOrLoad(instanceId, responseCacheKey("state", profileId), () =>
      loadStateForInstance(instanceId, profileId),
    );

  /**
   * Chiede a YACA l'anteprima (fino a 20 card + diagnosi) con un token già letto.
   * Riusata sia dall'idratazione di `GET /rows` sia dalla rotta `POST /api/film/anteprima`.
   */
  const getPreviewWithToken = async (
    token: string,
    params: { id?: string; rowId?: string; type: "movie" | "series"; profileId?: string },
  ): Promise<YacaPreviewResult> => {
    const bodyPayload: Record<string, unknown> = {
      type: params.type,
    };
    if (params.id) bodyPayload.id = params.id;
    if (params.rowId) bodyPayload.rowId = params.rowId;
    const trimmedProfile = params.profileId?.trim();
    if (trimmedProfile) bodyPayload.profileId = trimmedProfile;

    const { payload: previewPayload } = await executeReadWithRetryOn(
      runPreviewCall,
      () =>
        requestJson("/api/configurazione/anteprima", {
          method: "POST",
          token,
          timeoutMs: readTimeoutMs,
          body: JSON.stringify(bodyPayload),
        }),
    );
    return normalizePreviewPayload(previewPayload, {
      catalogId: params.id ?? params.rowId ?? "",
      fallbackType: params.type,
      baseUrl,
    });
  };

  /**
   * Avvia il fetch di un'anteprima tracciandolo come single-flight. Se nel frattempo
   * l'istanza viene invalidata, l'esito in volo non ripopola la cache.
   */
  const startPreviewFetch = (
    instanceId: string,
    key: string,
    token: string,
    params: { id?: string; rowId?: string; type: "movie" | "series"; profileId?: string },
  ): Promise<YacaPreviewResult> => {
    const existing = previewInFlight.get(key);
    if (existing) return existing.promise;

    const startGen = currentPreviewGen(instanceId);
    const promise = getPreviewWithToken(token, params).then(
      (result) => {
        if (previewInFlight.get(key) === entry) previewInFlight.delete(key);
        if (currentPreviewGen(instanceId) === startGen) {
          writePreviewCache(instanceId, key, result);
        }
        return result;
      },
      (err) => {
        if (previewInFlight.get(key) === entry) previewInFlight.delete(key);
        throw err;
      },
    );
    const entry: PreviewInFlightEntry = { instanceId, promise };
    previewInFlight.set(key, entry);
    return promise;
  };

  /**
   * Restituisce l'anteprima con strategia stale-while-revalidate:
   * - Voce valida: restituita subito senza chiamare YACA.
   * - Voce scaduta: restituita subito e rinnovata in background (single-flight).
   * - Assente: fetch sincrono condiviso tra eventuali chiamanti concorrenti.
   */
  const getPreviewCached = async (
    instanceId: string,
    token: string,
    params: { id?: string; rowId?: string; type: "movie" | "series"; profileId?: string },
  ): Promise<YacaPreviewResult> => {
    if (previewCacheTtlMs <= 0) {
      return getPreviewWithToken(token, params);
    }
    const key = buildPreviewCacheKey(instanceId, params);
    const cached = previewCache.get(key);
    if (cached) {
      // Aggiorna la posizione LRU in fondo alla Map.
      previewCache.delete(key);
      previewCache.set(key, cached);
      if (cached.expiresAt <= nowFn()) {
        // SWR: rinnova in background senza bloccare il chiamante.
        if (!previewInFlight.has(key)) {
          startPreviewFetch(instanceId, key, token, params).catch(() => {
            // Un refresh fallito non deve generare unhandled rejection né cancellare lo stale.
          });
        }
      }
      return clonePreview(cached.value);
    }

    const result = await startPreviewFetch(instanceId, key, token, params);
    return clonePreview(result);
  };

  /** Anteprima catalogo per una istanza (`POST /api/configurazione/anteprima`). */
  const getPreviewForInstance = async (
    instanceId: string,
    params: { id: string; rowId?: string; type: "movie" | "series"; profileId?: string },
  ): Promise<YacaPreviewResult> => {
    const read = readToken(instanceId);
    if (!read.ok) {
      throw new YacaApiError({
        code: read.code,
        message: read.message,
        status: read.reason === "missing" ? 409 : 500,
        kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
      });
    }
    return getPreviewWithToken(read.token, params);
  };

  /**
   * Legge i cataloghi di Esplora del profilo (`GET /api/profilo/cataloghi`).
   * Mantiene l'omissione dei gruppi vuoti come YACA senza filtrare lato client.
   * Riconcilia `attivo` e `ordine` tra gruppi e campi autorevoli `attivi`/`cataloghi`
   * (se presenti) così una voce non può risultare attiva in un gruppo e spenta in un altro.
   */
  const loadExploreForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaExploreResult> => {
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/cataloghi${profileQuerySuffix(profileId)}`,
      { method: "GET" },
    );
    const rec = asRecord(payload);
    const rawGruppi = asRecord(rec.gruppi);
    const gruppi: Partial<Record<YacaExploreGroupKey, YacaExploreEntry[]>> = {};
    for (const key of YACA_EXPLORE_GROUP_ORDER) {
      const rawList = rawGruppi[key];
      if (!Array.isArray(rawList) || rawList.length === 0) continue;
      const entries = rawList
        .map((item) => normalizeExploreEntry(item, DEFAULT_FONTE_BY_GROUP[key]))
        .filter((entry): entry is YacaExploreEntry => entry !== null);
      if (entries.length > 0) gruppi[key] = entries;
    }

    const attivi = Array.isArray(rec.attivi)
      ? [
          ...new Set(
            rec.attivi
              .filter((entry): entry is string => typeof entry === "string")
              .map((entry) => entry.trim())
              .filter(Boolean),
          ),
        ]
      : undefined;
    const fissi: YacaExploreFixedCatalog[] | undefined = Array.isArray(rec.fissi)
      ? rec.fissi
          .map((item): YacaExploreFixedCatalog | null => {
            const f = asRecord(item);
            const id = asNonEmptyString(f.id);
            if (!id) return null;
            return {
              id,
              type: normalizeMedium(f.type),
              nome: asNonEmptyString(f.nome) ?? asNonEmptyString(f.name) ?? id,
            };
          })
          .filter((item): item is YacaExploreFixedCatalog => item !== null)
      : undefined;
    const orfani: YacaExploreOrphanCatalog[] | undefined = Array.isArray(rec.orfani)
      ? rec.orfani
          .map((item): YacaExploreOrphanCatalog | null => {
            const o = asRecord(item);
            const id = asNonEmptyString(o.id);
            if (!id) return null;
            return {
              id,
              motivo: asNonEmptyString(o.motivo) ?? "non-risolto",
            };
          })
          .filter((item): item is YacaExploreOrphanCatalog => item !== null)
      : undefined;
    const cataloghi = normalizeCataloghiList(rec.cataloghi);

    if (attivi !== undefined || cataloghi !== undefined) {
      const ordineMap = new Map<string, number>();
      if (cataloghi) {
        for (const item of cataloghi) ordineMap.set(item.id, item.ordine);
      } else if (attivi) {
        attivi.forEach((id, idx) => ordineMap.set(id, idx));
      }
      const attiviSet = attivi !== undefined ? new Set(attivi) : new Set(ordineMap.keys());
      for (const key of YACA_EXPLORE_GROUP_ORDER) {
        const list = gruppi[key];
        if (!list) continue;
        gruppi[key] = list.map((entry) => {
          const isAttivo = attiviSet.has(entry.id);
          return {
            ...entry,
            attivo: isAttivo,
            ordine: isAttivo ? (ordineMap.get(entry.id) ?? entry.ordine) : null,
          };
        });
      }
    } else {
      // Senza elenco autorevole top-level, uniforma eventuali duplicati presenti in più gruppi.
      const stateById = new Map<string, { attivo: boolean; ordine: number | null }>();
      for (const key of YACA_EXPLORE_GROUP_ORDER) {
        for (const entry of gruppi[key] ?? []) {
          const prev = stateById.get(entry.id);
          if (!prev) {
            stateById.set(entry.id, { attivo: entry.attivo, ordine: entry.ordine });
          } else {
            const attivo = prev.attivo || entry.attivo;
            const ordine = prev.ordine ?? entry.ordine;
            stateById.set(entry.id, { attivo, ordine: attivo ? ordine : null });
          }
        }
      }
      for (const key of YACA_EXPLORE_GROUP_ORDER) {
        const list = gruppi[key];
        if (!list) continue;
        gruppi[key] = list.map((entry) => {
          const resolved = stateById.get(entry.id);
          if (!resolved) return entry;
          return { ...entry, attivo: resolved.attivo, ordine: resolved.ordine };
        });
      }
    }

    if (gruppi.tutti && gruppi.tutti.length > 0) {
      const presetCategories = await getPresetCategoryMapForInstance(instanceId);
      if (presetCategories.size > 0) {
        gruppi.tutti = gruppi.tutti.map((entry) => {
          if (entry.categoria) return entry;
          const categoria = lookupPresetCategory(presetCategories, entry.id);
          return categoria ? { ...entry, categoria } : entry;
        });
      }
    }

    return {
      profiloId: asNonEmptyString(rec.profiloId) ?? profileId?.trim() ?? "",
      tipo: normalizeTipo(rec.tipo),
      gruppi,
      configVersion: asNonEmptyString(rec.configVersion),
      ...(attivi !== undefined ? { attivi } : {}),
      ...(fissi !== undefined ? { fissi } : {}),
      ...(orfani !== undefined ? { orfani } : {}),
      ...(cataloghi !== undefined ? { cataloghi } : {}),
    };
  };

  const getExploreForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaExploreResult> =>
    responseCache.getOrLoad(instanceId, responseCacheKey("explore", profileId), () =>
      loadExploreForInstance(instanceId, profileId),
    );

  /**
   * Attiva o disattiva un catalogo del profilo (`POST /api/profilo/cataloghi/attiva`).
   * YACA legge `id`, `attivo` e l'eventuale `profileId` dal body JSON.
   */
  const toggleExploreCatalogForInstance = async (
    instanceId: string,
    params: { id: string; attivo: boolean; profileId?: string },
  ): Promise<YacaExploreToggleResult> => {
    const body: Record<string, unknown> = {
      id: params.id,
      attivo: params.attivo,
    };
    const trimmedProfile = params.profileId?.trim();
    if (trimmedProfile) body.profileId = trimmedProfile;

    const payload = await requestForInstance(
      instanceId,
      "/api/profilo/cataloghi/attiva",
      { method: "POST", body: JSON.stringify(body) },
    );
    const rec = asRecord(payload);
    const cataloghi = normalizeCataloghiList(rec.cataloghi);
    return {
      profiloId: asNonEmptyString(rec.profiloId) ?? trimmedProfile ?? "",
      tipo: normalizeTipo(rec.tipo),
      id: asNonEmptyString(rec.id) ?? params.id,
      attivo: typeof rec.attivo === "boolean" ? rec.attivo : params.attivo,
      attivi: Array.isArray(rec.attivi)
        ? rec.attivi.filter((entry): entry is string => typeof entry === "string")
        : [],
      ...(cataloghi ? { cataloghi } : {}),
      configVersion: asNonEmptyString(rec.configVersion),
      manifestChanged: Boolean(rec.manifestChanged),
    };
  };

  /**
   * Riordina i cataloghi attivi del profilo (`POST /api/profilo/cataloghi/ordine`).
   * YACA richiede la permutazione esatta `ids` degli attivi e legge `profileId` dal body.
   */
  const reorderExploreCatalogsForInstance = async (
    instanceId: string,
    params: { ids: string[]; profileId?: string },
  ): Promise<YacaExploreOrderResult> => {
    const body: Record<string, unknown> = { ids: params.ids };
    const trimmedProfile = params.profileId?.trim();
    if (trimmedProfile) body.profileId = trimmedProfile;

    const payload = await requestForInstance(
      instanceId,
      "/api/profilo/cataloghi/ordine",
      { method: "POST", body: JSON.stringify(body) },
    );
    const rec = asRecord(payload);
    const cataloghi = normalizeCataloghiList(rec.cataloghi);
    return {
      profiloId: asNonEmptyString(rec.profiloId) ?? trimmedProfile ?? "",
      tipo: normalizeTipo(rec.tipo),
      attivi: Array.isArray(rec.attivi)
        ? rec.attivi.filter((entry): entry is string => typeof entry === "string")
        : [],
      ...(cataloghi ? { cataloghi } : {}),
      configVersion: asNonEmptyString(rec.configVersion),
      manifestChanged: Boolean(rec.manifestChanged),
    };
  };

  /**
   * Legge le righe correnti (`GET /api/agent/v1/rows`) e le idrata con
   * poster/titoli/anno via `POST /api/configurazione/anteprima`.
   *
   * - Rispetta `ordine` e limita a `FILM_MAX_ROWS` (24) per proteggere la latenza.
   * - Chiama le anteprime con concorrenza limitata (`previewConcurrency`, default 8)
   *   e cache SWR per riga (`previewCacheTtlMs`, default 60 s).
   * - Se una riga non ha `catalog_id`, espone i soli `titoli` senza poster e lo dichiara.
   * - Se una singola anteprima fallisce, le altre righe restano intatte (`card: []` + `cardErrore`).
   */
  const loadRowsForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaRowsResult> => {
    const read = readToken(instanceId);
    if (!read.ok) {
      throw new YacaApiError({
        code: read.code,
        message: read.message,
        status: read.reason === "missing" ? 409 : 500,
        kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
      });
    }

    const payload = await requestForInstance(
      instanceId,
      `/api/agent/v1/rows${profileQuerySuffix(profileId)}`,
      { method: "GET" },
    );
    const rec = asRecord(payload);
    const versioni = normalizeVersioni(rec.versioni);
    const rawList = Array.isArray(rec.righe) ? rec.righe : [];
    const sorted = rawList
      .map((item, idx) => ({ raw: asRecord(item), idx }))
      .sort((a, b) => {
        const ordA = asFiniteNumber(a.raw.ordine, a.idx + 1);
        const ordB = asFiniteNumber(b.raw.ordine, b.idx + 1);
        if (ordA !== ordB) return ordA - ordB;
        return a.idx - b.idx;
      });
    const capped = sorted.slice(0, FILM_MAX_ROWS);

    const righe = await mapWithConcurrency(
      capped,
      previewConcurrency,
      async ({ raw, idx }): Promise<YacaHydratedRow> => {
        const rowId = asNonEmptyString(raw.rowId) ?? `row-${idx}`;
        const catalogId = asNonEmptyString(raw.catalog_id);
        const nome = asNonEmptyString(raw.nome) ?? rowId;
        const ordine = asFiniteNumber(raw.ordine, idx + 1);
        const origine = raw.origine === "agente" ? "agente" : "motore";
        const stato = raw.stato === "spenta" ? "spenta" : "accesa";
        const medium = normalizeMedium(raw.medium);
        const semi = Array.isArray(raw.semi)
          ? raw.semi.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
          : [];
        // `semiChiavi` (autoritativa quando c'è) viaggia con la riga fino al DTO: senza,
        // il pannello e i tool non sanno distinguere movie:1420 da tv:1420.
        const semiChiavi = normalizzaSemiChiavi({ ...raw, semi });
        const anteprimabile =
          typeof raw.anteprimabile === "boolean" ? raw.anteprimabile : undefined;
        const nascosta =
          typeof raw.nascosta === "boolean" ? raw.nascosta : undefined;
        const rawTitoli = Array.isArray(raw.titoli) ? raw.titoli : [];

        const buildTitleCards = (): YacaPreviewCard[] =>
          rawTitoli.map((item, tIdx) => {
            const t = asRecord(item);
            const tmdbId =
              typeof t.tmdbId === "number" && Number.isFinite(t.tmdbId) ? t.tmdbId : undefined;
            const tMedium = normalizeMedium(t.medium ?? medium);
            const id =
              asNonEmptyString(t.key) ??
              (tmdbId !== undefined ? `${tMedium}:${tmdbId}` : `${rowId}-${tIdx}`);
            return {
              id,
              titolo: asNonEmptyString(t.titolo),
              anno: "",
              poster: null,
              type: tMedium,
              ...(tmdbId !== undefined ? { tmdbId } : {}),
            };
          });

        // YACA v5 espone l'anteprima vera delle righe spente con titoli salvati
        // (`anteprimabile: true` -> 200 { spenta: true, cards con anime }).
        // Se `anteprimabile: false` (o assente senza titoli), evitiamo 409 inutili e
        // usiamo subito i titoli salvati; su 409 `riga_spenta`/errore degradazione pulita.
        if (stato === "spenta") {
          const fallbackSpenta = (): YacaHydratedRow => {
            const card = buildTitleCards();
            return {
              rowId,
              catalog_id: catalogId,
              nome,
              ordine,
              origine,
              stato,
              medium,
              semi,
              semiChiavi,
              ...(anteprimabile !== undefined ? { anteprimabile } : {}),
              ...(nascosta !== undefined ? { nascosta } : {}),
              card,
              cardSorgente: card.length > 0 ? "titoli" : "vuota",
              cardNota:
                card.length > 0
                  ? "Riga spenta: titoli senza poster"
                  : "Riga spenta: anteprima non disponibile",
            };
          };

          const shouldTryPreview =
            anteprimabile === true ||
            (anteprimabile === undefined && rawTitoli.length > 0);
          if (!shouldTryPreview) {
            return fallbackSpenta();
          }

          try {
            const preview = await getPreviewCached(instanceId, read.token, {
              ...(catalogId ? { id: catalogId } : { rowId }),
              type: medium,
              profileId,
            });
            if (preview.cards.length === 0) {
              return fallbackSpenta();
            }
            return {
              rowId,
              catalog_id: catalogId,
              nome,
              ordine,
              origine,
              stato,
              medium,
              semi,
              semiChiavi,
              ...(anteprimabile !== undefined ? { anteprimabile } : {}),
              ...(nascosta !== undefined ? { nascosta } : {}),
              card: preview.cards,
              cardSorgente: "anteprima",
              cardNota: preview.spenta
                ? "Riga spenta: anteprima da titoli salvati."
                : "Riga spenta: anteprima fornita da YACA.",
            };
          } catch {
            return fallbackSpenta();
          }
        }

        if (!catalogId) {
          const card = buildTitleCards();
          return {
            rowId,
            catalog_id: null,
            nome,
            ordine,
            origine,
            stato,
            medium,
            semi,
            semiChiavi,
            ...(anteprimabile !== undefined ? { anteprimabile } : {}),
            ...(nascosta !== undefined ? { nascosta } : {}),
            card,
            cardSorgente: card.length > 0 ? "titoli" : "vuota",
            cardNota:
              "Riga senza catalog_id: mostrati i titoli salvati senza poster.",
          };
        }

        try {
          const preview = await getPreviewCached(instanceId, read.token, {
            id: catalogId,
            type: medium,
            profileId,
          });
          return {
            rowId,
            catalog_id: catalogId,
            nome,
            ordine,
            origine,
            stato,
            medium,
            semi,
            semiChiavi,
            ...(anteprimabile !== undefined ? { anteprimabile } : {}),
            ...(nascosta !== undefined ? { nascosta } : {}),
            card: preview.cards,
            cardSorgente: "anteprima",
            ...(preview.spenta
              ? { cardNota: "Riga spenta: anteprima da titoli salvati." }
              : {}),
          };
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "Impossibile caricare l'anteprima della riga.";
          return {
            rowId,
            catalog_id: catalogId,
            nome,
            ordine,
            origine,
            stato,
            medium,
            semi,
            semiChiavi,
            ...(anteprimabile !== undefined ? { anteprimabile } : {}),
            ...(nascosta !== undefined ? { nascosta } : {}),
            card: [],
            cardSorgente: "vuota",
            cardErrore: message,
          };
        }
      },
    );

    return {
      versioni,
      righe,
      totaleRighe: rawList.length,
      troncato: rawList.length > FILM_MAX_ROWS,
    };
  };

  const getRowsForInstance = async (
    instanceId: string,
    profileId?: string,
  ): Promise<YacaRowsResult> =>
    responseCache.getOrLoad(instanceId, responseCacheKey("rows", profileId), () =>
      loadRowsForInstance(instanceId, profileId),
    );

  /**
   * Compone l'URL del manifest Stremio dai campi reali esposti da `GET /api/profilo`
   * (`userId` / `addonUuid`, `configVersion`, e `hostUrl` se presente; altrimenti `baseUrl`).
   * Non inventa mai un URL se manca un pezzo obbligatorio.
   */
  const getInstallInfoForInstance = async (
    instanceId: string,
  ): Promise<YacaInstallResult> => {
    const payload = await requestForInstance(instanceId, "/api/profilo", {
      method: "GET",
    });
    const rec = asRecord(payload);
    const userId = asNonEmptyString(rec.userId);
    const addonUuid = asNonEmptyString(rec.addonUuid);
    const userHandle = userId ?? addonUuid;
    const configVersion = asNonEmptyString(rec.configVersion);
    const activeProfileId = asNonEmptyString(rec.activeProfileId);
    const remoteHost = asNonEmptyString(rec.hostUrl);
    const hostUrl = (remoteHost ?? baseUrl).replace(/\/+$/, "");
    const hostUrlSource: "yaca" | "configured" = remoteHost ? "yaca" : "configured";

    const missing: Array<"userId" | "configVersion"> = [];
    if (!userHandle) missing.push("userId");
    if (!configVersion) missing.push("configVersion");

    if (missing.length > 0 || !userHandle || !configVersion) {
      return {
        ready: false,
        manifestUrl: null,
        userId,
        addonUuid,
        configVersion,
        activeProfileId,
        hostUrl,
        hostUrlSource,
        missing,
        message: `Impossibile comporre l'URL del manifest Stremio: dati mancanti da YACA (${missing.join(", ")}).`,
      };
    }

    const manifestUrl = `${hostUrl}/${encodeURIComponent(userHandle)}/${encodeURIComponent(configVersion)}/manifest.json`;
    return {
      ready: true,
      manifestUrl,
      userId,
      addonUuid,
      configVersion,
      activeProfileId,
      hostUrl,
      hostUrlSource,
      missing: [],
    };
  };

  /** Marca una chiave canonica come ignorata per il profilo (`POST /api/agent/v1/signals/ignora`). */
  const ignoraSemeForInstance = async (
    instanceId: string,
    params: { chiave: string; motivo?: string; profileId?: string },
  ): Promise<unknown> => {
    const body: Record<string, unknown> = { chiave: params.chiave };
    if (params.motivo) body.motivo = params.motivo;
    if (params.profileId) body.profileId = params.profileId;
    return requestForInstance(instanceId, "/api/agent/v1/signals/ignora", {
      method: "POST",
      body: JSON.stringify(body),
    });
  };

  /** Rimuove l'esclusione di un seme ignorato (`DELETE /api/agent/v1/signals/ignora?chiave=...`). */
  const togliIgnoraSemeForInstance = async (
    instanceId: string,
    params: { chiave: string; profileId?: string },
  ): Promise<unknown> => {
    const search = new URLSearchParams({ chiave: params.chiave });
    if (params.profileId) search.set("profileId", params.profileId);
    return requestForInstance(
      instanceId,
      `/api/agent/v1/signals/ignora?${search.toString()}`,
      { method: "DELETE" },
    );
  };

  /**
   * Applica un override di medium per un seme (`POST /api/agent/v1/signals/override`).
   * Supporta entrambe le forme del contratto YACA: `{ da, a }` oppure `{ chiave, medium }`.
   */
  const overrideMediumSemeForInstance = async (
    instanceId: string,
    body: Record<string, unknown>,
  ): Promise<unknown> =>
    requestForInstance(instanceId, "/api/agent/v1/signals/override", {
      method: "POST",
      body: JSON.stringify(body),
    });

  /**
   * Applica un override per un item di libreria (`POST /api/profilo/libreria/:itemId/override`,
   * YACA v5 §4.16) senza mutare il documento raw di Stremio.
   */
  const overrideLibraryItemForInstance = async (
    instanceId: string,
    itemId: string,
    body: Record<string, unknown>,
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/profilo/libreria/${encodeURIComponent(itemId)}/override`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );

  /**
   * Rimuove un item di libreria per id raw o chiave canonica (`DELETE /api/profilo/libreria/:itemId`,
   * YACA v5 §4.16). Soft-delete + `ignoraSeme` lato YACA.
   */
  const removeLibraryItemForInstance = async (
    instanceId: string,
    itemId: string,
    profileId?: string,
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/profilo/libreria/${encodeURIComponent(itemId)}${profileQuerySuffix(profileId)}`,
      { method: "DELETE" },
    );

  // ---- Libreria Stremio via Datastore (YACA v6 §4.17 §2) ----

  /**
   * Legge la libreria Stremio alla fonte (`GET /api/agent/v1/stremio/libreria`).
   * Supporta `soloSospetti`, paginazione (`limit`/`offset`) e `profileId`.
   */
  const getStremioLibraryForInstance = async (
    instanceId: string,
    params: {
      soloSospetti?: boolean;
      limit?: number;
      offset?: number;
      profileId?: string;
    } = {},
  ): Promise<unknown> => {
    const search = new URLSearchParams();
    if (params.soloSospetti === true) search.set("soloSospetti", "1");
    if (params.limit !== undefined) search.set("limit", String(params.limit));
    if (params.offset !== undefined) search.set("offset", String(params.offset));
    if (params.profileId) search.set("profileId", params.profileId);
    const qs = search.toString();
    return requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/libreria${qs ? `?${qs}` : ""}`,
      { method: "GET" },
    );
  };

  /** Legge la diagnostica aggregata della libreria Stremio (`GET /api/agent/v1/stremio/libreria/diagnostica`). */
  const getStremioLibraryDiagnosticsForInstance = async (
    instanceId: string,
  ): Promise<unknown> =>
    requestForInstance(instanceId, "/api/agent/v1/stremio/libreria/diagnostica", {
      method: "GET",
    });

  /** Legge `datastoreMeta` e `ultimoSync` della libreria Stremio (`GET /api/agent/v1/stremio/libreria/meta`). */
  const getStremioLibraryMetaForInstance = async (
    instanceId: string,
  ): Promise<unknown> =>
    requestForInstance(instanceId, "/api/agent/v1/stremio/libreria/meta", {
      method: "GET",
    });

  /**
   * Corregge un item della libreria Stremio (`POST /api/agent/v1/stremio/libreria/:chiave/correggi`).
   * Scrive tramite `DatastorePut` e crea tombstone del vecchio `_id` se l'id cambia.
   */
  const correctStremioLibraryItemForInstance = async (
    instanceId: string,
    chiave: string,
    body: {
      medium?: string;
      tmdbId?: number;
      profileId?: string;
      motivo?: string;
    },
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/libreria/${encodeURIComponent(chiave)}/correggi`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );

  /**
   * Rimuove (tombstone `removed: true`) un item dalla libreria Stremio
   * (`DELETE /api/agent/v1/stremio/libreria/:chiave`). Con `dryRun: true` restituisce
   * solo l'anteprima senza scritture.
   */
  const removeStremioLibraryItemForInstance = async (
    instanceId: string,
    chiave: string,
    body: { dryRun?: boolean; profileId?: string } = {},
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/libreria/${encodeURIComponent(chiave)}`,
      {
        method: "DELETE",
        body: JSON.stringify(body),
      },
    );

  /**
   * Ripara date mancanti/corrotte, tombstone senza date e campi `state`/`duration`
   * incoerenti (`POST /api/agent/v1/stremio/libreria/ripara`).
   */
  const repairStremioLibraryForInstance = async (
    instanceId: string,
    body: { dryRun?: boolean } = {},
  ): Promise<unknown> =>
    requestForInstance(instanceId, "/api/agent/v1/stremio/libreria/ripara", {
      method: "POST",
      body: JSON.stringify(body),
    });

  /** Crea uno snapshot manuale della libreria Stremio (`POST /api/agent/v1/stremio/libreria/snapshot`). */
  const createStremioLibrarySnapshotForInstance = async (
    instanceId: string,
    body: { causa?: string } = {},
  ): Promise<unknown> =>
    requestForInstance(instanceId, "/api/agent/v1/stremio/libreria/snapshot", {
      method: "POST",
      body: JSON.stringify(body),
    });

  /** Elenca gli snapshot sanificati della libreria Stremio (`GET /api/agent/v1/stremio/libreria/snapshot`). */
  const listStremioLibrarySnapshotsForInstance = async (
    instanceId: string,
    limit?: number,
  ): Promise<unknown> => {
    const qs =
      typeof limit === "number" && Number.isInteger(limit) && limit > 0
        ? `?limit=${limit}`
        : "";
    return requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/libreria/snapshot${qs}`,
      { method: "GET" },
    );
  };

  /** Ripristina uno snapshot della libreria Stremio (`POST /api/agent/v1/stremio/libreria/snapshot/:id/ripristina`). */
  const restoreStremioLibrarySnapshotForInstance = async (
    instanceId: string,
    snapshotId: string,
  ): Promise<unknown> =>
    requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/libreria/snapshot/${encodeURIComponent(snapshotId)}/ripristina`,
      { method: "POST" },
    );

  /**
   * Legge in blocco i metadati Tier 1 dei semi da `POST /api/agent/v1/semi/dettagli`
   * (YACA v4 §4.5b), spezzando le chiavi canoniche in chunk da ≤100 elementi.
   */
  const getSeedDetailsBatchForInstance = async (
    instanceId: string,
    chiavi: readonly string[],
  ): Promise<YacaSeedDetailItem[]> => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const rawKey of chiavi) {
      const parsed = parseChiaveSeme(rawKey);
      if (!parsed) continue;
      const canonical = chiaveSeme(parsed.medium, parsed.tmdbId);
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      unique.push(canonical);
    }
    if (unique.length === 0) return [];

    const items: YacaSeedDetailItem[] = [];
    for (let offset = 0; offset < unique.length; offset += YACA_SEED_DETAILS_BATCH_MAX) {
      const chunk = unique.slice(offset, offset + YACA_SEED_DETAILS_BATCH_MAX);
      const payload = await requestForInstance(
        instanceId,
        "/api/agent/v1/semi/dettagli",
        {
          method: "POST",
          body: JSON.stringify({ chiavi: chunk }),
        },
      );
      const rawDettagli = asRecord(payload).dettagli;
      if (!Array.isArray(rawDettagli)) continue;
      for (const rawEntry of rawDettagli) {
        const entry = asRecord(rawEntry);
        const parsed = parseChiaveSeme(entry.chiave);
        const tmdbId =
          typeof entry.tmdbId === "number" && Number.isSafeInteger(entry.tmdbId) && entry.tmdbId > 0
            ? entry.tmdbId
            : parsed?.tmdbId;
        const medium =
          parsed?.medium ?? normalizeExploreMedia(entry.medium);
        if (!tmdbId || !medium) continue;
        const chiave = chiaveSeme(medium, tmdbId);
        const generi = Array.isArray(entry.generi)
          ? entry.generi.filter((g): g is string => typeof g === "string" && g.trim().length > 0)
          : [];
        const anno =
          typeof entry.anno === "number" && Number.isFinite(entry.anno)
            ? String(Math.trunc(entry.anno))
            : asNonEmptyString(entry.anno);
        const voto =
          typeof entry.voto === "number" && Number.isFinite(entry.voto)
            ? entry.voto
            : null;
        items.push({
          chiave,
          tmdbId,
          medium,
          titolo: asNonEmptyString(entry.titolo),
          generi,
          anno,
          voto,
          anime: entry.anime === true,
          trovato: entry.trovato !== false,
        });
      }
    }
    return items;
  };

  /**
   * Legge gli addon Stremio installati sull'account (`GET /api/agent/v1/stremio/addon`,
   * YACA v6 §4.17). Propaga solo i campi sanificati: mai URL/token.
   */
  const getStremioAddonsForInstance = async (
    instanceId: string,
  ): Promise<YacaStremioAddonsResult> => {
    const payload = await requestForInstance(
      instanceId,
      "/api/agent/v1/stremio/addon",
      { method: "GET" },
    );
    return normalizeYacaStremioAddons(payload);
  };

  /** Installa l'addon YACA nell'account Stremio (`POST /api/agent/v1/stremio/addon/yaca/installa`). */
  const installYacaAddonForInstance = async (
    instanceId: string,
  ): Promise<YacaStremioYacaActionResult> => {
    const payload = await requestForInstance(
      instanceId,
      "/api/agent/v1/stremio/addon/yaca/installa",
      { method: "POST" },
    );
    return normalizeYacaStremioYacaAction(payload, "installato");
  };

  /** Aggiorna l'addon YACA nell'account Stremio (`POST /api/agent/v1/stremio/addon/yaca/aggiorna`). */
  const updateYacaAddonForInstance = async (
    instanceId: string,
  ): Promise<YacaStremioYacaActionResult> => {
    const payload = await requestForInstance(
      instanceId,
      "/api/agent/v1/stremio/addon/yaca/aggiorna",
      { method: "POST" },
    );
    return normalizeYacaStremioYacaAction(payload, "aggiornato");
  };

  /**
   * Legge i sotto-profili Stremio Supporters e i collegamenti con i profili YACA
   * (`GET /api/agent/v1/stremio/profili`, §4.17 §3).
   * Account free o solo Master: `{ supportati: false, profili: [master] }` senza errori.
   */
  const getStremioProfilesForInstance = async (
    instanceId: string,
  ): Promise<YacaStremioProfilesResult> => {
    const payload = await requestForInstance(
      instanceId,
      "/api/agent/v1/stremio/profili",
      { method: "GET" },
    );
    return normalizeYacaStremioProfiles(payload);
  };

  /**
   * Legge gli addon sanificati di un sotto-profilo Stremio
   * (`GET /api/agent/v1/stremio/profili/:id/addon`).
   */
  const getStremioProfileAddonsForInstance = async (
    instanceId: string,
    stremioProfiloId: string,
  ): Promise<YacaStremioProfileAddonsResult> => {
    const id = stremioProfiloId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/profili/${encodeURIComponent(id)}/addon`,
      { method: "GET" },
    );
    return normalizeYacaStremioProfileAddons(payload);
  };

  /**
   * Modifica gli addon di un sotto-profilo Stremio
   * (`PUT /api/agent/v1/stremio/profili/:id/addon`). Restituisce un oggetto sanificato
   * senza mai esporre `transportUrl` o token.
   */
  const putStremioProfileAddonForInstance = async (
    instanceId: string,
    stremioProfiloId: string,
    body: {
      azione: YacaStremioProfileAddonAction;
      id?: string;
      url?: string;
      abilitato?: boolean;
      ordine?: number;
      force?: boolean;
      dryRun?: boolean;
    },
  ): Promise<Record<string, unknown>> => {
    const id = stremioProfiloId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/agent/v1/stremio/profili/${encodeURIComponent(id)}/addon`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    );
    return sanitizeStremioMutationPayload(payload);
  };

  /**
   * Collega o sgancia un profilo YACA a un sotto-profilo Stremio
   * (`PUT /api/agent/v1/profilo/profili/:profileId/stremio`).
   */
  const linkYacaProfileToStremioForInstance = async (
    instanceId: string,
    profileId: string,
    stremioProfiloId: string | null,
  ): Promise<YacaLinkStremioProfileResult> => {
    const pid = profileId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/agent/v1/profilo/profili/${encodeURIComponent(pid)}/stremio`,
      {
        method: "PUT",
        body: JSON.stringify({ stremioProfiloId }),
      },
    );
    const rec = asRecord(payload);
    const rawCollegamenti = Array.isArray(rec.collegamenti) ? rec.collegamenti : undefined;
    const collegamenti: YacaStremioProfileLink[] | undefined = rawCollegamenti
      ? rawCollegamenti
          .map((entry) => {
            const link = asRecord(entry);
            const linkPid = asNonEmptyString(link.profileId);
            if (!linkPid) return null;
            return {
              profileId: linkPid,
              stremioProfiloId: asNonEmptyString(link.stremioProfiloId),
            };
          })
          .filter((item): item is YacaStremioProfileLink => item !== null)
      : undefined;
    return {
      profileId: asNonEmptyString(rec.profileId) ?? pid,
      stremioProfiloId:
        "stremioProfiloId" in rec
          ? asNonEmptyString(rec.stremioProfiloId)
          : stremioProfiloId,
      ...(collegamenti ? { collegamenti } : {}),
    };
  };

  /**
   * Duplica un profilo YACA con clone opzionale degli addon sul sotto-profilo Stremio
   * di destinazione (`POST /api/profilo/profili/:profileId/duplica`, §4.17 §3).
   */
  const duplicateProfileForInstance = async (
    instanceId: string,
    profileId: string,
    body: {
      nome: string;
      ereditaSemiDa?: string;
      tipo?: YacaProfileTipo;
      emoji?: string;
      stremioProfiloDestinazione?: string;
      stremioModalita?: YacaStremioCloneMode;
    },
  ): Promise<YacaDuplicateProfileResult> => {
    const pid = profileId.trim();
    const payload = await requestForInstance(
      instanceId,
      `/api/profilo/profili/${encodeURIComponent(pid)}/duplica`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    const { profiles, activeProfileId, record: rec } = normalizeProfileList(payload);
    const profilo =
      normalizeProfile(rec.profilo ?? rec.profile, activeProfileId) ?? null;
    return {
      profiles,
      activeProfileId,
      profilo,
      configVersion: asNonEmptyString(rec.configVersion),
      manifestChanged: rec.manifestChanged === true,
      stremioAddon: normalizeYacaStremioAddonClone(rec.stremioAddon),
    };
  };

  return {
    baseUrl,
    readToken,
    loginStremio,
    authenticateWithStremioKey,
    listProfiles,
    revokeToken,
    requestJson,
    fetchPublicJson,
    requestForInstance,
    listProfilesForInstance,
    activateProfileForInstance,
    createProfileForInstance,
    changeProfileTypeForInstance,
    renameProfileForInstance,
    deleteProfileForInstance,
    duplicateProfileForInstance,
    getStremioProfilesForInstance,
    getStremioProfileAddonsForInstance,
    putStremioProfileAddonForInstance,
    linkYacaProfileToStremioForInstance,
    getStateForInstance,
    getRowsForInstance,
    getSeedDetailsBatchForInstance,
    getPreviewForInstance,
    getExploreForInstance,
    toggleExploreCatalogForInstance,
    reorderExploreCatalogsForInstance,
    getInstallInfoForInstance,
    getCureForInstance,
    putCureForInstance,
    explainForInstance,
    neighborsForInstance,
    searchForInstance,
    compileForInstance,
    ignoraSemeForInstance,
    togliIgnoraSemeForInstance,
    overrideMediumSemeForInstance,
    overrideLibraryItemForInstance,
    removeLibraryItemForInstance,
    getStremioAddonsForInstance,
    installYacaAddonForInstance,
    updateYacaAddonForInstance,
    getStremioLibraryForInstance,
    getStremioLibraryDiagnosticsForInstance,
    getStremioLibraryMetaForInstance,
    correctStremioLibraryItemForInstance,
    removeStremioLibraryItemForInstance,
    repairStremioLibraryForInstance,
    createStremioLibrarySnapshotForInstance,
    listStremioLibrarySnapshotsForInstance,
    restoreStremioLibrarySnapshotForInstance,
    invalidatePreviewCache,
    invalidateReadCache: (instanceId?: string) => {
      if (instanceId) {
        readCache.invalidateInstance(instanceId);
        invalidatePreviewCache(instanceId);
        invalidatePresetCache(instanceId);
      } else {
        readCache.invalidateAll();
        invalidatePreviewCache();
        invalidatePresetCache();
      }
    },
  };
}

export type YacaClient = ReturnType<typeof createYacaClient>;
