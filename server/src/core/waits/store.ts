import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { agentWaits, chatMessages, chatSessions, routines } from "../db/schema";

/**
 * Store delle **attese** (ticket 154). Niente turni, niente sessioni: una riga, un id.
 *
 * Le tre regole che valgono più del resto:
 *
 * 1. **Il tetto è nella query, non in TypeScript.** `insert … select … where (select
 *    count(*) …) < 20` è l'unica forma che regge due turni in parallelo: un `count()`
 *    seguito da un `insert` lascia passare la 21ª (trappola annotata dagli OpenBot).
 * 2. **Aperta = `closed_at IS NULL`.** La chiusura è un `UPDATE … WHERE closed_at IS NULL`
 *    con `RETURNING`: due run ravvicinati non possono svegliare due volte la stessa attesa,
 *    perché il secondo non trova righe da chiudere.
 * 3. **La richiesta originale non si copia.** Sta già in `chat_messages` (`opened_turn_id`),
 *    quindi il risveglio la rilegge: una copia è una seconda verità che invecchia.
 */
export type AgentWaitRow = typeof agentWaits.$inferSelect;

/** Perché un'attesa non è più aperta. `chat_deleted` è il `CASCADE`, non una scrittura. */
export type WaitClosedReason =
  | "woken"
  | "closed_by_agent"
  | "chat_deleted"
  | "expired";

/**
 * Tetto di attese aperte per (utente, agente). Venticinque è troppo e tre è troppo poco:
 * venti è il numero di OpenBot, e averlo uguale evita una decisione in più.
 */
export const MAX_OPEN_WAITS = 20;

/** La nota dell'attesa: il limite è di OpenBot (`agentWaitNote: 500`). */
export const MAX_WAIT_NOTE_CHARS = 500;

export interface OpenWaitInput {
  id: string;
  userId: string;
  instanceId?: string | null;
  appId: string;
  agentId: string;
  chatId: string;
  openedTurnId: string;
  note: string;
  routineId?: string | null;
  now?: Date;
}

export type OpenWaitResult =
  | { ok: true; wait: AgentWaitRow }
  | { ok: false; reason: "limit"; open: number };

/**
 * Apre un'attesa **se** l'agente ne ha meno di `MAX_OPEN_WAITS` aperte.
 *
 * Una sola istruzione SQL: la condizione e l'insert sono la stessa scrittura, quindi non
 * esiste un istante in cui il conteggio è vero e la riga non c'è ancora. Se il `WHERE` non
 * passa, `changes = 0` e non serve leggere niente per capire che il tetto è stato toccato.
 */
export function openWait(db: ChatDb, input: OpenWaitInput): OpenWaitResult {
  const now = input.now ?? new Date();
  const chatInstance =
    input.instanceId !== undefined
      ? input.instanceId
      : (db
          .select({ instanceId: chatSessions.instanceId })
          .from(chatSessions)
          .where(eq(chatSessions.id, input.chatId))
          .get()?.instanceId ?? null);

  // Una sola istruzione: condizione e insert sono la stessa scrittura, quindi non esiste un
  // istante in cui il conteggio è vero e la riga non c'è ancora. Se il `WHERE` non passa
  // l'insert non scrive nulla e la riga non si ritrova.
  db.run(sql`
    INSERT INTO agent_waits (
      id, user_id, instance_id, app_id, agent_id, chat_id, opened_turn_id, note, routine_id,
      opened_at, closed_at, closed_reason
    )
    SELECT
      ${input.id}, ${input.userId}, ${chatInstance}, ${input.appId}, ${input.agentId}, ${input.chatId},
      ${input.openedTurnId}, ${input.note}, ${input.routineId ?? null},
      ${now.getTime()}, NULL, NULL
    WHERE (
      SELECT COUNT(*) FROM agent_waits
      WHERE user_id = ${input.userId}
        AND agent_id = ${input.agentId}
        AND closed_at IS NULL
    ) < ${MAX_OPEN_WAITS}
  `);

  const wait = findWait(db, input.id);
  if (!wait) {
    return {
      ok: false,
      reason: "limit",
      open: countOpenWaits(db, { userId: input.userId, agentId: input.agentId }),
    };
  }

  return { ok: true, wait };
}

export function findWait(db: ChatDb, id: string): AgentWaitRow | null {
  return db.select().from(agentWaits).where(eq(agentWaits.id, id)).get() ?? null;
}

/** Le attese aperte di un agente (o di un utente, per la diagnostica). */
export function listOpenWaits(
  db: ChatDb,
  params: {
    userId: string;
    appId?: string;
    agentId?: string;
    chatId?: string;
  },
): AgentWaitRow[] {
  const filters = [
    eq(agentWaits.userId, params.userId),
    isNull(agentWaits.closedAt),
    ...(params.appId ? [eq(agentWaits.appId, params.appId)] : []),
    ...(params.agentId ? [eq(agentWaits.agentId, params.agentId)] : []),
    ...(params.chatId ? [eq(agentWaits.chatId, params.chatId)] : []),
  ];
  return db
    .select()
    .from(agentWaits)
    .where(and(...filters))
    .orderBy(asc(agentWaits.openedAt), asc(agentWaits.id))
    .all();
}

