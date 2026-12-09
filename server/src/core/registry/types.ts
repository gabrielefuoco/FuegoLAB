import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@personal-os/shared/hitl";
import type { Hono } from "hono";
import type { TSchema } from "typebox";

// Any generics allow both defineTool(...) and plain typed ToolDefinition objects.
export type CustomToolDefinition = ToolDefinition<any, any, any>;

export interface ToolContext {
  userId: string;
  appId: string;
  agentId: string;
  chatId: string;
  readonly turnId: string;
  emitHitlProposed: (action: PendingAction) => void;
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

export interface BackendAgentDefinition {
  id: string;
  name: string;
  systemPrompt: string;
  modelOverride?: string;
  thinkingLevel?: "off" | "low" | "medium" | "high";
  toolLabels?: Record<string, string>;
  createTools: (ctx: ToolContext) => CustomToolDefinition[];
}

export interface BackendAppDefinition {
  id: string;
  agents: Record<string, BackendAgentDefinition>;
  hitlHandlers: Record<string, HitlHandler>;
  mountRoutes: (api: Hono<any>) => void;
}
