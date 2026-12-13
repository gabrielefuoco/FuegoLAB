import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import { createChatRoutes } from "../../chat/routes";
import { createAuth, createRequireAuth } from "../../auth/createAuth";
import { chatTurns } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../../pi/fakeSession";
import { PiSessionHost, type SessionFactory } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import {
  createTempTestDb,
  fullTestSchema,
  type TempTestDb,
} from "../../testing/db";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { parseSseText } from "../../testing/pi";
import type { AppEnv } from "../../auth/types";
import { MetricsRegistry, RollingSamples } from "../metrics";
import { createMetricsRoutes } from "../routes";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe("core/observability — MetricsRegistry", () => {
  test("turni: started/completed/timedOut, latenza p50/p95/max e token per turno", () => {
    const metrics = new MetricsRegistry({ startedAtMs: 0, sampleCapacity: 500 });

    metrics.onTurnStart();
    metrics.onTurnEnd({
      status: "completed",
      durationMs: 1_000,
      contextTokens: 100,
    });
    metrics.onTurnEnd({
      status: "aborted",
      timedOut: true,
      durationMs: 90_000,
      contextTokens: 300,
    });
    metrics.onTurnEnd({ status: "failed", durationMs: 500 });
    metrics.onTurnStart();
    metrics.onTurnEnd({
      status: "completed",
      durationMs: 2_500,
      contextTokens: 500,
    });

    const snap = metrics.snapshot({ activeTurns: 1, maxTurns: 4 }, 60_000);

    expect(snap.turns.started).toBe(2);
    expect(snap.turns.completed).toBe(2);
    expect(snap.turns.aborted).toBe(1);
    expect(snap.turns.failed).toBe(1);
    expect(snap.turns.timedOut).toBe(1);
    // 2 turni iniziati in 5 minuti → 0.4 al minuto.
    expect(snap.turns.perMinuteLast5m).toBe(0.4);
    expect(snap.turns.latency.count).toBe(4);
    expect(snap.turns.latency.maxMs).toBe(90_000);
    // Il turno fallito non porta token: 100 + 300 + 500.
    expect(snap.turns.tokensPerTurn).toEqual({
      count: 3,
      avg: 300,
      p95: 500,
      total: 900,
    });
    expect(snap.uptimeSec).toBe(60);
    expect(snap.pool).toEqual({
      activeTurns: 1,
      maxTurns: 4,
      rssMb: snap.pool.rssMb,
    });
    expect(snap.pool.rssMb).toBeGreaterThan(0);
  });

  test("tool: calls/errors/byTool e errorRate; codice sconosciuto mai negativo", () => {
    const metrics = new MetricsRegistry();

    metrics.onToolEnd("read", true);
    metrics.onToolEnd("read", false);
    metrics.onToolEnd("bash", false);

    const snap = metrics.snapshot();
    expect(snap.tools.callsTotal).toBe(3);
    expect(snap.tools.errorsTotal).toBe(2);
    expect(snap.tools.errorRate).toBe(0.6667);
    expect(snap.tools.byTool).toEqual({
      read: { calls: 2, errors: 1 },
      bash: { calls: 1, errors: 1 },
    });
  });

  test("SSE: stream attivi, profondità coda, coalescing, drop ed errorCodes", () => {
    const metrics = new MetricsRegistry();

    metrics.onStreamOpen();
    metrics.onStreamOpen();
    expect(metrics.snapshot().sse.activeStreams).toBe(2);

    metrics.onStreamClose({
      maxObservedQueueDepth: 12,
      coalescedTextDeltas: 7,
      droppedThinkingDeltas: 3,
    });
    metrics.onStreamClose({
      maxObservedQueueDepth: 5,
      coalescedTextDeltas: 1,
      droppedThinkingDeltas: 0,
    });
    // Chiusura senza apertura: mai sotto zero (doppio `markClosed` non esiste, ma un
    // ordine sbagliato non deve avvelenare la metrica).
    metrics.onStreamClose({
      maxObservedQueueDepth: 0,
      coalescedTextDeltas: 0,
      droppedThinkingDeltas: 0,
    });
    metrics.onSseError("TURN_TIMEOUT");
    metrics.onSseError("TURN_TIMEOUT");
    metrics.onSseError("AGENT_ERROR");

    const snap = metrics.snapshot();
    expect(snap.sse).toEqual({
      activeStreams: 0,
      maxObservedQueueDepth: 12,
      coalescedTextDeltas: 8,
      droppedThinkingDeltas: 3,
      errorCodes: { TURN_TIMEOUT: 2, AGENT_ERROR: 1 },
    });
  });

  test("campioni circolari: buffer limitato, totali completi, snapshot serializzabile", () => {
    const samples = new RollingSamples(3);
    for (const value of [100, 200, 300, 400]) samples.record(value);

    // Nel ring restano gli ultimi 3 campioni, `count` resta il totale.
    expect(samples.stats()).toEqual({
      count: 4,
      p50Ms: 300,
      p95Ms: 400,
      maxMs: 400,
    });

    // Campioni non finiti o negativi ignorati: non devono avvelenare i percentili.
    samples.record(Number.NaN);
    samples.record(-5);
    expect(samples.stats().count).toBe(4);

    const metrics = new MetricsRegistry();
    metrics.onTurnStart();
    metrics.onTurnEnd({
      status: "completed",
      durationMs: 42,
      contextTokens: 1_234,
    });
    const snap = metrics.snapshot();
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
    expect(Object.keys(snap).sort()).toEqual([
      "clients",
      "pool",
      "sse",
      "tools",
      "turns",
      "uptimeSec",
    ]);
    expect(snap.turns.tokensPerTurn.total).toBe(1_234);
  });
});

