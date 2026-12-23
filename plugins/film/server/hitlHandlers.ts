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
  };
}
