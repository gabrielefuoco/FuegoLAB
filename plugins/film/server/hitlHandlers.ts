import { Type, type Static } from "typebox";
import { buildDedupeKey } from "@core/hitl/dedupeKey";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import type { HitlHandler } from "@core/registry/types";
import { chiaveSeme } from "../shared/cureEditing";
import { YacaApiError, type YacaClient } from "./yacaClient";

/**
 * Azioni HITL del plugin YACA (`film`).
 *
 * Per semplicità resta una sola card HITL:
 * - `film.voti`: voti sui titoli visti senza voto, natura `post` — l'utente la compila
 *   quando vuole e l'agente prosegue senza aspettare (`hitl_wait` non serve).
 *   Nessun topic di invalidazione: i voti scrivono segnali, non uno stato sovrascritto
 *   dalle azioni dirette.
 *
 * Tutte le altre operazioni del plugin (cura, profili, libreria e addon Stremio) sono
 * azioni dirette senza card di conferma.
 *
 * Tutte le chiamate HTTP verso YACA vivono in `plan` (async, fuori dalla transazione
 * SQLite del Core); `commit` resta sincrono e restituisce la ricevuta. Se l'utente
 * annulla la card, `plan` e `commit` non girano mai e YACA non viene toccato.
 */
export const FILM_VOTES_ACTION_TYPE = "film.voti";
export const FILM_VOTES_MAX_ITEMS = 5;

export const FilmMediumSchema = Type.Union([
  Type.Literal("movie"),
  Type.Literal("series"),
]);

/** Medium di un titolo nella card (`movie` | `series`), derivato dallo schema TypeBox. */
export type FilmMedium = Static<typeof FilmMediumSchema>;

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

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isCompileInProgressError(err: unknown): boolean {
  return (
    err instanceof YacaApiError &&
    err.status === 409 &&
    err.code === "compilazione_in_corso"
  );
}

/**
 * Deduplica per profilo e insieme di chiavi canoniche (ordinate) nello stesso turno:
 * riproporre la stessa lista di titoli produce una sola card. Include il medium
 * (`movie:1420` vs `tv:1420`) così film e serie omonimi non collidono; le card legacy
 * senza medium ricadono sul solo `tmdbId`.
 */
export function filmVotesDedupeKey(payload: {
  profileId?: string | null;
  items?: ReadonlyArray<{ tmdbId: number; medium?: FilmMedium }>;
}): string | null {
  const keys = (payload.items ?? [])
    .filter((item) => Number.isSafeInteger(item.tmdbId) && item.tmdbId > 0)
    .map((item) =>
      item.medium ? chiaveSeme(item.medium, item.tmdbId) : String(item.tmdbId),
    )
    .sort();
  if (keys.length === 0) return null;
  return buildDedupeKey([
    "film-voti",
    payload.profileId?.trim() || "active",
    ...keys,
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

export interface FilmHitlHandlersOptions {
  yaca: YacaClient;
}

export function createFilmHitlHandlers(
  options: FilmHitlHandlersOptions,
): Record<string, HitlHandler> {
  const { yaca } = options;

  return {
    [FILM_VOTES_ACTION_TYPE]: defineHitlHandler({
      // `post`: si compila quando l'utente vuole, non apre attese né scade per topic.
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
            compilazione = {
              esito: "ok",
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
  };
}
