import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@personal-os/shared/hitl";
import type { Hono } from "hono";
import type { TSchema } from "typebox";

// Any generics allow both defineTool(...) and plain typed ToolDefinition objects.
export type CustomToolDefinition = ToolDefinition<any, any, any>;

/** Forma minima di un file consegnato, per l'annuncio live nello stream. */
export interface DeliveredAttachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
}

export interface ToolContext {
  userId: string;
  appId: string;
  agentId: string;
  chatId: string;
  readonly turnId: string;
  /**
   * Id del messaggio dell'assistente in corso: serve a legarci i file consegnati.
   * Opzionale perché un tool può essere invocato anche fuori da un turno (test, script).
   */
  readonly assistantMessageId?: string | undefined;
  emitHitlProposed: (action: PendingAction) => void;
  /** Annuncia subito un file consegnato: la UI lo mostra senza ricaricare. */
  emitDelivered?: (attachment: {
    id: string;
    filename: string;
    mime: string;
    size: number;
    url: string;
  }) => void;
}

export interface HitlHandler {
  payloadSchema: TSchema;
  resolveAssets?: (payload: unknown) => Promise<unknown>;
  confirm: (ctx: {
    userId: string;
    action: PendingAction;
    editedPayload: unknown;
    assets: unknown;
  }) => Promise<{ result: unknown }>;
  reject?: (ctx: { userId: string; action: PendingAction }) => Promise<void>;
  cleanup?: (assets: unknown) => void;
}

/**
 * Cosa può fare un agente sul suo workspace. Tutto spento di default: un agente che non
 * dichiara nulla si comporta come prima (solo i tool del plugin).
 */
export interface AgentToolbox {
  /** Legge e scrive i suoi file (note, script, output). */
  workspace?: boolean;
  /** Esegue comandi nel container officina. */
  sandbox?: boolean;
  /**
   * `locked`: `skills/` diventa in sola lettura, così il modello non può riscrivere le
   * proprie istruzioni leggendo contenuti ostili.
   */
  skills?: "readwrite" | "readonly" | "off";
}

export interface BackendAgentDefinition {
  id: string;
  name: string;
  systemPrompt: string;
  modelOverride?: string;
  thinkingLevel?: "off" | "low" | "medium" | "high";
  toolLabels?: Record<string, string>;
  createTools: (ctx: ToolContext) => CustomToolDefinition[];
  toolbox?: AgentToolbox;
}

export interface BackendAppDefinition {
  id: string;
  agents: Record<string, BackendAgentDefinition>;
  hitlHandlers: Record<string, HitlHandler>;
  mountRoutes: (api: Hono<any>) => void;
}