/**
 * Le attese che un run dell'agente deve svegliare: quelle senza routine e quelle legate
 * **a questa** routine. L'ordine è quello di apertura, così due prove consecutive vedono
 * gli stessi id.
 */
export function waitsForRoutineRun(
  db: ChatDb,
  params: {
    userId: string;
    appId: string;
    agentId: string;
    routineId: string;
  },
): AgentWaitRow[] {
  return db
    .select()
    .from(agentWaits)
    .where(
      and(
        eq(agentWaits.userId, params.userId),
        eq(agentWaits.appId, params.appId),
        eq(agentWaits.agentId, params.agentId),
        isNull(agentWaits.closedAt),
        or(
          isNull(agentWaits.routineId),
          eq(agentWaits.routineId, params.routineId),
        ),
      ),
    )
    .orderBy(asc(agentWaits.openedAt), asc(agentWaits.id))
    .all();
}

export function countOpenWaits(
  db: ChatDb,
  params: { userId: string; appId?: string; agentId?: string },
): number {
  const filters = [
    eq(agentWaits.userId, params.userId),
    isNull(agentWaits.closedAt),
    ...(params.appId ? [eq(agentWaits.appId, params.appId)] : []),
    ...(params.agentId ? [eq(agentWaits.agentId, params.agentId)] : []),
  ];
  const row = db
    .select({ open: sql<number>`count(*)` })
    .from(agentWaits)
    .where(and(...filters))
    .get();
  return row?.open ?? 0;
}

/**
 * Chiude un'attesa **una volta sola**: il predicato `closed_at IS NULL` è la guardia, e
 * `false` significa «qualcun altro l'ha già chiusa» (non un errore).
 */
export function closeWait(
  db: ChatDb,
  params: { id: string; reason: WaitClosedReason; now?: Date },
): boolean {
  const closed = db
    .update(agentWaits)
    .set({ closedAt: params.now ?? new Date(), closedReason: params.reason })
    .where(and(eq(agentWaits.id, params.id), isNull(agentWaits.closedAt)))
    .returning({ id: agentWaits.id })
    .all();
  return closed.length > 0;
}

/** Riapre un'attesa chiusa per errore: solo la corsa «chiusa ma la coda ha rifiutato». */
export function reopenWait(db: ChatDb, id: string): void {
  db.update(agentWaits)
    .set({ closedAt: null, closedReason: null })
    .where(eq(agentWaits.id, id))
    .run();
}

/** La richiesta originale del turno che ha aperto l'attesa (`null` se non c'è più). */
export function requestTextOfTurn(
  db: ChatDb,
  params: { chatId: string; turnId: string },
): string | null {
  const row = db
    .select({ content: chatMessages.content })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.chatId, params.chatId),
        eq(chatMessages.turnId, params.turnId),
        eq(chatMessages.role, "user"),
      ),
    )
    .orderBy(asc(chatMessages.createdAt))
    .get();
  return row?.content ?? null;
}

/** La routine a cui l'attesa è legata, se esiste ancora (la FK è `SET NULL`). */
export function waitRoutineExists(
  db: ChatDb,
  params: { routineId: string; userId: string; appId: string; agentId: string },
): boolean {
  const row = db
    .select({ id: routines.id })
    .from(routines)
    .where(
      and(
        eq(routines.id, params.routineId),
        eq(routines.userId, params.userId),
        eq(routines.appId, params.appId),
        eq(routines.agentId, params.agentId),
      ),
    )
    .get();
  return Boolean(row);
}

/** Le routine di un agente: serve al guardiano «chi non ha nessuno che lo svegli». */
export function agentRoutineIds(
  db: ChatDb,
  params: { userId: string; appId: string; agentId: string },
): string[] {
  return db
    .select({ id: routines.id })
    .from(routines)
    .where(
      and(
        eq(routines.userId, params.userId),
        eq(routines.appId, params.appId),
        eq(routines.agentId, params.agentId),
      ),
    )
    .all()
    .map((row) => row.id);
}

export interface WaitDto {
  id: string;
  appId: string;
  agentId: string;
  chatId: string;
  turnId: string;
  note: string;
  routineId: string | null;
  openedAt: string;
  closedAt: string | null;
  closedReason: WaitClosedReason | null;
}

export function serializeWait(row: AgentWaitRow): WaitDto {
  return {
    id: row.id,
    appId: row.appId,
    agentId: row.agentId,
    chatId: row.chatId,
    turnId: row.openedTurnId,
    note: row.note,
    routineId: row.routineId,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    closedReason: (row.closedReason as WaitClosedReason | null) ?? null,
  };
}
