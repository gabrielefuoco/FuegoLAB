/**
 * Funzioni pure di composizione delle operazioni della cura YACA (ticket 09).
 *
 * YACA applica la regola «la cura modifica, non sostituisce», ma `PUT /api/agent/v1/cure`
 * sostituisce l'intero elenco di operazioni: partendo sempre dalle operazioni correnti
 * restituite da `GET /cure`, aggiorniamo/aggiungiamo solo l'operazione interessata e
 * preserviamo tutte le altre (es. `riga.aggiungi`, macro, ecc.).
 */

export const CURA_ROW_NAME_MAX = 32;
export const CURA_MAX_ROWS = 24;
export const CURA_MAX_OPS = 30;

/**
 * Seme di una cura YACA: il `tmdbId` nudo (retrocompatibile: YACA lo risolve univocamente)
 * oppure la chiave canonica tipizzata `movie:<id>` | `tv:<id>`.
 *
 * Perché serve la chiave: TMDB condivide gli id numerici fra film e serie (1420 è sia
 * *Breakfast on Pluto* sia *New Girl*), quindi il numero nudo è ambiguo mentre la chiave
 * dichiara il medium e YACA non deve indovinare.
 */
export type SemeCura = number | string;

/** Pattern stretto della chiave tipizzata accettata da YACA (`movie:<id>` | `tv:<id>`). */
export const SEME_CHIAVE_PATTERN = "^(movie|tv):[1-9][0-9]*$";

export type SemeMedium = "movie" | "series";

/** Chiave canonica come la vuole YACA: `movie:<id>` per i film, `tv:<id>` per le serie. */
export function chiaveSeme(medium: SemeMedium, tmdbId: number): string {
  return `${medium === "series" ? "tv" : "movie"}:${tmdbId}`;
}

/**
 * Legge una chiave tipizzata `movie:<id>` / `tv:<id>` (solo la forma stretta di YACA:
 * minuscolo, cifre positive). Ritorna `null` su qualunque altra forma.
 */
export function parseChiaveSeme(
  raw: unknown,
): { medium: SemeMedium; tmdbId: number } | null {
  if (typeof raw !== "string") return null;
  const match = raw.trim().match(/^(movie|tv):([1-9]\d*)$/);
  if (!match) return null;
  const tmdbId = Number(match[2]);
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
  return { medium: match[1] === "tv" ? "series" : "movie", tmdbId };
}

/**
 * Identità canonica di un seme per confronti e deduplica: la chiave tipizzata quando il
 * medium è noto, altrimenti il solo id numerico. `movie:1420` e `tv:1420` restano distinti.
 */
export function identitaSeme(seme: {
  tmdbId: number;
  medium?: SemeMedium | null;
}): string {
  return seme.medium ? chiaveSeme(seme.medium, seme.tmdbId) : `#${seme.tmdbId}`;
}

export type CuraOpRinomina = {
  op: "riga.rinomina";
  rowId: string;
  nome: string;
};

export type CuraOpStato = {
  op: "riga.stato";
  rowId: string;
  acceso: boolean;
};

export type CuraOpOrdina = {
  op: "riga.ordina";
  ids: string[];
};

export type CuraOpAggiungi = {
  op: "riga.aggiungi";
  rowId?: string;
  nome: string;
  semi: SemeCura[];
};

export type CuraOpTogli = {
  op: "riga.togli";
  rowId: string;
};

export type CuraOpSemi = {
  op: "riga.semi";
  rowId: string;
  aggiungi?: SemeCura[];
  togli?: SemeCura[];
};

export type CuraOpSposta = {
  op: "riga.sposta";
  seme: SemeCura;
  da: string;
  a: string;
};

export type CuraOpUnisci = {
  op: "riga.unisci";
  righe: [string, string];
  nome: string;
};

export type CuraOpSepara = {
  op: "riga.separa";
  rowId: string;
  nome: string;
  semi: SemeCura[];
};

export type CuraOpSvuota = {
  op: "cura.svuota";
};

export type CuraOperazione =
  | CuraOpRinomina
  | CuraOpStato
  | CuraOpOrdina
  | CuraOpAggiungi
  | CuraOpTogli
  | CuraOpSemi
  | CuraOpSposta
  | CuraOpUnisci
  | CuraOpSepara
  | CuraOpSvuota;

