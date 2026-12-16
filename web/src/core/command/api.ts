import type { ChatSummary } from "@fuegolab/shared/apps";
import type { ChatQueueSnapshot } from "@fuegolab/shared/queue";

/**
 * Le letture e la scrittura della palette: **solo rotte che esistono già**.
 *
 * Nessuna rotta nuova: la lista chat è `GET /apps/:id/chats` (la stessa che legge
 * `ChatWorkspace`), la coda è `GET /chats/:id/queue` e `POST …/queue/pause|resume` (le
 * stesse di `QueueInspector`). Il guscio non può passarcele — la palette vive fuori da
 * lui — quindi la palette le chiama con la sua cache, e la chiave porta l'utente come
 * tutte le altre.
 */

export async function fetchChats(appId: string): Promise<ChatSummary[]> {
  const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/chats`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error(`Errore ${res.status}`);
  return (await res.json()) as ChatSummary[];
}

export async function fetchQueue(chatId: string): Promise<ChatQueueSnapshot> {
  const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/queue`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error(`Errore ${res.status}`);
  return (await res.json()) as ChatQueueSnapshot;
}

/** Pausa o riprende la coda e restituisce la fotografia aggiornata (la rotta fa già così). */
export async function toggleQueue(
  chatId: string,
  paused: boolean,
): Promise<ChatQueueSnapshot> {
  const res = await fetch(
    `/api/chats/${encodeURIComponent(chatId)}/queue/${paused ? "resume" : "pause"}`,
    { method: "POST", credentials: "include" },
  );
  if (!res.ok) throw new Error(`Errore ${res.status}`);
  return (await res.json()) as ChatQueueSnapshot;
}

/**
 * La chiave della coda nella cache della palette.
 *
 * Famiglia propria (`command`) e non `chat`: così un'invalidazione della chat non rifà
 * questa lettura, e questa non tocca le chiavi che il resto dell'app già usa.
 */
export function queueKey(userId: string, chatId: string) {
  return ["command", userId, "queue", chatId] as const;
}
