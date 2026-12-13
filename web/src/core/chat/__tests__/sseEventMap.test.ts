import { describe, expect, test } from "bun:test";
import {
  SSE_EVENT_MAP,
  type SseEvent,
  isKnownSseEvent,
} from "@fuegolab/shared/sse";
import { consumeSseChunk, flushSseBuffer } from "../sseParser";

/** Frame SSE minimo, come lo scrive `stream.writeSSE` di Hono. */
function frame(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Payload minimo valido per ogni evento del protocollo. */
const SAMPLE_DATA: Record<SseEvent["event"], unknown> = {
  turn_start: { turnId: "t1", userMessageId: "u1" },
  steer_queued: { turnId: "t1", userMessageId: null, status: "queued" },
  thinking_start: {},
  thinking_delta: { delta: "penso" },
  thinking_end: { content: "penso" },
  tool_start: { toolCallId: "tc1", toolName: "ping", label: "Ping" },
  tool_end: { toolCallId: "tc1", toolName: "ping", ok: true },
  text_delta: { delta: "ciao" },
  compaction_start: { reason: "threshold" },
  compaction_end: {
    reason: "threshold",
    tokensBefore: 120_000,
    tokensAfter: 8_000,
    aborted: false,
    willRetry: false,
  },
  hitl_proposed: {
    action: {
      id: "a1",
      appId: "test",
      chatId: "c1",
      turnId: "t1",
      actionType: "test.action",
      status: "pending",
      payload: {},
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  },
  attachment_delivered: {
    attachment: {
      id: "att1",
      filename: "x.pdf",
      mime: "application/pdf",
      size: 1,
      url: "/api/attachments/att1/content",
    },
    turnId: "t1",
  },
  turn_end: {
    turnId: "t1",
    assistantMessageId: "m1",
    contextTokens: 10,
    aborted: false,
  },
  error: { code: "AGENT_ERROR", message: "boom" },
  queue_changed: {
    chatId: "c1",
    paused: false,
    waiting: 1,
    items: [
      {
        id: "q1",
        chatId: "c1",
        text: "ciao",
        clientMessageId: null,
        status: "queued",
        holdReason: null,
        position: 1,
        turnId: null,
        errorCode: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  },
  delivery_updated: {
    id: "q1",
    chatId: "c1",
    text: "ciao",
    clientMessageId: null,
    status: "running",
    holdReason: null,
    position: null,
    turnId: "t1",
    errorCode: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
};

/**
 * P4 — la whitelist manuale è sparita: il parser legge `SSE_EVENT_MAP` da
 * `@fuegolab/shared/sse`, che è `Record<SseEvent["event"], true>`. Aggiungere un evento
 * a `SseEvent` senza registrarlo lì non compila (`tsc --noEmit`), quindi non può più
 * succedere quello che è successo a `attachment_delivered`: evento emesso dal server e
 * scartato in silenzio dal client.
 */
describe("P4 — registro esaustivo degli eventi SSE", () => {
  test("il parser riconosce ogni evento di SSE_EVENT_MAP", () => {
    for (const name of Object.keys(SSE_EVENT_MAP) as SseEvent["event"][]) {
      const result = consumeSseChunk("", frame(name, SAMPLE_DATA[name]));
      expect({ name, unknown: result.unknownEvents }).toEqual({ name, unknown: [] });
      expect({ name, count: result.events.length }).toEqual({ name, count: 1 });
      expect(result.events[0]!.event).toBe(name);
    }
  });

  test("SSE_EVENT_MAP copre esattamente gli eventi di SseEvent (esaustività a runtime)", () => {
    // Se qualcuno aggiunge una variante a `SseEvent`, il `Record<...>` non compila più;
    // questo test è la stessa garanzia verificata a runtime, con un messaggio leggibile.
    const fromMap = Object.keys(SSE_EVENT_MAP).sort();
    const fromSamples = Object.keys(SAMPLE_DATA).sort();
    expect(fromMap).toEqual(fromSamples);
    // `SAMPLE_DATA` è tipizzato su SseEvent["event"]: una variante nuova senza campione
    // rompe il typecheck di questo file.
    for (const name of fromSamples) {
      expect(isKnownSseEvent(name)).toBe(true);
    }
  });

  test("un evento non registrato resta fuori, ma viene segnalato (niente silenzio)", () => {
    const result = consumeSseChunk("", frame("evento_del_futuro", { a: 1 }));
    expect(result.events).toHaveLength(0);
    expect(result.unknownEvents).toEqual(["evento_del_futuro"]);
  });

  test("il parser non tiene una copia congelata del registro", () => {
    const map = SSE_EVENT_MAP as Record<string, true>;
    try {
      map.evento_del_futuro = true;
      const result = consumeSseChunk("", frame("evento_del_futuro", { a: 1 }));
      expect(result.unknownEvents).toEqual([]);
      expect(result.events).toHaveLength(1);
    } finally {
      delete map.evento_del_futuro;
    }
  });
});

/**
 * Property-based sul confine di rete: qualunque frammentazione dei byte (1..17 per
 * chunk) deve ricomporre esattamente la stessa sequenza di eventi, senza scarti
 * silenziosi. PRNG seedato a mano, nessuna dipendenza nuova.
 */
describe("property-based parser SSE (frammentazione arbitraria dei chunk)", () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  test("20 sequenze × 3 seed: la sequenza ricomposta è identica all'originale", () => {
    const names = Object.keys(SSE_EVENT_MAP) as SseEvent["event"][];

    for (const seed of [1, 7, 20261211]) {
      const rand = mulberry32(seed);
      for (let trial = 0; trial < 20; trial += 1) {
        const count = 1 + Math.floor(rand() * 12);
        const original: SseEvent[] = [];
        for (let i = 0; i < count; i += 1) {
          const name = names[Math.floor(rand() * names.length)]!;
          original.push({ event: name, data: SAMPLE_DATA[name] } as SseEvent);
        }

        const wire = original.map((ev) => frame(ev.event, ev.data)).join("");

        let buffer = "";
        const parsed: SseEvent[] = [];
        for (let pos = 0; pos < wire.length; ) {
          const step = 1 + Math.floor(rand() * 17);
          const result = consumeSseChunk(buffer, wire.slice(pos, pos + step));
          expect({ seed, trial, unknown: result.unknownEvents }).toEqual({
            seed,
            trial,
            unknown: [],
          });
          parsed.push(...result.events);
          buffer = result.rest;
          pos += step;
        }
        parsed.push(...flushSseBuffer(buffer).events);

        expect({ seed, trial, parsed }).toEqual({ seed, trial, parsed: original });
      }
    }
  });
});
