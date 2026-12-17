import { and, desc, eq, isNotNull, lt, sql } from "drizzle-orm";
import type { db as defaultDb } from "../db/client";
import { chatMessages, chatSessions } from "../db/schema";

/**
 * Repository di scrittura e paginazione dei messaggi (ticket 122).
 *
 * L'unica fonte d'ordine è `chat_messages.seq`: assegnato una volta sola dal contatore
 * `chat_sessions.last_seq` in transazione `IMMEDIATE`, mai riciclato (nemmeno dopo un
 * delete) e mai ricalcolato con `MAX(seq)+1`. `createdAt` resta un timestamp di comodo:
 * la bolla dell'assistente nasce vuota e cambia `createdAt` a fine turno, quindi non è
 * una chiave d'ordine utilizzabile come cursore.
 *
 * Tutte le query sono sincrone (`bun:sqlite`), esattamente come il `db` che ricevono.
 */
export type ChatDb = typeof defaultDb;

/**
 * Il sottoinsieme di `db` disponibile **dentro** una transazione già aperta.
 *
 * Serve a comporre più scritture nella stessa transazione (es. turno + primo messaggio
 * utente, ticket 123) senza aprire una transazione annidata: `ChatDb` e il `tx` di
 * `db.transaction()` espongono gli stessi quattro builder, quindi il tipo è strutturale.
 */
export type ChatTx = Pick<ChatDb, "select" | "insert" | "update" | "delete">;

export interface InsertChatMessageInput {
  id: string;
  chatId: string;
  turnId: string;
  role: "user" | "assistant";
  /** Chi ha scritto un messaggio utente (ticket 173): `null` per l'assistente. */
  authorId?: string | null;
  content: string;
  toolSummaryJson?: string | null;
  clientMessageId?: string | null;
  hidden?: boolean;
  createdAt?: Date;
}

/**
 * Inserisce un messaggio con `seq` strettamente monotono per chat.
 *
 * `UPDATE chat_sessions SET last_seq = last_seq + 1 ... RETURNING last_seq` è atomico e
 * legge+incrementa nella stessa istruzione: due inserimenti concorrenti sulla stessa chat
 * non possono ottenere lo stesso numero. La transazione è `IMMEDIATE` così il lock di
 * scrittura si prende all'inizio, non alla prima scrittura (niente upgrade fallito a metà).
 */
export function insertChatMessageWithSeq(
  db: ChatDb,
  input: InsertChatMessageInput,
): typeof chatMessages.$inferSelect {
  return db.transaction((tx) => insertChatMessageInTx(tx, input), {
    behavior: "immediate",
  });
}

/**
 * Stesso inserimento, ma su una transazione già aperta dal chiamante: è il mattone con cui
 * `startDurableTurn` (ticket 123) scrive turno e primo messaggio utente in modo atomico.
 */
export function insertChatMessageInTx(
  tx: ChatTx,
  input: InsertChatMessageInput,
): typeof chatMessages.$inferSelect {
  const createdAt = input.createdAt ?? new Date();

  const [session] = tx
    .update(chatSessions)
    .set({ lastSeq: sql`${chatSessions.lastSeq} + 1` })
    .where(eq(chatSessions.id, input.chatId))
    .returning({ lastSeq: chatSessions.lastSeq })
    .all();

  if (!session) {
    throw new Error(
      `Chat ${input.chatId} non trovata durante l'allocazione di seq`,
    );
  }

  const [inserted] = tx
    .insert(chatMessages)
    .values({
      id: input.id,
      chatId: input.chatId,
      turnId: input.turnId,
      seq: session.lastSeq,
      role: input.role,
      authorId: input.authorId ?? null,
      content: input.content,
      toolSummaryJson: input.toolSummaryJson ?? null,
      clientMessageId: input.clientMessageId ?? null,
      ...(input.hidden ? { hidden: true } : {}),
      createdAt,
    })
    .returning()
    .all();

  if (!inserted) {
    throw new Error(`Inserimento del messaggio ${input.id} non riuscito`);
  }
  return inserted;
}

export interface FinalizeChatMessageInput {
  chatId: string;
  messageId: string;
  content: string;
  toolSummaryJson?: string | null;
}

