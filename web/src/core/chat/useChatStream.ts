import { useCallback, useEffect, useRef, useState } from "react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { ChatQueueItemDto, ChatQueueSnapshot } from "@fuegolab/shared/queue";
import type { SseEvent } from "@fuegolab/shared/sse";
import { clientVersionHeaders } from "@fuegolab/shared/version";
import { t } from "@/core/i18n/strings.it";
import { enterStream } from "@/core/pwa/streamGate";
import {
  classifyChatHttpError,
  finalizeStreamParts,
  reduceStreamParts,
  type StreamPart,
} from "./chatState";
import { consumeSseChunk, flushSseBuffer } from "./sseParser";

export const PROVIDER_WAIT_THRESHOLD_MS = 1500;

export interface StreamCallbacks {
  /** Un file consegnato durante il turno: va mostrato subito. */
  onAttachmentDelivered?: (
    attachment: import("@fuegolab/shared/apps").AttachmentDto,
    turnId: string,
  ) => void;
  onTurnStart?: (
    turnId: string,
    userMessageId: string,
    attachments?: import("@fuegolab/shared/apps").AttachmentDto[],
  ) => void;
  onSteerQueued?: (payload: {
    turnId: string;
    userMessageId: string | null;
    status: "queued" | "handled";
  }) => void;
  /**
   * `/human` (ticket 173): il messaggio è salvato ma **non sveglia l'agente** — nessun
   * turno. Il server risponde JSON (non SSE): qui si riaggancia la bolla ottimistica alla
   * riga vera (`userMessageId`), come fa `onTurnStart` per un turno normale.
   */
  onHumanSaved?: (payload: { turnId: string; userMessageId: string }) => void;
  onHitlProposed?: (action: PendingAction) => void;
  /** Coda (ticket 152): la fotografia dopo ogni cambio. */
  onQueueChanged?: (snapshot: ChatQueueSnapshot) => void;
  /** Un elemento della coda ha cambiato stato (stessa informazione, un elemento). */
  onDeliveryUpdated?: (item: ChatQueueItemDto) => void;
  /**
   * Il messaggio è stato **accodato** (`202`): il server non ha aperto un turno. La bolla
   * ottimistica va tolta e il posto del messaggio lo prende la striscia della coda.
   */
  onQueued?: (receipt: {
    messageId: string;
    position: number | null;
    holdReason: string | null;
  }) => void;
  onTurnEnd?: (payload: {
    turnId: string;
    assistantMessageId: string;
    finalText: string;
    parts: StreamPart[];
    tools: Array<{ toolName: string; ok: boolean }>;
    contextTokens: number | null;
    aborted?: boolean;
    chatTitle?: string;
    /** `seq` definitivo della risposta: chiave d'ordine stabile (ticket 122). */
    seq?: number | null;
  }) => void;
  onUnauthorized?: () => void;
}

export type SendMessageResult =
  | {
      ok: true;
      mode: "turn" | "steer" | "compact" | "queued" | "human";
      compaction?: CompactionSummary;
    }
  | { ok: false; kind: string; message: string };

