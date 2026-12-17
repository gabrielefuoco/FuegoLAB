import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { chatMessages, chatTurns, user as userTable } from "../db/schema";
import type { ChatDb } from "./messagesRepo";

/**
 * **`/human`** (ticket 173): un messaggio fra persone che **non sveglia l'agente**.
 *
 * Il messaggio è un messaggio normale — riga in `chat_messages` con `seq` dal contatore
 * della chat, autore, `updatedAt` della chat aggiornato — semplicemente non apre un turno
 * e non accoda niente. Vive in un `turn_id` **sintetico** che non ha una riga in
 * `chat_turns`: è proprio questa assenza a distinguerlo da un messaggio che ha fatto
 * partire un turno, senza aggiungere colonne.
 *
 * L'agente lo trova comunque nello storico al messaggio successivo: il preambolo del
 * turno (`humanContextPrefix`) elenca i `/human` arrivati **dopo la fine dell'ultimo
 * turno** — una volta sola, quindi — con il nome di chi li ha scritti. La memoria di Pi
 * (il JSONL della sessione) non li conterrebbe: da lì il ponte.
 */

export const HUMAN_COMMAND = "/human";

/**
 * Riconosce il comando: `/human` all'inizio del messaggio, da solo o seguito da spazio.
 * Restituisce il testo senza il comando (`body`, può essere vuoto per un `/human` secco).
 */
export function parseHumanMessage(text: string): { body: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(HUMAN_COMMAND)) return null;
  const rest = trimmed.slice(HUMAN_COMMAND.length);
  if (rest.length > 0 && !/^\s/.test(rest)) return null;
  return { body: rest.trim() };
}

export interface HumanMessageEntry {
  authorName: string;
  body: string;
}

/** La fine dell'ultimo turno chiuso della chat: i `/human` più recenti sono quelli nuovi. */
function lastTurnFinishedAt(db: ChatDb, chatId: string): Date | null {
  const row = db
    .select({ last: sql<number | null>`max(${chatTurns.finishedAt})` })
    .from(chatTurns)
    .where(eq(chatTurns.chatId, chatId))
    .get();
  const last = row?.last;
  return last == null ? null : new Date(Number(last));
}

/**
 * I messaggi `/human` che l'agente non ha ancora visto: quelli creati dopo la fine
 * dell'ultimo turno chiuso (o tutti, se la chat non ha ancora un turno chiuso).
 * Fuori dai turni di `chat_turns` per costruzione: `turn_id NOT IN (...)`, così non serve
 * marcare niente come «letto».
 */
export function pendingHumanMessages(
  db: ChatDb,
  chatId: string,
): HumanMessageEntry[] {
  const since = lastTurnFinishedAt(db, chatId);
  const rows = db
    .select({ content: chatMessages.content, authorName: userTable.name })
    .from(chatMessages)
    .leftJoin(userTable, eq(userTable.id, chatMessages.authorId))
    .where(
      and(
        eq(chatMessages.chatId, chatId),
        eq(chatMessages.role, "user"),
        isNotNull(chatMessages.seq),
        sql`${chatMessages.turnId} NOT IN (SELECT ${chatTurns.id} FROM ${chatTurns} WHERE ${chatTurns.chatId} = ${chatId})`,
        ...(since ? [gt(chatMessages.createdAt, since)] : []),
      ),
    )
    .orderBy(asc(chatMessages.seq), asc(chatMessages.createdAt))
    .all();

  const entries: HumanMessageEntry[] = [];
  for (const row of rows) {
    const parsed = parseHumanMessage(row.content);
    if (!parsed) continue;
    // Un `/human` secco (senza testo) non aggiunge niente allo storico dell'agente.
    if (!parsed.body) continue;
    entries.push({
      authorName: row.authorName ?? "?",
      body: parsed.body,
    });
  }
  return entries;
}

/** Il preambolo da mettere davanti al prompt del turno, o `""` se non c'è niente. */
export function humanContextPrefix(entries: HumanMessageEntry[]): string {
  if (entries.length === 0) return "";
  return [
    "[sistema] Messaggi scritti in chat da persone mentre non rispondevi (`/human`: non ti hanno svegliato, ma sono nello storico):",
    ...entries.map((entry) => `${entry.authorName}: ${entry.body}`),
    "",
    "",
  ].join("\n");
}

/** Preambolo pronto per il turno di questa chat. */
export function humanContextForTurn(db: ChatDb, chatId: string): string {
  return humanContextPrefix(pendingHumanMessages(db, chatId));
}
