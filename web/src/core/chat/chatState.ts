import {
  finalizeStreamParts,
  reduceStreamParts,
  type StreamPart,
} from "@fuegolab/shared/sse";
import { t } from "@/core/i18n/strings.it";

export { finalizeStreamParts, reduceStreamParts, type StreamPart };

export function hasActiveStreamPart(parts: StreamPart[]): boolean {
  return parts.some(
    (part) =>
      (part.kind === "tool" && part.status === "running") ||
      (part.kind === "thinking" && part.done === false) ||
      (part.kind === "compaction" && part.status === "running"),
  );
}

export function formatContextTokens(
  tokens: number | null | undefined,
): string | null {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) {
    return null;
  }
  if (tokens >= 1000) {
    return t("chat.ctxKilo", { value: (tokens / 1000).toFixed(1) });
  }
  return t("chat.ctxShort", { value: Math.round(tokens) });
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
      message: body?.message ?? t("chat.sessionExpired"),
    };
  }
  if (status === 409 || body?.code === "CHAT_BUSY") {
    return {
      kind: "chat_busy",
      code: "CHAT_BUSY",
      message: body?.message ?? t("chat.chatBusy"),
    };
  }
  if (status === 413) {
    return {
      kind: "validation",
      code: body?.code ?? "VALIDATION",
      message: body?.message ?? t("chat.messageTooLong"),
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limited",
      code: body?.code ?? "RATE_LIMITED",
      message: body?.message ?? t("chat.rateLimited"),
    };
  }
  return {
    kind: "http_error",
    code: body?.code ?? "HTTP_ERROR",
    message: body?.message ?? t("chat.serverError", { status }),
  };
}
