import type { PendingAction } from "./hitl";

export type SseEvent =
  | {
      event: "turn_start";
      data: { turnId: string; userMessageId: string };
    }
  | {
      event: "steer_queued";
      data: {
        turnId: string;
        userMessageId: string | null;
        status: "queued" | "handled";
      };
    }
  | {
      event: "tool_start";
      data: { toolCallId: string; toolName: string; label: string };
    }
  | {
      event: "tool_end";
      data: { toolCallId: string; toolName: string; ok: boolean; summary?: string };
    }
  | {
      event: "text_delta";
      data: { delta: string };
    }
  | {
      event: "hitl_proposed";
      data: { action: PendingAction };
    }
  | {
      event: "turn_end";
      data: {
        turnId: string;
        assistantMessageId: string;
        contextTokens: number | null;
        aborted?: boolean;
        chatTitle?: string;
      };
    }
  | {
      event: "error";
      data: { code: string; message: string };
    };
