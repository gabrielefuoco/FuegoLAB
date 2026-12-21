import type { ChatSummary } from "@fuegolab/shared/apps";

/**
 * Le rotte dell'**elenco chat** (ticket 159, voce 4): lettura e mutazioni fuori dal
 * componente, così l'elenco vive in React Query come il resto dei dati.
 *
 * `ChatApiError` porta lo `status`: 401 → login, il resto → toast. Prima ogni handler
 * rifaceva il `fetch`, leggeva `body.message` e decideva da solo — quattro copie della
 * stessa regola.
 */
export class ChatApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
  }
}

async function erroreDa(res: Response, fallback: string): Promise<ChatApiError> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return new ChatApiError(res.status, body?.message ?? fallback);
}

export interface ChatPatch {
  id: string;
  title: string;
  archived: boolean;
  updatedAt: string;
}

/**
 * Una chat **recente** per la Home (D11 / T09): il `ChatSummary` di sempre più l'istanza
 * (`null` per le chat storiche senza istanza), così il click sa dove aprirla.
 */
export interface RecentChatSummary extends ChatSummary {
  instanceId: string | null;
}

/**
 * `GET /api/chats/recent?limit=10` — le chat non archiviate delle istanze di cui l'utente
 * è membro, dalla più recente. Il server taglia a 50.
 */
export async function fetchRecentChats(limit = 10): Promise<RecentChatSummary[]> {
  const res = await fetch(`/api/chats/recent?limit=${encodeURIComponent(String(limit))}`, {
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as RecentChatSummary[];
}

/** `GET /api/apps/:app/chats` — l'elenco chat dell'app (per istanza, se indicata). */
export async function fetchChatList(
  appId: string,
  instanceId?: string | null,
): Promise<ChatSummary[]> {
  const query = instanceId ? `?instance=${encodeURIComponent(instanceId)}` : "";
  const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/chats${query}`, {
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as ChatSummary[];
}

/**
 * `POST /api/apps/:app/chats` — crea una chat per l'agente indicato, **nell'istanza**
 * indicata (senza, il server usa l'istanza di default dell'app: per Viaggi, che non ne ha
 * una, la chat resterebbe senza istanza e i tool del Pianificatore non saprebbero dove
 * scrivere — visto dal vivo il 17/12).
 */
export async function createChatApi(
  appId: string,
  agentId: string,
  instanceId?: string | null,
): Promise<ChatSummary> {
  const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/chats`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(instanceId ? { agentId, instanceId } : { agentId }),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as ChatSummary;
}

/** `PATCH /api/chats/:id` — rinomina o archivia (una delle due, per chiamata). */
export async function patchChatApi(
  chatId: string,
  patch: { title?: string; archived?: boolean },
): Promise<ChatPatch> {
  const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as ChatPatch;
}

/** `DELETE /api/chats/:id` — elimina una chat. */
export async function deleteChatApi(chatId: string): Promise<void> {
  const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
}
