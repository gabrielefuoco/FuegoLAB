import { parseChiaveSeme } from "../shared/cureEditing";

/**
 * Pre-validazione dei `rowId` e verifica dell'ordine post-scrittura per la cura YACA
 * (ticket film-v3/07, film-v4/03).
 *
 * Perché: YACA può ignorare silenziosamente un `rowId` stantio in `PUT /api/agent/v1/cure`
 * quando la riga è scomparsa tra la lettura e la scrittura. Controllare gli id contro
 * l'istantanea viva (`GET /api/agent/v1/rows`) prima del PUT e confrontare l'ordine
 * effettivo dopo la scrittura/compilazione evita fallimenti silenziosi e falsi successi.
 */

export const CURE_ROW_ID_NOT_FOUND_CODE = "row_id_non_trovato";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Raccoglie gli id citati da operazioni che richiedono righe già esistenti
 * (`riga.ordina`, `riga.stato`, `riga.rinomina`, `riga.togli`, `riga.semi`,
 * `riga.semiMotore`, `riga.separa`, `riga.unisci`, `riga.sposta`), più gli eventuali
 * `rowId` introdotti nella stessa richiesta da `riga.aggiungi` (così è lecito creare
 * e ordinare/rinominare la stessa riga in un unico `PUT /cure`).
 *
 * `riga.nascondi` è esclusa intenzionalmente da `referenced` e validata da
 * `validateNascondiOps`: una riga già nascosta esce da `GET /rows`, quindi non va
 * rifiutata come id mancante su cure esistenti o nel ripristino (`nascosto: false`).
 */
export function collectCureRowIds(operazioni: readonly unknown[]): {
  referenced: string[];
  addedInBatch: Set<string>;
} {
  const referenced: string[] = [];
  const seenRef = new Set<string>();
  const addedInBatch = new Set<string>();

  const pushRef = (raw: unknown) => {
    const id = asNonEmptyString(raw);
    if (!id || seenRef.has(id)) return;
    seenRef.add(id);
    referenced.push(id);
  };

  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    const kind = asNonEmptyString(op.op);
    if (kind === "riga.aggiungi") {
      const id = asNonEmptyString(op.rowId);
      if (id) addedInBatch.add(id);
    } else if (
      kind === "riga.stato" ||
      kind === "riga.rinomina" ||
      kind === "riga.togli" ||
      kind === "riga.semi" ||
      kind === "riga.semiMotore" ||
      kind === "riga.separa"
    ) {
      pushRef(op.rowId);
    } else if (kind === "riga.ordina" && Array.isArray(op.ids)) {
      for (const rawId of op.ids) pushRef(rawId);
    } else if (kind === "riga.unisci" && Array.isArray(op.righe)) {
      for (const rawId of op.righe) pushRef(rawId);
    } else if (kind === "riga.sposta") {
      pushRef(op.da);
      pushRef(op.a);
    }
  }

  return { referenced, addedInBatch };
}

/**
 * Valida i vincoli specifici dell'11ª operazione `riga.semiMotore`:
 * - solo chiavi tipizzate (`movie:<id>` | `tv:<id>`, mai numeri nudi);
 * - almeno uno tra `aggiungi` e `togli` non vuoto;
 * - solo righe con `origine: "motore"` (su righe dell'agente indica di usare `riga.semi`).
 */
export function validateSemiMotoreOps(
  operazioni: readonly unknown[],
  liveRowsById: ReadonlyMap<string, Record<string, unknown>>,
  addedInBatch: ReadonlySet<string> = new Set(),
): {
  code: "richiesta_non_valida";
  rowId: string;
  message: string;
  hint: string;
} | null {
  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    if (op.op !== "riga.semiMotore") continue;

    const rowId = asNonEmptyString(op.rowId);
    if (!rowId) {
      return {
        code: "richiesta_non_valida",
        rowId: "",
        message: "`riga.semiMotore` richiede un `rowId` valido.",
        hint: "Indica il `rowId` di una riga del motore letto con `righe`.",
      };
    }

    const rawAggiungi = op.aggiungi;
    const rawTogli = op.togli;
    const aggiungi = Array.isArray(rawAggiungi) ? rawAggiungi : [];
    const togli = Array.isArray(rawTogli) ? rawTogli : [];
    if (aggiungi.length === 0 && togli.length === 0) {
      return {
        code: "richiesta_non_valida",
        rowId,
        message: `\`riga.semiMotore\` su "${rowId}" richiede almeno un seme in \`aggiungi\` o \`togli\`.`,
        hint: "Passa una o più chiavi tipizzate `movie:<id>` o `tv:<id>`.",
      };
    }

    for (const [field, list] of [
      ["aggiungi", aggiungi],
      ["togli", togli],
    ] as const) {
      for (const item of list) {
        if (!parseChiaveSeme(item)) {
          return {
            code: "richiesta_non_valida",
            rowId,
            message: `\`riga.semiMotore.${field}\` su "${rowId}" accetta solo chiavi tipizzate \`movie:<id>\` o \`tv:<id>\` (valore rifiutato: ${String(item)}).`,
            hint: "Usa il formato `movie:<id>` per i film o `tv:<id>` per le serie (mai numeri nudi).",
          };
        }
      }
    }

    const liveRow = liveRowsById.get(rowId);
    const isAgent = addedInBatch.has(rowId) || liveRow?.origine === "agente";
    if (isAgent) {
      return {
        code: "richiesta_non_valida",
        rowId,
        message: `La riga "${rowId}" è dell'agente: \`riga.semiMotore\` vale solo per le righe del motore.`,
        hint: "Usa `riga.semi` per modificare i semi delle righe dell'agente.",
      };
    }
  }

  return null;
}

