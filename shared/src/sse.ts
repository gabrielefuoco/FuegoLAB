import type { PendingAction } from "./hitl";

export type StreamPart =
  | { kind: "thinking"; text: string; done?: boolean }
  | {
      kind: "tool";
      id: string;
      name: string;
      label: string;
      status: "running" | "done" | "error";
    }
  | { kind: "text"; text: string; done: boolean };

export type SseEvent =
  | {
      event: "turn_start";
      data: {
        turnId: string;
        userMessageId: string;
        attachments?: Array<{ id: string; filename: string; mime: string; size: number; url: string }>;
      };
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
      event: "thinking_start";
      data: Record<string, never>;
    }
  | {
      event: "thinking_delta";
      data: { delta: string };
    }
  | {
      event: "thinking_end";
      data: { content?: string };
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
      event: "attachment_delivered";
      data: {
        attachment: {
          id: string;
          filename: string;
          mime: string;
          size: number;
          url: string;
        };
        turnId: string;
      };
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

function closeOpenParts(parts: StreamPart[]): StreamPart[] {
  let changed = false;
  const next: StreamPart[] = [];

  for (const part of parts) {
    if (part.kind === "text" && !part.done) {
      changed = true;
      next.push({ ...part, done: true });
    } else if (part.kind === "thinking" && part.done !== true) {
      changed = true;
      if (part.text.length > 0) {
        next.push({ ...part, done: true });
      }
    } else {
      next.push(part);
    }
  }

  return changed ? next : parts;
}

/** Finalize all open parts at turn end, marking aborted turns cleanly. */
export function finalizeStreamParts(
  prev: StreamPart[],
  aborted: boolean,
  abortedMarker = "⚠︎ interrotto",
): StreamPart[] {
  let next = closeOpenParts(prev);

  // Deduplica dei blocchi di pensiero: lo stesso ragionamento non deve comparire due
  // volte (uno all'inizio e uno in coda al messaggio). Resta la prima occorrenza, che è
  // quella nel punto in cui l'agente l'ha pensato.
  {
    const seen = new Set<string>();
    next = next.filter((part) => {
      if (part.kind !== "thinking") return true;
      const key = part.text.trim();
      if (!key) return false;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  if (aborted) {
    let toolsClosed = false;
    next = next.map((part) => {
      if (part.kind === "tool" && part.status === "running") {
        toolsClosed = true;
        return { ...part, status: "error" as const };
      }
      return part;
    });

    const last = next[next.length - 1];
    if (last?.kind === "text") {
      const trimmed = last.text.trimEnd();
      const withMarker = trimmed
        ? trimmed.endsWith(abortedMarker)
          ? last.text
          : `${trimmed}\n\n${abortedMarker}`
        : abortedMarker;
      if (withMarker !== last.text || !last.done) {
        next = [...next.slice(0, -1), { ...last, text: withMarker, done: true }];
      }
    } else {
      next = [...next, { kind: "text", text: abortedMarker, done: true }];
    }
  }

  return next;
}

/** Pure reducer that accumulates an ordered list of StreamPart from SSE events. */
export function reduceStreamParts(
  prev: StreamPart[],
  event: SseEvent,
): StreamPart[] {
  switch (event.event) {
    case "turn_start":
      return prev.length === 0 ? prev : [];

    case "thinking_start": {
      const last = prev[prev.length - 1];
      if (last?.kind === "thinking" && last.done !== true) {
        return prev;
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "thinking", text: "", done: false }];
    }

    case "thinking_delta": {
      const delta = event.data.delta;
      if (!delta) return prev;
      const last = prev[prev.length - 1];
      if (last?.kind === "thinking" && last.done !== true) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: last.text + delta },
        ];
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "thinking", text: delta, done: false }];
    }

    case "thinking_end": {
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        const p = prev[i]!;
        if (p.kind === "thinking" && p.done !== true) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx !== -1) {
        const target = prev[targetIdx] as Extract<StreamPart, { kind: "thinking" }>;
        const finalText = target.text || event.data.content || "";
        if (!finalText) {
          return prev.filter((_, idx) => idx !== targetIdx);
        }
        return prev.map((p, idx) =>
          idx === targetIdx
            ? { kind: "thinking", text: finalText, done: true }
            : p,
        );
      }
      if (event.data.content) {
        // L'evento porta con sé il contenuto completo: se lo stesso blocco è già
        // stato chiuso (doppio thinking_end, o end dopo i delta), non lo si duplica.
        const content = event.data.content;
        const already = prev.some(
          (p) => p.kind === "thinking" && p.text.trim() === content.trim(),
        );
        if (already) return prev;
        const base = closeOpenParts(prev);
        return [
          ...base,
          { kind: "thinking", text: content, done: true },
        ];
      }
      return prev;
    }

    case "tool_start": {
      const base = closeOpenParts(prev);
      const exists = base.some(
        (p) => p.kind === "tool" && p.id === event.data.toolCallId,
      );
      if (exists) {
        return base.map((p) =>
          p.kind === "tool" && p.id === event.data.toolCallId
            ? {
                kind: "tool",
                id: event.data.toolCallId,
                name: event.data.toolName,
                label: event.data.label,
                status: "running",
              }
            : p,
        );
      }
      return [
        ...base,
        {
          kind: "tool",
          id: event.data.toolCallId,
          name: event.data.toolName,
          label: event.data.label,
          status: "running",
        },
      ];
    }

    case "tool_end": {
      let matched = false;
      const next = prev.map((p) => {
        if (p.kind !== "tool" || p.id !== event.data.toolCallId) return p;
        matched = true;
        return {
          ...p,
          status: (event.data.ok ? "done" : "error") as "done" | "error",
        };
      });
      return matched ? next : prev;
    }

    case "text_delta": {
      const delta = event.data.delta;
      if (!delta) return prev;
      const last = prev[prev.length - 1];
      if (last?.kind === "text" && !last.done) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: last.text + delta },
        ];
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "text", text: delta, done: false }];
    }

    case "turn_end":
      return finalizeStreamParts(prev, Boolean(event.data.aborted));

    default:
      return prev;
  }
}
