import { and, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { pushSubscriptions } from "../db/schema";
import type { PushSubscriptionRecord } from "./sender";

/**
 * Le query di `push_subscriptions` (ticket 193): un abbonamento per **dispositivo o
 * browser**, tanti quanti se ne vogliono per la stessa persona.
 *
 * Tre regole:
 *
 * 1. **L'endpoint è unico** (è l'indirizzo del dispositivo presso il push service): se lo
 *    stesso browser si riabbona — magari dopo un logout/login con un altro utente — la
 *    riga si aggiorna, non si duplica; il titolare diventa quello nuovo.
 * 2. **Scoped all'utente**: leggere e cancellare passano sempre da `user_id`, mai dal solo
 *    endpoint arrivato dalla richiesta (l'unica eccezione è la rimozione interna di uno
 *    scaduto, che parte da un endpoint già nostro).
 * 3. **Nessuna FK sul dispositivo**: non esiste; l'endpoint lo crea il browser.
 */

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

function toRecord(row: PushSubscriptionRow): PushSubscriptionRecord {
  return {
    id: row.id,
    userId: row.userId,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    createdAt: row.createdAt,
    userAgent: row.userAgent ?? null,
  };
}

export interface UpsertPushSubscriptionInput {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
  now: Date;
}

/**
 * Registra (o riallinea) l'abbonamento di un dispositivo. L'`id` della riga esistente
 * resta quello di prima: l'identità dell'abbonamento è l'endpoint.
 */
export function upsertPushSubscription(
  db: ChatDb,
  input: UpsertPushSubscriptionInput,
): PushSubscriptionRecord {
  const values = {
    id: input.id,
    userId: input.userId,
    endpoint: input.endpoint,
    p256dh: input.p256dh,
    auth: input.auth,
    createdAt: input.now,
    userAgent: input.userAgent ?? null,
  };
  db.insert(pushSubscriptions)
    .values(values)
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId: values.userId,
        p256dh: values.p256dh,
        auth: values.auth,
        createdAt: values.createdAt,
        userAgent: values.userAgent,
      },
    })
    .run();
  const row = db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, input.endpoint))
    .get();
  if (!row) throw new Error("push_subscriptions: upsert senza riga");
  return toRecord(row);
}

/** Tutti i dispositivi abbonati di una persona: è la lista che `notify()` percorre. */
export function listPushSubscriptionsForUser(
  db: ChatDb,
  userId: string,
): PushSubscriptionRecord[] {
  return db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .all()
    .map(toRecord);
}

/** Disiscrizione dal dispositivo: solo la propria riga (endpoint di un altro = `false`). */
export function deletePushSubscriptionForUser(
  db: ChatDb,
  params: { userId: string; endpoint: string },
): boolean {
  return (
    db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, params.userId),
          eq(pushSubscriptions.endpoint, params.endpoint),
        ),
      )
      .returning({ id: pushSubscriptions.id })
      .all().length > 0
  );
}

/** Rimozione interna di un abbonamento scaduto (410/404 dal push service). */
export function deletePushSubscriptionByEndpoint(
  db: ChatDb,
  endpoint: string,
): boolean {
  return (
    db
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint))
      .returning({ id: pushSubscriptions.id })
      .all().length > 0
  );
}
