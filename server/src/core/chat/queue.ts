import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  ChatQueueHoldReason,
  ChatQueueItemDto,
  ChatQueueSnapshot,
  ChatQueueStatus,
} from "@fuegolab/shared/queue";
import { CHAT_QUEUE_WAITING_STATUSES, MAX_CHAT_QUEUE_ITEMS } from "@fuegolab/shared/queue";
import { chatQueue, chatSessions } from "../db/schema";
import type { ChatDb, ChatTx } from "./messagesRepo";

/**
 * La coda durevole per chat (ticket 152): **store**, niente sessioni.
 *
 * Un elemento è un *desiderio di turno*, non un turno: nasce `queued`, diventa `starting`
 * nel momento in cui il drain lo reclama, `running` quando il turno esiste, e finisce con
 * l'esito del turno. `chat_turns` resta la fonte di verità di chi lavora (il mutex è il suo
 * indice unico parziale sui `running`); qui c'è solo chi aspetta.
 *
 * Tre invarianti, ognuna con il suo perché:
 *
 * 1. **Un solo punto di claim.** `queued → starting` è un `UPDATE … WHERE id = <testa> AND
 *    status = 'queued' RETURNING` in transazione `IMMEDIATE`: dieci drain simultanei
 *    reclamano un elemento solo, e chi non ottiene righe non apre nessun turno.
 * 2. **La testa non si scavalca.** Si reclama sempre `ORDER BY position` sul primo `queued`
 *    (non "il primo partibile"): un elemento in attesa non può essere saltato da uno più
 *    recente, altrimenti l'ordine promesso al client è falso.
 * 3. **`position` è una posizione in fila, non un id.** `1` = prossimo, `0` = non aspetta
 *    più. Si rinumera nella stessa transazione di ogni uscita dalla fila.
 *
 * Idempotenza: `(chat_id, client_message_id)` unico, con finestra `expires_at` di 24h. Una
 * chiave nuova è lavoro nuovo; la stessa chiave dentro la finestra restituisce la prima
 * ricevuta (mai un secondo elemento).
 */
export const QUEUE_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Stati terminali: l'elemento non torna mai `queued`. */
export const TERMINAL_QUEUE_STATUSES: readonly ChatQueueStatus[] = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
];

export type QueueRow = typeof chatQueue.$inferSelect;

export function isTerminalQueueStatus(status: ChatQueueStatus): boolean {
  return TERMINAL_QUEUE_STATUSES.includes(status);
}