/**
 * Chiude la bolla dell'assistente: contenuto definitivo + `seq` (l'ultimo del turno).
 *
 * Il `seq` si assegna **qui** e non all'inserimento perché la riga deve esistere da
 * subito (FK di `deliver_file`) mentre l'ordine va deciso alla fine: se nel turno è
 * arrivato uno steer, il suo messaggio utente è già in tabella e la risposta deve restare
 * l'ultima. `createdAt` non viene più riscritto: non è più la chiave d'ordine.
 */
export function finalizeChatMessageWithSeq(
  db: ChatDb,
  input: FinalizeChatMessageInput,
): { seq: number | null } {
  return db.transaction(
    (tx) => {
      const row = tx
        .select({ seq: chatMessages.seq })
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.id, input.messageId),
            eq(chatMessages.chatId, input.chatId),
          ),
        )
        .get();

      if (!row) return { seq: null };

      const [session] = tx
        .update(chatSessions)
        .set({ lastSeq: sql`${chatSessions.lastSeq} + 1` })
        .where(eq(chatSessions.id, input.chatId))
        .returning({ lastSeq: chatSessions.lastSeq })
        .all();

      const seq = session?.lastSeq ?? null;

      tx.update(chatMessages)
        .set({
          content: input.content,
          toolSummaryJson: input.toolSummaryJson ?? null,
          seq,
        })
        .where(eq(chatMessages.id, input.messageId))
        .run();

      return { seq };
    },
    { behavior: "immediate" },
  );
}

export type ParsedCursor =
  | { kind: "none" }
  | { kind: "seq"; beforeSeq: number }
  | { kind: "legacy"; beforeDate: Date; beforeId: string | null };

export type ParseCursorResult =
  | { ok: true; cursor: ParsedCursor }
  | { ok: false; message: string };

/**
 * Accetta il cursore nuovo (`?before=42` o `?before=seq:42`) e, come fallback
 * **deprecato**, il vecchio `<iso>|<id>`: una PWA già installata continua a paginare
 * durante il rollout senza saltare messaggi.
 */
export function parseMessageCursor(
  beforeRaw: string | undefined,
  beforeIdRaw?: string | undefined,
): ParseCursorResult {
  if (beforeRaw === undefined || beforeRaw.trim() === "") {
    return { ok: true, cursor: { kind: "none" } };
  }

  const trimmed = beforeRaw.trim();
  const seqMatch = /^(?:seq:)?(\d+)$/.exec(trimmed);
  if (seqMatch) {
    const seq = Number(seqMatch[1]);
    if (!Number.isSafeInteger(seq) || seq <= 0) {
      return { ok: false, message: "Cursore seq non valido" };
    }
    return { ok: true, cursor: { kind: "seq", beforeSeq: seq } };
  }

  const pipeIdx = trimmed.indexOf("|");
  const isoPart = pipeIdx === -1 ? trimmed : trimmed.slice(0, pipeIdx);
  const idPart =
    pipeIdx === -1
      ? beforeIdRaw?.trim() || null
      : trimmed.slice(pipeIdx + 1).trim();

  if (pipeIdx !== -1 && !idPart) {
    return { ok: false, message: "Cursore before non valido" };
  }

  const beforeDate = new Date(isoPart);
  if (Number.isNaN(beforeDate.getTime())) {
    return { ok: false, message: "Parametro before non valido" };
  }

  return { ok: true, cursor: { kind: "legacy", beforeDate, beforeId: idPart } };
}

export interface MessagesPage {
  rows: Array<typeof chatMessages.$inferSelect>;
  hasMore: boolean;
  /** `seq` come stringa, o cursore legacy `<iso>|<id>` per righe non ancora numerate. */
  nextCursor: string | null;
}

