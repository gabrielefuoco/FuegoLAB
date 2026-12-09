import type { SseEvent } from "@personal-os/shared/sse";

export interface ActiveToolPill {
  toolCallId: string;
  toolName: string;
  label: string;
  status: "running" | "done" | "error";
  summary?: string;
}

export function reduceActiveTools(
  prev: ActiveToolPill[],
  event: SseEvent,
): ActiveToolPill[] {
  switch (event.event) {
    case "turn_start":
      return prev.length === 0 ? prev : [];

    case "tool_start": {
      const exists = prev.some((t) => t.toolCallId === event.data.toolCallId);
      if (exists) {
        return prev.map((t) =>
          t.toolCallId === event.data.toolCallId
            ? {
                ...t,
                toolName: event.data.toolName,
                label: event.data.label,
                status: "running",
              }
            : t,
        );
      }
      return [
        ...prev,
        {
          toolCallId: event.data.toolCallId,
          toolName: event.data.toolName,
          label: event.data.label,
          status: "running",
        },
      ];
    }

    case "tool_end": {
      let matched = false;
      const next = prev.map((t) => {
        if (t.toolCallId !== event.data.toolCallId) return t;
        matched = true;
        return {
          ...t,
          status: (event.data.ok ? "done" : "error") as "done" | "error",
          ...(event.data.summary !== undefined
            ? { summary: event.data.summary }
            : {}),
        };
      });
      return matched ? next : prev;
    }

    default:
      return prev;
  }
}

export function formatContextTokens(
  tokens: number | null | undefined,
): string | null {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) {
    return null;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}k ctx`;
  }
  return `${Math.round(tokens)} ctx`;
}

export type ChatHttpErrorKind =
  | "unauthorized"
  | "chat_busy"
  | "validation"
  | "rate_limited"
  | "http_error";

export interface ClassifiedChatError {
  kind: ChatHttpErrorKind;
  code: string;
  message: string;
}

export function classifyChatHttpError(
  status: number,
  body?: { code?: string; message?: string } | null,
): ClassifiedChatError {
  if (status === 401) {
    return {
      kind: "unauthorized",
      code: body?.code ?? "UNAUTHENTICATED",
      message: body?.message ?? "Sessione scaduta. Accedi nuovamente.",
    };
  }
  if (status === 409 || body?.code === "CHAT_BUSY") {
    return {
      kind: "chat_busy",
      code: "CHAT_BUSY",
      message:
        body?.message ??
        "Chat occupata: attendi il completamento della risposta precedente.",
    };
  }
  if (status === 413) {
    return {
      kind: "validation",
      code: body?.code ?? "VALIDATION",
      message: body?.message ?? "Messaggio troppo lungo.",
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limited",
      code: body?.code ?? "RATE_LIMITED",
      message: body?.message ?? "Troppe richieste, riprova tra poco.",
    };
  }
  return {
    kind: "http_error",
    code: body?.code ?? "HTTP_ERROR",
    message: body?.message ?? `Errore server (${status})`,
  };
}
