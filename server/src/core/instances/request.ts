import type { Context } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { AppError } from "../http/errors";
import { assertMember } from "./membership";
import { ensureDefaultInstance, findInstanceById } from "./store";

/**
 * Risoluzione dell'istanza per le rotte dei plugin (ticket 171).
 *
 * Le rotte esistenti di Libri e Fitness non conoscevano le istanze: finora ogni query
 * filtrava `userId`. Qui la regola, volutamente semplice (il ticket 172 rifinirà le
 * guardie di appartenenza e aggiungerà le rotte vere delle istanze):
 *
 * 1. se la richiesta porta `?instance=<id>` (o `?instanceId=<id>`) si usa quello, dopo
 *    aver verificato che l'utente ne sia membro (`assertMember`: un non-membro riceve
 *    404, non 403);
 * 2. altrimenti si usa l'**istanza di default** dell'utente per l'app, creandola se
 *    manca (`ensureDefaultInstance`, idempotente): è il comportamento storico per chi
 *    ha una sola istanza, e combacia con il backfill della migration 0016.
 *
 * Un'app senza istanza di default (es. il plugin di prova `notes`) e senza `?instance=`
 * risponde 404: non si inventa un contenitore.
 */
export interface ResolveInstanceInput {
  appId: string;
  userId: string;
  /** Istanza richiesta esplicitamente dal client (`?instance=`), se presente. */
  requested?: string | null;
}

export type InstanceResolver = (input: ResolveInstanceInput) => string;

export function createInstanceResolver(db: ChatDb): InstanceResolver {
  return ({ appId, userId, requested }) => {
    const trimmed = requested?.trim();
    if (trimmed) {
      // Non-membro → 404: non deve nemmeno poter indovinare che l'istanza esiste.
      assertMember(db, trimmed, userId);
      // Un'istanza di un'altra app non vale qui: stesso 404, non si attraversano le app.
      const instance = findInstanceById(db, trimmed);
      if (!instance || instance.appId !== appId) {
        throw new AppError(
          "NOT_FOUND",
          `Istanza "${trimmed}" non trovata per l'app "${appId}".`,
          404,
        );
      }
      return trimmed;
    }
    const instance = ensureDefaultInstance(db, { userId, appId });
    if (!instance) {
      throw new AppError(
        "NOT_FOUND",
        `Nessuna istanza di default per l'app "${appId}" (passa ?instance=<id>).`,
        404,
      );
    }
    return instance.id;
  };
}

/** Legge `?instance=`/`?instanceId=` dalla richiesta e risolve l'istanza. */
export function requestInstanceId(
  c: Context<AppEnv>,
  user: { id: string },
  appId: string,
  resolve: InstanceResolver,
): string {
  const requested = c.req.query("instance") ?? c.req.query("instanceId");
  return resolve({ appId, userId: user.id, requested: requested ?? null });
}
