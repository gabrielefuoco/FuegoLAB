import { isKnownSseEvent, type SseEvent } from "@fuegolab/shared/sse";

export interface SseParseResult {
  events: SseEvent[];
  unknownEvents: string[];
  rest: string;
}

function parseSingleFrame(
  rawFrame: string,
):
  | { kind: "event"; value: SseEvent }
  | { kind: "unknown"; eventName: string }
  | { kind: "ignore" } {
  let eventName = "";
  const dataLines: string[] = [];

  for (const line of rawFrame.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      const value = line.startsWith("data: ") ? line.slice(6) : line.slice(5);
      dataLines.push(value);
    }
  }

  if (!eventName || dataLines.length === 0) {
    return { kind: "ignore" };
  }

  // Gli eventi noti vengono da `SSE_EVENT_MAP` (esaustivo a compile-time): niente
  // whitelist locale da tenere allineata a mano.
  if (!isKnownSseEvent(eventName)) {
    return { kind: "unknown", eventName };
  }

  try {
    const parsed: unknown = JSON.parse(dataLines.join("\n"));
    if (parsed === null || typeof parsed !== "object") {
      return { kind: "ignore" };
    }
    return {
      kind: "event",
      value: { event: eventName, data: parsed } as SseEvent,
    };
  } catch {
    return { kind: "ignore" };
  }
}

export function consumeSseChunk(buffer: string, chunk: string): SseParseResult {
  const combined = (buffer + chunk).replace(/\r\n/g, "\n");
  const rawFrames = combined.split("\n\n");
  const rest = rawFrames.pop() ?? "";

  const events: SseEvent[] = [];
  const unknownEvents: string[] = [];

  for (const rawFrame of rawFrames) {
    if (!rawFrame.trim()) continue;
    const outcome = parseSingleFrame(rawFrame);
    if (outcome.kind === "event") {
      events.push(outcome.value);
    } else if (outcome.kind === "unknown") {
      unknownEvents.push(outcome.eventName);
    }
  }

  return { events, unknownEvents, rest };
}

export function flushSseBuffer(buffer: string): Omit<SseParseResult, "rest"> {
  if (!buffer.trim()) {
    return { events: [], unknownEvents: [] };
  }
  const { events, unknownEvents } = consumeSseChunk(buffer, "\n\n");
  return { events, unknownEvents };
}
