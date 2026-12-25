import crypto from "node:crypto";
import { Type, type Static } from "typebox";
import { buildDedupeKey } from "@core/hitl/dedupeKey";
import { HitlConflictError } from "@core/hitl/errors";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import type { HitlHandler } from "@core/registry/types";
import {
  CURA_MAX_OPS,
  CURA_MAX_ROWS,
  CURA_ROW_NAME_MAX,
  CureEditError,
  anteprimaSemiRiga,
  chiaveSeme,
  conNome,
  conOrdine,
  conSemi,
  conSemiMotore,
  conStato,
  conUnisci,
  validaNomeRiga,
  type CuraOperazione,
  type SemeCura,
} from "../shared/cureEditing";
import {
  filmCureTopic,
  filmCureTopics,
  filmProfileDeleteTopics,
  filmProfileTypeChangeTopics,
  filmStremioAddonTopics,
  type FilmTopicInvalidator,
} from "./invalidation";
import {
  YACA_STREMIO_ADDON_ID,
  deletePendingAddonInstallUrl,
  peekPendingAddonInstallUrl,
  sanitizeAddonItem,
  sanitizeAddonMessage,
  sanitizeSnapshotItem,
} from "./stremioAddon";
import {
  YacaApiError,
  isYacaProfileTipo,
  type YacaClient,
  type YacaProfileTipo,
} from "./yacaClient";

/**
 * Azioni HITL del plugin YACA (`film`) e **natura** di ciascuna card (ticket film-v2/01, 04):
 * - `film.elimina_profilo` (ticket 12): eliminazione irreversibile di un profilo-persona,
 *   `confirm` — l'agente propone, aspetta (`hitl_wait`) e la card scade se il profilo cambia
 *   (topic `film:profilo:<id>` + `film:cure:<id>`).
 * - `film.cambia_tipo_profilo` (film-v3/09): cambio tipo profilo (`generale | anime | bambini`),
 *   `confirm` — YACA elimina le istantanee del profilo lasciando la cura, quindi si propone e
 *   si aspetta (`hitl_wait`; topic `film:profilo:<id>` + `film:cure:<id>`).
 * - `film.svuota_cura` (ticket film-v2/04): reset della cura (`cura.svuota`), `confirm` —
 *   azzerare la home è distruttivo, si propone e si aspetta (topic `film:cure:<profilo>`).
 * - `film.voti` (ticket 07): voti sui titoli visti senza voto, `post` — si accumula, l'utente
 *   lo compila quando vuole, l'agente va avanti senza aspettare. Nessun topic: i voti
 *   scrivono segnali, non uno stato che un'azione diretta possa cambiare.
 * - `film.proposta` (ticket 08): proposta spontanea di modifica riga con card modificabile,
 *   `post` con topic `film:cure:<profilo>` — non blocca, ma se nel frattempo la cura cambia
 *   a mano (tool o pannello) la card diventa `expired`: non descrive più la home reale.
 *
 * Tutte le chiamate HTTP verso YACA vivono in `plan` (async, fuori dalla transazione
 * SQLite del Core); `commit` resta sincrono e restituisce la ricevuta. Se l'utente
 * annulla la card, `plan` e `commit` non girano mai e YACA non viene toccato.
 */
export const FILM_DELETE_PROFILE_ACTION_TYPE = "film.elimina_profilo";
export const FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE = "film.cambia_tipo_profilo";
export const FILM_VOTES_ACTION_TYPE = "film.voti";
export const FILM_PROPOSAL_ACTION_TYPE = "film.proposta";
export const FILM_EMPTY_CURE_ACTION_TYPE = "film.svuota_cura";
export const FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE = "film.rimuovi_item_stremio";
export const FILM_REPAIR_STREMIO_LIBRARY_ACTION_TYPE = "film.ripara_libreria_stremio";
export const FILM_RESTORE_STREMIO_LIBRARY_ACTION_TYPE = "film.ripristina_libreria_stremio";
export const FILM_STREMIO_ADDON_ACTION_TYPE = "film.addon_stremio";
export const FILM_STREMIO_PROFILE_ADDON_ACTION_TYPE = "film.addon_profilo_stremio";
export const FILM_VOTES_MAX_ITEMS = 5;
export const FILM_PROPOSAL_MAX_SEEDS = 20;
export const AGENT_ROW_ID_REGEX = /^r_[A-Za-z0-9_-]{1,64}$/;

export const FILM_PROPOSAL_TYPES = [
  "crea",
  "rinomina",
  "stato",
  "ordina",
  "separa",
  "unisci",
  "semi",
] as const;

export type FilmProposalType = (typeof FILM_PROPOSAL_TYPES)[number];

export const FilmMediumSchema = Type.Union([
  Type.Literal("movie"),
  Type.Literal("series"),
]);

/** Medium di un titolo nella card (`movie` | `series`), derivato dallo schema TypeBox. */
export type FilmMedium = Static<typeof FilmMediumSchema>;

export const FilmProposalSeedSchema = Type.Object(
  {
    tmdbId: Type.Integer({ minimum: 1 }),
    titolo: Type.String({ minLength: 1, maxLength: 200 }),
    anno: Type.Union([Type.String({ maxLength: 16 }), Type.Null()]),
    poster: Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    /**
     * Medium del titolo: la card mostra «Serie · Titolo» / «Film · Titolo».
     * Opzionale per retrocompatibilità: le card già in chat (senza medium) restano valide.
     */
    medium: Type.Optional(FilmMediumSchema),
  },
  { additionalProperties: false },
);

export type FilmProposalSeed = Static<typeof FilmProposalSeedSchema>;

/**
 * Schema della proposta spontanea di modifica riga (`film.proposta`).
 *
 * Nota progettuale: `nome` e `semi` accettano intenzionalmente lunghezze leggermente più
 * ampie nello schema TypeBox così che `plan()` possa rifiutare nomi oltre 32 caratteri o
 * più di 20 semi con un messaggio italiano leggibile invece del generico "Payload non valido".
 */
export const FilmProposalPayloadSchema = Type.Object(
  {
    /** Oggetto breve usato dal Core per le notifiche HITL (`proposalObjectLabel`). */
    title: Type.String({ minLength: 1, maxLength: 80 }),
    tipo: Type.Union([
      Type.Literal("crea"),
      Type.Literal("rinomina"),
      Type.Literal("stato"),
      Type.Literal("ordina"),
      Type.Literal("separa"),
      Type.Literal("unisci"),
      Type.Literal("semi"),
    ]),
    rowId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    /** Coppia di rowId per `tipo: "unisci"` (validazione stretta in `plan()`). */
    righe: Type.Optional(
      Type.Array(Type.String({ maxLength: 256 }), { maxItems: 4 }),
    ),
    /** Nomi leggibili delle due righe per `tipo: "unisci"`. */
    nomiRighe: Type.Optional(
      Type.Array(Type.String({ maxLength: 64 }), { maxItems: 4 }),
    ),
    nomeAttuale: Type.Optional(Type.String({ maxLength: 64 })),
    nome: Type.String({ maxLength: 128 }),
    motivo: Type.Optional(Type.String({ maxLength: 280 })),
    acceso: Type.Optional(Type.Boolean()),
    posizione: Type.Optional(Type.Integer({ minimum: 1, maximum: CURA_MAX_ROWS })),
    totaleRighe: Type.Optional(Type.Integer({ minimum: 1, maximum: CURA_MAX_ROWS })),
    origine: Type.Optional(
      Type.Union([Type.Literal("agente"), Type.Literal("motore")]),
    ),
    ordineCorrente: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 256 }), {
        maxItems: CURA_MAX_ROWS,
      }),
    ),
    semi: Type.Array(FilmProposalSeedSchema, { maxItems: 40 }),
    /**
     * Tutti i semi della riga sorgente con poster (usato da `tipo: "separa"` per
     * permettere di togliere e riaggiungere chip scegliendo tra i semi reali della riga).
     */
    semiRiga: Type.Optional(Type.Array(FilmProposalSeedSchema, { maxItems: 40 })),
    /** Semi da aggiungere per `tipo: "semi"` (validati e normalizzati in `plan()`). */
    aggiungi: Type.Optional(Type.Array(FilmProposalSeedSchema, { maxItems: 40 })),
    /** Semi da togliere per `tipo: "semi"` (validati e normalizzati in `plan()`). */
    togli: Type.Optional(Type.Array(FilmProposalSeedSchema, { maxItems: 40 })),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

export type FilmProposalPayload = Static<typeof FilmProposalPayloadSchema>;

export interface FilmProposalCompileSummary {
  esito: "ok" | "errore";
  id?: string | null;
  creataIl?: string | null;
  durataMs?: number | null;
  totaleRighe?: number;
  code?: string;
  httpStatus?: number;
  message?: string;
}

export interface FilmProposalResult {
  status: "ok" | "partial";
  esito?: "ok" | "errore";
  tipo: FilmProposalType;
  rowId: string | null;
  nome: string;
  semi: SemeCura[];
  aggiungi?: SemeCura[];
  togli?: SemeCura[];
  posizione: number | null;
  curaVersione: number | null;
  istantaneaId: string | null;
  righeCambiate?: unknown[];
  compilazione: FilmProposalCompileSummary;
  message: string;
}

/**
 * Deduplica proposte equivalenti nello stesso turno (tipo + riga + nome normalizzato +
 * stato + posizione + insieme ordinato di semi e, per `semi`, delta aggiungi/togli).
 * L'identità dei semi è canonica: `movie:1420` e `tv:1420` sono due semi distinti.
 */
export function filmProposalDedupeKey(payload: {
  profileId?: string | null;
  tipo?: string | null;
  rowId?: string | null;
  righe?: ReadonlyArray<string>;
  nome?: string | null;
  acceso?: boolean;
  posizione?: number;
  semi?: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }>;
  aggiungi?: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }>;
  togli?: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }>;
}): string | null {
  if (!payload.tipo) return null;
  const encodeSeedList = (
    list: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }> | undefined,
  ) =>
    (list ?? [])
      .map((s) => (s.medium ? chiaveSeme(s.medium, s.tmdbId) : String(s.tmdbId)))
      .filter((key) => key.length > 0)
      .sort()
      .join(",");
  const seedKey = encodeSeedList(payload.semi);
  const deltaKey =
    payload.tipo === "semi"
      ? `+[${encodeSeedList(payload.aggiungi)}]-[${encodeSeedList(payload.togli)}]`
      : null;
  const rowKey =
    payload.tipo === "unisci" && Array.isArray(payload.righe) && payload.righe.length > 0
      ? payload.righe.map((r) => r.trim()).join("+")
      : payload.rowId?.trim() || "new";
  return buildDedupeKey([
    "film-proposta",
    payload.profileId?.trim() || "active",
    payload.tipo,
    rowKey,
    (payload.nome ?? "").trim().toLowerCase() || "unnamed",
    payload.acceso === undefined ? "na" : payload.acceso ? "on" : "off",
    payload.posizione === undefined ? "auto" : String(payload.posizione),
    seedKey || "none",
    ...(deltaKey ? [deltaKey] : []),
  ]);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function generateAgentRowId(): string {
  const token = crypto
    .randomBytes(8)
    .toString("base64url")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 10);
  return `r_${token || "proposta1"}`;
}

