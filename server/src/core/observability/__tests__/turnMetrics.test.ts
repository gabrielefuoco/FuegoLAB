import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { AppEnv } from "../../auth/types";
import { createChatRoutes } from "../../chat/routes";
import { errorHandler } from "../../http/errors";
import {
  FakeAgentSession,
  createFakeAssistantMessage,
  fakeAgentSettledEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../../pi/fakeSession";
import { PiSessionHost, type SessionFactory } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { parseSseText } from "../../testing/pi";
import {
  TurnMeasure,
  type TurnLineWriter,
  type TurnMetricLine,
  formatTurnLine,
  turnMetricStatus,
} from "../turnMetrics";
import {
  formatTurnReport,
  parseTurnLines,
  summarizeTurns,
} from "../turnReport";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

/** Un `message_end` dell'assistente con usage non nullo (i fake usano ZERO_USAGE). */
function messageEndWithUsage(
  text: string,
  usage: { input: number; cacheRead: number; cacheWrite: number; output?: number },
): AgentSessionEvent {
  const message = createFakeAssistantMessage(text, "stop");
  const output = usage.output ?? 10;
  return {
    type: "message_end",
    message: {
      ...message,
      usage: {
        input: usage.input,
        output,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite,
        totalTokens: usage.input + output + usage.cacheRead + usage.cacheWrite,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
        },
      },
    },
  };
}

function collectLines(): { lines: TurnMetricLine[]; write: TurnLineWriter } {
  const lines: TurnMetricLine[] = [];
  return {
    lines,
    write: (text) => {
      const parsed = parseTurnLines(text);
      lines.push(...parsed.lines);
    },
  };
}

