import { describe, expect, test } from "bun:test";
import type { SseEvent } from "@personal-os/shared/sse";
import {
  classifyChatHttpError,
  formatContextTokens,
  reduceActiveTools,
  type ActiveToolPill,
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

describe("reduceActiveTools", () => {
  test("gestisce tool_start, tool_end ok/error e reset su turn_start senza mutare", () => {
    const initial: ActiveToolPill[] = [];

    const s1 = reduceActiveTools(initial, {
      event: "tool_start",
      data: { toolCallId: "tc-1", toolName: "search_books", label: "Cerco..." },
    });
    expect(initial).toEqual([]);
    expect(s1).toEqual([
      {
        toolCallId: "tc-1",
        toolName: "search_books",
        label: "Cerco...",
        status: "running",
      },
    ]);

    const s2 = reduceActiveTools(s1, {
      event: "tool_start",
      data: { toolCallId: "tc-2", toolName: "get_library", label: "Libreria..." },
    });
    expect(s2).toHaveLength(2);

    const s3 = reduceActiveTools(s2, {
      event: "tool_end",
      data: {
        toolCallId: "tc-1",
        toolName: "search_books",
        ok: true,
        summary: "3 risultati",
      },
    });
    expect(s3[0]).toEqual({
      toolCallId: "tc-1",
      toolName: "search_books",
      label: "Cerco...",
      status: "done",
      summary: "3 risultati",
    });
    expect(s3[1]?.status).toBe("running");

    const s4 = reduceActiveTools(s3, {
      event: "tool_end",
      data: { toolCallId: "tc-2", toolName: "get_library", ok: false },
    });
    expect(s4[1]?.status).toBe("error");

    const unchanged: SseEvent = { event: "text_delta", data: { delta: "abc" } };
    expect(reduceActiveTools(s4, unchanged)).toBe(s4);

    const reset = reduceActiveTools(s4, {
      event: "turn_start",
      data: { turnId: "t2", userMessageId: "u1" },
    });
    expect(reset).toEqual([]);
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
