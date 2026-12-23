import { Type, type Static } from "typebox";
import { buildDedupeKey } from "@core/hitl/dedupeKey";
import { HitlConflictError } from "@core/hitl/errors";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import type { HitlHandler } from "@core/registry/types";
import { YacaApiError, type YacaClient } from "./yacaClient";

/**
 * Azione HITL per l'eliminazione irreversibile di un profilo-persona YACA (ticket 12).
 *
 * La chiamata HTTP `DELETE /api/profilo/profili/:profileId` vive in `plan` (async, fuori
 * dalla transazione SQLite del Core); `commit` resta sincrono e restituisce la ricevuta.
 * Se l'utente rifiuta la card, `plan` e `commit` non girano mai e YACA non viene toccato.
 */
export const FILM_DELETE_PROFILE_ACTION_TYPE = "film.elimina_profilo";
export const FILM_VOTES_ACTION_TYPE = "film.voti";
export const FILM_VOTES_MAX_ITEMS = 5;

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

export interface FilmVotesResult {
  outcomes: FilmVoteOutcome[];
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
  segnaliDopoAumentato: boolean;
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

function buildVotesSummaryMessage(counts: {
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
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
  if (counts.writtenCount > 0) {
    return `${base} segnaliDopo è aumentato: la ricompilazione la decidi tu o la routine settimanale.`;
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

export interface FilmHitlHandlersOptions {
  yaca: YacaClient;
}

export function createFilmHitlHandlers(
  options: FilmHitlHandlersOptions,
): Record<string, HitlHandler> {
  const { yaca } = options;

  return {
    [FILM_DELETE_PROFILE_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: FilmDeleteProfilePayloadSchema,
      computeDedupeKey: filmDeleteProfileDedupeKey,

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
    }),

    [FILM_VOTES_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: FilmVotesPayloadSchema,
      computeDedupeKey: filmVotesDedupeKey,

      async plan(payload, ctx): Promise<FilmVotesResult> {
        const outcomes: FilmVoteOutcome[] = [];
        const processedTmdb = new Set<number>();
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

          if (processedTmdb.has(item.tmdbId)) {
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
          processedTmdb.add(item.tmdbId);

          const body: Record<string, unknown> = {
            tmdbId: item.tmdbId,
            tipo: item.choice,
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

        return {
          outcomes,
          writtenCount,
          skippedCount,
          errorCount,
          segnaliDopoAumentato: writtenCount > 0,
          message: buildVotesSummaryMessage({
            writtenCount,
            skippedCount,
            errorCount,
          }),
        };
      },

      commit(_tx, plan): FilmVotesResult {
        return plan;
      },
    }),
  };
}
