import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { InboxHitlItem, InboxRoutineRun } from "@fuegolab/shared/inbox";
import type { ChatDb } from "../chat/messagesRepo";
import { chatSessions, pendingActions, routineRuns, routines } from "../db/schema";
import { expireOverdueConfirmActions } from "../hitl/expiry";
import type { HitlAppLookup } from "../hitl/nature";
import { toPendingActionDto } from "../hitl/propose";
import { listAccessibleInstanceIds } from "../instances/access";
import { serializeRoutineRun } from "../routines/store";

/**
 * Le due letture dell'inbox (ticket 168). Nessuna rotta qui: solo query, così i test
 * possono provarle con un DB temporaneo senza montare un server.
 *
 * Due regole che valgono più del resto:
 *
 * 1. **Solo i propri dati.** Le proposte HITL sono però dell'**istanza** (ticket 174):
 *    si vedono quelle delle istanze di cui l'utente è membro (più le proprie legacy
 *    senza istanza). Le routine restano dell'utente che le ha create.
 * 2. **Contano solo le `pending`.** Le scadute restano nella chat come card grigia, ma
 *    qui non sono più «cose da fare»: è la stessa regola del `pendingCount` della sidebar.
 */

/** Le proposte che l'utente vede: quelle delle sue istanze, o quelle legacy di cui è autore. */
function visiblePendingWhere(db: ChatDb, userId: string) {
  const instanceIds = listAccessibleInstanceIds(db, userId);
  const mine = eq(pendingActions.userId, userId);
  return instanceIds.length > 0
    ? or(mine, inArray(pendingActions.instanceId, instanceIds))
    : mine;
}

export interface InboxHitlReadOptions {
  /** Risolve la natura delle card (`post`/`confirm`): serve al TTL lazy. */
  getApp?: HitlAppLookup;
  /** Orologio iniettabile (test del TTL senza `sleep`). */
  now?: () => Date;
}

/**
 * TTL 24h lazy (ticket film-v2/01): prima di contare o listare, le card `confirm` superate
 * da un messaggio utente e più vecchie di un giorno scadono con write-back in transazione.
 * Una card `post`, o una `confirm` ancora ultima in chat, non si tocca.
 */
function expireOverdueForUser(
  db: ChatDb,
  userId: string,
  opts: InboxHitlReadOptions,
): void {
  const rows = db
    .select()
    .from(pendingActions)
    .where(
      and(visiblePendingWhere(db, userId), eq(pendingActions.status, "pending")),
    )
    .all();
  if (rows.length === 0) return;
  expireOverdueConfirmActions(db, {
    rows,
    ...(opts.getApp ? { getApp: opts.getApp } : {}),
    ...(opts.now ? { now: opts.now() } : {}),
  });
}

export function countPendingHitlForUser(
  db: ChatDb,
  userId: string,
  opts: InboxHitlReadOptions = {},
): number {
  expireOverdueForUser(db, userId, opts);
  const row = db
    .select({ total: sql<number>`count(*)` })
    .from(pendingActions)
    .where(and(visiblePendingWhere(db, userId), eq(pendingActions.status, "pending")))
    .get();
  return Number(row?.total ?? 0);
}

export function listPendingHitlForUser(
  db: ChatDb,
  params: { userId: string; limit: number; offset: number } & InboxHitlReadOptions,
): { items: InboxHitlItem[]; total: number } {
  // Il conteggio fa già il TTL lazy: una sola passata, poi la pagina legge lo stato pulito.
  const total = countPendingHitlForUser(db, params.userId, params);
  if (total === 0 || params.offset >= total) return { items: [], total };

  const rows = db
    .select({ action: pendingActions, agentId: chatSessions.agentId })
    .from(pendingActions)
    .innerJoin(chatSessions, eq(chatSessions.id, pendingActions.chatId))
    .where(
      and(
        visiblePendingWhere(db, params.userId),
        eq(pendingActions.status, "pending"),
      ),
    )
    // Più recenti prima: una proposta appena fatta si conferma subito, una di ieri si legge.
    .orderBy(desc(pendingActions.createdAt), desc(pendingActions.id))
    .limit(params.limit)
    .offset(params.offset)
    .all();

  return {
    items: rows.map(({ action, agentId }) => ({
      ...toPendingActionDto(action, { database: db as never }),
      agentId,
    })),
    total,
  };
}

export function countRoutineRunsForUser(db: ChatDb, userId: string): number {
  const row = db
    .select({ total: sql<number>`count(*)` })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(eq(routines.userId, userId))
    .get();
  return Number(row?.total ?? 0);
}

export function listRecentRoutineRunsForUser(
  db: ChatDb,
  params: { userId: string; limit: number; offset: number },
): { runs: InboxRoutineRun[]; total: number } {
  const total = countRoutineRunsForUser(db, params.userId);
  if (total === 0 || params.offset >= total) return { runs: [], total };

  const rows = db
    .select({
      run: routineRuns,
      routineName: routines.name,
      appId: routines.appId,
      agentId: routines.agentId,
    })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(eq(routines.userId, params.userId))
    .orderBy(desc(routineRuns.createdAt), desc(routineRuns.id))
    .limit(params.limit)
    .offset(params.offset)
    .all();

  return {
    runs: rows.map(({ run, routineName, appId, agentId }) => ({
      ...serializeRoutineRun(run),
      routineName,
      appId,
      agentId,
    })),
    total,
  };
}