/**
 * Valida i semi confermati nella card (1..20) e li traduce nella forma che vuole YACA:
 * chiave tipizzata `movie:<id>` | `tv:<id>` quando il medium è noto (così YACA non deve
 * risolvere un id condiviso tra film e serie), tmdbId nudo solo per le card vecchie senza
 * medium. I duplicati si controllano sull'identità canonica.
 *
 * Scelta progettuale: validazione stretta senza applicazione parziale, perché scartare
 * silenziosamente un seme potrebbe cambiare il tema della riga confermata dall'utente.
 */
function validateProposalSeedIds(
  seeds: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }>,
): SemeCura[] {
  if (!Array.isArray(seeds) || seeds.length === 0) {
    throw new AppError(
      "VALIDATION",
      "Aggiungi almeno 1 seme alla riga proposta.",
      400,
    );
  }
  if (seeds.length > FILM_PROPOSAL_MAX_SEEDS) {
    throw new AppError(
      "VALIDATION",
      `Una riga può contenere al massimo ${FILM_PROPOSAL_MAX_SEEDS} semi.`,
      400,
    );
  }
  const seenKeys = new Set<string>();
  const bareIds = new Set<number>();
  const out: SemeCura[] = [];
  for (const seed of seeds) {
    const id = seed?.tmdbId;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      throw new AppError(
        "VALIDATION",
        `Seme non valido: "${String(id)}". Usa un tmdbId intero positivo.`,
        400,
      );
    }
    const medium = seed.medium;
    if (medium) {
      const key = chiaveSeme(medium, id);
      if (seenKeys.has(key) || bareIds.has(id)) {
        throw new AppError(
          "VALIDATION",
          `Il seme ${key} è duplicato nella riga proposta.`,
          400,
        );
      }
      seenKeys.add(key);
      out.push(key);
    } else {
      if (
        bareIds.has(id) ||
        seenKeys.has(chiaveSeme("movie", id)) ||
        seenKeys.has(chiaveSeme("series", id))
      ) {
        throw new AppError(
          "VALIDATION",
          `Il seme TMDB ${id} è duplicato nella riga proposta.`,
          400,
        );
      }
      bareIds.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Identità canonica di un seme della card: chiave tipizzata se il medium è noto. */
function identitaSeedCard(seed: { tmdbId: number; medium?: FilmMedium }): string {
  return seed.medium ? chiaveSeme(seed.medium, seed.tmdbId) : `n:${seed.tmdbId}`;
}

function parseValidatedName(rawName: string): string {
  try {
    return validaNomeRiga(rawName);
  } catch (err) {
    if (err instanceof CureEditError) {
      throw new AppError("VALIDATION", err.message, 400);
    }
    throw new AppError(
      "VALIDATION",
      `Nome riga non valido (max ${CURA_ROW_NAME_MAX} caratteri).`,
      400,
    );
  }
}

function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function extractBaseOrder(
  currentOps: readonly CuraOperazione[],
  ordineCorrente?: readonly string[],
): string[] {
  const existing = currentOps.find((op) => op.op === "riga.ordina");
  if (existing && existing.op === "riga.ordina" && existing.ids.length > 0) {
    return uniqueIds(existing.ids);
  }
  return uniqueIds(ordineCorrente ?? []);
}

function placeRowAtPosition(
  baseIds: readonly string[],
  rowId: string,
  posizione?: number,
): string[] {
  const withoutTarget = uniqueIds(baseIds).filter((id) => id !== rowId);
  if (posizione === undefined) {
    return [...withoutTarget, rowId];
  }
  const index = Math.max(0, Math.min(posizione - 1, withoutTarget.length));
  const next = [...withoutTarget];
  next.splice(index, 0, rowId);
  return next;
}

function applyCureEdit(fn: () => CuraOperazione[]): CuraOperazione[] {
  try {
    return fn();
  } catch (err) {
    if (err instanceof CureEditError) {
      throw new AppError("VALIDATION", err.message, 400);
    }
    throw err;
  }
}

function replaceOrAppendAgentRow(
  ops: readonly CuraOperazione[],
  rowId: string,
  nome: string,
  semi: SemeCura[],
): CuraOperazione[] {
  const withoutReset = ops.filter((op) => op.op !== "cura.svuota");
  let replaced = false;
  const next: CuraOperazione[] = [];

  for (const op of withoutReset) {
    if (op.op === "riga.aggiungi" && op.rowId === rowId) {
      if (!replaced) {
        next.push({ op: "riga.aggiungi", rowId, nome, semi });
        replaced = true;
      }
      continue;
    }
    // Se riscriviamo `riga.aggiungi` con nome aggiornato, togliamo un eventuale vecchio
    // `riga.rinomina` sullo stesso rowId così prevale sempre la scelta confermata nella card.
    if (op.op === "riga.rinomina" && op.rowId === rowId) {
      continue;
    }
    next.push(op);
  }

  if (!replaced) {
    next.push({ op: "riga.aggiungi", rowId, nome, semi });
  }
  if (next.length > CURA_MAX_OPS) {
    throw new AppError(
      "VALIDATION",
      `La cura supera il limite massimo di ${CURA_MAX_OPS} operazioni.`,
      400,
    );
  }
  return next;
}

function mapYacaProposalError(err: unknown): Error {
  if (!(err instanceof YacaApiError)) {
    return err instanceof Error
      ? new AppError("AGENT_ERROR", `Proposta non applicata: ${err.message}`, 502)
      : new AppError(
          "AGENT_ERROR",
          "Proposta non applicata: errore imprevisto verso YACA.",
          502,
        );
  }
  const msg = `Proposta non applicata: ${err.message}`;
  if (err.status === 400) {
    return new AppError("VALIDATION", msg, 400);
  }
  if (err.status === 404) {
    return new AppError("NOT_FOUND", msg, 404);
  }
  if (err.status === 409) {
    return new HitlConflictError(msg, { reason: err.message });
  }
  return new AppError("AGENT_ERROR", msg, 502);
}

function buildProposalSuccessMessage(
  tipo: FilmProposalType,
  nome: string,
  acceso: boolean | undefined,
  posizione: number | undefined,
): string {
  if (tipo === "crea") {
    return posizione !== undefined
      ? `Riga "${nome}" creata in posizione ${posizione} e home compilata.`
      : `Riga "${nome}" creata e home compilata.`;
  }
  if (tipo === "rinomina") {
    return `Riga rinominata in "${nome}" e home compilata.`;
  }
  if (tipo === "stato") {
    return acceso === false
      ? `Riga "${nome}" spenta e home compilata.`
      : `Riga "${nome}" accesa e home compilata.`;
  }
  if (tipo === "separa") {
    return `Nuova riga "${nome}" separata e home compilata.`;
  }
  if (tipo === "unisci") {
    return `Righe unite in "${nome}" e home compilata.`;
  }
  if (tipo === "semi") {
    return `Semi di "${nome}" aggiornati e home compilata.`;
  }
  return posizione !== undefined
    ? `Riga "${nome}" spostata in posizione ${posizione} e home compilata.`
    : `Ordine di "${nome}" aggiornato e home compilata.`;
}

function toTypedOrBareSeed(seed: {
  tmdbId: number;
  medium?: FilmMedium;
}): SemeCura {
  return seed.medium ? chiaveSeme(seed.medium, seed.tmdbId) : seed.tmdbId;
}

function isVersionConflictError(err: unknown): err is YacaApiError {
  return (
    err instanceof YacaApiError &&
    err.status === 409 &&
    err.code === "conflitto_versione"
  );
}

function isCompileInProgressError(err: unknown): boolean {
  return (
    err instanceof YacaApiError &&
    err.status === 409 &&
    err.code === "compilazione_in_corso"
  );
}

const DEFAULT_PROPOSAL_COMPILE_RETRY_DELAYS_MS: readonly number[] = [250, 750];

async function compileProposalWithRetry(
  runCompile: () => Promise<unknown>,
  delaysMs: readonly number[],
): Promise<
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: unknown }
> {
  const maxAttempts = 1 + delaysMs.length;
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return { ok: true, payload: asRecord(await runCompile()) };
    } catch (err) {
      if (isCompileInProgressError(err) && attempt < maxAttempts) {
        const delay = delaysMs[attempt - 1] ?? 0;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        continue;
      }
      return { ok: false, error: err };
    }
  }
}

