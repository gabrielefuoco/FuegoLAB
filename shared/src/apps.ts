import type { StreamPart } from "./sse";

/**
 * @deprecated Gli id dei 6 accenti storici (D4): sopravvive solo come tipo per il selettore
 * legacy del Launcher (`web/src/core/launcher`, fuori perimetro qui). La mappa id → tinta vive
 * in `web/src/core/theme/themeMode.ts` (`LEGACY_ACCENT_HUE`). Da rimuovere con T10.
 */
export type AccentColor = "fuego" | "green" | "purple" | "red" | "yellow" | "blue";

export type AppId = string;

export interface AgentMeta {
  /** `any` solo se l'agente può eseguire comandi (shell): il server resta l'autorità. */
  attachments?: "list" | "any";
  id: string;
  name: string;
  badgeLabel?: string;
  description: string;
  /** Le domande di partenza del dominio: è lo stato vuoto della chat. */
  starters?: readonly string[];
}

export interface ChatSummary {
  id: string;
  appId: string;
  agentId: string;
  title: string;
  archived: boolean;
  lastContextTokens: number | null;
  pendingCount: number;
  updatedAt: string;
}

/** File allegato a un messaggio. `url` è l'endpoint di download protetto. */
export interface AttachmentDto {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
}

/**
 * Chi ha scritto un messaggio utente (ticket 173): la bolla porta nome e avatar.
 *
 * `username` è lo slug stabile con cui si cita la persona in chat (`@username`): è la
 * parte locale della sua email, normalizzata (vedi `server/src/core/chat/mentions.ts`).
 * `image` è l'URL dell'avatar del profilo; `null` = iniziali del nome.
 */
export interface ChatAuthorDto {
  id: string;
  name: string;
  username: string;
  image: string | null;
}

export interface ChatMessageDto {
  id: string;
  chatId: string;
  turnId: string;
  role: "user" | "assistant";
  content: string;
  /** L'autore, solo per `role: "user"` (l'assistente non ce l'ha). Assente sul legacy. */
  author?: ChatAuthorDto | null;
  toolSummary?: Array<{ toolName: string; ok: boolean }> | null;
  parts?: StreamPart[] | null;
  attachments?: AttachmentDto[];
  /**
   * Posizione immutabile nella chat (ticket 122): è la chiave d'ordine e il cursore di
   * paginazione. `null`/assente = bolla dell'assistente di un turno ancora in corso
   * (o messaggio ottimistico mai confermato dal server).
   */
  seq?: number | null;
  /**
   * Id scelto dal client per l'invio (ticket 124): chiave di idempotenza dello steer e
   * ancora per riconoscere la bolla ottimistica quando arriva la riga dal server.
   */
  clientMessageId?: string | null;
  /** Presente solo se `true`: turno silenzioso nascosto alla persona (es. auto-riparazione). */
  hidden?: boolean;
  createdAt: string;
}

/**
 * Steer idempotente (ticket 124).
 *
 * `POST /api/chats/:chatId/steer` risponde JSON (un solo evento non merita uno stream):
 * il messaggio utente è persistito **sempre**, anche quando la disposizione è `"handled"`
 * e quindi Pi non lo accoda al turno in corso.
 */
export interface SteerRequest {
  content: string;
  /** Deduplica doppio tap e retry dopo un timeout di rete. */
  clientMessageId?: string;
}

export interface SteerResponse {
  accepted: boolean;
  /** `true` = riga già esistente per questo `clientMessageId`: nessun secondo `steer()`. */
  deduplicated: boolean;
  turnId: string;
  userMessageId: string;
  /** `seq` della riga in cronologia (assegnato dal repository, ticket 122). */
  seq: number;
  disposition: "queued" | "handled";
}