// ============================================================================
// Wiring reale: le rotte della chat scrivono nel registro, `/api/metrics` lo legge.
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

interface MetricsHarness {
  tempDb: TempTestDb;
  metrics: MetricsRegistry;
  sessionHost: PiSessionHost;
  app: Hono<AppEnv>;
  cleanup: () => void;
}

function createMetricsHarness(options?: {
  turnTimeoutMs?: number;
  sessionFactory?: SessionFactory;
}): MetricsHarness {
  const tempDb = createTempTestDb();
  tempDb.seedUsers([
    { id: "user-1", name: "Alice", email: "alice@example.com" },
  ]);

  const metrics = new MetricsRegistry();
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
      metrics,
    }),
  );
  app.route(
    "/api",
    createMetricsRoutes({ metrics, sessionHost, now: () => Date.now() }),
  );

  return {
    tempDb,
    metrics,
    sessionHost,
    app,
    cleanup: () => {
      sessionHost.disposeAll();
      tempDb.cleanup();
    },
  };
}

async function createChat(h: MetricsHarness): Promise<string> {
  const res = await h.app.request("/api/apps/books/chats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agentId: "librarian" }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function sendMessage(
  h: MetricsHarness,
  chatId: string,
  content: string,
): Promise<ReturnType<typeof parseSseText>> {
  const res = await h.app.request(`/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  expect(res.status).toBe(200);
  return parseSseText(await res.text());
}

describe("core/observability — wiring nelle rotte della chat", () => {
  test("un turno completato incrementa i contatori; un tool in errore finisce in byTool", async () => {
    const h = createMetricsHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [
            fakeToolExecutionStartEvent("tc-1", "search_books"),
            fakeToolExecutionEndEvent("tc-1", "search_books", undefined, true),
            fakeTextDeltaEvent("Ecco il libro."),
            fakeMessageEndEvent("Ecco il libro.", "stop"),
            fakeAgentSettledEvent(false),
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chatId = await createChat(h);
    const events = await sendMessage(h, chatId, "Consigliami un libro");
    expect(events.some((e) => e.event === "turn_end")).toBe(true);

    const snap = h.metrics.snapshot({
      activeTurns: h.sessionHost.getActiveTurnCount(),
      maxTurns: h.sessionHost.maxConcurrentTurns,
    });

    expect(snap.turns.started).toBe(1);
    expect(snap.turns.completed).toBe(1);
    expect(snap.turns.aborted).toBe(0);
    expect(snap.turns.failed).toBe(0);
    expect(snap.turns.timedOut).toBe(0);
    expect(snap.turns.latency.count).toBe(1);
    expect(snap.turns.latency.maxMs).toBeGreaterThanOrEqual(0);
    // `FakeAgentSession` dichiara 120 token di contesto: la metrica li legge da lì.
    expect(snap.turns.tokensPerTurn).toEqual({
      count: 1,
      avg: 120,
      p95: 120,
      total: 120,
    });
    expect(snap.tools.callsTotal).toBe(1);
    expect(snap.tools.errorsTotal).toBe(1);
    expect(snap.tools.byTool).toEqual({
      search_books: { calls: 1, errors: 1 },
    });
    // Lo stream si è chiuso e il turno ha rilasciato il posto nel pool.
    expect(snap.sse.activeStreams).toBe(0);
    expect(snap.pool.activeTurns).toBe(0);
    expect(snap.pool.maxTurns).toBe(h.sessionHost.maxConcurrentTurns);
  });

  test("un timeout incrementa timedOut, aborted e l'errorCode SSE TURN_TIMEOUT", async () => {
    const h = createMetricsHarness({
      turnTimeoutMs: 30,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Quasi finito")],
          hangUntilAbort: true,
        }),
    });
    cleanups.push(h.cleanup);

    const chatId = await createChat(h);
    const events = await sendMessage(h, chatId, "Timeout test");
    expect(events.find((e) => e.event === "error")?.data).toMatchObject({
      code: "TURN_TIMEOUT",
    });

    const [turnRow] = await h.tempDb.db
      .select({ status: chatTurns.status })
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chatId));
    expect(turnRow?.status).toBe("aborted");

    const snap = h.metrics.snapshot();
    expect(snap.turns.started).toBe(1);
    expect(snap.turns.completed).toBe(0);
    expect(snap.turns.aborted).toBe(1);
    expect(snap.turns.timedOut).toBe(1);
    expect(snap.sse.errorCodes).toEqual({ TURN_TIMEOUT: 1 });
    expect(snap.sse.activeStreams).toBe(0);
  });

  test("GET /api/metrics: 401 senza credenziali, 200 con la sessione", async () => {
    const h = createMetricsHarness();
    cleanups.push(h.cleanup);

    // Stessa catena di `createCore`: `/api/auth/*` pubblico, tutto il resto dietro
    // `requireAuth` (sessione o token API).
    const auth = createAuth({
      db: h.tempDb.db,
      schema: fullTestSchema,
      secret: "test-secret-di-almeno-32-caratteri-per-better-auth",
      baseURL: "http://127.0.0.1:3000",
      trustedOrigins: ["http://127.0.0.1:3000"],
      signupMode: "open",
    });

    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.all("/api/auth/*", (c) => auth.handler(c.req.raw));
    const api = new Hono<AppEnv>();
    api.use("*", createRequireAuth(auth, { db: h.tempDb.db }));
    api.route(
      "/",
      createMetricsRoutes({ metrics: h.metrics, sessionHost: h.sessionHost }),
    );
    app.route("/api", api);

    const anonymous = await app.request("/api/metrics");
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json()) as { code: string }).toMatchObject({
      code: "UNAUTHENTICATED",
    });

    const signUp = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "metrics@example.com",
        password: "password-sicura-123",
        name: "Metrics",
      }),
    });
    expect(signUp.status).toBe(200);
    const setCookie =
      (signUp.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ??
      [];
    const cookie = setCookie.map((c) => c.split(";")[0]!).join("; ");

    const authed = await app.request("/api/metrics", { headers: { cookie } });
    expect(authed.status).toBe(200);
    const body = (await authed.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "clients",
      "pool",
      "sse",
      "tools",
      "turns",
      "uptimeSec",
    ]);
    const turns = body.turns as Record<string, unknown>;
    expect(Object.keys(turns).sort()).toEqual([
      "aborted",
      "completed",
      "failed",
      "latency",
      "perMinuteLast5m",
      "started",
      "timedOut",
      "tokensPerTurn",
    ]);
    expect(turns.latency).toEqual({
      count: 0,
      p50Ms: 0,
      p95Ms: 0,
      maxMs: 0,
    });
    const pool = body.pool as Record<string, unknown>;
    expect(pool.maxTurns).toBe(h.sessionHost.maxConcurrentTurns);
    expect(pool.activeTurns).toBe(0);
    expect(typeof pool.rssMb).toBe("number");
  });
});