/**
 * Valida i vincoli specifici della 12ª operazione `riga.nascondi` (YACA v5):
 * - solo righe `origine: "motore"` (su righe dell'agente indica `riga.togli`);
 * - `nascosto` opzionale booleano (default `true`);
 * - per nascondere (`nascosto !== false`): la riga deve esistere ed essere spenta
 *   (nell'istantanea viva o per un'op `riga.stato { acceso: false }` / `riga.togli`
 *   precedente nella stessa cura);
 * - le righe già nascoste in `existingOps` o in ripristino (`nascosto: false`) non
 *   vengono rifiutate anche se YACA le esclude da `GET /rows`.
 */
export function validateNascondiOps(
  operazioni: readonly unknown[],
  liveRowsById: ReadonlyMap<string, Record<string, unknown>>,
  addedInBatch: ReadonlySet<string> = new Set(),
  existingOps: readonly unknown[] = [],
): {
  code: "richiesta_non_valida" | typeof CURE_ROW_ID_NOT_FOUND_CODE;
  rowId: string;
  message: string;
  hint: string;
} | null {
  const existingHiddenIds = new Set<string>();
  for (const rawOp of existingOps) {
    const op = asRecord(rawOp);
    if (op.op !== "riga.nascondi") continue;
    const id = asNonEmptyString(op.rowId);
    if (id && op.nascosto !== false) {
      existingHiddenIds.add(id);
    }
  }

  // Traccia lo stato effettivo applicando le op precedenti nell'ordine della cura.
  const stateOverrides = new Map<string, "accesa" | "spenta">();
  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    const kind = asNonEmptyString(op.op);
    if (kind === "riga.stato") {
      const id = asNonEmptyString(op.rowId);
      if (id && typeof op.acceso === "boolean") {
        stateOverrides.set(id, op.acceso ? "accesa" : "spenta");
      }
      continue;
    }
    if (kind === "riga.togli") {
      const id = asNonEmptyString(op.rowId);
      if (id) stateOverrides.set(id, "spenta");
      continue;
    }
    if (kind !== "riga.nascondi") continue;

    const rowId = asNonEmptyString(op.rowId);
    if (!rowId) {
      return {
        code: "richiesta_non_valida",
        rowId: "",
        message: "`riga.nascondi` richiede un `rowId` valido.",
        hint: "Indica il `rowId` di una riga del motore spenta.",
      };
    }

    if (op.nascosto !== undefined && typeof op.nascosto !== "boolean") {
      return {
        code: "richiesta_non_valida",
        rowId,
        message: `\`riga.nascondi\` su "${rowId}": il campo \`nascosto\` deve essere booleano (true/false).`,
        hint: "Ometti `nascosto` (default true) oppure passa true/false.",
      };
    }

    const liveRow = liveRowsById.get(rowId);
    const isAgent = addedInBatch.has(rowId) || liveRow?.origine === "agente";
    if (isAgent) {
      return {
        code: "richiesta_non_valida",
        rowId,
        message: `La riga "${rowId}" è dell'agente: \`riga.nascondi\` vale solo per le righe del motore. Usa \`riga.togli\`.`,
        hint: "Usa `riga.togli` (o `rimuoviRiga`) per rimuovere una riga dell'agente.",
      };
    }

    if (op.nascosto === false) {
      // Il ripristino può riferirsi a una riga già esclusa da `/rows`: lascia procedere.
      continue;
    }

    if (!liveRow) {
      if (existingHiddenIds.has(rowId)) {
        // Riga già nascosta in cura precedente: preserva senza errori.
        continue;
      }
      return {
        code: CURE_ROW_ID_NOT_FOUND_CODE,
        rowId,
        message: `L'id "${rowId}" non esiste più nell'istantanea viva: rileggi \`righe\`.`,
        hint: "Rileggi `righe` per ottenere gli id aggiornati delle righe motore spente.",
      };
    }

    const effectiveState =
      stateOverrides.get(rowId) ??
      (liveRow.stato === "spenta" ? "spenta" : "accesa");
    if (effectiveState !== "spenta") {
      return {
        code: "richiesta_non_valida",
        rowId,
        message: `La riga del motore "${rowId}" è accesa: spegnila prima con \`riga.stato\` ({ rowId: "${rowId}", acceso: false }) prima di nasconderla.`,
        hint: `Aggiungi \`{ op: "riga.stato", rowId: "${rowId}", acceso: false }\` prima di \`riga.nascondi\`.`,
      };
    }
  }

  return null;
}

/** Estrae l'insieme di `rowId` presenti nel payload di `GET /api/agent/v1/rows`. */
export function extractLiveRowIds(rowsPayload: unknown): {
  ids: Set<string>;
  rowsById: Map<string, Record<string, unknown>>;
} {
  const payload = asRecord(rowsPayload);
  const rawRows = Array.isArray(payload.righe) ? payload.righe : [];
  const ids = new Set<string>();
  const rowsById = new Map<string, Record<string, unknown>>();
  for (const entry of rawRows) {
    const row = asRecord(entry);
    const id = asNonEmptyString(row.rowId);
    if (!id) continue;
    ids.add(id);
    rowsById.set(id, row);
  }
  return { ids, rowsById };
}

