import { parseChiaveSeme } from "../shared/cureEditing";

/**
 * Traduzione leggibile degli errori 400 di YACA che citano id generati (`r_...`).
 *
 * Perché: YACA valida le cure sugli id interni (`r_...`) e di norma si ferma al primo
 * conflitto. Senza traduzione, l'agente e l'utente leggono errori opachi come
 * "seme in due righe: r_a e r_b" invece dei nomi reali delle righe e di tutti i semi
 * in conflitto.
 */

export interface SeedDuplicateConflict {
  seme: string;
  righe: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Canonicalizza un seme di operazione cura (`tv:35935`, `movie:10` o `35935`). */
function normalizeSeedKey(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = parseChiaveSeme(trimmed);
    if (parsed) return `${parsed.medium === "series" ? "tv" : "movie"}:${parsed.tmdbId}`;
    return trimmed;
  }
  return null;
}

/**
 * Costruisce la mappa `rowId -> nome` combinando le righe correnti (se disponibili)
 * e le operazioni dichiarate nella richiesta corrente.
 */
export function buildRowNameMap(
  operazioni: readonly unknown[],
  liveRowsById?: ReadonlyMap<string, Record<string, unknown>>,
): Map<string, string> {
  const names = new Map<string, string>();

  if (liveRowsById) {
    for (const [id, row] of liveRowsById.entries()) {
      const nome = asNonEmptyString(row.nome);
      if (nome) names.set(id, nome);
    }
  }

  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    const kind = asNonEmptyString(op.op);
    if (kind === "riga.aggiungi") {
      const id = asNonEmptyString(op.rowId);
      const nome = asNonEmptyString(op.nome);
      if (id && nome) names.set(id, nome);
    } else if (kind === "riga.rinomina") {
      const id = asNonEmptyString(op.rowId);
      const nome = asNonEmptyString(op.nome);
      if (id && nome && !names.has(id)) names.set(id, nome);
    } else if (kind === "riga.unisci" && Array.isArray(op.righe)) {
      const firstId = asNonEmptyString(op.righe[0]);
      const nome = asNonEmptyString(op.nome);
      if (firstId && nome && !names.has(firstId)) names.set(firstId, nome);
    }
  }

  return names;
}

/**
 * Rileva tutti i semi presenti in due o più righe dichiarate o modificate in `operazioni`.
 * Funziona anche quando `riga.aggiungi` non dichiara `rowId` (es. id generati da YACA).
 */
export function findDuplicateSeedConflicts(
  operazioni: readonly unknown[],
  liveRowsById?: ReadonlyMap<string, Record<string, unknown>>,
): SeedDuplicateConflict[] {
  interface TrackedRow {
    nome: string;
    semi: Set<string>;
  }

  const rows = new Map<string, TrackedRow>();
  let autoIndex = 0;

  const ensureRowFromLive = (id: string): TrackedRow | null => {
    const existing = rows.get(id);
    if (existing) return existing;
    const live = liveRowsById?.get(id);
    if (!live) return null;
    const nome = asNonEmptyString(live.nome) ?? id;
    const semi = new Set<string>();
    const rawChiavi = Array.isArray(live.semiChiavi) ? live.semiChiavi : [];
    const rawSemi = Array.isArray(live.semi) ? live.semi : [];
    const source = rawChiavi.length > 0 ? rawChiavi : rawSemi;
    for (const s of source) {
      const key = normalizeSeedKey(s);
      if (key) semi.add(key);
    }
    const tracked: TrackedRow = { nome, semi };
    rows.set(id, tracked);
    return tracked;
  };

  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    const kind = asNonEmptyString(op.op);

    if (kind === "riga.aggiungi") {
      const id = asNonEmptyString(op.rowId) ?? `__auto_${autoIndex++}`;
      const nome = asNonEmptyString(op.nome) ?? id;
      const semi = new Set<string>();
      if (Array.isArray(op.semi)) {
        for (const s of op.semi) {
          const key = normalizeSeedKey(s);
          if (key) semi.add(key);
        }
      }
      rows.set(id, { nome, semi });
    } else if (kind === "riga.semi") {
      const id = asNonEmptyString(op.rowId);
      if (!id) continue;
      const tracked = ensureRowFromLive(id) ?? { nome: id, semi: new Set<string>() };
      rows.set(id, tracked);
      if (Array.isArray(op.togli)) {
        for (const s of op.togli) {
          const key = normalizeSeedKey(s);
          if (key) tracked.semi.delete(key);
        }
      }
      if (Array.isArray(op.aggiungi)) {
        for (const s of op.aggiungi) {
          const key = normalizeSeedKey(s);
          if (key) tracked.semi.add(key);
        }
      }
    } else if (kind === "riga.separa") {
      const srcId = asNonEmptyString(op.rowId);
      const nome = asNonEmptyString(op.nome) ?? `__separa_${autoIndex}`;
      const extracted = new Set<string>();
      if (Array.isArray(op.semi)) {
        for (const s of op.semi) {
          const key = normalizeSeedKey(s);
          if (key) extracted.add(key);
        }
      }
      if (srcId) {
        const src = rows.get(srcId);
        if (src) {
          for (const key of extracted) src.semi.delete(key);
        }
      }
      rows.set(`__auto_${autoIndex++}`, { nome, semi: extracted });
    } else if (kind === "riga.togli") {
      const id = asNonEmptyString(op.rowId);
      if (id) rows.delete(id);
    } else if (kind === "riga.rinomina") {
      const id = asNonEmptyString(op.rowId);
      const nome = asNonEmptyString(op.nome);
      const tracked = id ? rows.get(id) : undefined;
      if (tracked && nome) tracked.nome = nome;
    } else if (kind === "riga.unisci" && Array.isArray(op.righe)) {
      const aId = asNonEmptyString(op.righe[0]);
      const bId = asNonEmptyString(op.righe[1]);
      const nome = asNonEmptyString(op.nome);
      if (aId && bId) {
        const a = ensureRowFromLive(aId);
        const b = ensureRowFromLive(bId);
        if (a && b) {
          for (const key of b.semi) a.semi.add(key);
          if (nome) a.nome = nome;
          rows.delete(bId);
        }
      }
    }
  }

  const seedToRows = new Map<string, string[]>();
  for (const row of rows.values()) {
    for (const seme of row.semi) {
      let list = seedToRows.get(seme);
      if (!list) {
        list = [];
        seedToRows.set(seme, list);
      }
      list.push(row.nome);
    }
  }

  const conflicts: SeedDuplicateConflict[] = [];
  for (const [seme, righe] of seedToRows.entries()) {
    if (righe.length >= 2) {
      conflicts.push({ seme, righe });
    }
  }
  return conflicts;
}

