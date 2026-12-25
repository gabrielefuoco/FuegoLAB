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
export const CURA_MAX_OPS = 60;
export const CURA_MAX_SEEDS_PER_ROW = 20;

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

export type CuraOpNascondi = {
  op: "riga.nascondi";
  rowId: string;
  nascosto?: boolean;
};

export type CuraOpSemi = {
  op: "riga.semi";
  rowId: string;
  aggiungi?: SemeCura[];
  togli?: SemeCura[];
};

export type CuraOpSemiMotore = {
  op: "riga.semiMotore";
  rowId: string;
  aggiungi?: string[];
  togli?: string[];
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
  | CuraOpNascondi
  | CuraOpSemi
  | CuraOpSemiMotore
  | CuraOpSposta
  | CuraOpUnisci
  | CuraOpSepara
  | CuraOpSvuota;

export type CureEditErrorCode =
  | "row_id_invalido"
  | "nome_vuoto"
  | "nome_troppo_lungo"
  | "stato_invalido"
  | "nascondi_solo_motore"
  | "nascondi_riga_accesa"
  | "ordine_vuoto"
  | "ordine_duplicato"
  | "ordine_id_sconosciuto"
  | "limite_righe"
  | "limite_operazioni"
  | "righe_unisci_invalide"
  | "righe_unisci_uguali"
  | "semi_motore_vuoto"
  | "seme_chiave_invalida"
  | "semi_motore_limite"
  | "semi_motore_duplicato"
  | "semi_vuoto"
  | "semi_limite"
  | "semi_duplicato"
  | "seme_invalido"
  | "delta_vuoto"
  | "delta_row_gia_esistente"
  | "delta_row_non_trovata"
  | "delta_svuota_vietato"
  | "delta_semi_vuoti"
  | "delta_semi_limite";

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
    const excess = ops.length - CURA_MAX_OPS;
    throw new CureEditError(
      "limite_operazioni",
      `La cura supera il limite massimo di ${CURA_MAX_OPS} operazioni (${ops.length}/${CURA_MAX_OPS}, ${excess} in eccesso).`,
    );
  }
}

/**
 * Valida una chiave tipizzata stretta per `riga.semiMotore` (`movie:<id>` | `tv:<id>`):
 * YACA rifiuta numeri nudi su questa operazione perché sulle righe del motore il medium
 * deve essere dichiarato esplicitamente.
 */
export function validaChiaveSemeTipizzata(raw: unknown): string {
  const parsed = parseChiaveSeme(raw);
  if (!parsed) {
    throw new CureEditError(
      "seme_chiave_invalida",
      "`riga.semiMotore` accetta solo chiavi tipizzate `movie:<id>` o `tv:<id>` (mai numeri nudi).",
    );
  }
  return chiaveSeme(parsed.medium, parsed.tmdbId);
}