/**
 * Confronta gli id citati nella cura con quelli vivi (+ quelli aggiunti nello stesso batch
 * e quelli già nascosti tramite `riga.nascondi`, esclusi da `GET /rows` in YACA v5).
 * Ritorna `null` se sono tutti validi, altrimenti il dettaglio dell'errore leggibile.
 */
export function findMissingCureRowIds(
  operazioni: readonly unknown[],
  liveRowIds: ReadonlySet<string>,
  existingOps: readonly unknown[] = [],
): {
  code: typeof CURE_ROW_ID_NOT_FOUND_CODE;
  missingRowIds: string[];
  message: string;
  hint: string;
} | null {
  const { referenced, addedInBatch } = collectCureRowIds(operazioni);
  if (referenced.length === 0) return null;

  // In YACA v5 le righe nascoste escono da `GET /rows`: un `rowId` già nascosto in
  // `existingOps` (o in ripristino con `nascosto: false`) può restare citato dalle
  // sue vecchie op (es. `riga.stato { acceso: false }`, `riga.rinomina`) senza errore.
  const hiddenIds = new Set<string>();
  for (const rawOp of [...existingOps, ...operazioni]) {
    const op = asRecord(rawOp);
    if (op.op === "riga.nascondi") {
      const id = asNonEmptyString(op.rowId);
      if (id) hiddenIds.add(id);
    }
  }

  const missingRowIds = referenced.filter(
    (id) => !liveRowIds.has(id) && !addedInBatch.has(id) && !hiddenIds.has(id),
  );
  if (missingRowIds.length === 0) return null;

  const message =
    missingRowIds.length === 1
      ? `L'id "${missingRowIds[0]}" non esiste più nell'istantanea viva: rileggi \`righe\`.`
      : `Questi id non esistono più nell'istantanea viva (${missingRowIds.join(", ")}): rileggi \`righe\`.`;

  return {
    code: CURE_ROW_ID_NOT_FOUND_CODE,
    missingRowIds,
    message,
    hint: "Rileggi `righe` per ottenere gli id aggiornati e riprova senza id stantii.",
  };
}

/** Estrae l'ultimo `riga.ordina.ids` richiesto in una lista di operazioni. */
export function extractRequestedOrder(
  operazioni: readonly unknown[],
): string[] | null {
  let last: string[] | null = null;
  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    if (op.op === "riga.ordina" && Array.isArray(op.ids)) {
      last = op.ids
        .map((id) => asNonEmptyString(id))
        .filter((id): id is string => id !== null);
    }
  }
  return last;
}

/** Estrae l'ordine effettivo delle righe compilate (ordinato per `ordine` crescente). */
export function extractEffectiveRowOrder(rowsOrPayload: unknown): string[] {
  const rawRows = Array.isArray(rowsOrPayload)
    ? rowsOrPayload
    : Array.isArray(asRecord(rowsOrPayload).righe)
      ? (asRecord(rowsOrPayload).righe as unknown[])
      : [];
  return rawRows
    .map((entry, idx) => {
      const row = asRecord(entry);
      const id = asNonEmptyString(row.rowId);
      const ordine =
        typeof row.ordine === "number" && Number.isFinite(row.ordine)
          ? row.ordine
          : idx + 1;
      return { id, ordine, idx };
    })
    .filter((item): item is { id: string; ordine: number; idx: number } => item.id !== null)
    .sort((a, b) => (a.ordine !== b.ordine ? a.ordine - b.ordine : a.idx - b.idx))
    .map((item) => item.id);
}

export interface OrderVerification {
  ok: boolean;
  ordineRichiesto: string[];
  ordineEffettivo: string[];
  idSpariti: string[];
  ordineDiverso: boolean;
  avviso?: string;
}

/**
 * Verifica che l'ordine effettivo (dopo compilazione o nel payload salvato) rispetti
 * quanto richiesto da `riga.ordina`. Se mancano id o l'ordine effettivo diverge,
 * ritorna `ok: false` con l'elenco degli `idSpariti` e un avviso leggibile.
 */
export function verifyRequestedOrder(
  ordineRichiesto: readonly string[],
  ordineEffettivo: readonly string[],
): OrderVerification {
  const effettivoSet = new Set(ordineEffettivo);
  const idSpariti = ordineRichiesto.filter((id) => !effettivoSet.has(id));

  const requestedPresent = ordineRichiesto.filter((id) => effettivoSet.has(id));
  const requestedSet = new Set(requestedPresent);
  const effectiveFiltered = ordineEffettivo.filter((id) => requestedSet.has(id));

  // Controlla sia l'ordine relativo degli id richiesti rimasti sia che compaiano in testa
  // rispetto alla sequenza attesa (se YACA ha riordinato o spostato un id).
  const relativeMismatch = requestedPresent.some(
    (id, idx) => effectiveFiltered[idx] !== id,
  );
  const prefixMismatch = requestedPresent.some(
    (id, idx) => ordineEffettivo[idx] !== id,
  );
  const ordineDiverso = relativeMismatch || prefixMismatch;

  const ok = idSpariti.length === 0 && !ordineDiverso;
  if (ok) {
    return {
      ok: true,
      ordineRichiesto: [...ordineRichiesto],
      ordineEffettivo: [...ordineEffettivo],
      idSpariti: [],
      ordineDiverso: false,
    };
  }

  const parts: string[] = [];
  if (idSpariti.length > 0) {
    parts.push(
      idSpariti.length === 1
        ? `id sparito o ignorato da YACA: ${idSpariti[0]}`
        : `id spariti o ignorati da YACA: ${idSpariti.join(", ")}`,
    );
  }
  if (ordineDiverso) {
    parts.push("l'ordine effettivo non corrisponde a quello richiesto");
  }

  return {
    ok: false,
    ordineRichiesto: [...ordineRichiesto],
    ordineEffettivo: [...ordineEffettivo],
    idSpariti,
    ordineDiverso,
    avviso: `Verifica ordine fallita (${parts.join("; ")}). Rileggi \`righe\` per lo stato reale.`,
  };
}