export function serializeQueueItem(row: QueueRow): ChatQueueItemDto {
  return {
    id: row.id,
    chatId: row.chatId,
    text: row.text,
    clientMessageId: row.clientMessageId,
    status: row.status as ChatQueueStatus,
    holdReason: (row.holdReason as ChatQueueHoldReason | null) ?? null,
    position: row.position > 0 ? row.position : null,
    turnId: row.turnId,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Rinumera i soli elementi in attesa (`queued`) da 1 a n. `starting`/`running` e i
 * terminali hanno `position = 0`: non sono più in fila.
 */
function renumberWaiting(tx: ChatTx, chatId: string, now: Date): void {
  const waiting = tx
    .select({ id: chatQueue.id })
    .from(chatQueue)
    .where(and(eq(chatQueue.chatId, chatId), eq(chatQueue.status, "queued")))
    .orderBy(asc(chatQueue.position), asc(chatQueue.createdAt), asc(chatQueue.id))
    .all();

  waiting.forEach((row, index) => {
    tx.update(chatQueue)
      .set({ position: index + 1, updatedAt: now })
      .where(eq(chatQueue.id, row.id))
      .run();
  });
}

function waitingCount(db: ChatTx, chatId: string): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(chatQueue)
    .where(
      and(
        eq(chatQueue.chatId, chatId),
        inArray(chatQueue.status, [...CHAT_QUEUE_WAITING_STATUSES]),
      ),
    )
    .get();
  return row?.count ?? 0;
}

/**
 * Fotografia della coda: **ciò che il client deve vedere**, cioè gli elementi che non sono
 * ancora finiti (in attesa + eventualmente quello in corso). I terminali restano in tabella
 * per l'idempotenza, non nella fotografia.
 */
export function readQueueSnapshot(db: ChatDb, chatId: string): ChatQueueSnapshot {
  const chat = db
    .select({ paused: chatSessions.queuePaused })
    .from(chatSessions)
    .where(eq(chatSessions.id, chatId))
    .get();

  const rows = db
    .select()
    .from(chatQueue)
    .where(
      and(
        eq(chatQueue.chatId, chatId),
        inArray(chatQueue.status, [
          ...CHAT_QUEUE_WAITING_STATUSES,
          "running",
        ] as ChatQueueStatus[]),
      ),
    )
    .orderBy(asc(chatQueue.position), asc(chatQueue.createdAt), asc(chatQueue.id))
    .all();

  const items = rows.map(serializeQueueItem);
  return {
    chatId,
    paused: chat?.paused ?? false,
    waiting: items.filter((item) => item.position !== null).length,
    items,
  };
}

export type EnqueueResult =
  | { ok: true; item: ChatQueueItemDto; deduped: boolean }
  | { ok: false; reason: "full" };

export interface EnqueueInput {
  chatId: string;
  userId: string;
  text: string;
  clientMessageId?: string | null;
  holdReason?: ChatQueueHoldReason | null;
  now?: Date;
  id?: string;
}

/**
 * Accoda un messaggio. Idempotente su `(chatId, clientMessageId)` dentro la finestra di
 * 24h; oltre la finestra la vecchia chiave viene **liberata** (la riga resta: è storia),
 * così un lavoro di ieri non blocca quello di oggi.
 *
 * Tetto per chat: `MAX_CHAT_QUEUE_ITEMS` elementi in attesa. Oltre si risponde `429` con
 * il numero — il rifiuto non è mai silenzioso.
 */
export function enqueueChatMessage(db: ChatDb, input: EnqueueInput): EnqueueResult {
  const now = input.now ?? new Date();
  const clientMessageId = input.clientMessageId ?? null;

  return db.transaction(
    (tx) => {
      if (clientMessageId) {
        const existing = tx
          .select()
          .from(chatQueue)
          .where(
            and(
              eq(chatQueue.chatId, input.chatId),
              eq(chatQueue.clientMessageId, clientMessageId),
            ),
          )
          .get();

        if (existing && existing.expiresAt.getTime() > now.getTime()) {
          return { ok: true as const, item: serializeQueueItem(existing), deduped: true };
        }
        if (existing) {
          // Chiave scaduta: si libera la vecchia riga (indice unico), senza cancellarla.
          tx.update(chatQueue)
            .set({ clientMessageId: null })
            .where(eq(chatQueue.id, existing.id))
            .run();
        }
      }

      if (waitingCount(tx, input.chatId) >= MAX_CHAT_QUEUE_ITEMS) {
        return { ok: false as const, reason: "full" as const };
      }

      const id = input.id ?? crypto.randomUUID();
      const next = tx
        .select({ max: sql<number>`coalesce(max(${chatQueue.position}), 0)` })
        .from(chatQueue)
        .where(and(eq(chatQueue.chatId, input.chatId), eq(chatQueue.status, "queued")))
        .get();

      tx.insert(chatQueue)
        .values({
          id,
          chatId: input.chatId,
          userId: input.userId,
          text: input.text,
          clientMessageId,
          status: "queued",
          holdReason: input.holdReason ?? null,
          position: (next?.max ?? 0) + 1,
          turnId: null,
          errorCode: null,
          createdAt: now,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + QUEUE_IDEMPOTENCY_WINDOW_MS),
        })
        .run();

      renumberWaiting(tx, input.chatId, now);

      const row = tx
        .select()
        .from(chatQueue)
        .where(eq(chatQueue.id, id))
        .get();
      return { ok: true as const, item: serializeQueueItem(row!), deduped: false };
    },
    { behavior: "immediate" },
  );
}

/**
 * L'**unico** punto di claim: `queued → starting`.
 *
 * L'`UPDATE` porta con sé il predicato (`status = 'queued'`) e il `RETURNING`: due drain
 * concorrenti non possono reclamare lo stesso elemento, e chi non riceve righe non apre
 * nessun turno. Il `position = 0` dice subito che l'elemento non è più in fila.
 */