function composeProposalOperations(
  currentOps: readonly CuraOperazione[],
  payload: FilmProposalPayload,
): {
  operazioni: CuraOperazione[];
  resolvedRowId: string | null;
  resolvedName: string;
  resolvedSeeds: SemeCura[];
  resolvedAggiungi?: SemeCura[];
  resolvedTogli?: SemeCura[];
  resolvedPosition: number | null;
} {
  let ops: CuraOperazione[] = [...currentOps];
  const rawRowId = payload.rowId?.trim() || "";
  const posizione = payload.posizione;

  if (payload.tipo === "crea") {
    const nome = parseValidatedName(payload.nome);
    const semi = validateProposalSeedIds(payload.semi);
    let rowId = rawRowId;
    if (rowId && !AGENT_ROW_ID_REGEX.test(rowId)) {
      throw new AppError(
        "VALIDATION",
        `Identificativo riga non valido: "${rowId}". Deve rispettare il formato r_<id>.`,
        400,
      );
    }
    if (!rowId && posizione !== undefined) {
      rowId = generateAgentRowId();
    }

    if (rowId) {
      ops = replaceOrAppendAgentRow(ops, rowId, nome, semi);
      if (posizione !== undefined) {
        const baseOrder = extractBaseOrder(ops, payload.ordineCorrente);
        const ids = placeRowAtPosition(baseOrder, rowId, posizione);
        ops = applyCureEdit(() => conOrdine(ops, ids));
      }
    } else {
      const withoutReset = ops.filter((op) => op.op !== "cura.svuota");
      ops = [...withoutReset, { op: "riga.aggiungi", nome, semi }];
      if (ops.length > CURA_MAX_OPS) {
        throw new AppError(
          "VALIDATION",
          `La cura supera il limite massimo di ${CURA_MAX_OPS} operazioni.`,
          400,
        );
      }
    }

    return {
      operazioni: ops,
      resolvedRowId: rowId || null,
      resolvedName: nome,
      resolvedSeeds: semi,
      resolvedPosition: posizione ?? null,
    };
  }

  if (payload.tipo === "unisci") {
    const resolvedName = parseValidatedName(payload.nome);
    const rawRighe = Array.isArray(payload.righe)
      ? payload.righe.map((id) => (typeof id === "string" ? id.trim() : ""))
      : [];
    if (rawRighe.length !== 2 || !rawRighe[0] || !rawRighe[1]) {
      throw new AppError(
        "VALIDATION",
        "Indica esattamente due righe valide da unire.",
        400,
      );
    }
    const righe: [string, string] = [rawRighe[0], rawRighe[1]];
    if (righe[0] === righe[1]) {
      throw new AppError(
        "VALIDATION",
        "Scegli due righe diverse da unire.",
        400,
      );
    }
    const resolvedSeeds: SemeCura[] = payload.semi.map((s) =>
      s.medium ? chiaveSeme(s.medium, s.tmdbId) : s.tmdbId,
    );
    ops = applyCureEdit(() => conUnisci(ops, righe, resolvedName));
    return {
      operazioni: ops,
      resolvedRowId: righe[0],
      resolvedName,
      resolvedSeeds,
      resolvedPosition: null,
    };
  }

  if (!rawRowId) {
    throw new AppError(
      "VALIDATION",
      "Identificativo della riga mancante nella proposta.",
      400,
    );
  }

  const hasAgentRow = ops.some(
    (op) => op.op === "riga.aggiungi" && op.rowId === rawRowId,
  );
  let resolvedName = payload.nome.trim() || payload.nomeAttuale?.trim() || rawRowId;
  // I semi della riga restano nella forma canonica della card: chiave tipizzata quando
  // il medium è noto, tmdbId nudo per le card vecchie.
  let resolvedSeeds: SemeCura[] = payload.semi.map((s) =>
    s.medium ? chiaveSeme(s.medium, s.tmdbId) : s.tmdbId,
  );

  if (payload.tipo === "rinomina") {
    resolvedName = parseValidatedName(payload.nome);
    if (hasAgentRow) {
      // Sulle righe dell'agente permettiamo anche di aggiungere/togliere semi dalla card.
      resolvedSeeds = validateProposalSeedIds(payload.semi);
      ops = replaceOrAppendAgentRow(ops, rawRowId, resolvedName, resolvedSeeds);
    } else {
      ops = applyCureEdit(() => conNome(ops, rawRowId, resolvedName));
    }
    if (posizione !== undefined) {
      const baseOrder = extractBaseOrder(ops, payload.ordineCorrente);
      if (baseOrder.length > 0) {
        const ids = placeRowAtPosition(baseOrder, rawRowId, posizione);
        ops = applyCureEdit(() => conOrdine(ops, ids));
      }
    }
    return {
      operazioni: ops,
      resolvedRowId: rawRowId,
      resolvedName,
      resolvedSeeds,
      resolvedPosition: posizione ?? null,
    };
  }

  if (payload.tipo === "stato") {
    if (typeof payload.acceso !== "boolean") {
      throw new AppError(
        "VALIDATION",
        "Stato della riga mancante nella proposta (acceso o spento).",
        400,
      );
    }
    ops = applyCureEdit(() => conStato(ops, rawRowId, payload.acceso!));
    if (
      payload.nome.trim() &&
      payload.nomeAttuale !== undefined &&
      payload.nome.trim() !== payload.nomeAttuale.trim()
    ) {
      resolvedName = parseValidatedName(payload.nome);
      if (hasAgentRow) {
        resolvedSeeds = validateProposalSeedIds(payload.semi);
        ops = replaceOrAppendAgentRow(ops, rawRowId, resolvedName, resolvedSeeds);
      } else {
        ops = applyCureEdit(() => conNome(ops, rawRowId, resolvedName));
      }
    }
    return {
      operazioni: ops,
      resolvedRowId: rawRowId,
      resolvedName,
      resolvedSeeds,
      resolvedPosition: posizione ?? null,
    };
  }

  if (payload.tipo === "separa") {
    resolvedName = parseValidatedName(payload.nome);
    const semi = validateProposalSeedIds(payload.semi);
    if (Array.isArray(payload.semiRiga) && payload.semiRiga.length > 0) {
      const sourceIdents = new Set(payload.semiRiga.map(identitaSeedCard));
      const sourceIds = new Set(payload.semiRiga.map((s) => s.tmdbId));
      for (const seed of payload.semi) {
        // La sorgente contiene il seme se combacia l'identità canonica (chiave o, per i
        // payload vecchi senza medium, il solo tmdbId).
        const ident = identitaSeedCard(seed);
        const belongs =
          sourceIdents.has(ident) ||
          (!seed.medium && sourceIds.has(seed.tmdbId)) ||
          (seed.medium &&
            payload.semiRiga.some((s) => !s.medium && s.tmdbId === seed.tmdbId));
        if (!belongs) {
          throw new AppError(
            "VALIDATION",
            `Il seme TMDB ${seed.tmdbId} non appartiene alla riga da separare "${rawRowId}".`,
            400,
          );
        }
      }
      if (semi.length >= sourceIdents.size) {
        throw new AppError(
          "VALIDATION",
          "Lascia almeno 1 seme nella riga di origine.",
          400,
        );
      }
    }
    const withoutReset = ops.filter((op) => op.op !== "cura.svuota");
    ops = [
      ...withoutReset,
      { op: "riga.separa", rowId: rawRowId, nome: resolvedName, semi },
    ];
    if (ops.length > CURA_MAX_OPS) {
      throw new AppError(
        "VALIDATION",
        `La cura supera il limite massimo di ${CURA_MAX_OPS} operazioni.`,
        400,
      );
    }
    return {
      operazioni: ops,
      resolvedRowId: rawRowId,
      resolvedName,
      resolvedSeeds: semi,
      resolvedPosition: null,
    };
  }

  if (payload.tipo === "semi") {
    const rawAggiungi = Array.isArray(payload.aggiungi) ? payload.aggiungi : [];
    const rawTogli = Array.isArray(payload.togli) ? payload.togli : [];
    if (rawAggiungi.length === 0 && rawTogli.length === 0) {
      throw new AppError(
        "VALIDATION",
        "Indica almeno un seme da aggiungere o da togliere.",
        400,
      );
    }

    // In assenza di `riga.aggiungi` nella cura e di `origine: "agente"` esplicito,
    // trattiamo la riga come motore (fail-safe: mai numeri nudi su una riga del motore).
    const isMotore = !hasAgentRow && payload.origine !== "agente";
    if (isMotore) {
      for (const [label, list] of [
        ["aggiungi", rawAggiungi],
        ["togli", rawTogli],
      ] as const) {
        for (const seed of list) {
          if (seed.medium !== "movie" && seed.medium !== "series") {
            throw new AppError(
              "VALIDATION",
              `Sulle righe del motore i semi in \`${label}\` richiedono una chiave tipizzata (\`movie:<id>\` o \`tv:<id>\`), mai numeri nudi (seme TMDB ${String(seed?.tmdbId)}).`,
              400,
            );
          }
        }
      }
    }

    const aggiungiKeys = rawAggiungi.map(toTypedOrBareSeed);
    const togliKeys = rawTogli.map(toTypedOrBareSeed);

    if (Array.isArray(payload.semi) && payload.semi.length > 0) {
      const resulting = anteprimaSemiRiga(payload.semi, rawAggiungi, rawTogli);
      if (resulting.length === 0) {
        throw new AppError(
          "VALIDATION",
          "La riga deve mantenere almeno 1 seme.",
          400,
        );
      }
      if (resulting.length > FILM_PROPOSAL_MAX_SEEDS) {
        throw new AppError(
          "VALIDATION",
          `Una riga può contenere al massimo ${FILM_PROPOSAL_MAX_SEEDS} semi.`,
          400,
        );
      }
      resolvedSeeds = resulting.map(toTypedOrBareSeed);
    } else if (aggiungiKeys.length > FILM_PROPOSAL_MAX_SEEDS) {
      throw new AppError(
        "VALIDATION",
        `Una riga può contenere al massimo ${FILM_PROPOSAL_MAX_SEEDS} semi.`,
        400,
      );
    }

    if (isMotore) {
      ops = applyCureEdit(() =>
        conSemiMotore(ops, rawRowId, {
          aggiungi: aggiungiKeys as string[],
          togli: togliKeys as string[],
        }),
      );
    } else {
      ops = applyCureEdit(() =>
        conSemi(ops, rawRowId, {
          aggiungi: aggiungiKeys,
          togli: togliKeys,
        }),
      );
    }

    resolvedName = payload.nomeAttuale?.trim() || payload.nome.trim() || rawRowId;
    return {
      operazioni: ops,
      resolvedRowId: rawRowId,
      resolvedName,
      resolvedSeeds,
      resolvedAggiungi: aggiungiKeys,
      resolvedTogli: togliKeys,
      resolvedPosition: null,
    };
  }

  // `tipo === "ordina"`
  if (posizione === undefined || !Number.isInteger(posizione) || posizione < 1) {
    throw new AppError(
      "VALIDATION",
      "Indica una posizione valida (>= 1) per riordinare la riga.",
      400,
    );
  }
  const baseOrder = extractBaseOrder(ops, payload.ordineCorrente);
  const ids = placeRowAtPosition(baseOrder, rawRowId, posizione);
  ops = applyCureEdit(() => conOrdine(ops, ids));
  if (
    payload.nome.trim() &&
    payload.nomeAttuale !== undefined &&
    payload.nome.trim() !== payload.nomeAttuale.trim()
  ) {
    resolvedName = parseValidatedName(payload.nome);
    if (hasAgentRow) {
      resolvedSeeds = validateProposalSeedIds(payload.semi);
      ops = replaceOrAppendAgentRow(ops, rawRowId, resolvedName, resolvedSeeds);
    } else {
      ops = applyCureEdit(() => conNome(ops, rawRowId, resolvedName));
    }
  }
  return {
    operazioni: ops,
    resolvedRowId: rawRowId,
    resolvedName,
    resolvedSeeds,
    resolvedPosition: posizione,
  };
}

export const FILM_VOTE_CHOICES = [
  "loved",
  "liked",
  "negative",
  "salta",
] as const;

export type FilmVoteChoice = (typeof FILM_VOTE_CHOICES)[number];
export type FilmVoteOutcomeStatus = "scritto" | "saltato" | "errore";

export const FilmVoteChoiceSchema = Type.Union([
  Type.Literal("loved"),
  Type.Literal("liked"),
  Type.Literal("negative"),
  Type.Literal("salta"),
]);

export const FilmVoteItemSchema = Type.Object(
  {
    tmdbId: Type.Integer({ minimum: 1 }),
    titolo: Type.String({ minLength: 1, maxLength: 200 }),
    anno: Type.Union([Type.String({ maxLength: 16 }), Type.Null()]),
    poster: Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    choice: FilmVoteChoiceSchema,
    /**
     * Medium del titolo: la card mostra «Serie · Titolo» / «Film · Titolo».
     * Opzionale per retrocompatibilità con le card `film.voti` già in chat.
     */
    medium: Type.Optional(FilmMediumSchema),
  },
  { additionalProperties: false },
);

export type FilmVoteItem = Static<typeof FilmVoteItemSchema>;

export const FilmVotesPayloadSchema = Type.Object(
  {
    /** Oggetto breve usato anche dal Core per le notifiche HITL (`proposalObjectLabel`). */
    title: Type.String({ minLength: 1, maxLength: 80 }),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    items: Type.Array(FilmVoteItemSchema, {
      minItems: 1,
      maxItems: FILM_VOTES_MAX_ITEMS,
    }),
  },
  { additionalProperties: false },
);

export type FilmVotesPayload = Static<typeof FilmVotesPayloadSchema>;

export interface FilmVoteOutcome {
  tmdbId: number;
  titolo: string;
  choice: FilmVoteChoice;
  status: FilmVoteOutcomeStatus;
  code?: string;
  message: string;
}

export interface FilmVotesCompileSummary {
  esito: "ok" | "errore" | "saltata";
  istantaneaId?: string | null;
  durataMs?: number | null;
  tentativi?: number;
  errore?: string;
}

export interface FilmVotesResult {
  status: "ok" | "partial";
  outcomes: FilmVoteOutcome[];
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
  segnaliScritti: number;
  segnaliDopo?: number;
  segnaliDopoAumentato: boolean;
  compilazione: FilmVotesCompileSummary;
  message: string;
}

const VOTE_CHOICE_LABELS: Record<Exclude<FilmVoteChoice, "salta">, string> = {
  loved: "Amato",
  liked: "Piaciuto",
  negative: "Non mi è piaciuto",
};

/**
 * Deduplica per profilo e insieme di `tmdbId` (ordinati) nello stesso turno:
 * riproporre la stessa lista di titoli visti produce una sola card.
 */
