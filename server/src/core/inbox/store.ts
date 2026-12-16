import { and, desc, eq, sql } from "drizzle-orm";
import type { InboxHitlItem, InboxRoutineRun } from "@fuegolab/shared/inbox";
import type { ChatDb } from "../chat/messagesRepo";
import { chatSessions, pendingActions, routineRuns, routines } from "../db/schema";
import { toPendingActionDto } from "../hitl/propose";
import { serializeRoutineRun } from "../routines/store";

/**
 * Le due letture dell'inbox (ticket 168). Nessuna rotta qui: solo query, così i test
 * possono provarle con un DB temporaneo senza montare un server.
 *
 * Due regole che valgono più del resto:
 *
 * 1. **Solo i propri dati.** Ogni `where` porta `userId` — quello delle azioni per la
 *    prima lettura, quello della routine per la seconda (i run non hanno un `userId`
 *    proprio: appartengono alla routine, e il cascade li porta via con lei).
 * 2. **Contano solo le `pending`.** Le scadute restano nella chat come card grigia, ma
 *    qui non sono più «cose da fare»: è la stessa regola del `pendingCount` della sidebar.
 */

export function countPendingHitlForUser(db: ChatDb, userId: string): number {
  const row = db
    .select({ total: sql<number>`count(*)` })
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.userId, userId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .get();
  return Number(row?.total ?? 0);
}

export function listPendingHitlForUser(
  db: ChatDb,
  params: { userId: string; limit: number; offset: number },
): { items: InboxHitlItem[]; total: number } {
  const total = countPendingHitlForUser(db, params.userId);
  if (total === 0 || params.offset >= total) return { items: [], total };

  const rows = db
    .select({ action: pendingActions, agentId: chatSessions.agentId })
    .from(pendingActions)
    .innerJoin(chatSessions, eq(chatSessions.id, pendingActions.chatId))
    .where(
      and(
        eq(pendingActions.userId, params.userId),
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
      ...toPendingActionDto(action),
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