describe("core/observability — riga [turn] (ticket 156)", () => {
  test("esito: un aborted o un PROCESS_RESTART è `interrupted`, non `failed`", () => {
    expect(turnMetricStatus("completed", null)).toBe("completed");
    expect(turnMetricStatus("aborted", "USER_ABORT")).toBe("interrupted");
    expect(turnMetricStatus("aborted", "TURN_TIMEOUT")).toBe("interrupted");
    // Un riavvio del server non è un errore del modello.
    expect(turnMetricStatus("failed", "PROCESS_RESTART")).toBe("interrupted");
    expect(turnMetricStatus("failed", "PROVIDER_ERROR")).toBe("failed");
    expect(turnMetricStatus("failed", "PROVIDER_BUSY")).toBe("failed");
  });

  test("la misura somma tool sovrapposti una volta sola e distingue sconosciuto da zero", () => {
    let clock = 1_000;
    const measure = new TurnMeasure(
      { turnId: "t1", appId: "books", agentId: "librarian", provider: "pi" },
      { now: () => clock },
    );

    measure.onTurnStarted(); // t=1000
    clock = 1_100;
    measure.onToolStarted("a");
    clock = 1_200;
    measure.onToolStarted("b"); // sovrapposto ad `a`
    clock = 1_400;
    measure.onToolEnded("a");
    clock = 1_500;
    measure.onToolEnded("b");
    measure.onCommand();
    measure.onModelRequest({ cached: 100, uncached: 20, created: 5 });
    clock = 1_600;
    measure.onModelRequest({ cached: 50, uncached: 10, created: 0 });
    clock = 2_000;
    measure.onTurnSettled();

    const snapshot = measure.snapshot();
    // 1100 → 1500 = 400ms di unione, non 400+300.
    expect(snapshot.toolMs).toBe(400);
    expect(snapshot.turnMs).toBe(1_000);
    expect(snapshot.commands).toBe(1);
    expect(snapshot.requests).toBe(2);
    expect(snapshot.tokens).toEqual({
      cached: 150,
      uncached: 30,
      created: 5,
    });
  });

  test("un turno senza risposte del modello ha token `null`, non zero", () => {
    const measure = new TurnMeasure({
      turnId: "t2",
      appId: "books",
      agentId: "librarian",
      provider: "pi",
    });
    const snapshot = measure.snapshot();
    expect(snapshot.tokens).toEqual({
      cached: null,
      uncached: null,
      created: null,
    });
    expect(snapshot.turnMs).toBeNull();
  });

  test("la riga ha esattamente i campi del ticket, nessun contenuto", () => {
    const sink: string[] = [];
    const measure = new TurnMeasure(
      { turnId: "t3", appId: "books", agentId: "librarian", provider: "pi" },
      { now: () => 1_700_000_000_000 },
    );
    measure.onModelRequest({ cached: 7, uncached: 3, created: 1 });

    const line = measure.finish(
      { status: "aborted", errorCode: "TURN_TIMEOUT", elapsedMs: 1_234.6 },
      (text) => sink.push(text),
    );

    expect(sink).toHaveLength(1);
    expect(sink[0]).toBe(formatTurnLine(line));
    expect(sink[0]!.startsWith("[turn] {")).toBe(true);
    expect(Object.keys(line).sort()).toEqual([
      "agentId",
      "appId",
      "commands",
      "elapsedMs",
      "errorCode",
      "provider",
      "requests",
      "status",
      "tokens",
      "toolMs",
      "ts",
      "turnId",
      "turnMs",
    ]);
    expect(line.status).toBe("interrupted");
    expect(line.elapsedMs).toBe(1_235);
    // Una seconda chiusura non scrive un secondo turno: è un log, non un contatore.
    measure.finish({ status: "completed", errorCode: null, elapsedMs: 9 }, (t) =>
      sink.push(t),
    );
    expect(sink).toHaveLength(1);
  });

  test("report: `interrupted` non è contato come `failed`", () => {
    const lines: TurnMetricLine[] = [
      turnLine({ turnId: "a", status: "completed", errorCode: null, elapsedMs: 1_000 }),
      turnLine({
        turnId: "b",
        status: "interrupted",
        errorCode: "USER_ABORT",
        elapsedMs: 3_000,
      }),
      turnLine({
        turnId: "c",
        status: "interrupted",
        errorCode: "TURN_TIMEOUT",
        elapsedMs: 90_000,
      }),
      turnLine({
        turnId: "d",
        status: "failed",
        errorCode: "PROVIDER_ERROR",
        elapsedMs: 500,
      }),
    ];

    const report = summarizeTurns(lines);
    const outcomes = Object.fromEntries(
      report.byOutcome.map((entry) => [entry.status, entry.stats]),
    );

    expect(report.turns).toBe(4);
    expect(report.byOutcome.map((entry) => entry.status)).toEqual([
      "completed",
      "interrupted",
      "failed",
    ]);
    expect(outcomes.completed!.turns).toBe(1);
    expect(outcomes.interrupted!.turns).toBe(2);
    expect(outcomes.failed!.turns).toBe(1);
    // La mediana delle durate degli interrotti: 3s e 90s → 46.5s. Se `interrupted`
    // finisse dentro `failed`, la mediana dei falliti sporcherebbe il segnale.
    expect(outcomes.interrupted!.medianElapsedMs).toBe(46_500);
    expect(outcomes.failed!.medianElapsedMs).toBe(500);

    const agent = report.byAgent[0]!;
    expect(agent.agentId).toBe("librarian");
    expect(agent.stats.turns).toBe(4);
    expect(agent.stats.interrupted).toBe(2);
    expect(agent.stats.failed).toBe(1);

    const text = formatTurnReport(report);
    expect(text).toContain("Per agente");
    expect(text).toContain("Per esito");
    expect(text).toContain("interrupted");
  });

  test("il report ignora le righe non `[turn]` e conta quelle troncate", () => {
    const parsed = parseTurnLines(
      [
        '{"ts":"2026-01-01T00:00:00.000Z","method":"POST","path":"/api/x"}',
        `[turn] ${JSON.stringify(turnLine({ turnId: "x" }))}`,
        "[turn] {troncato",
      ].join("\n"),
    );
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.skipped).toBe(1);
  });
});

function turnLine(overrides: Partial<TurnMetricLine>): TurnMetricLine {
  return {
    ts: "2026-01-01T00:00:00.000Z",
    turnId: "turn",
    appId: "books",
    agentId: "librarian",
    provider: "pi",
    status: "completed",
    errorCode: null,
    elapsedMs: 1_000,
    turnMs: 900,
    toolMs: 100,
    commands: 0,
    requests: 1,
    tokens: { cached: 10, uncached: 5, created: 0 },
    ...overrides,
  };
}

// ============================================================================
// Wiring reale: un turno HTTP che passa dall'adapter e finisce in una riga `[turn]`.
// ============================================================================