/**
 * Una pagina di messaggi (la più recente per prima nella pagina, restituita in ordine
 * crescente) con cursore su `seq`.
 *
 * - `kind: "none"` / `"seq"`: ordine `seq` su un solo indice B-tree `(chat_id, seq)`;
 * - `kind: "legacy"`: il vecchio cursore `<iso>|<id>` viene **tradotto** nel `seq` della
 *   riga che àncora (se quella riga ha un `seq`), così un client vecchio non si rompe a
 *   metà rollout e continua a paginare su una chiave totale. Solo se l'ancora non esiste
 *   più (o è una riga senza `seq`) si torna all'ordine storico `(createdAt, seq, id)`.
 *
 * Le righe **senza** `seq` (la bolla dell'assistente di un turno in corso: esiste per la FK
 * di `deliver_file`) non fanno parte della cronologia paginata: non hanno una posizione, e
 * includerle costringerebbe a un `ORDER BY` con espressione (`seq IS NULL`), che su 20k
 * messaggi costa un temp B-tree e 160× il tempo di un page da indice (misurato). Il client
 * riceve la risposta con `turn_end` (che porta il `seq`) e nei rifetch successivi la trova
 * al suo posto.
 *
 * `nextCursor` è il `seq` più basso della pagina, quindi la pagina successiva riparte
 * esattamente da sotto.
 */
export function fetchMessagesPage(
  db: ChatDb,
  chatId: string,
  cursor: ParsedCursor,
  limit: number,
): MessagesPage {
  const effective = cursor.kind === "legacy" ? translateLegacyCursor(db, chatId, cursor) : cursor;

  const rowsDesc =
    effective.kind === "legacy"
      ? db
          .select()
          .from(chatMessages)
          .where(legacyWhere(chatId, effective))
          // `(createdAt, id)` da solo non è un ordine *semantico*: due messaggi scritti nello
          // stesso millisecondo finiscono nell'ordine degli UUID. Il tiebreak su `seq` (che è
          // unico per chat) rende l'ordine deterministico e coerente con la cronologia
          // (`NULL` in coda: sono le bolle in attesa, non hanno posizione).
          .orderBy(
            desc(chatMessages.createdAt),
            desc(chatMessages.seq),
            desc(chatMessages.id),
          )
          .limit(limit + 1)
          .all()
      : db
          .select()
          .from(chatMessages)
          .where(
            effective.kind === "seq"
              ? and(
                  eq(chatMessages.chatId, chatId),
                  isNotNull(chatMessages.seq),
                  lt(chatMessages.seq, effective.beforeSeq),
                )
              : and(eq(chatMessages.chatId, chatId), isNotNull(chatMessages.seq)),
          )
          // `seq` è unico per chat: l'ordine è totale, non serve un tiebreaker.
          .orderBy(desc(chatMessages.seq))
          .limit(limit + 1)
          .all();

  const hasMore = rowsDesc.length > limit;
  const pageDesc = hasMore ? rowsDesc.slice(0, limit) : rowsDesc;
  const rows = [...pageDesc].reverse();
  const oldest = rows[0];

  const nextCursor = (() => {
    if (!hasMore || !oldest) return null;
    if (oldest.seq !== null) return String(oldest.seq);
    // Riga senza `seq` (DB legacy o test che inseriscono a mano): cursore deprecato.
    return `${oldest.createdAt.toISOString()}|${oldest.id}`;
  })();

  return { rows, hasMore, nextCursor };
}

/**
 * Un vecchio cursore `<iso>|<id>` porta con sé l'id della riga da cui ripartire: se quella
 * riga esiste ancora ed è numerata, il `seq` è l'informazione esatta che serve. Tradurre
 * qui evita che la paginazione legacy resti appesa a un ordine non totale.
 */
function translateLegacyCursor(
  db: ChatDb,
  chatId: string,
  cursor: Extract<ParsedCursor, { kind: "legacy" }>,
): ParsedCursor {
  if (!cursor.beforeId) return cursor;

  const anchor = db
    .select({ seq: chatMessages.seq })
    .from(chatMessages)
    .where(
      and(eq(chatMessages.chatId, chatId), eq(chatMessages.id, cursor.beforeId)),
    )
    .get();

  return anchor?.seq != null
    ? { kind: "seq", beforeSeq: anchor.seq }
    : cursor;
}

function legacyWhere(
  chatId: string,
  cursor: Extract<ParsedCursor, { kind: "legacy" }>,
) {
  const { beforeDate, beforeId } = cursor;
  const cursorCond = beforeId
    ? sql`(${chatMessages.createdAt} < ${beforeDate.getTime()} OR (${chatMessages.createdAt} = ${beforeDate.getTime()} AND ${chatMessages.id} < ${beforeId}))`
    : lt(chatMessages.createdAt, beforeDate);
  return and(eq(chatMessages.chatId, chatId), cursorCond);
}