function normalizeTypedSeedList(
  rawList: readonly unknown[] | undefined,
  field: "aggiungi" | "togli",
): string[] {
  if (rawList === undefined) return [];
  if (!Array.isArray(rawList)) {
    throw new CureEditError(
      "seme_chiave_invalida",
      `Il campo \`${field}\` di \`riga.semiMotore\` deve essere una lista di chiavi tipizzate.`,
    );
  }
  if (rawList.length > CURA_MAX_SEEDS_PER_ROW) {
    throw new CureEditError(
      "semi_motore_limite",
      `Il campo \`${field}\` di \`riga.semiMotore\` supera il limite di ${CURA_MAX_SEEDS_PER_ROW} semi.`,
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const key = validaChiaveSemeTipizzata(item);
    if (seen.has(key)) {
      throw new CureEditError(
        "semi_motore_duplicato",
        `Il seme "${key}" compare più di una volta in \`${field}\`.`,
      );
    }
    seen.add(key);
    out.push(key);
  }
  return out;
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
 * Aggiorna o aggiunge `riga.nascondi` per una riga del motore spenta, preservando tutte
 * le altre operazioni (12ª op YACA v5, reversibile con `nascosto: false`).
 */
export function conNascondi(
  ops: readonly CuraOperazione[],
  rowId: string,
  nascosto = true,
): CuraOperazione[] {
  const cleanId = normalizeRowId(rowId);
  if (typeof nascosto !== "boolean") {
    throw new CureEditError(
      "stato_invalido",
      "Il campo `nascosto` deve essere booleano (true/false).",
    );
  }
  const nextOp: CuraOpNascondi = { op: "riga.nascondi", rowId: cleanId, nascosto };
  const result = upsertOp(
    stripReset(ops),
    nextOp,
    (item) => item.op === "riga.nascondi" && item.rowId === cleanId,
  );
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

function stessoSemeAnteprima(
  a: { tmdbId: number; medium?: SemeMedium | null },
  b: { tmdbId: number; medium?: SemeMedium | null },
): boolean {
  if (a.medium && b.medium) {
    return a.medium === b.medium && a.tmdbId === b.tmdbId;
  }
  return a.tmdbId === b.tmdbId;
}

/**
 * Calcola l'elenco risultante dei semi di una riga dopo un delta `aggiungi`/`togli`
 * preservando l'ordine dei semi rimasti e accodando quelli aggiunti senza duplicati.
 */
export function anteprimaSemiRiga<
  T extends { tmdbId: number; medium?: SemeMedium | null },
>(
  semiAttuali: readonly T[],
  aggiungi: readonly T[],
  togli: readonly T[],
): T[] {
  const rimasti = semiAttuali.filter(
    (seed) => !togli.some((rem) => stessoSemeAnteprima(seed, rem)),
  );
  const out = [...rimasti];
  for (const add of aggiungi) {
    if (out.some((existing) => stessoSemeAnteprima(existing, add))) continue;
    out.push(add);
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

function upsertOp<T extends CuraOperazione>(
  ops: readonly CuraOperazione[],
  nextOp: T,
  matches: (item: CuraOperazione) => boolean,
): CuraOperazione[] {
  let replaced = false;
  const result: CuraOperazione[] = [];
  for (const item of ops) {
    if (matches(item)) {
      if (!replaced) {
        result.push(nextOp);
        replaced = true;
      }
      continue;
    }
    result.push(item);
  }
  if (!replaced) result.push(nextOp);
  return result;
}

function buildSemiMotoreOp(
  rowId: string,
  patch: { aggiungi?: readonly unknown[]; togli?: readonly unknown[] },
): CuraOpSemiMotore {
  const cleanId = normalizeRowId(rowId);
  const aggiungi = normalizeTypedSeedList(patch.aggiungi, "aggiungi");
  const togli = normalizeTypedSeedList(patch.togli, "togli");
  if (aggiungi.length === 0 && togli.length === 0) {
    throw new CureEditError(
      "semi_motore_vuoto",
      "`riga.semiMotore` richiede almeno un seme in `aggiungi` o `togli`.",
    );
  }
  const addSet = new Set(aggiungi);
  for (const key of togli) {
    if (addSet.has(key)) {
      throw new CureEditError(
        "semi_motore_duplicato",
        `Il seme "${key}" non può comparire sia in \`aggiungi\` sia in \`togli\`.`,
      );
    }
  }
  return {
    op: "riga.semiMotore",
    rowId: cleanId,
    ...(aggiungi.length > 0 ? { aggiungi } : {}),
    ...(togli.length > 0 ? { togli } : {}),
  };
}

function normalizeAgentSeedList(
  rawList: readonly unknown[] | undefined,
  field: "aggiungi" | "togli",
): SemeCura[] {
  if (rawList === undefined) return [];
  if (!Array.isArray(rawList)) {
    throw new CureEditError(
      "seme_invalido",
      `Il campo \`${field}\` di \`riga.semi\` deve essere una lista di semi.`,
    );
  }
  if (rawList.length > CURA_MAX_SEEDS_PER_ROW) {
    throw new CureEditError(
      "semi_limite",
      `Il campo \`${field}\` di \`riga.semi\` supera il limite di ${CURA_MAX_SEEDS_PER_ROW} semi.`,
    );
  }
  const seenKeys = new Set<string>();
  const bareIds = new Set<number>();
  const out: SemeCura[] = [];
  for (const item of rawList) {
    if (typeof item === "number") {
      if (!Number.isSafeInteger(item) || item <= 0) {
        throw new CureEditError(
          "seme_invalido",
          `Seme non valido in \`riga.semi.${field}\`: "${String(item)}".`,
        );
      }
      if (
        bareIds.has(item) ||
        seenKeys.has(chiaveSeme("movie", item)) ||
        seenKeys.has(chiaveSeme("series", item))
      ) {
        throw new CureEditError(
          "semi_duplicato",
          `Il seme TMDB ${item} compare più di una volta in \`${field}\`.`,
        );
      }
      bareIds.add(item);
      out.push(item);
      continue;
    }
    const parsed = parseChiaveSeme(item);
    if (!parsed) {
      throw new CureEditError(
        "seme_invalido",
        `Seme non valido in \`riga.semi.${field}\`: "${String(item)}". Usa un tmdbId positivo o una chiave \`movie:<id>\` | \`tv:<id>\`.`,
      );
    }
    const key = chiaveSeme(parsed.medium, parsed.tmdbId);
    if (seenKeys.has(key) || bareIds.has(parsed.tmdbId)) {
      throw new CureEditError(
        "semi_duplicato",
        `Il seme "${key}" compare più di una volta in \`${field}\`.`,
      );
    }
    seenKeys.add(key);
    out.push(key);
  }
  return out;
}

function buildSemiOp(
  rowId: string,
  patch: { aggiungi?: readonly unknown[]; togli?: readonly unknown[] },
): CuraOpSemi {
  const cleanId = normalizeRowId(rowId);
  const aggiungi = normalizeAgentSeedList(patch.aggiungi, "aggiungi");
  const togli = normalizeAgentSeedList(patch.togli, "togli");
  if (aggiungi.length === 0 && togli.length === 0) {
    throw new CureEditError(
      "semi_vuoto",
      "`riga.semi` richiede almeno un seme in `aggiungi` o `togli`.",
    );
  }
  const addSet = new Set(aggiungi.map((s) => String(s)));
  const addBareIds = new Set(
    aggiungi.filter((s): s is number => typeof s === "number"),
  );
  const addNumericIds = new Set(
    aggiungi.map((s) => (typeof s === "number" ? s : parseChiaveSeme(s)!.tmdbId)),
  );
  for (const item of togli) {
    const id = typeof item === "number" ? item : parseChiaveSeme(item)!.tmdbId;
    if (
      addSet.has(String(item)) ||
      (typeof item === "number" ? addNumericIds.has(id) : addBareIds.has(id))
    ) {
      throw new CureEditError(
        "semi_duplicato",
        `Il seme "${String(item)}" non può comparire sia in \`aggiungi\` sia in \`togli\`.`,
      );
    }
  }
  return {
    op: "riga.semi",
    rowId: cleanId,
    ...(aggiungi.length > 0 ? { aggiungi } : {}),
    ...(togli.length > 0 ? { togli } : {}),
  };
}

/**
 * Aggiunge o aggiorna `riga.semi` per una riga dell'agente (chiavi tipizzate o tmdbId
 * nudi retrocompatibili), preservando tutte le altre operazioni.
 */
export function conSemi(
  ops: readonly CuraOperazione[],
  rowId: string,
  patch: { aggiungi?: readonly SemeCura[]; togli?: readonly SemeCura[] },
): CuraOperazione[] {
  const nextOp = buildSemiOp(rowId, patch);
  const result = upsertOp(
    stripReset(ops),
    nextOp,
    (item) => item.op === "riga.semi" && item.rowId === nextOp.rowId,
  );
  assertOpsLimit(result);
  return result;
}

/**
 * Aggiunge o aggiorna `riga.semiMotore` per una riga del motore usando solo chiavi
 * tipizzate (`movie:<id>` | `tv:<id>`), preservando tutte le altre operazioni.
 */
export function conSemiMotore(
  ops: readonly CuraOperazione[],
  rowId: string,
  patch: { aggiungi?: readonly string[]; togli?: readonly string[] },
): CuraOperazione[] {
  const nextOp = buildSemiMotoreOp(rowId, patch);
  const result = upsertOp(
    stripReset(ops),
    nextOp,
    (item) => item.op === "riga.semiMotore" && item.rowId === nextOp.rowId,
  );
  assertOpsLimit(result);
  return result;
}

export interface CuraDeltaInput {
  aggiungiRiga?: {
    rowId?: string;
    nome: string;
    semi: SemeCura[];
  };
  modificaRiga?: {
    rowId: string;
    nome?: string;
    semi?: SemeCura[];
    acceso?: boolean;
  };
  rimuoviRiga?: {
    rowId: string;
  };
  nascondiRiga?: {
    rowId: string;
    nascosto?: boolean;
  };
  ordina?: string[];
  operazioni?: CuraOperazione[];
}

function extractLiveRowSeedKeys(row: Record<string, unknown>): string[] {
  const rawChiavi = Array.isArray(row.semiChiavi) ? row.semiChiavi : [];
  if (rawChiavi.length > 0) {
    const out: string[] = [];
    for (const raw of rawChiavi) {
      const parsed = parseChiaveSeme(raw);
      if (parsed) out.push(chiaveSeme(parsed.medium, parsed.tmdbId));
    }
    if (out.length > 0) return out;
  }
  const medium: SemeMedium | null =
    row.medium === "series" || row.medium === "tv"
      ? "series"
      : row.medium === "movie"
        ? "movie"
        : null;
  const rawSemi = Array.isArray(row.semi) ? row.semi : [];
  const out: string[] = [];
  for (const raw of rawSemi) {
    const parsed = parseChiaveSeme(raw);
    if (parsed) {
      out.push(chiaveSeme(parsed.medium, parsed.tmdbId));
    } else if (medium && typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
      out.push(chiaveSeme(medium, raw));
    }
  }
  return out;
}

function seedComparableIdentity(
  raw: SemeCura,
  currentKeys: readonly string[],
): string {
  const parsed = parseChiaveSeme(raw);
  if (parsed) return chiaveSeme(parsed.medium, parsed.tmdbId);
  if (typeof raw === "number") {
    const matches = currentKeys.filter((key) => {
      const p = parseChiaveSeme(key);
      return p !== null && p.tmdbId === raw;
    });
    if (matches.length === 1) return matches[0]!;
    return `#${raw}`;
  }
  return String(raw).trim();
}

function validateDeltaSeedArray(raw: unknown, label: string): SemeCura[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new CureEditError(
      "delta_semi_vuoti",
      `${label} richiede almeno un seme.`,
    );
  }
  if (raw.length > CURA_MAX_SEEDS_PER_ROW) {
    throw new CureEditError(
      "delta_semi_limite",
      `${label} supera il limite massimo di ${CURA_MAX_SEEDS_PER_ROW} semi per riga.`,
    );
  }
  return [...raw] as SemeCura[];
}

function cloneOp(op: CuraOperazione): CuraOperazione {
  if (op.op === "riga.ordina") return { op: "riga.ordina", ids: [...op.ids] };
  if (op.op === "riga.aggiungi") {
    return {
      op: "riga.aggiungi",
      ...(op.rowId ? { rowId: op.rowId } : {}),
      nome: op.nome,
      semi: [...op.semi],
    };
  }
  if (op.op === "riga.semi") {
    return {
      op: "riga.semi",
      rowId: op.rowId,
      ...(op.aggiungi && op.aggiungi.length > 0 ? { aggiungi: [...op.aggiungi] } : {}),
      ...(op.togli && op.togli.length > 0 ? { togli: [...op.togli] } : {}),
    };
  }
  if (op.op === "riga.semiMotore") {
    return {
      op: "riga.semiMotore",
      rowId: op.rowId,
      ...(op.aggiungi && op.aggiungi.length > 0 ? { aggiungi: [...op.aggiungi] } : {}),
      ...(op.togli && op.togli.length > 0 ? { togli: [...op.togli] } : {}),
    };
  }
  if (op.op === "riga.unisci") {
    return { op: "riga.unisci", righe: [op.righe[0], op.righe[1]], nome: op.nome };
  }
  if (op.op === "riga.separa") {
    return { op: "riga.separa", rowId: op.rowId, nome: op.nome, semi: [...op.semi] };
  }
  if (op.op === "riga.nascondi") {
    return {
      op: "riga.nascondi",
      rowId: op.rowId,
      ...(op.nascosto !== undefined ? { nascosto: op.nascosto } : {}),
    };
  }
  return { ...op };
}

function samePair(a: readonly [string, string], b: readonly [string, string]): boolean {
  return (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
}

function removeAgentRowOps(
  ops: readonly CuraOperazione[],
  rowId: string,
): CuraOperazione[] {
  const out: CuraOperazione[] = [];
  for (const item of ops) {
    if (
      (item.op === "riga.aggiungi" ||
        item.op === "riga.rinomina" ||
        item.op === "riga.stato" ||
        item.op === "riga.semi" ||
        item.op === "riga.semiMotore" ||
        item.op === "riga.togli" ||
        item.op === "riga.nascondi" ||
        item.op === "riga.separa") &&
      item.rowId === rowId
    ) {
      continue;
    }
    if (item.op === "riga.sposta" && (item.da === rowId || item.a === rowId)) {
      continue;
    }
    if (item.op === "riga.unisci" && item.righe.includes(rowId)) {
      continue;
    }
    if (item.op === "riga.ordina") {
      const filtered = item.ids.filter((id) => id !== rowId);
      if (filtered.length > 0) {
        out.push({ op: "riga.ordina", ids: filtered });
      }
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * Applica un delta strutturato alla cura corrente preservando tutte le operazioni non toccate.
 *
 * Perché: evita che l'agente debba riscrivere 18–23 operazioni a ogni ritocco (riducendo il
 * rischio di perdere righe esistenti). Il controllo sul limite di 60 operazioni avviene solo
 * alla fine, così rimuovere una riga e aggiungerne un'altra nello stesso delta resta valido.
 */
export function applicaDeltaCura(
  currentOps: readonly CuraOperazione[],
  liveRowsById: ReadonlyMap<string, Record<string, unknown>>,
  delta: CuraDeltaInput,
): CuraOperazione[] {
  const hasRawOps = Array.isArray(delta.operazioni) && delta.operazioni.length > 0;
  if (
    delta.aggiungiRiga === undefined &&
    delta.modificaRiga === undefined &&
    delta.rimuoviRiga === undefined &&
    delta.nascondiRiga === undefined &&
    delta.ordina === undefined &&
    !hasRawOps
  ) {
    throw new CureEditError(
      "delta_vuoto",
      "Indica almeno una modifica: `aggiungiRiga`, `modificaRiga`, `rimuoviRiga`, `nascondiRiga`, `ordina` o `operazioni`.",
    );
  }

  if (delta.operazioni?.some((item) => item.op === "cura.svuota")) {
    throw new CureEditError(
      "delta_svuota_vietato",
      "`cura.svuota` non è ammesso in `modifica_cura`: usa `scrivi_cura` con `[{ op: \"cura.svuota\" }]` per aprire la card di conferma.",
    );
  }

  let ops: CuraOperazione[] = stripReset(currentOps).map(cloneOp);

  const findAddIndex = (id: string) =>
    ops.findIndex((item) => item.op === "riga.aggiungi" && item.rowId === id);

  const resolveOrigin = (id: string): "agente" | "motore" | null | undefined => {
    if (findAddIndex(id) !== -1) return "agente";
    const live = liveRowsById.get(id);
    if (!live) return undefined;
    if (live.origine === "motore") return "motore";
    if (live.origine === "agente") return "agente";
    return null;
  };

  if (delta.aggiungiRiga) {
    const cleanName = validaNomeRiga(delta.aggiungiRiga.nome);
    const cleanId =
      delta.aggiungiRiga.rowId !== undefined
        ? normalizeRowId(delta.aggiungiRiga.rowId)
        : undefined;
    if (cleanId && (findAddIndex(cleanId) !== -1 || liveRowsById.has(cleanId))) {
      throw new CureEditError(
        "delta_row_gia_esistente",
        `La riga "${cleanId}" esiste già: usa \`modificaRiga\` per aggiornarla.`,
      );
    }
    const semi = validateDeltaSeedArray(delta.aggiungiRiga.semi, "`aggiungiRiga.semi`");
    ops.push({
      op: "riga.aggiungi",
      ...(cleanId ? { rowId: cleanId } : {}),
      nome: cleanName,
      semi,
    });
  }

  if (delta.modificaRiga) {
    const mod = delta.modificaRiga;
    const cleanId = normalizeRowId(mod.rowId);
    if (mod.nome === undefined && mod.semi === undefined && mod.acceso === undefined) {
      throw new CureEditError(
        "delta_vuoto",
        "Indica almeno un campo in `modificaRiga`: `nome`, `semi` o `acceso`.",
      );
    }
    const origin = resolveOrigin(cleanId);
    if (origin === undefined) {
      throw new CureEditError(
        "delta_row_non_trovata",
        `La riga "${cleanId}" non esiste nella cura né nelle righe correnti: rileggi \`righe\` e \`cura\`.`,
      );
    }

    if (mod.nome !== undefined) {
      const cleanName = validaNomeRiga(mod.nome);
      const addIdx = findAddIndex(cleanId);
      if (addIdx !== -1) {
        const existingAdd = ops[addIdx] as CuraOpAggiungi;
        ops[addIdx] = { ...existingAdd, nome: cleanName };
        ops = ops.filter(
          (item) => !(item.op === "riga.rinomina" && item.rowId === cleanId),
        );
      } else {
        ops = upsertOp(
          ops,
          { op: "riga.rinomina", rowId: cleanId, nome: cleanName },
          (item) => item.op === "riga.rinomina" && item.rowId === cleanId,
        );
      }
    }

    if (mod.acceso !== undefined) {
      if (typeof mod.acceso !== "boolean") {
        throw new CureEditError(
          "stato_invalido",
          "Lo stato della riga deve essere acceso o spento.",
        );
      }
      ops = upsertOp(
        ops,
        { op: "riga.stato", rowId: cleanId, acceso: mod.acceso },
        (item) => item.op === "riga.stato" && item.rowId === cleanId,
      );
    }

    if (mod.semi !== undefined) {
      const newSemi = validateDeltaSeedArray(mod.semi, "`modificaRiga.semi`");
      const addIdx = findAddIndex(cleanId);
      if (addIdx !== -1) {
        const existingAdd = ops[addIdx] as CuraOpAggiungi;
        ops[addIdx] = { ...existingAdd, semi: newSemi };
        ops = ops.filter((item) => !(item.op === "riga.semi" && item.rowId === cleanId));
      } else if (origin === "motore") {
        const typedNew = newSemi.map((s) => validaChiaveSemeTipizzata(s));
        const live = liveRowsById.get(cleanId);
        const currentKeys = live ? extractLiveRowSeedKeys(live) : [];
        const currentSet = new Set(currentKeys);
        const newSet = new Set(typedNew);
        const aggiungi = typedNew.filter((k) => !currentSet.has(k));
        const togli = currentKeys.filter((k) => !newSet.has(k));
        ops = ops.filter(
          (item) => !(item.op === "riga.semiMotore" && item.rowId === cleanId),
        );
        if (aggiungi.length > 0 || togli.length > 0) {
          ops.push(buildSemiMotoreOp(cleanId, { aggiungi, togli }));
        }
      } else {
        const live = liveRowsById.get(cleanId);
        const currentKeys = live ? extractLiveRowSeedKeys(live) : [];
        const currentSet = new Set(currentKeys);
        const nextIds = new Set(
          newSemi.map((s) => seedComparableIdentity(s, currentKeys)),
        );
        const aggiungi = newSemi.filter(
          (s) => !currentSet.has(seedComparableIdentity(s, currentKeys)),
        );
        const togli = currentKeys.filter((k) => !nextIds.has(k));
        ops = ops.filter((item) => !(item.op === "riga.semi" && item.rowId === cleanId));
        if (aggiungi.length > 0 || togli.length > 0) {
          ops.push({
            op: "riga.semi",
            rowId: cleanId,
            ...(aggiungi.length > 0 ? { aggiungi } : {}),
            ...(togli.length > 0 ? { togli } : {}),
          });
        }
      }
    }
  }

  if (delta.rimuoviRiga) {
    const cleanId = normalizeRowId(delta.rimuoviRiga.rowId);
    const origin = resolveOrigin(cleanId);
    if (origin === undefined) {
      throw new CureEditError(
        "delta_row_non_trovata",
        `La riga "${cleanId}" non esiste nella cura né nelle righe correnti: rileggi \`righe\` e \`cura\`.`,
      );
    }
    if (origin === "motore") {
      // Una riga del motore non si cancella: viene spenta tramite `riga.stato`.
      ops = ops.filter((item) => !(item.op === "riga.togli" && item.rowId === cleanId));
      ops = upsertOp(
        ops,
        { op: "riga.stato", rowId: cleanId, acceso: false },
        (item) => item.op === "riga.stato" && item.rowId === cleanId,
      );
    } else {
      ops = removeAgentRowOps(ops, cleanId);
    }
  }

  if (delta.nascondiRiga) {
    const cleanId = normalizeRowId(delta.nascondiRiga.rowId);
    const nascosto = delta.nascondiRiga.nascosto ?? true;
    if (typeof nascosto !== "boolean") {
      throw new CureEditError(
        "stato_invalido",
        "Il campo `nascosto` deve essere booleano (true/false).",
      );
    }
    const origin = resolveOrigin(cleanId);
    const existingNascondi = ops.find(
      (item): item is CuraOpNascondi =>
        item.op === "riga.nascondi" && item.rowId === cleanId,
    );
    if (origin === "agente") {
      throw new CureEditError(
        "nascondi_solo_motore",
        `La riga "${cleanId}" è dell'agente: \`riga.nascondi\` vale solo per le righe del motore. Usa \`rimuoviRiga\` o \`riga.togli\`.`,
      );
    }
    if (!nascosto) {
      // Una riga già nascosta esce da `/rows`: la troviamo nella cura corrente.
      if (origin === undefined && !existingNascondi) {
        throw new CureEditError(
          "delta_row_non_trovata",
          `La riga "${cleanId}" non esiste nella cura né nelle righe correnti: rileggi \`righe\` e \`cura\`.`,
        );
      }
      ops = upsertOp(
        ops,
        { op: "riga.nascondi", rowId: cleanId, nascosto: false },
        (item) => item.op === "riga.nascondi" && item.rowId === cleanId,
      );
    } else {
      if (origin === undefined) {
        if (existingNascondi && existingNascondi.nascosto !== false) {
          // Idempotente: riga motore già nascosta nella cura precedente.
          ops = upsertOp(
            ops,
            { op: "riga.nascondi", rowId: cleanId, nascosto: true },
            (item) => item.op === "riga.nascondi" && item.rowId === cleanId,
          );
        } else {
          throw new CureEditError(
            "delta_row_non_trovata",
            `La riga "${cleanId}" non esiste nella cura né nelle righe correnti: rileggi \`righe\` e \`cura\`.`,
          );
        }
      } else {
        // Verifica lo stato effettivo (tenendo conto di eventuali `riga.stato`/`riga.togli` già in cura).
        let effectiveState: "accesa" | "spenta" =
          liveRowsById.get(cleanId)?.stato === "spenta" ? "spenta" : "accesa";
        for (const item of ops) {
          if (item.op === "riga.stato" && item.rowId === cleanId) {
            effectiveState = item.acceso ? "accesa" : "spenta";
          } else if (item.op === "riga.togli" && item.rowId === cleanId) {
            effectiveState = "spenta";
          }
        }
        if (effectiveState !== "spenta") {
          throw new CureEditError(
            "nascondi_riga_accesa",
            `La riga del motore "${cleanId}" è accesa: spegnila prima con \`riga.stato\` ({ rowId: "${cleanId}", acceso: false }) prima di nasconderla.`,
          );
        }
        ops = upsertOp(
          ops,
          { op: "riga.nascondi", rowId: cleanId, nascosto: true },
          (item) => item.op === "riga.nascondi" && item.rowId === cleanId,
        );
      }
    }
  }

  if (hasRawOps) {
    for (const rawOp of delta.operazioni!) {
      const op = cloneOp(rawOp);
      if (op.op === "riga.stato") {
        ops = upsertOp(
          ops,
          op,
          (item) => item.op === "riga.stato" && item.rowId === op.rowId,
        );
      } else if (op.op === "riga.rinomina") {
        ops = upsertOp(
          ops,
          { op: "riga.rinomina", rowId: normalizeRowId(op.rowId), nome: validaNomeRiga(op.nome) },
          (item) => item.op === "riga.rinomina" && item.rowId === op.rowId.trim(),
        );
      } else if (op.op === "riga.ordina") {
        ops = upsertOp(ops, op, (item) => item.op === "riga.ordina");
      } else if (op.op === "riga.semi") {
        ops = upsertOp(
          ops,
          op,
          (item) => item.op === "riga.semi" && item.rowId === op.rowId,
        );
      } else if (op.op === "riga.semiMotore") {
        const cleanOp = buildSemiMotoreOp(op.rowId, {
          aggiungi: op.aggiungi,
          togli: op.togli,
        });
        ops = upsertOp(
          ops,
          cleanOp,
          (item) => item.op === "riga.semiMotore" && item.rowId === cleanOp.rowId,
        );
      } else if (op.op === "riga.togli") {
        ops = upsertOp(
          ops,
          op,
          (item) => item.op === "riga.togli" && item.rowId === op.rowId,
        );
      } else if (op.op === "riga.nascondi") {
        const cleanId = normalizeRowId(op.rowId);
        if (op.nascosto !== undefined && typeof op.nascosto !== "boolean") {
          throw new CureEditError(
            "stato_invalido",
            "Il campo `nascosto` deve essere booleano (true/false).",
          );
        }
        const nextNascondi: CuraOpNascondi = {
          op: "riga.nascondi",
          rowId: cleanId,
          ...(op.nascosto !== undefined ? { nascosto: op.nascosto } : {}),
        };
        ops = upsertOp(
          ops,
          nextNascondi,
          (item) => item.op === "riga.nascondi" && item.rowId === cleanId,
        );
      } else if (op.op === "riga.aggiungi") {
        if (op.rowId) {
          ops = upsertOp(
            ops,
            op,
            (item) => item.op === "riga.aggiungi" && item.rowId === op.rowId,
          );
        } else {
          ops.push(op);
        }
      } else if (op.op === "riga.unisci") {
        ops = upsertOp(
          ops,
          op,
          (item) => item.op === "riga.unisci" && samePair(item.righe, op.righe),
        );
      } else if (op.op === "riga.sposta") {
        ops = upsertOp(
          ops,
          op,
          (item) =>
            item.op === "riga.sposta" &&
            item.da === op.da &&
            item.a === op.a &&
            String(item.seme) === String(op.seme),
        );
      } else if (op.op === "riga.separa") {
        ops = upsertOp(
          ops,
          op,
          (item) =>
            item.op === "riga.separa" &&
            item.rowId === op.rowId &&
            item.nome === op.nome,
        );
      } else {
        ops.push(op);
      }
    }
  }

  if (delta.ordina !== undefined) {
    if (!Array.isArray(delta.ordina) || delta.ordina.length === 0) {
      throw new CureEditError("ordine_vuoto", "Indica almeno una riga da ordinare.");
    }
    if (delta.ordina.length > CURA_MAX_ROWS) {
      throw new CureEditError(
        "limite_righe",
        `L'ordine supera il limite massimo di ${CURA_MAX_ROWS} righe.`,
      );
    }
    const seen = new Set<string>();
    const cleanedIds: string[] = [];
    for (const rawId of delta.ordina) {
      const id = normalizeRowId(rawId);
      if (seen.has(id)) {
        throw new CureEditError(
          "ordine_duplicato",
          `La riga "${id}" compare più di una volta nell'ordine.`,
        );
      }
      seen.add(id);
      cleanedIds.push(id);
    }
    ops = upsertOp(
      ops,
      { op: "riga.ordina", ids: cleanedIds },
      (item) => item.op === "riga.ordina",
    );
  }

  assertOpsLimit(ops);
  return ops;
}