export interface EngineRowRef {
  rowId: string;
  nome: string;
  medium: string | null;
  stato: string | null;
  ordine: number | null;
  motivo?: string;
  sostituitaDa?: string;
}

export interface EngineRowChanged {
  rowId: string;
  oldRowId: string;
  nome: string;
  azione: "rigenerata";
  motivo?: string;
}

export interface EngineRowUnmet {
  rowIdRichiesto: string;
  nome: string;
  richiesta: "spenta" | "rinomina" | "ordine";
  esito: string;
  rowIdNuovo?: string;
  nomeRichiesto?: string;
  nomeEffettivo?: string;
}

export interface EngineRowsSummary {
  aggiunte: EngineRowRef[];
  rimosse: EngineRowRef[];
  riattivate: EngineRowRef[];
  nonRispettate: EngineRowUnmet[];
  spente?: EngineRowRef[];
  nascoste?: EngineRowRef[];
  rigenerate?: EngineRowChanged[];
}

export interface EngineRowVerification {
  righeMotore: EngineRowsSummary;
  hasIssues: boolean;
  avviso?: string;
}

function normalizeThemeName(raw: unknown): string {
  return typeof raw === "string"
    ? raw.trim().toLowerCase().replace(/\s+/g, " ")
    : "";
}

function normalizeRowMedium(raw: unknown): "movie" | "series" | null {
  if (raw === "movie") return "movie";
  if (raw === "series" || raw === "tv") return "series";
  return null;
}

function extractRowSeedKeys(row: Record<string, unknown>): Set<string> {
  const keys = new Set<string>();
  const rowMedium = normalizeRowMedium(row.medium);
  const prefix = rowMedium === "series" ? "tv" : "movie";

  if (Array.isArray(row.semiChiavi)) {
    for (const item of row.semiChiavi) {
      const parsed = parseChiaveSeme(item);
      if (parsed) keys.add(`${parsed.medium === "series" ? "tv" : "movie"}:${parsed.tmdbId}`);
    }
  }
  if (Array.isArray(row.semi)) {
    for (const item of row.semi) {
      const parsed = parseChiaveSeme(item);
      if (parsed) {
        keys.add(`${parsed.medium === "series" ? "tv" : "movie"}:${parsed.tmdbId}`);
      } else if (typeof item === "number" && Number.isSafeInteger(item) && item > 0) {
        keys.add(`${prefix}:${item}`);
      }
    }
  }
  return keys;
}

function toEngineRowRef(row: Record<string, unknown>, fallbackId?: string): EngineRowRef {
  const rowId = asNonEmptyString(row.rowId) ?? fallbackId ?? "";
  return {
    rowId,
    nome: asNonEmptyString(row.nome) ?? rowId,
    medium: normalizeRowMedium(row.medium),
    stato: asNonEmptyString(row.stato),
    ordine: typeof row.ordine === "number" && Number.isFinite(row.ordine) ? row.ordine : null,
  };
}

function isSameThemeEngineRow(
  beforeRow: Record<string, unknown>,
  afterRow: Record<string, unknown>,
): boolean {
  const beforeMedium = normalizeRowMedium(beforeRow.medium);
  const afterMedium = normalizeRowMedium(afterRow.medium);
  if (beforeMedium !== null && afterMedium !== null && beforeMedium !== afterMedium) {
    return false;
  }

  const beforeName = normalizeThemeName(beforeRow.nome);
  const afterName = normalizeThemeName(afterRow.nome);
  if (beforeName && afterName && beforeName === afterName) {
    return true;
  }

  const beforeSeeds = extractRowSeedKeys(beforeRow);
  if (beforeSeeds.size === 0) return false;
  const afterSeeds = extractRowSeedKeys(afterRow);
  for (const key of beforeSeeds) {
    if (afterSeeds.has(key)) return true;
  }
  return false;
}

