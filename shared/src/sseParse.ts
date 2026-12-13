import { isKnownSseEvent, type SseEvent } from "./sse";

/**
 * Il parser dei frame SSE vive in `shared/`, non nel web: è la parte che **decide** cosa
 * fare di un evento che non conosce, quindi è il pezzo di protocollo da testare senza
 * server e senza browser (`shared/src/__tests__/sseCompatibility.test.ts`).
 *
 * Regola (ticket 157): un `event:` che non sta in `SSE_EVENT_MAP` non è un errore e non
 * ferma il parsing — viene messo in `unknownEvents` e il frame dopo si legge lo stesso. Un
 * client vecchio che riceve un evento nuovo di un server nuovo deve continuare la sua
 * giornata, non morire a metà turno.
 */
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
    // Nessuna validazione dei campi: il `data` di un evento noto può portare campi che
    // questo client non conosce (aggiunti da un server più nuovo) e li ignora. I campi
    // che conosce restano leggibili perché il payload resta un oggetto JSON.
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
