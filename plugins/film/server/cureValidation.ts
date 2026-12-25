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
 * Confronta gli id citati nella cura con quelli vivi (+ quelli aggiunti nello stesso batch).
 * Ritorna `null` se sono tutti validi, altrimenti il dettaglio dell'errore leggibile.
 */
export function findMissingCureRowIds(
  operazioni: readonly unknown[],
  liveRowIds: ReadonlySet<string>,
): {
  code: typeof CURE_ROW_ID_NOT_FOUND_CODE;
  missingRowIds: string[];
  message: string;
  hint: string;
} | null {
  const { referenced, addedInBatch } = collectCureRowIds(operazioni);
  if (referenced.length === 0) return null;

  const missingRowIds = referenced.filter(
    (id) => !liveRowIds.has(id) && !addedInBatch.has(id),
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