function extractMigrations(payload: Record<string, unknown>): Map<string, string> {
  const map = new Map<string, string>();
  const raw = payload.migrazioniRighe;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const rec = asRecord(entry);
      const oldId =
        asNonEmptyString(rec.da) ??
        asNonEmptyString(rec.from) ??
        asNonEmptyString(rec.oldRowId) ??
        asNonEmptyString(rec.rowIdVecchio) ??
        asNonEmptyString(rec.rowId);
      const newId =
        asNonEmptyString(rec.a) ??
        asNonEmptyString(rec.to) ??
        asNonEmptyString(rec.newRowId) ??
        asNonEmptyString(rec.rowIdNuovo) ??
        asNonEmptyString(rec.nuovoRowId);
      if (oldId && newId && oldId !== newId) {
        map.set(oldId, newId);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [oldIdRaw, value] of Object.entries(raw as Record<string, unknown>)) {
      const oldId = oldIdRaw.trim();
      if (!oldId) continue;
      if (typeof value === "string" && value.trim() && value.trim() !== oldId) {
        map.set(oldId, value.trim());
      } else if (value && typeof value === "object") {
        const rec = asRecord(value);
        const newId =
          asNonEmptyString(rec.rowId) ??
          asNonEmptyString(rec.newRowId) ??
          asNonEmptyString(rec.rowIdNuovo) ??
          asNonEmptyString(rec.a);
        if (newId && newId !== oldId) map.set(oldId, newId);
      }
    }
  }
  return map;
}

function extractOrphanIds(payload: Record<string, unknown>): Map<string, string | null> {
  const orphans = new Map<string, string | null>();
  const raw = payload.righeOrfane;
  if (!Array.isArray(raw)) return orphans;
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim()) {
      orphans.set(entry.trim(), null);
    } else if (entry && typeof entry === "object") {
      const rec = asRecord(entry);
      const rowId = asNonEmptyString(rec.rowId) ?? asNonEmptyString(rec.id);
      if (rowId) orphans.set(rowId, asNonEmptyString(rec.nome));
    }
  }
  return orphans;
}

/**
 * Verifica che le richieste su righe del motore (spegnimento, rinomina, ordine) siano
 * state rispettate dopo la compilazione e calcola il riepilogo `righeMotore`.
 *
 * Perché: la compilazione di YACA può rigenerare i cluster del motore con id nuovi,
 * riportando accese righe spente o facendo sparire rinomine e ordinamenti. Usa sia i
 * campi espliciti di YACA (`migrazioniRighe`, `righeOrfane`) sia il confronto tra
 * istantanea prima/dopo (stesso medium e nome uguale o semi in comune).
 */