export function filmVotesDedupeKey(payload: {
  profileId?: string | null;
  items?: ReadonlyArray<{ tmdbId: number }>;
}): string | null {
  const ids = (payload.items ?? [])
    .map((item) => item.tmdbId)
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b)
    .map(String);
  if (ids.length === 0) return null;
  return buildDedupeKey([
    "film-voti",
    payload.profileId?.trim() || "active",
    ...ids,
  ]);
}

function voteErrorInfo(err: unknown): { code: string; message: string } {
  if (err instanceof YacaApiError) {
    if (err.status === 404) {
      return {
        code: err.code,
        message: "Titolo non più disponibile su YACA.",
      };
    }
    return { code: err.code, message: err.message };
  }
  return {
    code: "errore_yaca",
    message:
      err instanceof Error
        ? err.message
        : "Errore imprevisto durante la scrittura del segnale su YACA.",
  };
}

const VOTES_COMPILE_RETRY_DELAYS_MS: readonly number[] = [350, 700];

/**
 * Ritenta `POST /compile` solo su `409 compilazione_in_corso` con backoff breve: una
 * compilazione precedente può liberarsi entro ~1 s, evitando falsi errori subito dopo
 * la scrittura dei voti. Qualsiasi altro errore risale subito.
 */
async function compileVotesWithRetry(
  runCompile: () => Promise<unknown>,
  delaysMs: readonly number[] = VOTES_COMPILE_RETRY_DELAYS_MS,
): Promise<
  | { ok: true; payload: Record<string, unknown>; tentativi: number }
  | { ok: false; error: unknown; tentativi: number }
> {
  const maxAttempts = 1 + delaysMs.length;
  let tentativi = 0;
  while (true) {
    tentativi += 1;
    try {
      const payload = asRecord(await runCompile());
      return { ok: true, payload, tentativi };
    } catch (err) {
      if (isCompileInProgressError(err) && tentativi < maxAttempts) {
        const delay = delaysMs[tentativi - 1] ?? 0;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        continue;
      }
      return { ok: false, error: err, tentativi };
    }
  }
}

function buildVotesSummaryMessage(counts: {
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
  compilazione: FilmVotesCompileSummary;
}): string {
  const parts: string[] = [];
  if (counts.writtenCount > 0) {
    parts.push(
      counts.writtenCount === 1
        ? "1 segnale registrato"
        : `${counts.writtenCount} segnali registrati`,
    );
  }
  if (counts.skippedCount > 0) {
    parts.push(
      counts.skippedCount === 1
        ? "1 saltato"
        : `${counts.skippedCount} saltati`,
    );
  }
  if (counts.errorCount > 0) {
    parts.push(
      counts.errorCount === 1
        ? "1 non riuscito"
        : `${counts.errorCount} non riusciti`,
    );
  }

  const base = parts.length > 0 ? `${parts.join(", ")}.` : "Nessun segnale scritto.";
  if (counts.compilazione.esito === "ok") {
    return `${base} Home ricompilata.`;
  }
  if (counts.compilazione.esito === "errore") {
    return counts.compilazione.errore
      ? `${base} Voti salvati, ma compilazione fallita: ${counts.compilazione.errore}`
      : `${base} Voti salvati, ma compilazione fallita: la home precedente resta online.`;
  }
  return base;
}

/**
 * Elenco esplicito di ciò che YACA rimuove insieme al profilo (`src/profile/anagrafica.js`):
 * `WatchHistory`, `TasteProfile`, `Cura` e `Istantanea`.
 */
export const PROFILE_DELETE_LOSSES: readonly string[] = [
  "Cronologia di visione di questo profilo",
  "Profilo dei gusti e preferenze apprese",
  "Cura del profilo (righe, nomi, ordine e righe personalizzate)",
  "Istantanee compilate della home",
];

export const FilmDeleteProfilePayloadSchema = Type.Object({
  profileId: Type.String({ minLength: 1, maxLength: 128 }),
  /** Nome leggibile del profilo (usato anche come oggetto delle notifiche HITL del Core). */
  name: Type.String({ minLength: 1, maxLength: 80 }),
  tipo: Type.Optional(
    Type.Union([
      Type.Literal("generale"),
      Type.Literal("anime"),
      Type.Literal("bambini"),
    ]),
  ),
  emoji: Type.Optional(Type.String({ maxLength: 16 })),
  attivo: Type.Optional(Type.Boolean()),
  losses: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
    minItems: 1,
    maxItems: 10,
  }),
});

export type FilmDeleteProfilePayload = Static<
  typeof FilmDeleteProfilePayloadSchema
>;

export interface FilmDeleteProfileResult {
  deletedProfileId: string;
  name: string;
  activeProfileId: string | null;
  remainingProfiles: number;
  configVersion: string | null;
  manifestChanged: boolean;
  message: string;
}

interface DeleteProfilePlan {
  deletedProfileId: string;
  name: string;
  activeProfileId: string | null;
  remainingProfiles: number;
  configVersion: string | null;
  manifestChanged: boolean;
}

/** Deduplica per profilo nello stesso turno: niente due card identiche per lo stesso id. */
export function filmDeleteProfileDedupeKey(payload: {
  profileId?: string | null;
}): string | null {
  return buildDedupeKey(["film-elimina-profilo", payload.profileId]);
}

function mapYacaDeleteError(err: unknown): Error {
  if (!(err instanceof YacaApiError)) {
    return err instanceof Error
      ? err
      : new AppError("AGENT_ERROR", "Impossibile eliminare il profilo su YACA.", 502);
  }
  if (err.status === 400) {
    return new AppError("VALIDATION", err.message, 400);
  }
  if (err.status === 404) {
    return new AppError("NOT_FOUND", err.message, 404);
  }
  if (err.status === 409) {
    return new HitlConflictError(err.message, { reason: err.message });
  }
  return new AppError("AGENT_ERROR", err.message, 502);
}

export const FilmChangeProfileTypePayloadSchema = Type.Object({
  profileId: Type.String({ minLength: 1, maxLength: 128 }),
  /** Nome leggibile del profilo (usato anche come oggetto delle notifiche HITL del Core). */
  name: Type.String({ minLength: 1, maxLength: 80 }),
  emoji: Type.Optional(Type.String({ maxLength: 16 })),
  tipoAttuale: Type.Optional(
    Type.Union([
      Type.Literal("generale"),
      Type.Literal("anime"),
      Type.Literal("bambini"),
    ]),
  ),
  tipoNuovo: Type.Union([
    Type.Literal("generale"),
    Type.Literal("anime"),
    Type.Literal("bambini"),
  ]),
});

export type FilmChangeProfileTypePayload = Static<
  typeof FilmChangeProfileTypePayloadSchema
>;

export interface FilmChangeProfileTypeResult {
  profileId: string;
  name: string;
  tipoPrecedente: YacaProfileTipo | null;
  tipo: YacaProfileTipo;
  activeProfileId: string | null;
  configVersion: string | null;
  manifestChanged: boolean;
  message: string;
}

/** Deduplica per profilo e tipo di destinazione nello stesso turno. */
export function filmChangeProfileTypeDedupeKey(payload: {
  profileId?: string | null;
  tipoNuovo?: string | null;
}): string | null {
  return buildDedupeKey([
    "film-cambia-tipo-profilo",
    payload.profileId,
    payload.tipoNuovo,
  ]);
}

/**
 * Payload di `film.svuota_cura`: solo il profilo (e un titolo leggibile per la card).
 * Niente `expectedVersion`: si legge alla conferma, perché tra la proposta e la decisione
 * la cura può essere cambiata e lo svuotamento deve comunque vincere il confronto di
 * versione (o fallire con un 409 leggibile).
 */
export const FilmEmptyCurePayloadSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

export type FilmEmptyCurePayload = Static<typeof FilmEmptyCurePayloadSchema>;

export interface FilmEmptyCureResult {
  status: "ok" | "partial";
  curaVersione: number | null;
  istantaneaId: string | null;
  compilazione: FilmProposalCompileSummary;
  message: string;
}

/** Deduplica per profilo nello stesso turno: una sola card di svuotamento. */
export function filmEmptyCureDedupeKey(payload: {
  profileId?: string | null;
}): string | null {
  return buildDedupeKey([
    "film-svuota-cura",
    payload.profileId?.trim() || "active",
  ]);
}

// ---- Card HITL `confirm` per la libreria Stremio (YACA v6 §4.17 §2) ----

export const STREMIO_REPAIR_PREVIEW_MAX_ITEMS = 25;

/** Payload sanificato di `film.rimuovi_item_stremio` (nessun URL/token/authKey). */
export const FilmRemoveStremioItemPayloadSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    chiave: Type.String({ minLength: 1, maxLength: 128 }),
    name: Type.Optional(Type.String({ maxLength: 200 })),
    type: Type.Optional(Type.String({ maxLength: 32 })),
    motivo: Type.Optional(Type.String({ maxLength: 240 })),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    azione: Type.Optional(Type.String({ maxLength: 240 })),
  },
  { additionalProperties: false },
);

export type FilmRemoveStremioItemPayload = Static<
  typeof FilmRemoveStremioItemPayloadSchema
>;

export interface FilmRemoveStremioItemResult {
  chiave: string;
  name: string | null;
  rimosso: boolean;
  snapshot: string | null;
  message: string;
}

export function filmRemoveStremioItemDedupeKey(payload: {
  chiave?: string | null;
  profileId?: string | null;
}): string | null {
  const chiave = payload.chiave?.trim();
  if (!chiave) return null;
  return buildDedupeKey([
    "film-rimuovi-item-stremio",
    payload.profileId?.trim() || "active",
    chiave,
  ]);
}

export const FilmStremioRepairItemSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 128 }),
    campi: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
      maxItems: 20,
    }),
  },
  { additionalProperties: false },
);

/** Payload sanificato di `film.ripara_libreria_stremio` (nessun URL/token/authKey). */
export const FilmRepairStremioLibraryPayloadSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    riparabili: Type.Integer({ minimum: 0 }),
    nonRiparabili: Type.Optional(Type.Integer({ minimum: 0 })),
    modifiche: Type.Optional(
      Type.Array(FilmStremioRepairItemSchema, {
        maxItems: STREMIO_REPAIR_PREVIEW_MAX_ITEMS,
      }),
    ),
    troncato: Type.Optional(Type.Boolean()),
    motivo: Type.Optional(Type.String({ maxLength: 240 })),
  },
  { additionalProperties: false },
);

export type FilmRepairStremioLibraryPayload = Static<
  typeof FilmRepairStremioLibraryPayloadSchema
>;

export interface FilmRepairStremioLibraryResult {
  riparabili: number;
  riparati: number;
  nonRiparabili: number;
  modifiche: Array<{ id: string; campi: string[] }>;
  snapshot: string | null;
  message: string;
}

export function filmRepairStremioLibraryDedupeKey(payload: {
  riparabili?: number;
}): string | null {
  if (typeof payload.riparabili !== "number" || payload.riparabili <= 0) {
    return null;
  }
  return buildDedupeKey([
    "film-ripara-libreria-stremio",
    String(payload.riparabili),
  ]);
}

/** Payload sanificato di `film.ripristina_libreria_stremio` (mai `dati`/URL/token). */
export const FilmRestoreStremioLibraryPayloadSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    snapshotId: Type.String({ minLength: 1, maxLength: 128 }),
    causa: Type.Optional(Type.String({ maxLength: 160 })),
    creatoIl: Type.Optional(Type.String({ maxLength: 64 })),
    totaleItems: Type.Optional(Type.Integer({ minimum: 0 })),
    motivo: Type.Optional(Type.String({ maxLength: 240 })),
  },
  { additionalProperties: false },
);