function formatRowList(names: readonly string[]): string {
  const quoted = names.map((n) => `"${n}"`);
  if (quoted.length === 2) return `${quoted[0]} e ${quoted[1]}`;
  return `${quoted.slice(0, -1).join(", ")} e ${quoted[quoted.length - 1]}`;
}

export function formatDuplicateSeedConflicts(
  conflicts: readonly SeedDuplicateConflict[],
): string {
  return conflicts
    .map((c) => {
      const countLabel = c.righe.length === 2 ? "due righe" : `${c.righe.length} righe`;
      return `Il seme ${c.seme} è in ${countLabel}: ${formatRowList(c.righe)}`;
    })
    .join(". ");
}

function isDuplicateSeedError(code: string, message: string): boolean {
  if (/seme.*duplicat|duplicat.*seme|seme.*due.*righ/i.test(code)) return true;
  if (/seme.*(duplicat|due righe|più righe|già presente|presente in)/i.test(message)) {
    return true;
  }
  if (/(duplicat|due righe|più righe).*seme/i.test(message)) return true;
  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Sostituisce ogni `rowId` noto presente nel messaggio d'errore con `"<Nome>" (<id>)`,
 * ordinando gli id dal più lungo al più corto per evitare sostituzioni parziali.
 */
export function replaceRowIdsWithNames(
  message: string,
  rowNames: ReadonlyMap<string, string>,
): string {
  if (!message || rowNames.size === 0) return message;
  const entries = [...rowNames.entries()]
    .filter(([id, nome]) => id.length > 0 && nome.length > 0 && id !== nome)
    .sort((a, b) => b[0].length - a[0].length);
  if (entries.length === 0) return message;

  let out = message;
  for (const [id, nome] of entries) {
    const pattern = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(id)}(?![A-Za-z0-9_-])`, "g");
    out = out.replace(pattern, (match, offset: number, full: string) => {
      // Evita di ri-incapsulare un id già citato come `"<Nome>" (<id>)`.
      if (offset > 0 && full[offset - 1] === "(" && full[offset + match.length] === ")") {
        return match;
      }
      return `"${nome}" (${id})`;
    });
  }
  return out;
}

export interface TranslatedYacaError {
  message: string;
  conflitti?: SeedDuplicateConflict[];
  translated: boolean;
}

/**
 * Traduce un errore 400 di YACA su `scrivi_cura`:
 * - per i conflitti «seme in due righe» restituisce TUTTI i semi in conflitto con i nomi
 *   delle righe dichiarate;
 * - per gli altri 400 sostituisce ogni id riga noto con `"<Nome>" (<id>)`.
 */
export function translateYacaCureError(
  error: { code: string; status: number; message: string },
  operazioni: readonly unknown[],
  liveRowsById?: ReadonlyMap<string, Record<string, unknown>>,
): TranslatedYacaError {
  if (error.status !== 400) {
    return { message: error.message, translated: false };
  }

  const rowNames = buildRowNameMap(operazioni, liveRowsById);

  if (isDuplicateSeedError(error.code, error.message)) {
    const conflitti = findDuplicateSeedConflicts(operazioni, liveRowsById);
    if (conflitti.length > 0) {
      return {
        message: formatDuplicateSeedConflicts(conflitti),
        conflitti,
        translated: true,
      };
    }
  }

  const replaced = replaceRowIdsWithNames(error.message, rowNames);
  return {
    message: replaced,
    translated: replaced !== error.message,
  };
}
