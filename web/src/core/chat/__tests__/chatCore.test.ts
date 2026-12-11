import { describe, expect, test } from "bun:test";
import type { SseEvent } from "@fuegolab/shared/sse";
import {
  classifyChatHttpError,
  finalizeStreamParts,
  formatContextTokens,
  hasActiveStreamPart,
  reduceStreamParts,
  type StreamPart,
} from "../chatState";
import { consumeSseChunk, flushSseBuffer } from "../sseParser";

describe("SSE parser (pure)", () => {
  test("ricompone un frame spezzato tra due chunk (anche su \\r\\n)", () => {
    const part1 = 'event: text_delta\r\ndata: {"del';
    const part2 = 'ta":"Ciao "}\r';
    const part3 = '\n\nevent: text_delta\ndata: {"delta":"mondo"}\n\n';

    const r1 = consumeSseChunk("", part1);
    expect(r1.events).toEqual([]);
    expect(r1.rest).toBe('event: text_delta\ndata: {"del');

    const r2 = consumeSseChunk(r1.rest, part2);
    expect(r2.events).toEqual([]);

    const r3 = consumeSseChunk(r2.rest, part3);
    expect(r3.events).toEqual([
      { event: "text_delta", data: { delta: "Ciao " } },
      { event: "text_delta", data: { delta: "mondo" } },
    ]);
    expect(r3.rest).toBe("");
  });

  test("parsa più frame in un unico chunk ignorando gli heartbeat", () => {
    const chunk = [
      ": ping\n\n",
      'event: turn_start\ndata: {"turnId":"t1","userMessageId":"m1"}\n\n',
      'event: tool_start\ndata: {"toolCallId":"tc-1","toolName":"search_books","label":"Cerco..."}\n\n',
      'event: tool_end\ndata: {"toolCallId":"tc-1","toolName":"search_books","ok":true}\n\n',
      'event: turn_end\ndata: {"turnId":"t1","assistantMessageId":"m2","contextTokens":null,"aborted":false}\n\n',
    ].join("");

    const res = consumeSseChunk("", chunk);
    expect(res.rest).toBe("");
    expect(res.events).toEqual([
      { event: "turn_start", data: { turnId: "t1", userMessageId: "m1" } },
      {
        event: "tool_start",
        data: { toolCallId: "tc-1", toolName: "search_books", label: "Cerco..." },
      },
      {
        event: "tool_end",
        data: { toolCallId: "tc-1", toolName: "search_books", ok: true },
      },
      {
        event: "turn_end",
        data: {
          turnId: "t1",
          assistantMessageId: "m2",
          contextTokens: null,
          aborted: false,
        },
      },
    ]);
  });

  test("ignora eventi sconosciuti e JSON malformati senza interrompere i frame successivi", () => {
    const chunk = [
      'event: unknown_future_event\ndata: {"foo":1}\n\n',
      "event: text_delta\ndata: {not-valid-json\n\n",
      'event: text_delta\ndata: {"delta":"ok"}\n\n',
    ].join("");

    const res = consumeSseChunk("", chunk);
    expect(res.unknownEvents).toEqual(["unknown_future_event"]);
    expect(res.events).toEqual([{ event: "text_delta", data: { delta: "ok" } }]);
  });

  test("parsa steer_queued (queued e handled) ed error", () => {
    const chunk = [
      'event: steer_queued\ndata: {"turnId":"t1","userMessageId":"u2","status":"queued"}\n\n',
      'event: steer_queued\ndata: {"turnId":"t1","userMessageId":null,"status":"handled"}\n\n',
      'event: error\ndata: {"code":"AGENT_ERROR","message":"Modello non disponibile"}\n\n',
    ].join("");

    const res = consumeSseChunk("", chunk);
    expect(res.events).toEqual([
      {
        event: "steer_queued",
        data: { turnId: "t1", userMessageId: "u2", status: "queued" },
      },
      {
        event: "steer_queued",
        data: { turnId: "t1", userMessageId: null, status: "handled" },
      },
      {
        event: "error",
        data: { code: "AGENT_ERROR", message: "Modello non disponibile" },
      },
    ]);
  });

  test("parsa thinking_start, thinking_delta e thinking_end in SSE", () => {
    const chunk = [
      'event: thinking_start\ndata: {}\n\n',
      'event: thinking_delta\ndata: {"delta":"Analizzo "}\n\n',
      'event: thinking_delta\ndata: {"delta":"la richiesta"}\n\n',
      'event: thinking_end\ndata: {"content":"Analizzo la richiesta"}\n\n',
    ].join("");

    const res = consumeSseChunk("", chunk);
    expect(res.unknownEvents).toEqual([]);
    expect(res.events).toEqual([
      { event: "thinking_start", data: {} },
      { event: "thinking_delta", data: { delta: "Analizzo " } },
      { event: "thinking_delta", data: { delta: "la richiesta" } },
      { event: "thinking_end", data: { content: "Analizzo la richiesta" } },
    ]);
  });

  test("flushSseBuffer recupera l'ultimo frame senza doppio newline finale", () => {
    const trailing = 'event: steer_queued\ndata: {"turnId":"t9","userMessageId":null,"status":"handled"}';
    const flushed = flushSseBuffer(trailing);
    expect(flushed.events).toEqual([
      {
        event: "steer_queued",
        data: { turnId: "t9", userMessageId: null, status: "handled" },
      },
    ]);
  });
});