export type FilmRestoreStremioLibraryPayload = Static<
  typeof FilmRestoreStremioLibraryPayloadSchema
>;

export interface FilmRestoreStremioLibraryResult {
  snapshotId: string;
  ripristinato: boolean;
  snapshot: string | null;
  message: string;
}

export function filmRestoreStremioLibraryDedupeKey(payload: {
  snapshotId?: string | null;
}): string | null {
  const id = payload.snapshotId?.trim();
  if (!id) return null;
  return buildDedupeKey(["film-ripristina-libreria-stremio", id]);
}

function mapYacaStremioError(err: unknown, fallbackMessage: string): Error {
  if (!(err instanceof YacaApiError)) {
    return err instanceof Error
      ? new AppError("AGENT_ERROR", `${fallbackMessage}: ${err.message}`, 502)
      : new AppError("AGENT_ERROR", fallbackMessage, 502);
  }
  if (err.status === 400) {
    return new AppError("VALIDATION", err.message, 400);
  }
  if (err.status === 404) {
    return new AppError("NOT_FOUND", err.message, 404);
  }
  if (err.status === 409) {
    return new HitlConflictError(err.message, { reason: err.message });
  }
  return new AppError("AGENT_ERROR", err.message, 502);
}

function pickSnapshotId(raw: unknown): string | null {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  const rec = asRecord(raw);
  const id = rec.id ?? rec._id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

// ---- Card HITL `confirm` per gestione addon Stremio (YACA v6 §4.17 §1) ----

export const FILM_STREMIO_ADDON_ACTIONS = [
  "abilita",
  "disabilita",
  "riordina",
  "rimuovi",
  "aggiorna",
  "installa",
  "collezione-ripara",
  "ripristina",
] as const;

export type FilmStremioAddonAction = (typeof FILM_STREMIO_ADDON_ACTIONS)[number];

/**
 * Payload sanificato della card `confirm` `film.addon_stremio` (ticket v6/02).
 *
 * `additionalProperties: false` impedisce per costruzione che campi segreti come `url`,
 * `transportUrl`, `authKey` o `token` entrino nella card o in `pending_actions`.
 */
export const FilmStremioAddonPayloadSchema = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 120 }),
    azione: Type.Union([
      Type.Literal("abilita"),
      Type.Literal("disabilita"),
      Type.Literal("riordina"),
      Type.Literal("rimuovi"),
      Type.Literal("aggiorna"),
      Type.Literal("installa"),
      Type.Literal("collezione-ripara"),
      Type.Literal("ripristina"),
    ]),
    addonId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    nome: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    host: Type.Optional(Type.Union([Type.String({ maxLength: 255 }), Type.Null()])),
    versione: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
    versioneNuova: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
    haConfig: Type.Optional(Type.Boolean()),
    abilitatoPrima: Type.Optional(Type.Boolean()),
    abilitatoDopo: Type.Optional(Type.Boolean()),
    ordinePrima: Type.Optional(Type.Integer({ minimum: 0 })),
    ordineNuovo: Type.Optional(Type.Integer({ minimum: 0 })),
    totaleAddon: Type.Optional(Type.Integer({ minimum: 0 })),
    totaleDopo: Type.Optional(Type.Integer({ minimum: 0 })),
    force: Type.Optional(Type.Boolean()),
    shrinkGuardRichiesto: Type.Optional(Type.Boolean()),
    giaInstallato: Type.Optional(Type.Boolean()),
    azioneInstallazione: Type.Optional(
      Type.Union([Type.Literal("installa"), Type.Literal("aggiorna")]),
    ),
    snapshotId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    snapshotCausa: Type.Optional(Type.Union([Type.String({ maxLength: 160 }), Type.Null()])),
    snapshotCreatoIl: Type.Optional(Type.Union([Type.String({ maxLength: 64 }), Type.Null()])),
    snapshotTotale: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
    /** Riferimento opaco lato server per `installa` da URL esterno (mai l'URL o un token). */
    richiestaId: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    collezioneCorrotta: Type.Optional(Type.Boolean()),
    motivo: Type.Optional(Type.String({ maxLength: 280 })),
  },
  { additionalProperties: false },
);

export type FilmStremioAddonPayload = Static<typeof FilmStremioAddonPayloadSchema>;

export interface FilmStremioAddonResult {
  status: "ok";
  azione: FilmStremioAddonAction;
  addonId?: string | null;
  nome?: string | null;
  versionePrecedente?: string | null;
  versioneNuova?: string | null;
  abilitato?: boolean;
  ordine?: number;
  rimosso?: string | null;
  totalePrima?: number;
  totaleDopo?: number;
  snapshotId?: string | null;
  snapshotCausa?: string | null;
  snapshotTotale?: number | null;
  ripristinato?: string | null;
  message: string;
}

/** Deduplica per azione, target (addon o snapshot), posizione e flag `force`. */
export function filmStremioAddonDedupeKey(payload: {
  azione?: string | null;
  addonId?: string | null;
  snapshotId?: string | null;
  ordineNuovo?: number;
  force?: boolean;
}): string | null {
  if (!payload.azione) return null;
  return buildDedupeKey([
    "film-addon-stremio",
    payload.azione,
    payload.addonId?.trim() || payload.snapshotId?.trim() || "collezione",
    payload.ordineNuovo !== undefined ? String(payload.ordineNuovo) : "na",
    payload.force ? "force" : "safe",
  ]);
}

function mapYacaAddonError(err: unknown): Error {
  if (!(err instanceof YacaApiError)) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Errore imprevisto durante la gestione degli addon Stremio.";
    return new AppError("AGENT_ERROR", sanitizeAddonMessage(rawMsg), 502);
  }
  const safeMsg = sanitizeAddonMessage(err.message);
  if (err.status === 400) {
    return new AppError("VALIDATION", safeMsg, 400);
  }
  if (err.status === 404) {
    return new AppError("NOT_FOUND", safeMsg, 404);
  }
  if (err.status === 409) {
    if (err.code === "addon_collezione_sospetta") {
      return new HitlConflictError(
        `Rimozione bloccata dallo shrink guard (addon_collezione_sospetta): ${safeMsg}`,
        { reason: safeMsg, details: { code: err.code } },
      );
    }
    return new HitlConflictError(safeMsg, {
      reason: safeMsg,
      details: { code: err.code },
    });
  }
  return new AppError("AGENT_ERROR", safeMsg, 502);
}

function addonLabel(payload: {
  nome?: string | null;
  addonId?: string | null;
}): string {
  return payload.nome?.trim() || payload.addonId?.trim() || "addon";
}

function asOptionalFiniteInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function asOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface FilmHitlHandlersOptions {
  yaca: YacaClient;
  /**
   * Invalidazione per topic (ticket film-v2/02): le card `confirm` che **scrivono** la cura
   * (svuotamento, eliminazione profilo) sono a tutti gli effetti azioni dirette riuscite —
   * a cose fatte passano qui i propri topic, così le card che descrivevano lo stato di
   * prima (es. una proposta spontanea sulla stessa cura) diventano `expired` invece di
   * restare lì a parlare di righe che non esistono più.
   *
   * Assente = nessuna invalidazione (utile ai test che guardano solo la ricevuta).
   */
  invalidateTopics?: FilmTopicInvalidator;
  /** Ritardi (ms) per i retry della compilazione su `409 compilazione_in_corso`. */
  compileRetryDelaysMs?: readonly number[];
}

export const FilmStremioProfileAddonPayloadSchema = Type.Object(
  {
    /** Oggetto breve usato dal Core per le notifiche HITL (`proposalObjectLabel`). */
    title: Type.String({ minLength: 1, maxLength: 80 }),
    stremioProfiloId: Type.String({ minLength: 1, maxLength: 128 }),
    profiloNome: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    azione: Type.Union([
      Type.Literal("installa"),
      Type.Literal("aggiorna"),
      Type.Literal("modifica"),
      Type.Literal("rimuovi"),
    ]),
    id: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    /** Riferimento opaco lato server per `installa`/`aggiorna` da URL esterno (mai l'URL o un token). */
    richiestaId: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    /** Host sanificato mostrato nella card invece dell'URL completa con eventuali token. */
    host: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    abilitato: Type.Optional(Type.Boolean()),
    ordine: Type.Optional(Type.Integer({ minimum: 0, maximum: 500 })),
    force: Type.Optional(Type.Boolean()),
    motivo: Type.Optional(Type.String({ maxLength: 280 })),
  },
  { additionalProperties: false },
);

export type FilmStremioProfileAddonPayload = Static<
  typeof FilmStremioProfileAddonPayloadSchema
>;

export interface FilmStremioProfileAddonResult {
  status: "ok";
  stremioProfiloId: string;
  azione: FilmStremioProfileAddonPayload["azione"];
  esito: Record<string, unknown>;
  message: string;
}

export function filmStremioProfileAddonDedupeKey(payload: {
  stremioProfiloId?: string | null;
  azione?: string | null;
  id?: string | null;
  host?: string | null;
}): string | null {
  const profiloId = payload.stremioProfiloId?.trim();
  const azione = payload.azione?.trim();
  if (!profiloId || !azione) return null;
  return buildDedupeKey([
    "film-addon-profilo-stremio",
    profiloId,
    azione,
    payload.id?.trim() || payload.host?.trim() || "any",
  ]);
}

