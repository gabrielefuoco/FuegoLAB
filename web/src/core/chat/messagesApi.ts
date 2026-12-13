import type { ChatMessageDto } from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";

/**
 * La lettura dei messaggi, fuori dal componente: una funzione pura e una pagina alla volta.
 *
 * Prima era un `fetch` a mano dentro `ChatWorkspace`, con due accorgimenti: un
 * `skipNextMessagesFetchRef` per non rileggere subito dopo aver creato una chat, e un
 * intervallo di 3 s per il turno che continua senza stream. Sono diventati, rispettivamente,
 * "la chiave contiene l'id della chat" (una chat nuova ha una chiave nuova, non serve
 * nessuna eccezione) e `refetchInterval` sulla query.
 */
export interface MessagesPage {
  messages: ChatMessageDto[];
  actions: PendingAction[];
  activeTurnId: string | null;
  hasMore: boolean;
  nextCursor: string | null;
}

export class MessagesFetchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "MessagesFetchError";
    this.status = status;
  }
}

/**
 * Una pagina di messaggi. Senza `before` è la **più recente** (la chat che si apre);
 * con `before` sono i 50 precedenti rispetto al cursore.
 */
export async function fetchMessagesPage(
  chatId: string,
  before?: string | null,
): Promise<MessagesPage> {
  const qs = before ? `?${new URLSearchParams({ before }).toString()}` : "";
  const res = await fetch(
    `/api/chats/${encodeURIComponent(chatId)}/messages${qs}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new MessagesFetchError(
      res.status,
      body?.message ?? `Errore ${res.status}`,
    );
  }
  return (await res.json()) as MessagesPage;
}

/** Raggruppa le azioni HITL per turno, come le consuma `ChatWorkspace`. */
export function groupActionsByTurn(
  actions: PendingAction[],
): Record<string, PendingAction[]> {
  const grouped: Record<string, PendingAction[]> = {};
  for (const action of actions) {
    (grouped[action.turnId] ??= []).push(action);
  }
  return grouped;
}
