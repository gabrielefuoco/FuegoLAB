import { and, eq, ne } from "drizzle-orm";
import { pendingActions } from "../db/schema";
import type { HitlDatabase } from "./propose";
import { closeHitlWaitsForActions, closeHitlWaitsForChat } from "./waits";

/**
 * Scadenza delle proposte (ticket 146, decisione del ticket 141).
 *
 * **Niente TTL, niente timer, niente sweep**: una proposta scade per **evento**.
 *
 * | evento                                  | chi lo esegue          | effetto                     |
 * | --------------------------------------- | ---------------------- | --------------------------- |
 * | `PATCH /chats/:id { archived: true }`    | `chat/routes.ts`       | tutte le `pending` → `expired` |
 * | nascita di un nuovo turno (`turnId` ≠)   | `chat/turns.ts`        | le `pending` di altri turni → `expired` |
 * | fine del turno, politica `require-answer` | `chat/headlessTurn.ts` | le `pending` **di quel turno** → `expired` (ticket 153) |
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
  const expired = writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        eq(pendingActions.chatId, chatId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  closeHitlWaitsForChat(writer, chatId, "expired", now);
  return expired.length;
}

/** Evento (b): parte un nuovo turno, quindi il contesto delle proposte precedenti è cambiato. */
export function expirePendingActionsOfOtherTurns(
  writer: ExpiryWriter,
  params: { chatId: string; turnId: string },
  now = new Date(),
): number {
  const expired = writer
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
    .all();
  if (expired.length > 0) {
    closeHitlWaitsForActions(writer, {
      actionIds: expired.map((row) => row.id),
      reason: "expired",
      now,
    });
  }
  return expired.length;
}

/**
 * Evento (c), ticket 153: il turno finisce e nella sua politica HITL non c'è nessuno che
 * possa rispondere (`require-answer`, cioè un run di routine).
 *
 * Il predicato è **il turno**, non la chat: una card di un altro turno non è affare di
 * questo turno (e le card dei turni precedenti le ha già scadute `startDurableTurn`).
 * Le card già `confirmed`/`rejected` non si toccano: un lavoro approvato durante il run
 * non si uccide a fine run.
 *
 * Qui, a differenza di (a) e (b), non c'è una transazione da condividere: l'evento è la
 * chiusura del turno, che è una `UPDATE` sola e arriva subito dopo. Se il processo muore in
 * mezzo, il recovery all'avvio chiude il turno `PROCESS_RESTART` e il run si ritenta: una
 * card scaduta in più è la cosa meno cara che può succedere.
 */
export function expireUnansweredPendingActions(
  writer: ExpiryWriter,
  params: { chatId: string; turnId: string },
  now = new Date(),
): number {
  const expired = writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        eq(pendingActions.chatId, params.chatId),
        eq(pendingActions.turnId, params.turnId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  if (expired.length > 0) {
    closeHitlWaitsForActions(writer, {
      actionIds: expired.map((row) => row.id),
      reason: "expired",
      now,
    });
  }
  return expired.length;
}
