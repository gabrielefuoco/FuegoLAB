import type { SseEvent } from "@fuegolab/shared/sse";
import type { ChatQueueItemDto } from "@fuegolab/shared/queue";
import type { ChatDb } from "./messagesRepo";
import { readQueueSnapshot, serializeQueueItem, type QueueRow } from "./queue";

/**
 * La coda cambia **fuori** dal turno: il drain parte nel `finally` di un turno già chiuso,
 * e l'elemento che parte non ha un client collegato al suo stream. Serve quindi un piccolo
 * bus in-process per chat: chi ha uno stream SSE aperto su quella chat (il turno appena
 * finito, la compaction, lo steer) riceve `queue_changed` / `delivery_updated` come
 * qualunque altro evento.
 *
 * Il bus è **di processo**: due processi sullo stesso DB non si parlano, e va bene così —
 * l'altro processo rilegge la coda con `GET /chats/:id/queue` quando serve. Lo stato
 * pubblico resta il DB, il bus è solo il modo per non doverlo interrogare.
 *
 * Nessun listener = nessun costo: la fotografia si costruisce solo se qualcuno ascolta.
 */
export type QueueEventListener = (event: SseEvent) => void;

const listeners = new Map<string, Set<QueueEventListener>>();

export function subscribeChatQueue(
  chatId: string,
  listener: QueueEventListener,
): () => void {
  let set = listeners.get(chatId);
  if (!set) {
    set = new Set();
    listeners.set(chatId, set);
  }
  set.add(listener);

  return () => {
    const current = listeners.get(chatId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listeners.delete(chatId);
  };
}

function publish(chatId: string, event: SseEvent): void {
  const set = listeners.get(chatId);
  if (!set || set.size === 0) return;
  for (const listener of [...set]) {
    try {
      listener(event);
    } catch {
      // uno subscriber rotto non deve fermare il drain
    }
  }
}

export function hasQueueListeners(chatId: string): boolean {
  return (listeners.get(chatId)?.size ?? 0) > 0;
}

/** Solo per i test: azzera il bus (nessuno stato persistente da ripulire). */
export function resetChatQueueBus(): void {
  listeners.clear();
}

/**
 * Pubblica la fotografia **dopo** il commit. La lettura avviene qui, non nel chiamante:
 * così nessun evento può portare uno stato letto prima della scrittura.
 */
export function publishQueueChanged(db: ChatDb, chatId: string): void {
  if (!hasQueueListeners(chatId)) return;
  try {
    const snapshot = readQueueSnapshot(db, chatId);
    publish(chatId, { event: "queue_changed", data: snapshot });
  } catch {
    // DB chiuso o chat sparita: nessuno da avvisare
  }
}

export function publishDeliveryUpdated(db: ChatDb, row: QueueRow): void {
  if (!hasQueueListeners(row.chatId)) return;
  try {
    const item: ChatQueueItemDto = serializeQueueItem(row);
    publish(row.chatId, { event: "delivery_updated", data: item });
  } catch {
    // vedi sopra
  }
}
