import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import { Type } from "typebox";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import * as schema from "../../db/schema";
import { chatMessages, user as userTable } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeTextDeltaEvent,
  fakeThinkingDeltaEvent,
  fakeThinkingEndEvent,
  fakeThinkingStartEvent,
} from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { fakeWorkspaceFs } from "../../testing/fakeWorkspaceFs";
import { workspaceUsage } from "../../workspace/usage";
import { createChatRoutes } from "../routes";
import { BoundedSseWriter, type SseWriterStats } from "../sseWriter";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const SLOW_MARK = "core/chat backpressure";

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

function parseSseText(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith(":")) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const joined = dataLines.join("\n");
      let parsed: unknown = joined;
      try {
        parsed = JSON.parse(joined);
      } catch {
        // resta stringa
      }
      events.push({ event: eventName, data: parsed });
    }
  }
  return events;
}

function countPings(raw: string): number {
  return raw.split("\n").filter((line) => line.trim() === ": ping").length;
}

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: "Test User",
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

interface HarnessOptions {
  sessionFactory: ConstructorParameters<typeof PiSessionHost>[0] extends infer O
    ? O extends { sessionFactory?: infer F }
      ? F
      : never
    : never;
  heartbeatIntervalMs?: number;
  sseQueueSize?: number;
  sseThinkingDropThreshold?: number;
  maxConcurrentTurns?: number;
  onSseStats?: (stats: SseWriterStats) => void;
}