describe("reduceStreamParts", () => {
  test("accumula in ordine pensiero -> tool -> testo senza mutare lo stato precedente", () => {
    const initial: StreamPart[] = [];

    const s1 = reduceStreamParts(initial, { event: "thinking_start", data: {} });
    expect(initial).toEqual([]);
    expect(s1).toEqual([{ kind: "thinking", text: "", done: false }]);

    const s2 = reduceStreamParts(s1, {
      event: "thinking_delta",
      data: { delta: "Cerco il libro..." },
    });
    expect(hasActiveStreamPart(s2)).toBe(true);

    const s3 = reduceStreamParts(s2, {
      event: "thinking_end",
      data: { content: "Cerco il libro..." },
    });
    expect(s3).toEqual([
      { kind: "thinking", text: "Cerco il libro...", done: true },
    ]);
    expect(hasActiveStreamPart(s3)).toBe(false);

    const s4 = reduceStreamParts(s3, {
      event: "tool_start",
      data: { toolCallId: "tc-1", toolName: "search_books", label: "Cerco..." },
    });
    expect(hasActiveStreamPart(s4)).toBe(true);

    const s5 = reduceStreamParts(s4, {
      event: "tool_end",
      data: { toolCallId: "tc-1", toolName: "search_books", ok: true },
    });
    expect(hasActiveStreamPart(s5)).toBe(false);

    const s6 = reduceStreamParts(s5, {
      event: "text_delta",
      data: { delta: "Ecco " },
    });
    const s7 = reduceStreamParts(s6, {
      event: "text_delta",
      data: { delta: "Solaris." },
    });
    const s8 = reduceStreamParts(s7, {
      event: "turn_end",
      data: { turnId: "t1", assistantMessageId: "a1", contextTokens: 100 },
    });

    expect(s8).toEqual([
      { kind: "thinking", text: "Cerco il libro...", done: true },
      {
        kind: "tool",
        id: "tc-1",
        name: "search_books",
        label: "Cerco...",
        status: "done",
      },
      { kind: "text", text: "Ecco Solaris.", done: true },
    ]);

    const reset = reduceStreamParts(s8, {
      event: "turn_start",
      data: { turnId: "t2", userMessageId: "u2" },
    });
    expect(reset).toEqual([]);
  });

  test("due segmenti di testo interrotti da un tool restano separati e nell'ordine esatto", () => {
    let parts: StreamPart[] = [];
    const events: SseEvent[] = [
      { event: "text_delta", data: { delta: "Controllo subito." } },
      {
        event: "tool_start",
        data: { toolCallId: "tc-1", toolName: "get_library", label: "Apro la libreria..." },
      },
      {
        event: "tool_end",
        data: { toolCallId: "tc-1", toolName: "get_library", ok: false },
      },
      { event: "text_delta", data: { delta: "Non ho trovato " } },
      { event: "text_delta", data: { delta: "quel titolo." } },
      {
        event: "turn_end",
        data: { turnId: "t1", assistantMessageId: "a1", contextTokens: null },
      },
    ];

    for (const ev of events) {
      parts = reduceStreamParts(parts, ev);
    }

    expect(parts).toEqual([
      { kind: "text", text: "Controllo subito.", done: true },
      {
        kind: "tool",
        id: "tc-1",
        name: "get_library",
        label: "Apro la libreria...",
        status: "error",
      },
      { kind: "text", text: "Non ho trovato quel titolo.", done: true },
    ]);
  });

  test("thinking senza text viene preservato e finalizzato al turn_end", () => {
    let parts: StreamPart[] = [];
    const events: SseEvent[] = [
      { event: "thinking_start", data: {} },
      { event: "thinking_delta", data: { delta: "Nessuna azione necessaria." } },
      { event: "thinking_end", data: {} },
      {
        event: "turn_end",
        data: { turnId: "t1", assistantMessageId: "a1", contextTokens: null },
      },
    ];

    for (const ev of events) {
      parts = reduceStreamParts(parts, ev);
    }

    expect(parts).toEqual([
      { kind: "thinking", text: "Nessuna azione necessaria.", done: true },
    ]);
  });

  test("scarta blocchi thinking vuoti alla chiusura e gestisce abort su finalizeStreamParts", () => {
    let parts: StreamPart[] = [];
    parts = reduceStreamParts(parts, { event: "thinking_start", data: {} });
    parts = reduceStreamParts(parts, { event: "thinking_end", data: {} });
    expect(parts).toEqual([]);

    parts = reduceStreamParts(parts, {
      event: "tool_start",
      data: { toolCallId: "tc-x", toolName: "search_books", label: "Cerco..." },
    });
    parts = reduceStreamParts(parts, {
      event: "text_delta",
      data: { delta: "Parziale" },
    });
    const aborted = finalizeStreamParts(parts, true, "⚠︎ interrotto");
    expect(aborted).toEqual([
      {
        kind: "tool",
        id: "tc-x",
        name: "search_books",
        label: "Cerco...",
        status: "error",
      },
      { kind: "text", text: "Parziale\n\n⚠︎ interrotto", done: true },
    ]);
  });

  test("compaction: divisore con i token, nessun testo perso, e abort senza errore non lascia tracce", () => {
    let parts: StreamPart[] = [];
    const events: SseEvent[] = [
      { event: "text_delta", data: { delta: "Prima " } },
      { event: "compaction_start", data: { reason: "threshold" } },
      { event: "text_delta", data: { delta: "dopo" } },
      {
        event: "compaction_end",
        data: {
          reason: "threshold",
          tokensBefore: 120_000,
          tokensAfter: 8_000,
          aborted: false,
        },
      },
    ];
    for (const ev of events) {
      parts = reduceStreamParts(parts, ev);
    }

    // Il testo prima della compaction resta: il divisore non lo sostituisce.
    expect(parts.filter((p) => p.kind === "text").map((p) => p.text)).toEqual([
      "Prima ",
      "dopo",
    ]);
    const compaction = parts.find((p) => p.kind === "compaction");
    expect(compaction).toEqual({
      kind: "compaction",
      reason: "threshold",
      tokensBefore: 120_000,
      tokensAfter: 8_000,
      status: "done",
    });
    expect(hasActiveStreamPart(parts)).toBe(false);

    // Durante la compaction il divisore è attivo (la UI non deve mostrare "sto pensando").
    const running = reduceStreamParts([], {
      event: "compaction_start",
      data: { reason: "manual" },
    });
    expect(running).toEqual([
      {
        kind: "compaction",
        reason: "manual",
        tokensBefore: null,
        tokensAfter: null,
        status: "running",
      },
    ]);
    expect(hasActiveStreamPart(running)).toBe(true);

    // Annullata senza errore: non è successo niente, il divisore sparisce.
    const cancelled = reduceStreamParts(running, {
      event: "compaction_end",
      data: {
        reason: "manual",
        tokensBefore: 0,
        tokensAfter: null,
        aborted: true,
      },
    });
    expect(cancelled).toEqual([]);

    // Errore: il divisore resta, in stato "error", con i token di partenza.
    const failed = reduceStreamParts(running, {
      event: "compaction_end",
      data: {
        reason: "manual",
        tokensBefore: 50_000,
        tokensAfter: null,
        aborted: false,
        errorMessage: "summarization failed",
      },
    });
    expect(failed).toEqual([
      {
        kind: "compaction",
        reason: "manual",
        tokensBefore: 50_000,
        tokensAfter: null,
        status: "error",
      },
    ]);
  });
});

