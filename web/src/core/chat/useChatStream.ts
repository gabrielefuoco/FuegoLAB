import { useCallback, useEffect, useRef, useState } from "react";
import type { PendingAction } from "@personal-os/shared/hitl";
import type { SseEvent } from "@personal-os/shared/sse";
import { t } from "@/core/i18n/strings.it";
import {
  classifyChatHttpError,
  reduceActiveTools,
  type ActiveToolPill,
} from "./chatState";
import { consumeSseChunk, flushSseBuffer } from "./sseParser";

export interface StreamCallbacks {
  onTurnStart?: (turnId: string, userMessageId: string) => void;
  onSteerQueued?: (payload: {
    turnId: string;
    userMessageId: string | null;
    status: "queued" | "handled";
  }) => void;
  onHitlProposed?: (action: PendingAction) => void;
  onTurnEnd?: (payload: {
    turnId: string;
    assistantMessageId: string;
    finalText: string;
    tools: ActiveToolPill[];
    contextTokens: number | null;
    aborted?: boolean;
    chatTitle?: string;
  }) => void;
  onUnauthorized?: () => void;
}

export type SendMessageResult =
  | { ok: true; mode: "turn" | "steer" }
  | { ok: false; kind: string; message: string };

async function readErrorBody(
  res: Response,
): Promise<{ code?: string; message?: string } | null> {
  try {
    const data: unknown = await res.json();
    if (data && typeof data === "object") {
      const rec = data as Record<string, unknown>;
      return {
        code: typeof rec.code === "string" ? rec.code : undefined,
        message: typeof rec.message === "string" ? rec.message : undefined,
      };
    }
  } catch {
    // ignore non-JSON body
  }
  return null;
}

export function useChatStream(
  chatId: string | null,
  callbacks: StreamCallbacks,
) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [activeTools, setActiveTools] = useState<ActiveToolPill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [steerNotice, setSteerNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const isStreamingRef = useRef(false);
  const toolsRef = useRef<ActiveToolPill[]>([]);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    return () => {
      if (chatId !== null) {
        abortRef.current?.abort();
        abortRef.current = null;
        isStreamingRef.current = false;
      }
    };
  }, [chatId]);

  const sendMessage = useCallback(
    async (text: string, overrideChatId?: string): Promise<SendMessageResult> => {
      const targetChatId = overrideChatId ?? chatId;
      const trimmed = text.trim();
      if (!targetChatId || !trimmed) {
        return {
          ok: false,
          kind: "validation",
          message: t("chat.missingChatOrMessage"),
        };
      }

      const isSteerRequest = isStreamingRef.current;
      const controller = new AbortController();

      if (!isSteerRequest) {
        abortRef.current = controller;
        isStreamingRef.current = true;
        toolsRef.current = [];
        setIsStreaming(true);
        setStreamingText("");
        setActiveTools([]);
        setError(null);
        setSteerNotice(null);
      } else {
        setError(null);
      }

      let accumulatedText = "";
      let streamErrorMessage: string | null = null;

      const handleParsedEvent = (ev: SseEvent) => {
        switch (ev.event) {
          case "turn_start":
            callbacksRef.current.onTurnStart?.(
              ev.data.turnId,
              ev.data.userMessageId,
            );
            break;

          case "steer_queued":
            setSteerNotice(t("chat.steerAdded"));
            callbacksRef.current.onSteerQueued?.(ev.data);
            break;

          case "tool_start":
          case "tool_end": {
            const nextTools = reduceActiveTools(toolsRef.current, ev);
            toolsRef.current = nextTools;
            setActiveTools(nextTools);
            break;
          }

          case "text_delta":
            accumulatedText += ev.data.delta;
            setStreamingText(accumulatedText);
            break;

          case "hitl_proposed":
            callbacksRef.current.onHitlProposed?.(ev.data.action);
            break;

          case "turn_end": {
            const abortedMarker = t("chat.abortedMarker");
            const finalText = ev.data.aborted
              ? accumulatedText.trimEnd()
                ? accumulatedText.trimEnd().endsWith(abortedMarker)
                  ? accumulatedText
                  : `${accumulatedText.trimEnd()}\n\n${abortedMarker}`
                : abortedMarker
              : accumulatedText;

            callbacksRef.current.onTurnEnd?.({
              turnId: ev.data.turnId,
              assistantMessageId: ev.data.assistantMessageId,
              finalText,
              tools: toolsRef.current,
              contextTokens: ev.data.contextTokens,
              aborted: ev.data.aborted,
              chatTitle: ev.data.chatTitle,
            });
            setSteerNotice(null);
            break;
          }

          case "error":
            streamErrorMessage = ev.data.message;
            setError(ev.data.message);
            break;
        }
      };

      try {
        const res = await fetch(`/api/chats/${targetChatId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ content: trimmed }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const body = await readErrorBody(res);
          const classified = classifyChatHttpError(res.status, body);
          if (classified.kind === "unauthorized") {
            callbacksRef.current.onUnauthorized?.();
          }
          setError(classified.message);
          return {
            ok: false,
            kind: classified.kind,
            message: classified.message,
          };
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          const parsed = consumeSseChunk(buffer, chunk);
          buffer = parsed.rest;
          for (const ev of parsed.events) {
            handleParsedEvent(ev);
          }
        }

        const trailing = flushSseBuffer(buffer + decoder.decode());
        for (const ev of trailing.events) {
          handleParsedEvent(ev);
        }

        if (streamErrorMessage) {
          return {
            ok: false,
            kind: "stream_error",
            message: streamErrorMessage,
          };
        }

        return { ok: true, mode: isSteerRequest ? "steer" : "turn" };
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return { ok: true, mode: isSteerRequest ? "steer" : "turn" };
        }
        const message = (err as Error).message || t("chat.networkInterrupted");
        setError(message);
        return { ok: false, kind: "network", message };
      } finally {
        if (!isSteerRequest) {
          abortRef.current = null;
          isStreamingRef.current = false;
          toolsRef.current = [];
          setIsStreaming(false);
          setStreamingText("");
          setActiveTools([]);
        }
      }
    },
    [chatId],
  );

  const abort = useCallback(async () => {
    abortRef.current?.abort();
    if (chatId) {
      const res = await fetch(`/api/chats/${chatId}/abort`, {
        method: "POST",
        credentials: "include",
      }).catch(() => null);
      if (res?.status === 401) {
        callbacksRef.current.onUnauthorized?.();
      }
    }
  }, [chatId]);

  const clearError = useCallback(() => setError(null), []);

  return {
    isStreaming,
    streamingText,
    activeTools,
    error,
    steerNotice,
    sendMessage,
    abort,
    clearError,
  };
}