export type CureEditErrorCode =
  | "row_id_invalido"
  | "nome_vuoto"
  | "nome_troppo_lungo"
  | "stato_invalido"
  | "ordine_vuoto"
  | "ordine_duplicato"
  | "ordine_id_sconosciuto"
  | "limite_righe"
  | "limite_operazioni"
  | "righe_unisci_invalide"
  | "righe_unisci_uguali";

export class CureEditError extends Error {
  readonly code: CureEditErrorCode;

  constructor(code: CureEditErrorCode, message: string) {
    super(message);
    this.name = "CureEditError";
    this.code = code;
  }
}

function normalizeRowId(raw: string): string {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!clean) {
    throw new CureEditError("row_id_invalido", "Identificativo riga mancante.");
  }
  return clean;
}

/**
 * Rimuove `cura.svuota` quando si aggiunge un'operazione specifica: in YACA
 * `cura.svuota` deve essere l'unica operazione della richiesta, quindi non può coesistere
 * con nuove modifiche puntuali.
 */
function stripReset(ops: readonly CuraOperazione[]): CuraOperazione[] {
  return ops.filter((item) => item.op !== "cura.svuota");
}

function assertOpsLimit(ops: readonly CuraOperazione[]): void {
  if (ops.length > CURA_MAX_OPS) {
    throw new CureEditError(
      "limite_operazioni",
      `La cura supera il limite massimo di ${CURA_MAX_OPS} operazioni.`,
    );
  }
}

/**
 * Valida e normalizza il nuovo nome di una riga (trim, non vuoto, max 32 caratteri).
 */
export function validaNomeRiga(nome: string): string {
  const trimmed = typeof nome === "string" ? nome.trim() : "";
  if (!trimmed) {
    throw new CureEditError("nome_vuoto", "Inserisci un nome per la riga.");
  }
  if (trimmed.length > CURA_ROW_NAME_MAX) {
    throw new CureEditError(
      "nome_troppo_lungo",
      `Il nome non può superare i ${CURA_ROW_NAME_MAX} caratteri.`,
    );
  }
  return trimmed;
}

/**
 * Aggiorna o aggiunge `riga.stato` per `rowId`, preservando tutte le altre operazioni.
 * Costruisce un oggetto nuovo privo di campi extra.
 */
export function conStato(
  ops: readonly CuraOperazione[],
  rowId: string,
  acceso: boolean,
): CuraOperazione[] {
  const cleanId = normalizeRowId(rowId);
  if (typeof acceso !== "boolean") {
    throw new CureEditError(
      "stato_invalido",
      "Lo stato della riga deve essere acceso o spento.",
    );
  }

  const nextOp: CuraOpStato = { op: "riga.stato", rowId: cleanId, acceso };
  const base = stripReset(ops);
  let replaced = false;
  const result: CuraOperazione[] = [];

  for (const item of base) {
    if (item.op === "riga.stato" && item.rowId === cleanId) {
      if (!replaced) {
        result.push(nextOp);
        replaced = true;
      }
      // Eventuali duplicati preesistenti sullo stesso rowId vengono collassati.
      continue;
    }
    result.push(item);
  }

  if (!replaced) result.push(nextOp);
  assertOpsLimit(result);
  return result;
}

/**
 * Aggiorna o aggiunge `riga.rinomina` per `rowId`, preservando tutte le altre operazioni.
 * Applica trim e verifica il limite di 32 caratteri imposto da YACA.
 */
export function conNome(
  ops: readonly CuraOperazione[],
  rowId: string,
  nome: string,
): CuraOperazione[] {
  const cleanId = normalizeRowId(rowId);
  const cleanName = validaNomeRiga(nome);

  const nextOp: CuraOpRinomina = {
    op: "riga.rinomina",
    rowId: cleanId,
    nome: cleanName,
  };
  const base = stripReset(ops);
  let replaced = false;
  const result: CuraOperazione[] = [];

  for (const item of base) {
    if (item.op === "riga.rinomina" && item.rowId === cleanId) {
      if (!replaced) {
        result.push(nextOp);
        replaced = true;
      }
      continue;
    }
    result.push(item);
  }

  if (!replaced) result.push(nextOp);
  assertOpsLimit(result);
  return result;
}