function createHarness(options: HarnessOptions) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-backpressure-"));
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(userTable)
    .values({
      id: "user-1",
      name: "Alice",
      email: "user-1@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const fakeApp: BackendAppDefinition = {
    id: "books",
    agents: {
      librarian: {
        id: "librarian",
        name: "Libraio",
        systemPrompt: "Sei un libraio.",
        createTools: () => [],
      },
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };

  const sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 5_000,
    ...(options.maxConcurrentTurns !== undefined
      ? { maxConcurrentTurns: options.maxConcurrentTurns }
      : {}),
    sessionFactory: options.sessionFactory,
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeUser("user-1"));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db,
      sessionHost,
      getApp: (id) => (id === "books" ? fakeApp : undefined),
      dataDir,
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 15_000,
      ...(options.sseQueueSize !== undefined
        ? { sseQueueSize: options.sseQueueSize }
        : {}),
      ...(options.sseThinkingDropThreshold !== undefined
        ? { sseThinkingDropThreshold: options.sseThinkingDropThreshold }
        : {}),
      ...(options.onSseStats ? { onSseStats: options.onSseStats } : {}),
    }),
  );

  const createChat = async (): Promise<string> => {
    const res = await app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    return ((await res.json()) as { id: string }).id;
  };

  return {
    app,
    db,
    sessionHost,
    createChat,
    cleanup: () => {
      sessionHost.disposeAll();
      sqlite.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe(`${SLOW_MARK} — BoundedSseWriter`, () => {
  test("client lento (1 frame/s): testo identico, thinking droppati, eventi critici intatti e in ordine", async () => {
    const received: ParsedSseEvent[] = [];
    let chunkDelayMs = 1_000; // 1 frame al secondo: il client lento del ticket
    let releaseFirstWrite!: () => void;
    let firstWrite = true;

    const writer = new BoundedSseWriter(
      {
        writeSSE: async ({ event, data }) => {
          if (firstWrite) {
            firstWrite = false;
            // Il primo frame resta appeso finché il test non "sblocca" il client.
            await new Promise<void>((r) => {
              releaseFirstWrite = r;
            });
          } else {
            await Bun.sleep(chunkDelayMs);
          }
          received.push({ event, data: JSON.parse(data) });
        },
        writeRaw: async () => {
          await Bun.sleep(chunkDelayMs);
        },
        isClosed: () => false,
      },
      { maxQueueSize: 10, thinkingDropThreshold: 4 },
    );

    writer.enqueue({ event: "turn_start", data: { turnId: "t1", userMessageId: "u1" } });

    // Mentre il primo frame è bloccato arrivano raffiche di pensiero e di testo.
    for (let i = 0; i < 40; i += 1) {
      writer.enqueue({ event: "thinking_start", data: {} });
      writer.enqueue({ event: "thinking_delta", data: { delta: `p${i} ` } });
    }
    for (let i = 0; i < 100; i += 1) {
      writer.enqueue({ event: "text_delta", data: { delta: `w${i} ` } });
    }
    writer.enqueue({
      event: "hitl_proposed",
      data: {
        action: {
          id: "act-1",
          appId: "books",
          chatId: "c1",
          turnId: "t1",
          actionType: "book.upsert",
          status: "pending",
          payload: {},
          createdAt: new Date().toISOString(),
          resolvedAt: null,
        },
      },
    });
    writer.enqueue({
      event: "turn_end",
      data: {
        turnId: "t1",
        assistantMessageId: "a1",
        contextTokens: 500,
        aborted: false,
      },
    });

    // La coda non è mai cresciuta oltre il tetto, anche con il client fermo.
    expect(writer.stats.maxObservedQueueDepth).toBeLessThanOrEqual(10);

    releaseFirstWrite();
    chunkDelayMs = 0;
    await writer.drain();

    // 1. Il testo è identico: il coalescing non perde un carattere.
    const fullText = received
      .filter((e) => e.event === "text_delta")
      .map((e) => (e.data as { delta: string }).delta)
      .join("");
    expect(fullText).toBe(
      Array.from({ length: 100 }, (_, i) => `w${i} `).join(""),
    );
    expect(writer.stats.coalescedTextDeltas).toBeGreaterThan(90);
    expect(received.filter((e) => e.event === "text_delta").length).toBeLessThanOrEqual(2);

    // 2. Sotto pressione il pensiero si perde, la risposta no.
    expect(writer.stats.droppedThinkingDeltas).toBeGreaterThan(0);

    // 3. Eventi critici: tutti presenti, nell'ordine dovuto, `turn_end` per ultimo.
    const critical = received
      .map((e) => e.event)
      .filter((name) => name !== "text_delta" && name !== "thinking_start" && name !== "thinking_delta" && name !== "thinking_end");
    expect(critical).toEqual(["turn_start", "hitl_proposed", "turn_end"]);
    expect(received[received.length - 1]!.event).toBe("turn_end");
    expect(writer.stats.maxObservedQueueDepth).toBeLessThanOrEqual(10);
  });

  test("i thinking_end scartati non impediscono la chiusura: nessun evento critico perso oltre il tetto", async () => {
    const received: string[] = [];
    let gate!: () => void;
    const blocked = new Promise<void>((r) => {
      gate = r;
    });
    let first = true;
    const writer = new BoundedSseWriter(
      {
        writeSSE: async ({ event }) => {
          if (first) {
            first = false;
            await blocked;
          }
          received.push(event);
        },
        writeRaw: async () => {},
        isClosed: () => false,
      },
      { maxQueueSize: 4 },
    );

    writer.enqueue({ event: "turn_start", data: { turnId: "t2", userMessageId: "u2" } });
    // 30 eventi non critici ma non coalescibili: si droppano i thinking, mai `error`.
    for (let i = 0; i < 30; i += 1) {
      writer.enqueue({ event: "thinking_start", data: {} });
      writer.enqueue({ event: "thinking_end", data: { content: `c${i}` } });
    }
    writer.enqueue({ event: "error", data: { code: "AGENT_ERROR", message: "boom" } });

    gate();
    await writer.drain();

    expect(received).toContain("error");
    expect(received[0]).toBe("turn_start");
    expect(received[received.length - 1]).toBe("error");
    expect(writer.stats.maxObservedQueueDepth).toBeLessThanOrEqual(4);
  });

  test("compaction_start/compaction_end sono critici: sopravvivono a una coda piena di thinking", async () => {
    const received: string[] = [];
    let gate!: () => void;
    const blocked = new Promise<void>((r) => {
      gate = r;
    });
    let first = true;
    const writer = new BoundedSseWriter(
      {
        writeSSE: async ({ event }) => {
          if (first) {
            first = false;
            await blocked;
          }
          received.push(event);
        },
        writeRaw: async () => {},
        isClosed: () => false,
      },
      { maxQueueSize: 4 },
    );

    writer.enqueue({ event: "turn_start", data: { turnId: "t3", userMessageId: "u3" } });
    // Coda saturata con eventi droppabili: il pump è fermo sul primo frame.
    for (let i = 0; i < 20; i += 1) {
      writer.enqueue({ event: "thinking_start", data: {} });
      writer.enqueue({ event: "thinking_delta", data: { delta: `p${i}` } });
    }
    writer.enqueue({ event: "compaction_start", data: { reason: "threshold" } });
    writer.enqueue({
      event: "compaction_end",
      data: {
        reason: "threshold",
        tokensBefore: 120_000,
        tokensAfter: 8_000,
        aborted: false,
      },
    });
    writer.enqueue({ event: "turn_end", data: { turnId: "t3", assistantMessageId: "a3", contextTokens: 8_000 } });

    gate();
    await writer.drain();

    const critical = received.filter(
      (name) =>
        name !== "text_delta" &&
        name !== "thinking_start" &&
        name !== "thinking_delta" &&
        name !== "thinking_end",
    );
    expect(critical).toEqual([
      "turn_start",
      "compaction_start",
      "compaction_end",
      "turn_end",
    ]);
    expect(writer.stats.droppedThinkingDeltas).toBeGreaterThan(0);
  });

  test("markClosed() svuota la coda e sblocca drain()", async () => {
    const writer = new BoundedSseWriter(
      {
        writeSSE: async () => {
          await Bun.sleep(5);
        },
        writeRaw: async () => {},
        isClosed: () => false,
      },
      { maxQueueSize: 8 },
    );
    for (let i = 0; i < 20; i += 1) {
      writer.enqueue({ event: "text_delta", data: { delta: `t${i} ` } });
    }
    writer.markClosed();
    await writer.drain();
    expect(writer.stats.written).toBeLessThanOrEqual(1);
  });
});

describe(`${SLOW_MARK} — rotte SSE`, () => {
  test("turno lungo senza eventi: l'heartbeat continua a uscire", async () => {
    const h = createHarness({
      heartbeatIntervalMs: 20,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                await Bun.sleep(140);
                emit(fakeTextDeltaEvent("Fatto."));
                emit(fakeAgentSettledEvent(false));
              },
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chatId = await h.createChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Racconta" }),
    });
    const raw = await res.text();
    const events = parseSseText(raw);
    expect(events.map((e) => e.event)).toEqual(["turn_start", "text_delta", "turn_end"]);
    expect(countPings(raw)).toBeGreaterThanOrEqual(2);
  });

  test("client lento: la coda resta limitata e il testo finale è completo", async () => {
    let stats: SseWriterStats | null = null;
    const deltas = Array.from({ length: 200 }, (_, i) => `w${i} `);
    const h = createHarness({
      sseQueueSize: 8,
      sseThinkingDropThreshold: 4,
      onSseStats: (s) => {
        stats = s;
      },
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                for (const delta of deltas) {
                  emit(fakeThinkingStartEvent());
                  emit(fakeThinkingDeltaEvent(`pensiero ${delta}`));
                  emit(fakeThinkingEndEvent());
                  emit(fakeTextDeltaEvent(delta));
                }
                emit(fakeAgentSettledEvent(false));
              },
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chatId = await h.createChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Scrivi tanto" }),
    });

    // Consuma lo stream con calma, come un client su rete lenta.
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let raw = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      await Bun.sleep(2);
    }
    raw += decoder.decode();

    const events = parseSseText(raw);
    expect(events[0]!.event).toBe("turn_start");
    expect(events[events.length - 1]!.event).toBe("turn_end");
    const text = events
      .filter((e) => e.event === "text_delta")
      .map((e) => (e.data as { delta: string }).delta)
      .join("");
    expect(text).toBe(deltas.join(""));
    expect(stats).not.toBeNull();
    expect(stats!.maxObservedQueueDepth).toBeLessThanOrEqual(8);
  });

  test("una scansione da 20 000 file non congela un POST /messages concorrente", async () => {
    const h = createHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Ecco."), fakeAgentSettledEvent(false)],
        }),
    });
    cleanups.push(h.cleanup);

    const gaps: number[] = [];
    let last = performance.now();
    const ticker = setInterval(() => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }, 5);

    // 20 000 file, 5 ms di latenza per `readdir`: la camminata dura ~400 ms.
    const scan = workspaceUsage("/synthetic", {
      maxEntries: 21_000,
      fs: fakeWorkspaceFs(20_000, { latencyMs: 5 }),
    });

    const chatId = await h.createChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Rispondi mentre scansiono" }),
    });
    const events = parseSseText(await res.text());
    expect(events.map((e) => e.event)).toEqual(["turn_start", "text_delta", "turn_end"]);

    const usage = await scan;
    clearInterval(ticker);
    expect(usage.files).toBe(20_000);
    // Il POST è arrivato in fondo e l'event loop non è mai rimasto fermo quanto la
    // scansione: una camminata sincrona bloccherebbe tutto per l'intera durata.
    expect(Math.max(...gaps, 0)).toBeLessThan(100);
  });

  test("quinto turno simultaneo: fallisce con PROVIDER_BUSY, il messaggio utente resta in cronologia", async () => {
    const h = createHarness({
      maxConcurrentTurns: 4,
      heartbeatIntervalMs: 100,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          hangUntilAbort: true,
        }),
    });
    cleanups.push(h.cleanup);

    const chatIds = await Promise.all(
      Array.from({ length: 5 }, () => h.createChat()),
    );

    // Quattro turni occupano tutti gli slot e restano appesi.
    const hanging = chatIds.slice(0, 4).map(async (chatId) => {
      const res = await h.app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: `turno ${chatId}` }),
      });
      return res.text();
    });

    // Aspetta che i quattro slot siano davvero presi.
    for (let i = 0; i < 100 && h.sessionHost.getActiveTurnCount() < 4; i += 1) {
      await Bun.sleep(5);
    }
    expect(h.sessionHost.getActiveTurnCount()).toBe(4);
    expect(h.sessionHost.maxConcurrentTurns).toBe(4);

    const fifthChat = chatIds[4]!;
    const res = await h.app.request(`/api/chats/${fifthChat}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "quinto turno" }),
    });
    // Nessun 503: la risposta è uno stream con l'errore dentro, da mostrare in chat.
    expect(res.status).toBe(200);
    const events = parseSseText(await res.text());
    expect(events.map((e) => e.event)).toEqual(["error", "turn_end"]);

    const error = events[0]!.data as { code: string; message: string };
    expect(error.code).toBe("PROVIDER_BUSY");
    expect(error.message).toContain("Server occupato");
    expect((events[1]!.data as { aborted: boolean }).aborted).toBe(true);

    // Il messaggio utente è persistito: la cronologia non perde la richiesta.
    const rows = h.db
      .select()
      .from(chatMessages)
      .all()
      .filter((row) => row.chatId === fifthChat);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.role).toBe("user");
    expect(rows[0]!.content).toBe("quinto turno");

    // Il turno rifiutato non ha consumato uno slot.
    expect(h.sessionHost.getActiveTurnCount()).toBe(4);

    h.sessionHost.disposeAll();
    await Promise.all(hanging);
  });
});