describe("formatContextTokens (nullable)", () => {
  test("gestisce null, undefined, zero, negativi e formattazione k", () => {
    expect(formatContextTokens(null)).toBeNull();
    expect(formatContextTokens(undefined)).toBeNull();
    expect(formatContextTokens(0)).toBeNull();
    expect(formatContextTokens(-5)).toBeNull();
    expect(formatContextTokens(Number.NaN)).toBeNull();
    expect(formatContextTokens(120)).toBe("120 ctx");
    expect(formatContextTokens(999)).toBe("999 ctx");
    expect(formatContextTokens(1000)).toBe("1.0k ctx");
    expect(formatContextTokens(4230)).toBe("4.2k ctx");
  });
});

describe("classifyChatHttpError (401 e CHAT_BUSY)", () => {
  test("classifica 401 UNAUTHENTICATED e 409 CHAT_BUSY", () => {
    expect(classifyChatHttpError(401, { code: "UNAUTHENTICATED", message: "Auth richiesta" })).toEqual({
      kind: "unauthorized",
      code: "UNAUTHENTICATED",
      message: "Auth richiesta",
    });

    expect(classifyChatHttpError(409, { code: "CHAT_BUSY", message: "Turno attivo" })).toEqual({
      kind: "chat_busy",
      code: "CHAT_BUSY",
      message: "Turno attivo",
    });

    expect(classifyChatHttpError(413, null).kind).toBe("validation");
    expect(classifyChatHttpError(429, null).kind).toBe("rate_limited");
  });
});