export function claimNextQueueItem(
  db: ChatDb,
  params: { chatId: string; now?: Date },
): QueueRow | null {
  const now = params.now ?? new Date();

  return db.transaction(
    (tx) => {
      const head = tx
        .select({ id: chatQueue.id })
        .from(chatQueue)
        .where(and(eq(chatQueue.chatId, params.chatId), eq(chatQueue.status, "queued")))
        .orderBy(asc(chatQueue.position), asc(chatQueue.createdAt), asc(chatQueue.id))
        .limit(1)
        .get();

      if (!head) return null;

      const claimed = tx
        .update(chatQueue)
        .set({ status: "starting", position: 0, holdReason: null, updatedAt: now })
        .where(and(eq(chatQueue.id, head.id), eq(chatQueue.status, "queued")))
        .returning()
        .all();

      if (claimed.length === 0) return null;

      renumberWaiting(tx, params.chatId, now);
      return claimed[0]!;
    },
    { behavior: "immediate" },
  );
}

/** `starting → running` col turno appena nato (nella stessa transazione del claim, se serve). */
export function markQueueItemRunning(
  db: ChatDb,
  params: { itemId: string; turnId: string; now?: Date },
): void {
  db.update(chatQueue)
    .set({
      status: "running",
      turnId: params.turnId,
      position: 0,
      holdReason: null,
      updatedAt: params.now ?? new Date(),
    })
    .where(eq(chatQueue.id, params.itemId))
    .run();
}

/**
 * `starting → queued`: l'elemento reclamato non è diventato un turno (chat occupata,
 * processo morto, turno non creato). **Non** è un fallimento: torna in testa com'era, come
 * il `restoreUnsteered` di OpenBot. Un elemento `starting` non deve mai diventare `failed`.
 */
export function revertQueueItemToQueued(
  db: ChatDb,
  params: { itemId: string; holdReason?: ChatQueueHoldReason | null; now?: Date },
): void {
  const now = params.now ?? new Date();
  db.transaction(
    (tx) => {
      const row = tx
        .update(chatQueue)
        .set({
          status: "queued",
          turnId: null,
          holdReason: params.holdReason ?? null,
          updatedAt: now,
        })
        .where(and(eq(chatQueue.id, params.itemId), eq(chatQueue.status, "starting")))
        .returning({ chatId: chatQueue.chatId })
        .all();

      const chatId = row[0]?.chatId;
      if (chatId) renumberWaiting(tx, chatId, now);
    },
    { behavior: "immediate" },
  );
}

export interface FinishQueueItemInput {
  itemId: string;
  status: Extract<ChatQueueStatus, "completed" | "failed" | "cancelled" | "interrupted">;
  turnId?: string | null;
  errorCode?: string | null;
  now?: Date;
}

/** Esito dell'elemento = esito del suo turno. Mai riscritto: `WHERE status IN (starting, running)`. */
export function finishQueueItem(db: ChatDb, input: FinishQueueItemInput): boolean {
  const updated = db
    .update(chatQueue)
    .set({
      status: input.status,
      position: 0,
      ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      errorCode: input.errorCode ?? null,
      updatedAt: input.now ?? new Date(),
    })
    .where(
      and(
        eq(chatQueue.id, input.itemId),
        inArray(chatQueue.status, ["starting", "running"]),
      ),
    )
    .returning({ id: chatQueue.id })
    .all();

  return updated.length > 0;
}

/**
 * Cancella un elemento **non ancora partito** (`queued`/`starting`) e non crea nessun
 * turno. `false` = l'elemento non c'era o era già partito (allora cancellarlo sarebbe una
 * bugia: il turno esiste e la cronologia pure).
 */
export function deleteQueueItem(
  db: ChatDb,
  params: { chatId: string; itemId: string; now?: Date },
): boolean {
  const now = params.now ?? new Date();

  return db.transaction(
    (tx) => {
      const removed = tx
        .delete(chatQueue)
        .where(
          and(
            eq(chatQueue.id, params.itemId),
            eq(chatQueue.chatId, params.chatId),
            inArray(chatQueue.status, [...CHAT_QUEUE_WAITING_STATUSES]),
          ),
        )
        .returning({ id: chatQueue.id })
        .all();

      if (removed.length === 0) return false;

      renumberWaiting(tx, params.chatId, now);
      return true;
    },
    { behavior: "immediate" },
  );
}

