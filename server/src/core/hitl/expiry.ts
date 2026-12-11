import { and, eq, ne } from "drizzle-orm";
import { pendingActions } from "../db/schema";
import type { HitlDatabase } from "./propose";

/**
 * Scadenza delle proposte (ticket 146, decisione del ticket 141).
 *
 * **Niente TTL, niente timer, niente sweep**: una proposta scade per **evento**.
 *
 * | evento                                  | chi lo esegue          | effetto                     |
 * | --------------------------------------- | ---------------------- | --------------------------- |
 * | `PATCH /chats/:id { archived: true }`    | `chat/routes.ts`       | tutte le `pending` → `expired` |
 * | nascita di un nuovo turno (`turnId` ≠)   | `chat/turns.ts`        | le `pending` di altri turni → `expired` |
 * | `steer` sullo stesso turno               | —                      | **nessuna scadenza**        |
 *
 * La scadenza entra **nella stessa transazione** dell'evento che la provoca: o l'evento e
 * la scadenza committano insieme, o nessuno dei due. Il ripristino (chat de-archiviata) non
 * riapre nulla: una proposta è valida solo nel contesto in cui è nata.
 *
 * `resolved_at` viene valorizzato anche qui: è il momento in cui la riga ha smesso di essere
 * `pending`, e serve solo a ordinare la cronologia (nessun consumatore lo interpreta come
 * "confermata").
 */
export type ExpiryWriter = Pick<HitlDatabase, "update">;

/** Evento (a): la chat è stata archiviata. */
export function expirePendingActionsForChat(
  writer: ExpiryWriter,
  chatId: string,
  now = new Date(),
): number {
  return writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        eq(pendingActions.chatId, chatId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .returning({ id: pendingActions.id })
    .all().length;
}

/** Evento (b): parte un nuovo turno, quindi il contesto delle proposte precedenti è cambiato. */
export function expirePendingActionsOfOtherTurns(
  writer: ExpiryWriter,
  params: { chatId: string; turnId: string },
  now = new Date(),
): number {
  return writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        eq(pendingActions.chatId, params.chatId),
        eq(pendingActions.status, "pending"),
        ne(pendingActions.turnId, params.turnId),
      ),
    )
    .returning({ id: pendingActions.id })
    .all().length;
}