export function createFilmHitlHandlers(
  options: FilmHitlHandlersOptions,
): Record<string, HitlHandler> {
  const {
    yaca,
    invalidateTopics,
    compileRetryDelaysMs = DEFAULT_PROPOSAL_COMPILE_RETRY_DELAYS_MS,
  } = options;

  return {
    [FILM_DELETE_PROFILE_ACTION_TYPE]: defineHitlHandler({
      // Distruttivo: si propone e si aspetta la decisione dell'utente.
      nature: "confirm",
      payloadSchema: FilmDeleteProfilePayloadSchema,
      computeDedupeKey: filmDeleteProfileDedupeKey,
      // Il profilo sparisce con la sua cura: si invalidano entrambi i topic.
      topics: (payload) => filmProfileDeleteTopics(payload.profileId),

      async plan(payload, ctx): Promise<DeleteProfilePlan> {
        try {
          const deleted = await yaca.deleteProfileForInstance(
            ctx.instanceId,
            payload.profileId,
          );
          return {
            deletedProfileId: deleted.profiloEliminato,
            name: payload.name,
            activeProfileId: deleted.activeProfileId,
            remainingProfiles: deleted.profiles.length,
            configVersion: deleted.configVersion,
            manifestChanged: deleted.manifestChanged,
          };
        } catch (err) {
          throw mapYacaDeleteError(err);
        }
      },

      commit(_tx, plan): FilmDeleteProfileResult {
        return {
          deletedProfileId: plan.deletedProfileId,
          name: plan.name,
          activeProfileId: plan.activeProfileId,
          remainingProfiles: plan.remainingProfiles,
          configVersion: plan.configVersion,
          manifestChanged: plan.manifestChanged,
          message: `Profilo "${plan.name}" eliminato insieme a cronologia, gusti, cura e istantanee.`,
        };
      },

      // `plan` ha già cancellato il profilo su YACA: la scrittura è riuscita, quindi le
      // card che parlavano di quel profilo o della sua cura non descrivono più nulla.
      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmProfileDeleteTopics(ctx.editedPayload.profileId),
        });
      },
    }),

    [FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE]: defineHitlHandler({
      // Cambiare tipo elimina tutte le istantanee del profilo (la cura resta): si propone
      // e si aspetta la decisione esplicita dell'utente.
      nature: "confirm",
      payloadSchema: FilmChangeProfileTypePayloadSchema,
      computeDedupeKey: filmChangeProfileTypeDedupeKey,
      topics: (payload) => filmProfileTypeChangeTopics(payload.profileId),

      async plan(payload, ctx): Promise<FilmChangeProfileTypeResult> {
        if (!isYacaProfileTipo(payload.tipoNuovo)) {
          throw new AppError(
            "VALIDATION",
            `Tipo di profilo non valido: ${String(payload.tipoNuovo)}. Valori ammessi: generale, anime, bambini.`,
            400,
          );
        }
        try {
          const updated = await yaca.changeProfileTypeForInstance(
            ctx.instanceId,
            payload.profileId,
            { tipo: payload.tipoNuovo },
          );
          const resolvedType = updated.profilo?.tipo ?? payload.tipoNuovo;
          return {
            profileId: payload.profileId,
            name: updated.profilo?.name ?? payload.name,
            tipoPrecedente: payload.tipoAttuale ?? null,
            tipo: resolvedType,
            activeProfileId: updated.activeProfileId,
            configVersion: updated.configVersion,
            manifestChanged: updated.manifestChanged,
            message: `Tipo del profilo "${updated.profilo?.name ?? payload.name}" cambiato in "${resolvedType}". Le istantanee precedenti sono state eliminate; la cura è rimasta invariata.`,
          };
        } catch (err) {
          throw mapYacaDeleteError(err);
        }
      },

      commit(_tx, plan): FilmChangeProfileTypeResult {
        return plan;
      },

      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmProfileTypeChangeTopics(ctx.editedPayload.profileId),
        });
      },
    }),

    [FILM_EMPTY_CURE_ACTION_TYPE]: defineHitlHandler({
      nature: "confirm",
      payloadSchema: FilmEmptyCurePayloadSchema,
      computeDedupeKey: filmEmptyCureDedupeKey,
      topics: (payload) => filmCureTopic(payload.profileId),

      async plan(payload, ctx): Promise<FilmEmptyCureResult> {
        const profileId = payload.profileId?.trim() || undefined;

        // 1) Versione corrente **adesso**: è lo stato che stiamo per sostituire.
        let expectedVersion = 0;
        try {
          const curePayload = asRecord(
            await yaca.getCureForInstance(ctx.instanceId, profileId),
          );
          if (
            typeof curePayload.versione === "number" &&
            Number.isInteger(curePayload.versione) &&
            curePayload.versione >= 0
          ) {
            expectedVersion = curePayload.versione;
          }
        } catch (err) {
          throw mapYacaProposalError(err);
        }

        // 2) `cura.svuota` da sola: è la regola di YACA, e azzera tutte le righe dell'agente.
        const putBody: Record<string, unknown> = {
          operazioni: [{ op: "cura.svuota" }],
          expectedVersion,
        };
        if (profileId) putBody.profileId = profileId;

        let savedVersion: number | null = null;
        try {
          const savedCure = asRecord(
            await yaca.putCureForInstance(ctx.instanceId, putBody, profileId),
          );
          if (
            typeof savedCure.versione === "number" &&
            Number.isInteger(savedCure.versione)
          ) {
            savedVersion = savedCure.versione;
          }
        } catch (err) {
          throw mapYacaProposalError(err);
        }

        // 3) Auto-compilazione come `film.proposta`: senza `compile` la home resterebbe
        //    all'istantanea precedente e lo svuotamento non si vedrebbe.
        const compileBody = profileId ? { profileId } : undefined;
        try {
          const compiled = asRecord(
            await yaca.compileForInstance(ctx.instanceId, compileBody, profileId),
          );
          const istantaneaId =
            typeof compiled.id === "string" && compiled.id.trim()
              ? compiled.id.trim()
              : null;
          const rawRows = Array.isArray(compiled.righe) ? compiled.righe : [];
          return {
            status: "ok",
            curaVersione: savedVersion,
            istantaneaId,
            compilazione: {
              esito: "ok",
              id: istantaneaId,
              creataIl:
                typeof compiled.creataIl === "string" ? compiled.creataIl : null,
              durataMs:
                typeof compiled.durataMs === "number" ? compiled.durataMs : null,
              totaleRighe: rawRows.length,
            },
            message: "Cura svuotata (tutto all'automatico) e home compilata.",
          };
        } catch (compileErr) {
          const yacaErr = compileErr instanceof YacaApiError ? compileErr : null;
          return {
            status: "partial",
            curaVersione: savedVersion,
            istantaneaId: null,
            compilazione: {
              esito: "errore",
              code: yacaErr?.code ?? "errore_compilazione",
              ...(yacaErr ? { httpStatus: yacaErr.status } : {}),
              message:
                yacaErr?.message ??
                (compileErr instanceof Error
                  ? compileErr.message
                  : "Errore imprevisto durante la compilazione."),
            },
            message:
              "Cura svuotata, compilazione fallita: la home precedente resta online.",
          };
        }
      },

      commit(_tx, plan): FilmEmptyCureResult {
        return plan;
      },

      // La cura è stata scritta (anche quando la compilazione fallisce: il PUT è riuscito):
      // le proposte che descrivevano le righe di prima non valgono più — stessa regola di
      // `scrivi_cura` e del pannello (topic `film:cure:<profilo>`).
      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmCureTopics(ctx.editedPayload.profileId ?? null),
        });
      },
    }),

    [FILM_VOTES_ACTION_TYPE]: defineHitlHandler({
      // `post`: i voti si accumulano in chat e l'agente non aspetta la compilazione della card.
      nature: "post",
      payloadSchema: FilmVotesPayloadSchema,
      computeDedupeKey: filmVotesDedupeKey,

      async plan(payload, ctx): Promise<FilmVotesResult> {
        const outcomes: FilmVoteOutcome[] = [];
        // L'identità di un voto è canonica: `tv:1420` e `movie:1420` sono due titoli diversi.
        const processedKeys = new Set<string>();
        let writtenCount = 0;
        let skippedCount = 0;
        let errorCount = 0;

        // Sequenziale per non martellare YACA; ogni titolo fallisce in modo isolato
        // così gli altri proseguono e l'esito finale dichiara esattamente cosa è successo.
        for (const item of payload.items) {
          if (item.choice === "salta") {
            skippedCount += 1;
            outcomes.push({
              tmdbId: item.tmdbId,
              titolo: item.titolo,
              choice: "salta",
              status: "saltato",
              message: "Saltato: nessun segnale scritto.",
            });
            continue;
          }

          const itemKey = item.medium
            ? chiaveSeme(item.medium, item.tmdbId)
            : String(item.tmdbId);
          if (processedKeys.has(itemKey)) {
            skippedCount += 1;
            outcomes.push({
              tmdbId: item.tmdbId,
              titolo: item.titolo,
              choice: item.choice,
              status: "saltato",
              message: "Saltato: titolo già elaborato in questa conferma.",
            });
            continue;
          }
          processedKeys.add(itemKey);

          const body: Record<string, unknown> = {
            // Con il medium nella card si scrive la chiave tipizzata (`tv:1420`): YACA la
            // considera autoritativa e registra la serie giusta invece dell'omonimo film.
            // Le card vecchie senza medium restano sul tmdbId nudo.
            tmdbId: item.medium ? chiaveSeme(item.medium, item.tmdbId) : item.tmdbId,
            tipo: item.choice,
            // La data del fatto: YACA la usa per il peso del seme e per `segnaliDopo`
            // (`GET /state`): senza `at` un segnale dell'agente non conta come «nuovo»
            // e la routine notturna non se ne accorge.
            at: new Date().toISOString(),
          };
          if (payload.profileId?.trim()) {
            body.profileId = payload.profileId.trim();
          }

          try {
            await yaca.requestForInstance(
              ctx.instanceId,
              "/api/agent/v1/signals",
              {
                method: "POST",
                body: JSON.stringify(body),
              },
            );
            writtenCount += 1;
            outcomes.push({
              tmdbId: item.tmdbId,
              titolo: item.titolo,
              choice: item.choice,
              status: "scritto",
              message: `Segnale "${VOTE_CHOICE_LABELS[item.choice]}" registrato.`,
            });
          } catch (err) {
            errorCount += 1;
            const info = voteErrorInfo(err);
            outcomes.push({
              tmdbId: item.tmdbId,
              titolo: item.titolo,
              choice: item.choice,
              status: "errore",
              code: info.code,
              message: info.message,
            });
          }
        }

        const profileId = payload.profileId?.trim() || undefined;
        let segnaliDopo: number | undefined;
        let compilazione: FilmVotesCompileSummary = { esito: "saltata" };

        if (writtenCount > 0) {
          // Lettura best-effort di `segnaliDopo` prima della compilazione: se `/state`
          // non risponde, i voti restano comunque registrati e la compilazione parte lo stesso.
          try {
            const state = await yaca.getStateForInstance(ctx.instanceId, profileId);
            if (typeof state.segnaliDopo === "number" && Number.isFinite(state.segnaliDopo)) {
              segnaliDopo = state.segnaliDopo;
            }
          } catch {
            segnaliDopo = undefined;
          }

          // Auto-compilazione con retry breve su `409 compilazione_in_corso`: se fallisce
          // i segnali restano scritti e l'esito lo dichiara chiaramente (`status: "partial"`).
          const compileBody = profileId ? { profileId } : undefined;
          const compileAttempt = await compileVotesWithRetry(() =>
            yaca.compileForInstance(ctx.instanceId, compileBody, profileId),
          );
          if (compileAttempt.ok) {
            const compiled = compileAttempt.payload;
            const istantaneaId =
              typeof compiled.id === "string" && compiled.id.trim()
                ? compiled.id.trim()
                : null;
            compilazione = {
              esito: "ok",
              istantaneaId,
              durataMs:
                typeof compiled.durataMs === "number" ? compiled.durataMs : null,
              tentativi: compileAttempt.tentativi,
            };
          } else {
            const err = compileAttempt.error;
            const errore =
              err instanceof YacaApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : "Errore imprevisto durante la compilazione.";
            compilazione = {
              esito: "errore",
              tentativi: compileAttempt.tentativi,
              errore,
            };
          }
        }

        const status: "ok" | "partial" =
          compilazione.esito === "errore" || errorCount > 0 ? "partial" : "ok";

        return {
          status,
          outcomes,
          writtenCount,
          skippedCount,
          errorCount,
          segnaliScritti: writtenCount,
          ...(segnaliDopo !== undefined ? { segnaliDopo } : {}),
          segnaliDopoAumentato: writtenCount > 0,
          compilazione,
          message: buildVotesSummaryMessage({
            writtenCount,
            skippedCount,
            errorCount,
            compilazione,
          }),
        };
      },

      commit(_tx, plan): FilmVotesResult {
        return plan;
      },
    }),

    [FILM_PROPOSAL_ACTION_TYPE]: defineHitlHandler({
      // `post`: la proposta spontanea non blocca il turno né apre un'attesa; si invalida da
      // sola quando la cura dello stesso profilo viene scritta direttamente.
      nature: "post",
      payloadSchema: FilmProposalPayloadSchema,
      computeDedupeKey: filmProposalDedupeKey,
      topics: (payload) => filmCureTopic(payload.profileId),

      async plan(payload, ctx): Promise<FilmProposalResult> {
        const profileId = payload.profileId?.trim() || undefined;

        const readCureState = async (): Promise<{
          currentOps: CuraOperazione[];
          expectedVersion: number;
        }> => {
          const curePayload = asRecord(
            await yaca.getCureForInstance(ctx.instanceId, profileId),
          );
          const currentOps = Array.isArray(curePayload.operazioni)
            ? (curePayload.operazioni as CuraOperazione[])
            : [];
          const expectedVersion =
            typeof curePayload.versione === "number" &&
            Number.isInteger(curePayload.versione) &&
            curePayload.versione >= 0
              ? curePayload.versione
              : 0;
          return { currentOps, expectedVersion };
        };

        const putCure = async (
          operazioni: CuraOperazione[],
          expectedVersion: number,
        ) => {
          const putBody: Record<string, unknown> = {
            operazioni,
            expectedVersion,
          };
          if (profileId) putBody.profileId = profileId;
          return asRecord(
            await yaca.putCureForInstance(ctx.instanceId, putBody, profileId),
          );
        };

        // 1) Lettura della cura corrente (necessaria per preservare operazioni esistenti
        // e passare `expectedVersion`, evitando di sovrascrivere modifiche concorrenti).
        let state: { currentOps: CuraOperazione[]; expectedVersion: number };
        try {
          state = await readCureState();
        } catch (err) {
          throw mapYacaProposalError(err);
        }

        // 2) Composizione e rivalidazione dei valori eventualmente modificati nella card.
        let composed = composeProposalOperations(state.currentOps, payload);

        // 3) Scrittura della cura (`PUT /api/agent/v1/cure`), con un retry su
        // `409 conflitto_versione` se la versione nel frattempo è avanzata. Se fallisce
        // comunque (400/409/503) la proposta resta `pending` con messaggio leggibile.
        let savedCure: Record<string, unknown>;
        try {
          savedCure = await putCure(composed.operazioni, state.expectedVersion);
        } catch (err) {
          if (isVersionConflictError(err)) {
            let fresh: { currentOps: CuraOperazione[]; expectedVersion: number };
            try {
              fresh = await readCureState();
            } catch (readErr) {
              throw mapYacaProposalError(readErr);
            }
            if (fresh.expectedVersion === state.expectedVersion) {
              throw mapYacaProposalError(err);
            }
            composed = composeProposalOperations(fresh.currentOps, payload);
            try {
              savedCure = await putCure(
                composed.operazioni,
                fresh.expectedVersion,
              );
            } catch (retryErr) {
              throw mapYacaProposalError(retryErr);
            }
          } else {
            throw mapYacaProposalError(err);
          }
        }

        const savedVersion =
          typeof savedCure.versione === "number" &&
          Number.isInteger(savedCure.versione)
            ? savedCure.versione
            : null;
        let savedRowId = composed.resolvedRowId;
        if (!savedRowId && Array.isArray(savedCure.operazioni)) {
          const added = [
            ...(savedCure.operazioni as Array<Record<string, unknown>>),
          ]
            .reverse()
            .find(
              (op) =>
                op.op === "riga.aggiungi" &&
                typeof op.nome === "string" &&
                op.nome.trim() === composed.resolvedName &&
                typeof op.rowId === "string",
            );
          if (added && typeof added.rowId === "string") {
            savedRowId = added.rowId;
          }
        }

        // 4) Auto-compilazione (`POST /api/agent/v1/compile`) con retry su
        // `409 compilazione_in_corso`. Se fallisce dopo un PUT riuscito non lanciamo
        // errore: dichiariamo `status: "partial"` così l'utente sa che la cura è già
        // salvata e la home precedente resta online.
        const compileBody = profileId ? { profileId } : undefined;
        const compiledResult = await compileProposalWithRetry(
          () =>
            yaca.compileForInstance(ctx.instanceId, compileBody, profileId),
          compileRetryDelaysMs,
        );
        const deltaFields =
          payload.tipo === "semi"
            ? {
                ...(composed.resolvedAggiungi
                  ? { aggiungi: composed.resolvedAggiungi }
                  : {}),
                ...(composed.resolvedTogli
                  ? { togli: composed.resolvedTogli }
                  : {}),
              }
            : {};

        if (compiledResult.ok) {
          const compiled = compiledResult.payload;
          const istantaneaId =
            typeof compiled.id === "string" && compiled.id.trim()
              ? compiled.id.trim()
              : null;
          const rawRows = Array.isArray(compiled.righe) ? compiled.righe : [];
          const righeCambiate = Array.isArray(compiled.righeCambiate)
            ? compiled.righeCambiate
            : undefined;
          return {
            status: "ok",
            esito: "ok",
            tipo: payload.tipo,
            rowId: savedRowId,
            nome: composed.resolvedName,
            semi: composed.resolvedSeeds,
            ...deltaFields,
            posizione: composed.resolvedPosition,
            curaVersione: savedVersion,
            istantaneaId,
            ...(righeCambiate !== undefined ? { righeCambiate } : {}),
            compilazione: {
              esito: "ok",
              id: istantaneaId,
              creataIl:
                typeof compiled.creataIl === "string" ? compiled.creataIl : null,
              durataMs:
                typeof compiled.durataMs === "number" ? compiled.durataMs : null,
              totaleRighe: rawRows.length,
            },
            message: buildProposalSuccessMessage(
              payload.tipo,
              composed.resolvedName,
              payload.acceso,
              composed.resolvedPosition ?? undefined,
            ),
          };
        }

        const compileErr = compiledResult.error;
        const yacaErr =
          compileErr instanceof YacaApiError ? compileErr : null;
        return {
          status: "partial",
          esito: "errore",
          tipo: payload.tipo,
          rowId: savedRowId,
          nome: composed.resolvedName,
          semi: composed.resolvedSeeds,
          ...deltaFields,
          posizione: composed.resolvedPosition,
          curaVersione: savedVersion,
          istantaneaId: null,
          compilazione: {
            esito: "errore",
            code: yacaErr?.code ?? "errore_compilazione",
            ...(yacaErr ? { httpStatus: yacaErr.status } : {}),
            message:
              yacaErr?.message ??
              (compileErr instanceof Error
                ? compileErr.message
                : "Errore imprevisto durante la compilazione."),
          },
          message:
            "Cura salvata, compilazione fallita: la home precedente resta online.",
        };
      },

      commit(_tx, plan): FilmProposalResult {
        return plan;
      },

      // La cura è stata scritta: eventuali altre proposte pendenti sullo stesso profilo
      // non descrivono più la home reale e vanno invalidate.
      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmCureTopics(ctx.editedPayload.profileId ?? null),
        });
      },
    }),

    [FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE]: defineHitlHandler({
      // Distruttivo: tombstone su Stremio + soft-delete locale + esclusione semi.
      nature: "confirm",
      payloadSchema: FilmRemoveStremioItemPayloadSchema,
      computeDedupeKey: filmRemoveStremioItemDedupeKey,
      topics: (payload) => filmCureTopics(payload.profileId),

      async plan(payload, ctx): Promise<FilmRemoveStremioItemResult> {
        const chiave = payload.chiave.trim();
        const profileId = payload.profileId?.trim() || undefined;
        try {
          const res = asRecord(
            await yaca.removeStremioLibraryItemForInstance(ctx.instanceId, chiave, {
              dryRun: false,
              ...(profileId ? { profileId } : {}),
            }),
          );
          const snapshot = pickSnapshotId(res.snapshot);
          const label = payload.name?.trim() || chiave;
          return {
            chiave,
            name: payload.name?.trim() || null,
            rimosso: true,
            snapshot,
            message: `Item "${label}" rimosso dalla libreria Stremio (tombstone) e dai semi del profilo.`,
          };
        } catch (err) {
          throw mapYacaStremioError(
            err,
            "Impossibile rimuovere l'item dalla libreria Stremio",
          );
        }
      },

      commit(_tx, plan): FilmRemoveStremioItemResult {
        return plan;
      },

      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmCureTopics(ctx.editedPayload.profileId ?? null),
        });
      },
    }),

    [FILM_REPAIR_STREMIO_LIBRARY_ACTION_TYPE]: defineHitlHandler({
      // Scrittura batch sul Datastore Stremio: si propone dopo dryRun e si aspetta conferma.
      nature: "confirm",
      payloadSchema: FilmRepairStremioLibraryPayloadSchema,
      computeDedupeKey: filmRepairStremioLibraryDedupeKey,
      topics: () => filmCureTopics(null),

      async plan(_payload, ctx): Promise<FilmRepairStremioLibraryResult> {
        try {
          const res = asRecord(
            await yaca.repairStremioLibraryForInstance(ctx.instanceId, {
              dryRun: false,
            }),
          );
          const rawModifiche = Array.isArray(res.modifiche) ? res.modifiche : [];
          const modifiche = rawModifiche
            .slice(0, STREMIO_REPAIR_PREVIEW_MAX_ITEMS)
            .map((entry) => {
              const rec = asRecord(entry);
              const id = typeof rec.id === "string" ? rec.id.trim() : "";
              const campi = Array.isArray(rec.campi)
                ? rec.campi.filter((c): c is string => typeof c === "string")
                : [];
              return id ? { id, campi } : null;
            })
            .filter((entry): entry is { id: string; campi: string[] } => entry !== null);
          const riparabili =
            typeof res.riparabili === "number" && Number.isFinite(res.riparabili)
              ? res.riparabili
              : rawModifiche.length;
          const riparazioniEffettuate =
            typeof res.riparati === "number" && Number.isFinite(res.riparati)
              ? res.riparati
              : riparabili;
          const nonRiparabili =
            typeof res.nonRiparabili === "number" && Number.isFinite(res.nonRiparabili)
              ? res.nonRiparabili
              : Array.isArray(res.nonRiparabili)
                ? res.nonRiparabili.length
                : 0;
          const snapshot = pickSnapshotId(res.snapshot);
          return {
            riparabili,
            riparati: riparazioniEffettuate,
            nonRiparabili,
            modifiche,
            snapshot,
            message:
              riparazioniEffettuate === 0
                ? "Nessun item da riparare nella libreria Stremio."
                : `Libreria Stremio riparata: ${riparazioniEffettuate} item aggiornati.`,
          };
        } catch (err) {
          throw mapYacaStremioError(
            err,
            "Impossibile riparare la libreria Stremio",
          );
        }
      },

      commit(_tx, plan): FilmRepairStremioLibraryResult {
        return plan;
      },

      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmCureTopics(null),
        });
      },
    }),

    [FILM_RESTORE_STREMIO_LIBRARY_ACTION_TYPE]: defineHitlHandler({
      // Ripristino dell'intera libreria Stremio: distruttivo, sempre dietro card `confirm`.
      nature: "confirm",
      payloadSchema: FilmRestoreStremioLibraryPayloadSchema,
      computeDedupeKey: filmRestoreStremioLibraryDedupeKey,
      topics: () => filmCureTopics(null),

      async plan(payload, ctx): Promise<FilmRestoreStremioLibraryResult> {
        const snapshotId = payload.snapshotId.trim();
        try {
          const res = asRecord(
            await yaca.restoreStremioLibrarySnapshotForInstance(
              ctx.instanceId,
              snapshotId,
            ),
          );
          const snapshot = pickSnapshotId(res.snapshot);
          return {
            snapshotId,
            ripristinato: true,
            snapshot,
            message: `Libreria Stremio ripristinata allo snapshot ${snapshotId}.`,
          };
        } catch (err) {
          throw mapYacaStremioError(
            err,
            "Impossibile ripristinare lo snapshot della libreria Stremio",
          );
        }
      },

      commit(_tx, plan): FilmRestoreStremioLibraryResult {
        return plan;
      },

      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmCureTopics(null),
        });
      },
    }),

    [FILM_STREMIO_ADDON_ACTION_TYPE]: defineHitlHandler({
      // Ogni modifica o ripristino sulla collezione addon Stremio passa sempre da card `confirm`.
      nature: "confirm",
      payloadSchema: FilmStremioAddonPayloadSchema,
      computeDedupeKey: filmStremioAddonDedupeKey,
      topics: () => filmStremioAddonTopics(),

      async plan(payload, ctx): Promise<FilmStremioAddonResult> {
        const { azione } = payload;
        const addonId = payload.addonId?.trim() || "";
        const label = addonLabel(payload);

        try {
          if (azione === "abilita" || azione === "disabilita") {
            if (!addonId) {
              throw new AppError(
                "VALIDATION",
                "Identificativo dell'addon mancante nella card.",
                400,
              );
            }
            const abilitato = azione === "abilita";
            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(addonId)}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({ abilitato }),
                },
              ),
            );
            const clean = sanitizeAddonItem(res.addon);
            const snap = sanitizeSnapshotItem(res.snapshot);
            return {
              status: "ok",
              azione,
              addonId: clean?.id ?? addonId,
              nome: clean?.nome ?? payload.nome ?? addonId,
              abilitato: clean?.abilitato ?? abilitato,
              ordine: clean?.ordine,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: abilitato
                ? `Addon "${clean?.nome ?? label}" abilitato${snap ? ` (snapshot: ${snap.id})` : ""}.`
                : `Addon "${clean?.nome ?? label}" disabilitato${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          if (azione === "riordina") {
            if (!addonId) {
              throw new AppError(
                "VALIDATION",
                "Identificativo dell'addon mancante nella card.",
                400,
              );
            }
            if (
              payload.ordineNuovo === undefined ||
              !Number.isInteger(payload.ordineNuovo) ||
              payload.ordineNuovo < 0
            ) {
              throw new AppError(
                "VALIDATION",
                "Posizione di destinazione non valida per il riordino dell'addon.",
                400,
              );
            }
            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(addonId)}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({ ordine: payload.ordineNuovo }),
                },
              ),
            );
            const clean = sanitizeAddonItem(res.addon);
            const snap = sanitizeSnapshotItem(res.snapshot);
            const ordineFinale = clean?.ordine ?? payload.ordineNuovo;
            return {
              status: "ok",
              azione,
              addonId: clean?.id ?? addonId,
              nome: clean?.nome ?? payload.nome ?? addonId,
              ordine: ordineFinale,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${clean?.nome ?? label}" spostato in posizione ${ordineFinale + 1}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          if (azione === "rimuovi") {
            if (!addonId) {
              throw new AppError(
                "VALIDATION",
                "Identificativo dell'addon mancante nella card.",
                400,
              );
            }
            const body: Record<string, unknown> = {};
            if (payload.force === true) body.force = true;
            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(addonId)}`,
                {
                  method: "DELETE",
                  body: JSON.stringify(body),
                },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const totalePrima = asOptionalFiniteInt(res.totalePrima);
            const totaleDopo = asOptionalFiniteInt(res.totaleDopo);
            const rimosso = asOptionalString(res.rimosso) ?? addonId;
            const countText =
              totalePrima !== undefined && totaleDopo !== undefined
                ? ` (${totalePrima} → ${totaleDopo})`
                : "";
            return {
              status: "ok",
              azione,
              addonId: rimosso,
              nome: payload.nome ?? rimosso,
              rimosso,
              ...(totalePrima !== undefined ? { totalePrima } : {}),
              ...(totaleDopo !== undefined ? { totaleDopo } : {}),
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${label}" rimosso${countText}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          if (azione === "aggiorna") {
            if (!addonId) {
              throw new AppError(
                "VALIDATION",
                "Identificativo dell'addon mancante nella card.",
                400,
              );
            }
            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(addonId)}/aggiorna`,
                { method: "POST" },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const daVersione = asOptionalString(res.daVersione) ?? payload.versione ?? null;
            const aVersione = asOptionalString(res.aVersione) ?? payload.versioneNuova ?? null;
            const versionText =
              daVersione && aVersione
                ? ` (${daVersione} → ${aVersione})`
                : aVersione
                  ? ` (v${aVersione})`
                  : "";
            return {
              status: "ok",
              azione,
              addonId: asOptionalString(res.id) ?? addonId,
              nome: payload.nome ?? addonId,
              versionePrecedente: daVersione,
              versioneNuova: aVersione,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${label}" aggiornato${versionText}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          if (azione === "installa") {
            let body: Record<string, unknown>;
            if (payload.richiestaId) {
              const url = peekPendingAddonInstallUrl(
                ctx.instanceId,
                payload.richiestaId,
              );
              if (!url) {
                throw new HitlConflictError(
                  "Riferimento dell'installazione scaduto o non più disponibile: riproponi l'installazione dell'addon.",
                  { reason: "riferimento_installazione_scaduto" },
                );
              }
              body = { url };
            } else {
              body = { id: addonId || YACA_STREMIO_ADDON_ID };
            }

            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                "/api/agent/v1/stremio/addon/installa",
                {
                  method: "POST",
                  body: JSON.stringify(body),
                },
              ),
            );
            if (payload.richiestaId) {
              deletePendingAddonInstallUrl(payload.richiestaId);
            }
            const snap = sanitizeSnapshotItem(res.snapshot);
            const anteprima = asRecord(res.anteprima);
            const resolvedId =
              asOptionalString(res.id) ??
              asOptionalString(anteprima.id) ??
              (addonId || YACA_STREMIO_ADDON_ID);
            const resolvedNome =
              asOptionalString(res.nome) ??
              asOptionalString(anteprima.nome) ??
              payload.nome ??
              resolvedId;
            const versionePrecedente =
              asOptionalString(res.versionePrecedente) ?? payload.versione ?? null;
            const versioneNuova =
              asOptionalString(res.versione) ??
              asOptionalString(anteprima.versione) ??
              payload.versioneNuova ??
              null;
            const azioneEffettiva =
              asOptionalString(res.azione) ??
              asOptionalString(anteprima.azione) ??
              payload.azioneInstallazione ??
              "installa";
            const isUpdate =
              azioneEffettiva === "aggiorna" || azioneEffettiva === "aggiornato";
            const versionText =
              isUpdate && versionePrecedente && versioneNuova
                ? ` (${versionePrecedente} → ${versioneNuova})`
                : versioneNuova
                  ? ` (v${versioneNuova})`
                  : "";
            return {
              status: "ok",
              azione,
              addonId: resolvedId,
              nome: resolvedNome,
              versionePrecedente,
              versioneNuova,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `${isUpdate ? "Addon aggiornato" : "Addon installato"}: "${resolvedNome}"${versionText}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          if (azione === "collezione-ripara") {
            const res = asRecord(
              await yaca.requestForInstance(
                ctx.instanceId,
                "/api/agent/v1/stremio/addon/collezione-ripara",
                {
                  method: "POST",
                  body: JSON.stringify({ conferma: true }),
                },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const totale = asOptionalFiniteInt(res.totale) ?? 0;
            return {
              status: "ok",
              azione,
              totaleDopo: totale,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Collezione addon riparata (totale attuale: ${totale})${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            };
          }

          // `azione === "ripristina"`
          const snapshotId = payload.snapshotId?.trim() || "";
          if (!snapshotId) {
            throw new AppError(
              "VALIDATION",
              "Identificativo dello snapshot mancante nella card.",
              400,
            );
          }
          const res = asRecord(
            await yaca.requestForInstance(
              ctx.instanceId,
              `/api/agent/v1/stremio/addon/snapshot/${encodeURIComponent(snapshotId)}/ripristina`,
              { method: "POST" },
            ),
          );
          const restoredId = asOptionalString(res.ripristinato) ?? snapshotId;
          const rawAddonList = Array.isArray(res.addon) ? res.addon : [];
          const totale = asOptionalFiniteInt(res.totale) ?? rawAddonList.length;
          return {
            status: "ok",
            azione,
            snapshotId: restoredId,
            snapshotCausa: payload.snapshotCausa ?? null,
            snapshotTotale: totale,
            ripristinato: restoredId,
            ...(payload.totaleAddon !== undefined
              ? { totalePrima: payload.totaleAddon }
              : {}),
            totaleDopo: totale,
            message: `Snapshot "${restoredId}" ripristinato (${totale} addon nella collezione; creato snapshot pre-ripristino).`,
          };
        } catch (err) {
          throw mapYacaAddonError(err);
        }
      },

      commit(_tx, plan): FilmStremioAddonResult {
        return plan;
      },

      afterCommit(_result, _plan, ctx): void {
        invalidateTopics?.({
          userId: ctx.userId,
          instanceId: ctx.instanceId,
          topics: filmStremioAddonTopics(),
        });
      },
    }),

    [FILM_STREMIO_PROFILE_ADDON_ACTION_TYPE]: defineHitlHandler({
      // Scrittura addon su sotto-profilo Stremio: si propone e si aspetta conferma.
      nature: "confirm",
      payloadSchema: FilmStremioProfileAddonPayloadSchema,
      computeDedupeKey: filmStremioProfileAddonDedupeKey,
      topics: (payload) => [`film:stremio-profilo:${payload.stremioProfiloId.trim()}`],

      async plan(payload, ctx): Promise<FilmStremioProfileAddonResult> {
        const stremioProfiloId = payload.stremioProfiloId.trim();
        const body: {
          azione: FilmStremioProfileAddonPayload["azione"];
          id?: string;
          url?: string;
          abilitato?: boolean;
          ordine?: number;
          force?: boolean;
        } = { azione: payload.azione };
        if (payload.id?.trim()) body.id = payload.id.trim();
        if (payload.richiestaId) {
          const url = peekPendingAddonInstallUrl(
            ctx.instanceId,
            payload.richiestaId,
          );
          if (!url) {
            throw new HitlConflictError(
              "Riferimento dell'installazione scaduto o non più disponibile: riproponi l'operazione sul sotto-profilo.",
            );
          }
          body.url = url;
        }
        if (payload.abilitato !== undefined) body.abilitato = payload.abilitato;
        if (payload.ordine !== undefined) body.ordine = payload.ordine;
        if (payload.force !== undefined) body.force = payload.force;

        let esito: Record<string, unknown>;
        try {
          esito = await yaca.putStremioProfileAddonForInstance(
            ctx.instanceId,
            stremioProfiloId,
            body,
          );
          if (payload.richiestaId) {
            deletePendingAddonInstallUrl(payload.richiestaId);
          }
        } catch (err) {
          if (err instanceof YacaApiError) {
            if (err.status === 409) {
              throw new HitlConflictError(err.message);
            }
            throw new AppError(
              err.status === 404
                ? "NOT_FOUND"
                : err.status === 400
                  ? "VALIDATION"
                  : "INTERNAL",
              err.message,
              err.status === 404 ? 404 : err.status === 400 ? 400 : 502,
            );
          }
          throw err;
        }

        const label = payload.profiloNome?.trim() || stremioProfiloId;
        return {
          status: "ok",
          stremioProfiloId,
          azione: payload.azione,
          esito,
          message: `Operazione "${payload.azione}" completata sugli addon del sotto-profilo "${label}".`,
        };
      },

      commit(_tx, plan): FilmStremioProfileAddonResult {
        return plan;
      },
    }),
  };
}