export interface CompactionSummary {
  reason: string;
  tokensBefore: number | null;
  tokensAfter: number | null;
  aborted: boolean;
  errorMessage?: string;
}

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
  const [parts, setParts] = useState<StreamPart[]>([]);
  const [isWaiting, setIsWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [steerNotice, setSteerNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const isStreamingRef = useRef(false);
  const partsRef = useRef<StreamPart[]>([]);
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const clearWaitTimer = useCallback(() => {
    if (waitTimerRef.current !== null) {
      clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
  }, []);

  const armWaitTimer = useCallback(() => {
    clearWaitTimer();
    setIsWaiting(false);
    waitTimerRef.current = setTimeout(() => {
      waitTimerRef.current = null;
      if (isStreamingRef.current) {
        setIsWaiting(true);
      }
    }, PROVIDER_WAIT_THRESHOLD_MS);
  }, [clearWaitTimer]);

  useEffect(() => {
    return () => {
      if (chatId !== null) {
        abortRef.current?.abort();
        abortRef.current = null;
        isStreamingRef.current = false;
        clearWaitTimer();
      }
    };
  }, [chatId, clearWaitTimer]);

  const sendMessage = useCallback(
    async (
      text: string,
      overrideChatId?: string,
      attachmentIds: string[] = [],
      opts?: { hidden?: boolean },
    ): Promise<SendMessageResult> => {
      const targetChatId = overrideChatId ?? chatId;
      const trimmed = text.trim();
      if (!targetChatId || (!trimmed && attachmentIds.length === 0)) {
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
        partsRef.current = [];
        setIsStreaming(true);
        setParts([]);
        setError(null);
        setSteerNotice(null);
        armWaitTimer();
      } else {
        setError(null);
      }

      let accumulatedText = "";
      let streamErrorMessage: string | null = null;
      /**
       * Timeout del turno (ticket 125): è un esito **salvato** — parziale in cronologia e
       * `turn_end` in arrivo — non un turno fallito. Il messaggio utente ottimistico non va
       * rimosso: lo schermo deve restare uguale al refetch.
       */
      let turnTimedOut = false;
      /** `/compact`: nessun `turn_start`, un solo divisore. */
      let sawTurnStart = false;
      let sawSteerQueued = false;
      let compaction: CompactionSummary | null = null;

      const handleParsedEvent = (ev: SseEvent) => {
        switch (ev.event) {
          case "turn_start":
            sawTurnStart = true;
            callbacksRef.current.onTurnStart?.(
              ev.data.turnId,
              ev.data.userMessageId,
              ev.data.attachments,
            );
            break;

          case "compaction_start": {
            // La compaction può durare minuti: niente "sto aspettando il provider".
            clearWaitTimer();
            setIsWaiting(false);
            const next = reduceStreamParts(partsRef.current, ev);
            partsRef.current = next;
            setParts(next);
            break;
          }

          case "compaction_end": {
            const next = reduceStreamParts(partsRef.current, ev);
            partsRef.current = next;
            setParts(next);
            armWaitTimer();
            const summary: CompactionSummary = {
              reason: ev.data.reason,
              tokensBefore: ev.data.tokensBefore,
              tokensAfter: ev.data.tokensAfter,
              aborted: ev.data.aborted,
              ...(ev.data.errorMessage
                ? { errorMessage: ev.data.errorMessage }
                : {}),
            };
            compaction = summary;
            break;
          }

          case "steer_queued":
            sawSteerQueued = true;
            setSteerNotice(t("chat.steerAdded"));
            callbacksRef.current.onSteerQueued?.(ev.data);
            break;

          case "thinking_start":
          case "thinking_delta":
          case "thinking_end":
          case "tool_start":
          case "tool_end":
          case "text_delta": {
            armWaitTimer();
            if (ev.event === "text_delta") {
              accumulatedText += ev.data.delta;
            }
            const nextParts = reduceStreamParts(partsRef.current, ev);
            if (nextParts !== partsRef.current) {
              partsRef.current = nextParts;
              setParts(nextParts);
            }
            break;
          }

          case "attachment_delivered":
            callbacksRef.current.onAttachmentDelivered?.(ev.data.attachment, ev.data.turnId);
            break;

          case "hitl_proposed":
            armWaitTimer();
            callbacksRef.current.onHitlProposed?.(ev.data.action);
            break;

          /**
           * Coda (ticket 152): due eventi additivi. Un client che non li conosce li
           * ignora (non entrano nel reducer dello stream) — ma questa PWA li usa per
           * mostrare la fila e il passaggio di consegna senza interrogare il DB.
           */
          case "queue_changed":
            callbacksRef.current.onQueueChanged?.(ev.data);
            break;

          case "delivery_updated":
            callbacksRef.current.onDeliveryUpdated?.(ev.data);
            break;

          case "turn_end": {
            clearWaitTimer();
            const abortedMarker = t("chat.abortedMarker");
            const finalizedParts = finalizeStreamParts(
              partsRef.current,
              Boolean(ev.data.aborted),
              abortedMarker,
            );
            isStreamingRef.current = false;
            partsRef.current = [];
            setIsStreaming(false);
            setIsWaiting(false);
            setParts([]);

            const finalText = ev.data.aborted
              ? accumulatedText.trimEnd()
                ? accumulatedText.trimEnd().endsWith(abortedMarker)
                  ? accumulatedText
                  : `${accumulatedText.trimEnd()}\n\n${abortedMarker}`
                : abortedMarker
              : accumulatedText;

            const tools = finalizedParts
              .filter(
                (p): p is Extract<StreamPart, { kind: "tool" }> =>
                  p.kind === "tool",
              )
              .map((p) => ({ toolName: p.name, ok: p.status === "done" }));

            callbacksRef.current.onTurnEnd?.({
              turnId: ev.data.turnId,
              assistantMessageId: ev.data.assistantMessageId,
              finalText,
              parts: finalizedParts,
              tools,
              contextTokens: ev.data.contextTokens,
              aborted: ev.data.aborted,
              chatTitle: ev.data.chatTitle,
              seq: ev.data.seq ?? null,
            });
            setSteerNotice(null);
            break;
          }

          case "error":
            clearWaitTimer();
            setIsWaiting(false);
            // `TURN_TIMEOUT` (ticket 125) ha un messaggio stabile lato client: il
            // parziale è stato salvato e la bolla di streaming va chiusa comunque (il
            // `turn_end { aborted: true }` che segue fa il resto).
            if (ev.data.code === "TURN_TIMEOUT") {
              turnTimedOut = true;
              streamErrorMessage = t("chat.turnTimeout");
            } else {
              streamErrorMessage = ev.data.message;
            }
            setError(streamErrorMessage);
            break;
        }
      };

      try {
        const res = await fetch(`/api/chats/${targetChatId}/messages`, {
          method: "POST",
          // Ticket 157: la versione del protocollo viaggia con la richiesta SSE. Il server
          // la conta (e logga un client vecchio), non la usa per rifiutare.
          headers: { "Content-Type": "application/json", ...clientVersionHeaders() },
          credentials: "include",
          body: JSON.stringify({
            content: trimmed,
            ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
            ...(opts?.hidden ? { hidden: true } : {}),
          }),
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

        /**
         * `202` = messaggio **accodato** (ticket 152): non c'è nessuno stream da leggere,
         * c'è una ricevuta con la posizione in fila. Non è un errore e non è un turno:
         * la bolla ottimistica sparisce e la fila la mostra la striscia della coda.
         */
        if (res.status === 202) {
          const receipt = (await res.json().catch(() => null)) as {
            messageId?: string;
            delivery?: { position?: number | null; holdReason?: string | null };
          } | null;
          callbacksRef.current.onQueued?.({
            messageId: receipt?.messageId ?? "",
            position: receipt?.delivery?.position ?? null,
            holdReason: receipt?.delivery?.holdReason ?? null,
          });
          return { ok: true, mode: "queued" };
        }

        /**
         * `/human` (ticket 173): risposta **JSON**, non SSE — nessun turno da seguire.
         * La bolla ottimistica prende l'id della riga salvata e il flusso finisce qui.
         */
        if ((res.headers.get("content-type") ?? "").includes("application/json")) {
          const saved = (await res.json().catch(() => null)) as {
            mode?: string;
            messageId?: string;
            turnId?: string;
          } | null;
          if (saved?.mode === "human" && saved.messageId) {
            callbacksRef.current.onHumanSaved?.({
              userMessageId: saved.messageId,
              turnId: saved.turnId ?? "human",
            });
            return { ok: true, mode: "human" };
          }
          setError(t("chat.networkInterrupted"));
          return { ok: false, kind: "error", message: t("chat.networkInterrupted") };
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

        // Il timeout ha già salvato il turno (parziale + `turn_end`): per la UI è un
        // successo con avviso, non un invio fallito da annullare.
        if (streamErrorMessage && !turnTimedOut) {
          return {
            ok: false,
            kind: "stream_error",
            message: streamErrorMessage,
          };
        }

        return {
          ok: true,
          mode: !sawTurnStart && sawSteerQueued
            ? "steer"
            : !sawTurnStart && compaction
              ? "compact"
              : isSteerRequest
                ? "steer"
                : "turn",
          ...(compaction && !sawTurnStart ? { compaction } : {}),
        };
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return { ok: true, mode: isSteerRequest ? "steer" : "turn" };
        }
        const message = (err as Error).message || t("chat.networkInterrupted");
        setError(message);
        return { ok: false, kind: "network", message };
      } finally {
        if (!isSteerRequest && abortRef.current === controller) {
          clearWaitTimer();
          abortRef.current = null;
          isStreamingRef.current = false;
          partsRef.current = [];
          setIsStreaming(false);
          setIsWaiting(false);
          setParts([]);
        }
      }
    },
    [armWaitTimer, chatId, clearWaitTimer],
  );

  const abort = useCallback(async () => {
    abortRef.current?.abort();
    if (chatId) {
      const res = await fetch(`/api/chats/${chatId}/abort`, {
        method: "POST",
        headers: clientVersionHeaders(),
        credentials: "include",
      }).catch(() => null);
      if (res?.status === 401) {
        callbacksRef.current.onUnauthorized?.();
      }
    }
  }, [chatId]);

  const clearError = useCallback(() => setError(null), []);

  /**
   * PWA (ticket 157): mentre uno stream è aperto, l'avviso «nuova versione disponibile»
   * aspetta. La ricarica è la sola cosa che può buttare via un turno a metà, e questo è
   * l'unico punto che sa quando un turno sta correndo.
   */
  useEffect(() => (isStreaming ? enterStream() : undefined), [isStreaming]);

  return {
    isStreaming,
    parts,
    isWaiting,
    error,
    steerNotice,
    sendMessage,
    abort,
    clearError,
  };
}