export function verifyEngineRowsAfterCompile(params: {
  operazioni?: readonly unknown[];
  beforeById?: ReadonlyMap<string, Record<string, unknown>>;
  compilePayload: Record<string, unknown>;
}): EngineRowVerification {
  const { operazioni = [], beforeById, compilePayload } = params;
  const rawAfter = Array.isArray(compilePayload.righe) ? compilePayload.righe : [];
  const afterAllIds = new Set<string>();
  const afterEngineById = new Map<string, Record<string, unknown>>();
  for (const entry of rawAfter) {
    const row = asRecord(entry);
    const id = asNonEmptyString(row.rowId);
    if (!id) continue;
    afterAllIds.add(id);
    if (row.origine === "motore") {
      afterEngineById.set(id, row);
    }
  }

  const beforeEngineById = new Map<string, Record<string, unknown>>();
  const beforeAgentIds = new Set<string>();
  if (beforeById) {
    for (const [id, row] of beforeById.entries()) {
      if (row.origine === "motore") {
        beforeEngineById.set(id, row);
      } else if (row.origine === "agente") {
        beforeAgentIds.add(id);
      }
    }
  }

  const migrations = extractMigrations(compilePayload);
  const orphanIds = extractOrphanIds(compilePayload);

  // Estrae `righeCambiate` native di YACA v4 (`azione: "rigenerata"`) e le unisce alla mappa migrazioni.
  const nativeRigenerate: EngineRowChanged[] = [];
  if (Array.isArray(compilePayload.righeCambiate)) {
    for (const rawEntry of compilePayload.righeCambiate) {
      const entry = asRecord(rawEntry);
      if (entry.azione !== "rigenerata") continue;
      const rowId = asNonEmptyString(entry.rowId);
      const oldRowId = asNonEmptyString(entry.oldRowId);
      if (!rowId || !oldRowId) continue;
      const nome = asNonEmptyString(entry.nome) ?? rowId;
      const motivo = asNonEmptyString(entry.motivo);
      nativeRigenerate.push({
        rowId,
        oldRowId,
        nome,
        azione: "rigenerata",
        ...(motivo ? { motivo } : {}),
      });
      if (!migrations.has(oldRowId)) {
        migrations.set(oldRowId, rowId);
      }
    }
  }

  // Legge `righeMotore` nativo di YACA v4 se presente (`aggiunte`, `rimosse`, `riattivate`, `spente`).
  const rawNativeEngine =
    compilePayload.righeMotore && typeof compilePayload.righeMotore === "object" && !Array.isArray(compilePayload.righeMotore)
      ? (compilePayload.righeMotore as Record<string, unknown>)
      : null;
  const parseNativeRefList = (list: unknown): EngineRowRef[] | null => {
    if (!Array.isArray(list)) return null;
    const refs: EngineRowRef[] = [];
    for (const rawEntry of list) {
      const entry = asRecord(rawEntry);
      const rowId = asNonEmptyString(entry.rowId);
      if (!rowId) continue;
      const liveRow = afterEngineById.get(rowId) ?? beforeEngineById.get(rowId);
      const nome = asNonEmptyString(entry.nome) ?? asNonEmptyString(liveRow?.nome) ?? rowId;
      const motivo = asNonEmptyString(entry.motivo);
      const sostituitaDa = migrations.get(rowId);
      refs.push({
        rowId,
        nome,
        medium: normalizeRowMedium(entry.medium ?? liveRow?.medium),
        stato: asNonEmptyString(entry.stato ?? liveRow?.stato),
        ordine:
          typeof (entry.ordine ?? liveRow?.ordine) === "number" &&
          Number.isFinite(entry.ordine ?? liveRow?.ordine)
            ? Number(entry.ordine ?? liveRow?.ordine)
            : null,
        ...(motivo ? { motivo } : {}),
        ...(sostituitaDa ? { sostituitaDa } : {}),
      });
    }
    return refs;
  };
  const nativeAggiunte = rawNativeEngine ? parseNativeRefList(rawNativeEngine.aggiunte) : null;
  const nativeRimosse = rawNativeEngine ? parseNativeRefList(rawNativeEngine.rimosse) : null;
  const nativeRiattivate = rawNativeEngine ? parseNativeRefList(rawNativeEngine.riattivate) : null;
  const nativeSpente = rawNativeEngine ? parseNativeRefList(rawNativeEngine.spente) : null;
  const nativeNascoste = rawNativeEngine ? parseNativeRefList(rawNativeEngine.nascoste) : null;

  // Raccoglie gli id nascosti dichiarati da YACA o richiesti esplicitamente in `operazioni`
  // per evitare falsi avvisi/riattivate su righe intenzionalmente nascoste.
  const hiddenIds = new Set<string>();
  if (nativeNascoste) {
    for (const ref of nativeNascoste) hiddenIds.add(ref.rowId);
  }
  const requestedHiddenIds = new Set<string>();
  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    if (op.op === "riga.nascondi") {
      const id = asNonEmptyString(op.rowId);
      if (!id) continue;
      if (op.nascosto === false) {
        requestedHiddenIds.delete(id);
      } else {
        requestedHiddenIds.add(id);
      }
    }
  }
  for (const id of requestedHiddenIds) hiddenIds.add(id);

  // Ripiego diff per `nascoste` se `/compile` non invia `righeMotore.nascoste`.
  const derivedNascoste: EngineRowRef[] = [];
  if (nativeNascoste === null) {
    for (const rowId of requestedHiddenIds) {
      if (afterEngineById.has(rowId)) continue;
      const beforeRow = beforeEngineById.get(rowId);
      if (beforeRow) {
        derivedNascoste.push({ ...toEngineRowRef(beforeRow, rowId), stato: "spenta" });
      } else {
        derivedNascoste.push({
          rowId,
          nome: rowId,
          medium: null,
          stato: "spenta",
          ordine: null,
        });
      }
    }
  }
  const resolvedNascoste = nativeNascoste !== null ? nativeNascoste : derivedNascoste;

  // Raccoglie le intenzioni esplicite sulle righe nella richiesta corrente.
  const explicitlyTurnedOnIds = new Set<string>();
  const requestedOffIds = new Set<string>();
  const requestedRenames = new Map<string, string>();
  for (const rawOp of operazioni) {
    const op = asRecord(rawOp);
    const kind = asNonEmptyString(op.op);
    if (kind === "riga.stato") {
      const rowId = asNonEmptyString(op.rowId);
      if (!rowId) continue;
      if (op.acceso === false) {
        requestedOffIds.add(rowId);
        explicitlyTurnedOnIds.delete(rowId);
      } else if (op.acceso === true) {
        explicitlyTurnedOnIds.add(rowId);
        requestedOffIds.delete(rowId);
      }
    } else if (kind === "riga.togli") {
      // Su una riga dell'agente `riga.togli` la elimina davvero: non va trattata come
      // spegnimento mancato di una riga del motore se YACA la segnala in `righeOrfane`.
      const rowId = asNonEmptyString(op.rowId);
      if (rowId && !beforeAgentIds.has(rowId) && !rowId.startsWith("r_")) {
        requestedOffIds.add(rowId);
      }
    } else if (kind === "riga.rinomina") {
      const rowId = asNonEmptyString(op.rowId);
      const nome = asNonEmptyString(op.nome);
      if (rowId && nome) requestedRenames.set(rowId, nome);
    }
  }
  const requestedOrder = extractRequestedOrder(operazioni);

  const aggiunte: EngineRowRef[] = nativeAggiunte ? [...nativeAggiunte] : [];
  const addedEngineById = new Map<string, Record<string, unknown>>();
  if (nativeAggiunte) {
    for (const ref of nativeAggiunte) {
      const row = afterEngineById.get(ref.rowId);
      if (row) addedEngineById.set(ref.rowId, row);
    }
  } else if (beforeById) {
    for (const [id, row] of afterEngineById.entries()) {
      if (!beforeEngineById.has(id)) {
        aggiunte.push(toEngineRowRef(row, id));
        addedEngineById.set(id, row);
      }
    }
  } else {
    for (const newId of migrations.values()) {
      const row = afterEngineById.get(newId);
      if (row && !addedEngineById.has(newId)) {
        aggiunte.push(toEngineRowRef(row, newId));
        addedEngineById.set(newId, row);
      }
    }
  }

  const rimosse: EngineRowRef[] = nativeRimosse ? [...nativeRimosse] : [];
  const removedRefById = new Map<string, EngineRowRef>();
  if (nativeRimosse) {
    for (const ref of nativeRimosse) {
      removedRefById.set(ref.rowId, ref);
    }
  } else if (beforeById) {
    for (const [id, row] of beforeEngineById.entries()) {
      if (!afterEngineById.has(id)) {
        const ref = toEngineRowRef(row, id);
        rimosse.push(ref);
        removedRefById.set(id, ref);
      }
    }
  }
  for (const [orphanId, orphanNome] of orphanIds.entries()) {
    if (beforeAgentIds.has(orphanId) || orphanId.startsWith("r_")) continue;
    if (!removedRefById.has(orphanId) && !afterEngineById.has(orphanId)) {
      const beforeRow = beforeEngineById.get(orphanId);
      const ref = beforeRow
        ? toEngineRowRef(beforeRow, orphanId)
        : {
            rowId: orphanId,
            nome: orphanNome ?? orphanId,
            medium: null,
            stato: null,
            ordine: null,
          };
      rimosse.push(ref);
      removedRefById.set(orphanId, ref);
    }
  }

  const riattivate: EngineRowRef[] = nativeRiattivate
    ? nativeRiattivate.filter((ref) => !explicitlyTurnedOnIds.has(ref.rowId))
    : [];
  if (!nativeRiattivate && beforeById) {
    for (const [id, beforeRow] of beforeEngineById.entries()) {
      const afterRow = afterEngineById.get(id);
      if (!afterRow) continue;
      if (
        beforeRow.stato === "spenta" &&
        afterRow.stato === "accesa" &&
        !explicitlyTurnedOnIds.has(id)
      ) {
        riattivate.push(toEngineRowRef(afterRow, id));
      }
    }
  }

  const findReplacement = (oldId: string): Record<string, unknown> | null => {
    const migratedId = migrations.get(oldId);
    if (migratedId) {
      const migratedRow = afterEngineById.get(migratedId);
      if (migratedRow) return migratedRow;
    }
    const beforeRow = beforeEngineById.get(oldId);
    if (!beforeRow) return null;
    for (const candidate of addedEngineById.values()) {
      if (isSameThemeEngineRow(beforeRow, candidate)) {
        return candidate;
      }
    }
    return null;
  };

  const nonRispettate: EngineRowUnmet[] = [];
  const seenUnmet = new Set<string>();
  const pushUnmet = (item: EngineRowUnmet) => {
    const key = `${item.rowIdRichiesto}:${item.richiesta}`;
    if (seenUnmet.has(key)) return;
    seenUnmet.add(key);
    nonRispettate.push(item);
  };

  const isEngineTarget = (rowId: string): boolean => {
    if (beforeAgentIds.has(rowId) || rowId.startsWith("r_")) return false;
    return (
      beforeEngineById.has(rowId) ||
      afterEngineById.has(rowId) ||
      orphanIds.has(rowId) ||
      migrations.has(rowId)
    );
  };

  const labelFor = (rowId: string): string =>
    asNonEmptyString(beforeEngineById.get(rowId)?.nome) ??
    asNonEmptyString(afterEngineById.get(rowId)?.nome) ??
    orphanIds.get(rowId) ??
    rowId;

  // 0. Fonte primaria: `righeMotoreNonRispettate` native di YACA v4.
  if (Array.isArray(compilePayload.righeMotoreNonRispettate)) {
    for (const rawEntry of compilePayload.righeMotoreNonRispettate) {
      const entry = asRecord(rawEntry);
      const rowId = asNonEmptyString(entry.rowId);
      if (!rowId) continue;
      const statoRichiesto = asNonEmptyString(entry.statoRichiesto);
      const richiesta: EngineRowUnmet["richiesta"] =
        statoRichiesto === "rinomina"
          ? "rinomina"
          : statoRichiesto === "ordine"
            ? "ordine"
            : "spenta";
      const esito = asNonEmptyString(entry.esito) ?? "scomparsa_non_riconciliata";
      const rowIdNuovo = migrations.get(rowId);
      pushUnmet({
        rowIdRichiesto: rowId,
        nome: asNonEmptyString(entry.nome) ?? labelFor(rowId),
        richiesta,
        esito,
        ...(rowIdNuovo ? { rowIdNuovo } : {}),
      });
    }
  }

  // 1. Spegnimenti espliciti su righe motore.
  for (const rowId of requestedOffIds) {
    if (!isEngineTarget(rowId)) continue;
    if (hiddenIds.has(rowId)) continue;
    const afterRow = afterEngineById.get(rowId);
    if (afterRow) {
      if (afterRow.stato === "accesa") {
        pushUnmet({
          rowIdRichiesto: rowId,
          nome: labelFor(rowId),
          richiesta: "spenta",
          esito: "la riga motore è rimasta accesa",
        });
      }
      continue;
    }
    const replacement = findReplacement(rowId);
    if (replacement) {
      const newId = asNonEmptyString(replacement.rowId) ?? "";
      const ref = removedRefById.get(rowId);
      if (ref && newId) ref.sostituitaDa = newId;
      if (replacement.stato !== "spenta") {
        pushUnmet({
          rowIdRichiesto: rowId,
          nome: labelFor(rowId),
          richiesta: "spenta",
          esito: `riga motore rigenerata con nuovo id "${newId}" e rimasta accesa`,
          ...(newId ? { rowIdNuovo: newId } : {}),
        });
      }
    } else if (orphanIds.has(rowId)) {
      pushUnmet({
        rowIdRichiesto: rowId,
        nome: labelFor(rowId),
        richiesta: "spenta",
        esito: "id motore orfano (sparito dopo la compilazione)",
      });
    }
  }

  // 2. Righe motore già spente rigenerate accese (copre anche `compila` senza delta).
  for (const [oldId, beforeRow] of beforeEngineById.entries()) {
    if (requestedOffIds.has(oldId)) continue;
    if (hiddenIds.has(oldId)) continue;
    if (beforeRow.stato !== "spenta" || afterEngineById.has(oldId)) continue;
    const replacement = findReplacement(oldId);
    if (!replacement) continue;
    const newId = asNonEmptyString(replacement.rowId) ?? "";
    const ref = removedRefById.get(oldId);
    if (ref && newId) ref.sostituitaDa = newId;
    if (replacement.stato === "accesa") {
      pushUnmet({
        rowIdRichiesto: oldId,
        nome: labelFor(oldId),
        richiesta: "spenta",
        esito: `riga motore spenta rigenerata con nuovo id "${newId}" e tornata accesa`,
        ...(newId ? { rowIdNuovo: newId } : {}),
      });
    }
  }

  // 3. Rinomine richieste su righe motore.
  for (const [rowId, reqNome] of requestedRenames.entries()) {
    if (!isEngineTarget(rowId)) continue;
    const afterRow = afterEngineById.get(rowId);
    if (afterRow) {
      const actualNome = asNonEmptyString(afterRow.nome) ?? "";
      if (normalizeThemeName(actualNome) !== normalizeThemeName(reqNome)) {
        pushUnmet({
          rowIdRichiesto: rowId,
          nome: labelFor(rowId),
          richiesta: "rinomina",
          esito: `nome rimasto "${actualNome}" invece di "${reqNome}"`,
          nomeRichiesto: reqNome,
          nomeEffettivo: actualNome,
        });
      }
      continue;
    }
    const replacement = findReplacement(rowId);
    if (replacement) {
      const newId = asNonEmptyString(replacement.rowId) ?? "";
      const ref = removedRefById.get(rowId);
      if (ref && newId) ref.sostituitaDa = newId;
      const actualNome = asNonEmptyString(replacement.nome) ?? "";
      if (normalizeThemeName(actualNome) !== normalizeThemeName(reqNome)) {
        pushUnmet({
          rowIdRichiesto: rowId,
          nome: labelFor(rowId),
          richiesta: "rinomina",
          esito: `riga motore rigenerata con nuovo id "${newId}" e nome "${actualNome}" invece di "${reqNome}"`,
          ...(newId ? { rowIdNuovo: newId } : {}),
          nomeRichiesto: reqNome,
          nomeEffettivo: actualNome,
        });
      }
    } else {
      pushUnmet({
        rowIdRichiesto: rowId,
        nome: labelFor(rowId),
        richiesta: "rinomina",
        esito: `id motore sparito: rinomina "${reqNome}" persa`,
        nomeRichiesto: reqNome,
      });
    }
  }

  // 4. Ordine richiesto con id motore sparito dopo la compilazione.
  if (requestedOrder !== null) {
    for (const rowId of requestedOrder) {
      if (afterAllIds.has(rowId) || !isEngineTarget(rowId)) continue;
      const replacement = findReplacement(rowId);
      const newId = replacement ? asNonEmptyString(replacement.rowId) : null;
      if (newId) {
        const ref = removedRefById.get(rowId);
        if (ref) ref.sostituitaDa = newId;
      }
      pushUnmet({
        rowIdRichiesto: rowId,
        nome: labelFor(rowId),
        richiesta: "ordine",
        esito: newId
          ? `id motore sparito e rigenerato come "${newId}"`
          : "id motore sparito dopo la compilazione",
        ...(newId ? { rowIdNuovo: newId } : {}),
      });
    }
  }

  const righeMotore: EngineRowsSummary = {
    aggiunte,
    rimosse,
    riattivate,
    nonRispettate,
    ...(nativeSpente !== null ? { spente: nativeSpente } : {}),
    ...(nativeNascoste !== null || derivedNascoste.length > 0
      ? { nascoste: resolvedNascoste }
      : {}),
    ...(nativeRigenerate.length > 0 ? { rigenerate: nativeRigenerate } : {}),
  };

  const hasIssues = nonRispettate.length > 0 || riattivate.length > 0;
  if (!hasIssues) {
    return { righeMotore, hasIssues: false };
  }

  const details: string[] = [];
  if (nonRispettate.length > 0) {
    details.push(
      `${nonRispettate.length} richiest${nonRispettate.length === 1 ? "a" : "e"} su righe motore non rispettate (${nonRispettate.map((u) => `${u.rowIdRichiesto}: ${u.richiesta}`).join(", ")})`,
    );
  }
  if (riattivate.length > 0) {
    details.push(
      `${riattivate.length} rig${riattivate.length === 1 ? "a" : "he"} motore riattivate (${riattivate.map((r) => r.rowId).join(", ")})`,
    );
  }

  return {
    righeMotore,
    hasIssues: true,
    avviso: `Attenzione righe motore: ${details.join("; ")}. Rileggi \`righe\` e riapplica le modifiche una sola volta con gli id nuovi, senza annunciare come fatto ciò che non lo è.`,
  };
}