const FAKE_APP: BackendAppDefinition = {
  id: "books",
  agents: {
    librarian: {
      id: "librarian",
      name: "Libraio",
      systemPrompt: "Sei un libraio.",
      toolLabels: { search_books: "Cerco libri..." },
      createTools: () => [
        {
          name: "search_books",
          label: "Cerca libri",
          description: "Cerca libri",
          parameters: Type.Object({ query: Type.String() }),
          execute: async () => ({
            content: [{ type: "text", text: "ok" }],
            details: {},
          }),
        },
      ],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

interface TurnHarness {
  tempDb: TempTestDb;
  app: Hono<AppEnv>;
  sessionHost: PiSessionHost;
  cleanup: () => void;
}

function createTurnHarness(options?: {
  sessionFactory?: SessionFactory;
  turnTimeoutMs?: number;
}): TurnHarness {
  const tempDb = createTempTestDb();
  tempDb.seedUsers([
    { id: "user-1", name: "Alice", email: "alice@example.com" },
  ]);

  const sessionHost = new PiSessionHost({
    dataDir: tempDb.dataDir,
    turnTimeoutMs: options?.turnTimeoutMs ?? 5_000,
    sessionFactory:
      options?.sessionFactory ??
      (async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames })),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeSessionUser("user-1"));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db: tempDb.db,
      sessionHost,
      getApp: (id) => (id === FAKE_APP.id ? FAKE_APP : undefined),
      dataDir: tempDb.dataDir,
      heartbeatIntervalMs: 15_000,
    }),
  );

  return {
    tempDb,
    app,
    sessionHost,
    cleanup: () => {
      sessionHost.disposeAll();
      tempDb.cleanup();
    },
  };
}

async function runTurn(
  h: TurnHarness,
  content = "Consigliami un libro",
): Promise<void> {
  const chatRes = await h.app.request("/api/apps/books/chats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agentId: "librarian" }),
  });
  expect(chatRes.status).toBe(201);
  const chatId = ((await chatRes.json()) as { id: string }).id;

  const res = await h.app.request(`/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  expect(res.status).toBe(200);
  const events = parseSseText(await res.text());
  expect(events.some((event) => event.event === "turn_end")).toBe(true);
}

describe("core/observability — la riga [turn] esce da un turno vero", () => {
  test("turno completato: durata, token per tipo, comandi e richieste", async () => {
    const h = createTurnHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [
            fakeToolExecutionStartEvent("tc-1", "bash"),
            fakeToolExecutionEndEvent("tc-1", "bash"),
            fakeToolExecutionStartEvent("tc-2", "search_books"),
            fakeToolExecutionEndEvent("tc-2", "search_books"),
            fakeTextDeltaEvent("Ecco il libro."),
            messageEndWithUsage("Ecco il libro.", {
              input: 1_200,
              cacheRead: 8_000,
              cacheWrite: 300,
            }),
            fakeAgentSettledEvent(false),
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const logged: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    });
    try {
      await runTurn(h);
    } finally {
      spy.mockRestore();
    }

    const turnLines = logged
      .filter((text) => text.includes("[turn]"))
      .flatMap((text) => parseTurnLines(text).lines);
    expect(turnLines).toHaveLength(1);

    const line = turnLines[0]!;
    expect(line).toMatchObject({
      appId: "books",
      agentId: "librarian",
      provider: "pi",
      status: "completed",
      errorCode: null,
      commands: 1,
      requests: 1,
      tokens: { cached: 8_000, uncached: 1_200, created: 300 },
    });
    expect(line.turnId).toBeString();
    expect(line.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(line.turnMs).not.toBeNull();
    expect(line.toolMs).toBeGreaterThanOrEqual(0);
    // Nessun contenuto di messaggio e nessun percorso: è un log, non un archivio.
    expect(JSON.stringify(line)).not.toContain("Ecco il libro");
    expect(JSON.stringify(line)).not.toContain("/");
  });

  test("turno interrotto dall'utente: la riga dice `interrupted` con il suo errorCode", async () => {
    const h = createTurnHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Prima parte")],
          hangUntilAbort: true,
        }),
    });
    cleanups.push(h.cleanup);

    const logged: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    });

    try {
      const chatRes = await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      });
      const chatId = ((await chatRes.json()) as { id: string }).id;
      const pending = h.app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "Rispondi" }),
      });
      for (let i = 0; i < 100 && !h.sessionHost.isBusy("user-1", chatId); i += 1) {
        await Bun.sleep(5);
      }
      await h.app.request(`/api/chats/${chatId}/abort`, { method: "POST" });
      // Consumare il corpo: lo stream SSE è il turno, e il `finally` della rotta gira
      // mentre il corpo viene letto.
      const events = parseSseText(await (await pending).text());
      expect(events.some((event) => event.event === "turn_end")).toBe(true);
    } finally {
      spy.mockRestore();
    }

    const lines = logged
      .filter((text) => text.includes("[turn]"))
      .flatMap((text) => parseTurnLines(text).lines);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.status).toBe("interrupted");
    expect(lines[0]!.errorCode).toBe("USER_ABORT");
    // Un turno interrotto senza risposta del modello non ha token: `null`, non zero.
    expect(lines[0]!.tokens).toEqual({
      cached: null,
      uncached: null,
      created: null,
    });
  });
});