/**
 * Cancella il messaggio in attesa (non ancora partito) che porta questo `clientMessageId`.
 * Serve a ritirare un risveglio quando il suo contenuto è già arrivato all'agente nel turno
 * in corso (es. letto dalla mailbox): accodarlo produrrebbe un turno in più a vuoto.
 * `false` = niente da cancellare (o è già partito).
 */
export function deleteQueuedByClientMessageId(
  db: ChatDb,
  params: { chatId: string; clientMessageId: string; now?: Date },
): boolean {
  const row = db
    .select({ id: chatQueue.id })
    .from(chatQueue)
    .where(
      and(
        eq(chatQueue.chatId, params.chatId),
        eq(chatQueue.clientMessageId, params.clientMessageId),
        inArray(chatQueue.status, [...CHAT_QUEUE_WAITING_STATUSES]),
      ),
    )
    .get();
  if (!row) return false;
  return deleteQueueItem(db, {
    chatId: params.chatId,
    itemId: row.id,
    ...(params.now ? { now: params.now } : {}),
  });
}

/** Pausa/ripresa della coda: il motivo `paused` si scrive qui, in un colpo solo. */
export function setQueuePaused(
  db: ChatDb,
  params: { chatId: string; paused: boolean; now?: Date },
): boolean {
  const now = params.now ?? new Date();

  return db.transaction(
    (tx) => {
      const updated = tx
        .update(chatSessions)
        .set({ queuePaused: params.paused })
        .where(eq(chatSessions.id, params.chatId))
        .returning({ id: chatSessions.id })
        .all();

      if (updated.length === 0) return false;

      tx.update(chatQueue)
        .set({
          holdReason: params.paused ? "paused" : null,
          updatedAt: now,
        })
        .where(
          and(eq(chatQueue.chatId, params.chatId), eq(chatQueue.status, "queued")),
        )
        .run();

      return true;
    },
    { behavior: "immediate" },
  );
}

/**
 * Marca il motivo di attesa sugli elementi in fila. `null` = nessun motivo (il prossimo
 * drain può partire). Non tocca lo stato: un elemento in attesa resta `queued`.
 */
export function holdWaitingItems(
  db: ChatDb,
  params: { chatId: string; reason: ChatQueueHoldReason | null; now?: Date },
): number {
  const updated = db
    .update(chatQueue)
    .set({ holdReason: params.reason, updatedAt: params.now ?? new Date() })
    .where(and(eq(chatQueue.chatId, params.chatId), eq(chatQueue.status, "queued")))
    .returning({ id: chatQueue.id })
    .all();

  return updated.length;
}

/** Le chat con almeno un elemento in attesa (recovery all'avvio, drain globale). */
export function chatsWithWaitingItems(db: ChatDb): string[] {
  return db
    .select({ chatId: chatQueue.chatId })
    .from(chatQueue)
    .where(inArray(chatQueue.status, [...CHAT_QUEUE_WAITING_STATUSES]))
    .groupBy(chatQueue.chatId)
    .all()
    .map((row) => row.chatId);
}

/**
 * Recovery all'avvio: un elemento `starting` senza turno è un processo morto fra il claim
 * e l'apertura del turno. Torna `queued` (mai `failed`), e il drain riparte.
 */
export function requeueOrphanedStarters(db: ChatDb, now = new Date()): number {
  const rows = db.transaction(
    (tx) => {
      const orphans = tx
        .update(chatQueue)
        .set({ status: "queued", turnId: null, holdReason: null, updatedAt: now })
        .where(and(eq(chatQueue.status, "starting"), isNull(chatQueue.turnId)))
        .returning({ chatId: chatQueue.chatId })
        .all();

      for (const chatId of new Set(orphans.map((row) => row.chatId))) {
        renumberWaiting(tx, chatId, now);
      }
      return orphans;
    },
    { behavior: "immediate" },
  );

  return rows.length;
}
