import { and, eq, isNull, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { chatSessions, instanceMembers } from "../db/schema";
import { roleOf } from "./membership";

/**
 * Guardie di appartenenza riusabili dalle rotte Core (ticket 172).
 *
 * La regola è una sola: una chat (e tutto ciò che le sta attorno: messaggi, allegati,
 * workspace) appartiene all'**istanza**; la vede chi è titolare o membro di quell'istanza.
 * Un non-membro riceve `404`, come se l'id non esistesse.
 *
 * Le chat senza istanza (`instance_id IS NULL`) sono le chat storiche delle app senza
 * istanza di default: lì l'unico riferimento è l'autore (`user_id`), come prima del 170.
 * Il ripiego è voluto e limitato a quelle righe: appena una chat ha un'istanza, l'autore
 * non basta più (un membro tolto dall'istanza perde l'accesso anche alle chat che aveva
 * aperto lui).
 */

/** Id di tutte le istanze di cui l'utente è titolare o membro. */
export function listAccessibleInstanceIds(
  db: ChatDb,
  userId: string,
): string[] {
  return db
    .select({ instanceId: instanceMembers.instanceId })
    .from(instanceMembers)
    .where(eq(instanceMembers.userId, userId))
    .all()
    .map((row) => row.instanceId);
}

/**
 * Condizione SQL «chat visibili all'utente»: quelle delle sue istanze, più le chat
 * storiche senza istanza di cui è autore.
 */
export function accessibleChatWhere(
  db: ChatDb,
  userId: string,
): SQL | undefined {
  const ids = listAccessibleInstanceIds(db, userId);
  const legacyOwned = and(
    isNull(chatSessions.instanceId),
    eq(chatSessions.userId, userId),
  );
  if (ids.length === 0) return legacyOwned;
  return or(
    legacyOwned,
    ...ids.map((instanceId) => eq(chatSessions.instanceId, instanceId)),
  );
}

export interface ChatAccessRow {
  instanceId: string | null;
  userId: string;
}

/**
 * L'utente può vedere/toccare questa chat?
 * Con un'istanza: deve esserne membro (titolare o membro). Senza: deve esserne l'autore.
 */
export function canAccessChat(
  db: ChatDb,
  chat: ChatAccessRow,
  userId: string,
): boolean {
  if (chat.instanceId) return roleOf(db, chat.instanceId, userId) !== null;
  return chat.userId === userId;
}

/**
 * Carica la chat per id e verifica l'accesso. `null` = inesistente **o** non accessibile:
 * le rotte rispondono `404` in entrambi i casi, senza confermare che l'id esiste.
 */
export function findAccessibleChat(
  db: ChatDb,
  chatId: string,
  userId: string,
): typeof chatSessions.$inferSelect | null {
  const chat =
    db.select().from(chatSessions).where(eq(chatSessions.id, chatId)).get() ??
    null;
  if (!chat || !canAccessChat(db, chat, userId)) return null;
  return chat;
}
