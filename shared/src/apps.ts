import type { StreamPart } from "./sse";

export const ACCENT_COLORS = [
  "fuego",
  "green",
  "purple",
  "red",
  "yellow",
  "blue",
] as const;
export type AccentColor = (typeof ACCENT_COLORS)[number];

export type AppId = string;

export interface AgentMeta {
  /** `any` solo se l'agente può eseguire comandi (shell): il server resta l'autorità. */
  attachments?: "list" | "any";
  id: string;
  name: string;
  badgeLabel?: string;
  description: string;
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

export interface ChatMessageDto {
  id: string;
  chatId: string;
  turnId: string;
  role: "user" | "assistant";
  content: string;
  toolSummary?: Array<{ toolName: string; ok: boolean }> | null;
  parts?: StreamPart[] | null;
  attachments?: AttachmentDto[];
  /**
   * Posizione immutabile nella chat (ticket 122): è la chiave d'ordine e il cursore di
   * paginazione. `null`/assente = bolla dell'assistente di un turno ancora in corso
   * (o messaggio ottimistico mai confermato dal server).
   */
  seq?: number | null;
  createdAt: string;
}