/**
 * Imposta o sostituisce `riga.ordina` con gli id normalizzati nell'ordine nuovo.
 * Se viene passato `validRowIds`, rifiuta qualunque id che non appartenga alle righe note.
 */
export function conOrdine(
  ops: readonly CuraOperazione[],
  ids: readonly string[],
  validRowIds?: readonly string[],
): CuraOperazione[] {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new CureEditError(
      "ordine_vuoto",
      "Indica almeno una riga da ordinare.",
    );
  }
  if (ids.length > CURA_MAX_ROWS) {
    throw new CureEditError(
      "limite_righe",
      `L'ordine supera il limite massimo di ${CURA_MAX_ROWS} righe.`,
    );
  }

  const allowed =
    validRowIds !== undefined
      ? new Set(validRowIds.map((id) => normalizeRowId(id)))
      : null;

  const seen = new Set<string>();
  const cleanedIds: string[] = [];
  for (const rawId of ids) {
    const id = normalizeRowId(rawId);
    if (seen.has(id)) {
      throw new CureEditError(
        "ordine_duplicato",
        `La riga "${id}" compare più di una volta nell'ordine.`,
      );
    }
    if (allowed && !allowed.has(id)) {
      throw new CureEditError(
        "ordine_id_sconosciuto",
        `Riga sconosciuta nell'ordine: "${id}".`,
      );
    }
    seen.add(id);
    cleanedIds.push(id);
  }

  const nextOp: CuraOpOrdina = { op: "riga.ordina", ids: cleanedIds };
  const base = stripReset(ops);
  let replaced = false;
  const result: CuraOperazione[] = [];

  for (const item of base) {
    if (item.op === "riga.ordina") {
      if (!replaced) {
        result.push(nextOp);
        replaced = true;
      }
      continue;
    }
    result.push(item);
  }

  if (!replaced) result.push(nextOp);
  assertOpsLimit(result);
  return result;
}

/**
 * Unisce le liste di semi di due righe preservando l'ordine e rimuovendo i duplicati
 * sull'identità canonica (`movie:1420` e `tv:1420` restano distinti).
 */
export function unisciSemiAnteprima<
  T extends { tmdbId: number; medium?: SemeMedium | null },
>(semiPrima: readonly T[], semiSeconda: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const seed of [...semiPrima, ...semiSeconda]) {
    const key = identitaSeme(seed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(seed);
  }
  return out;
}

/**
 * Aggiunge o aggiorna `riga.unisci` per fondere due righe diverse nella prima con il nuovo
 * nome (validato con trim e limite di 32 caratteri), preservando le altre operazioni.
 */
export function conUnisci(
  ops: readonly CuraOperazione[],
  righe: readonly [string, string],
  nome: string,
): CuraOperazione[] {
  if (!Array.isArray(righe) || righe.length !== 2) {
    throw new CureEditError(
      "righe_unisci_invalide",
      "Indica esattamente due righe da unire.",
    );
  }
  const prima = normalizeRowId(righe[0]);
  const seconda = normalizeRowId(righe[1]);
  if (prima === seconda) {
    throw new CureEditError(
      "righe_unisci_uguali",
      "Scegli due righe diverse da unire.",
    );
  }
  const cleanName = validaNomeRiga(nome);

  const nextOp: CuraOpUnisci = {
    op: "riga.unisci",
    righe: [prima, seconda],
    nome: cleanName,
  };
  const base = stripReset(ops);
  let replaced = false;
  const result: CuraOperazione[] = [];

  for (const item of base) {
    if (
      item.op === "riga.unisci" &&
      ((item.righe[0] === prima && item.righe[1] === seconda) ||
        (item.righe[0] === seconda && item.righe[1] === prima))
    ) {
      if (!replaced) {
        result.push(nextOp);
        replaced = true;
      }
      continue;
    }
    result.push(item);
  }

  if (!replaced) result.push(nextOp);
  assertOpsLimit(result);
  return result;
}

/**
 * Sposta un elemento di una posizione in su o in giù senza mutare la lista originale.
 */
export function muoviRiga(
  ids: readonly string[],
  rowId: string,
  direzione: "su" | "giu",
): string[] {
  const index = ids.indexOf(rowId);
  if (index === -1) return [...ids];
  const target = direzione === "su" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}
