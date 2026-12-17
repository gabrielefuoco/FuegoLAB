import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import { books } from "@plugins/books/server/schema";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import * as coreSchema from "../../db/schema";
import {
  chatMessages,
  chatSessions,
  chatTurns,
  instanceMembers,
  instances,
  pendingActions,
  user as userTable,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { PiSessionHost, type SessionFactory } from "../../pi/sessionHost";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
} from "../../pi/fakeSession";
import type { BackendAppDefinition } from "../../registry/types";
import { createFakeTestApp, FAKE_ACTION_TYPE } from "../../testing/fakeApp";
import { createAutomationGuard } from "../guard";
import { createAutomationRoutes } from "../routes";
import { AUTOMATION_KEY_PREFIX, AUTOMATION_IDEMPOTENCY_WINDOW_MS } from "../turns";

/**
 * Ticket 151 — la porta locale.
 *
 * Ogni test qui è una condizione di fatto del ticket: le difese **prima** del token, la
 * porta spenta che non esiste, l'idempotenza senza tabella nuova, il delivery di un altro
 * utente, i limiti espliciti, le letture che non consumano quota, una `pending_action`
 * scaduta che risponde `409` e non `500`.
 */

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);
const schema = { ...coreSchema, books };
const PORT = 3010;

function makeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

interface Harness {
  app: Hono<AppEnv>;
  db: ReturnType<typeof drizzle<typeof schema>>;
  sqlite: Database;
  sessionHost: PiSessionHost;
  dataDir: string;
  authCalls: () => number;
  nowRef: { current: Date };
  cleanup: () => void;
}

interface HarnessOptions {
  enabled?: boolean;
  sessionFactory?: SessionFactory;
  allowedAgents?: string[] | null;
  requestsPerHour?: number;
  /** Seconda istanza della porta sullo stesso DB: è ciò che un riavvio significa qui. */
  dbFile?: string;
  dataDir?: string;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const dataDir =
    options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "pos-automation-"));
  const dbPath = options.dbFile ?? path.join(dataDir, "app.db");
  const sqlite = new Database(dbPath, { create: true });
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema });
  if (!options.dbFile) {
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  }

  const now = new Date();
  db.insert(userTable)
    .values([
      {
        id: "user-1",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-2",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .onConflictDoNothing()
    .run();

  // Ticket 210: la porta risolve l'istanza anche per le app senza istanza di default
  // dichiarata (come l'app finta dei test). Un'istanza per utente: senza `instanceId` la
  // porta ricade su quella sola; i test sulle due istanze ne aggiungono una seconda.
  db.insert(instances)
    .values([
      {
        id: "inst-fake-app-user-1",
        appId: "fake-app",
        name: "Test 1",
        createdAt: now,
      },
      {
        id: "inst-fake-app-user-2",
        appId: "fake-app",
        name: "Test 2",
        createdAt: now,
      },
    ])
    .onConflictDoNothing()
    .run();
  db.insert(instanceMembers)
    .values([
      { instanceId: "inst-fake-app-user-1", userId: "user-1", role: "owner" },
      { instanceId: "inst-fake-app-user-2", userId: "user-2", role: "owner" },
    ])
    .onConflictDoNothing()
    .run();

  const fake = createFakeTestApp(sqlite);
  const agentApp = fake.appDef;

  const sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory:
      options.sessionFactory ??
      (async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("risposta del cron")],
        })),
  });

  const nowRef = { current: new Date() };

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  let authCalls = 0;
  app.use(
    "/api/v1/*",
    createAutomationGuard({
      enabled: options.enabled ?? true,
      port: PORT,
      trustedOrigins: [],
    }),
  );
  app.use("/api/*", async (c, next) => {
    authCalls += 1;
    const userId = c.req.header("x-test-user") ?? "user-1";
    const tokenId = c.req.header("x-test-token") ?? "token-1";
    c.set("user", makeUser(userId));
    c.set("authMethod", "token");
    c.set("tokenId", tokenId);
    await next();
  });
  app.route(
    "/api",
    createAutomationRoutes({
      db,
      sessionHost,
      getApp: (appId) => (appId === agentApp.id ? agentApp : undefined),
      env: {
        enabled: true,
        agents: options.allowedAgents ?? null,
        requestsPerHour: options.requestsPerHour ?? 30,
      },
      dataDir,
      now: () => nowRef.current,
    }),
  );

  return {
    app,
    db,
    sqlite,
    sessionHost,
    dataDir,
    authCalls: () => authCalls,
    nowRef,
    cleanup: () => {
      sessionHost.disposeAll();
      sqlite.close();
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // Windows tiene il file DB finché il processo non chiude: la cartella è in /tmp.
      }
    },
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    host: `127.0.0.1:${PORT}`,
    "content-type": "application/json",
    ...extra,
  };
}

async function send(
  h: Harness,
  body: Record<string, unknown>,
  extra: Record<string, string> = {},
): Promise<Response> {
  return h.app.request(`/api/v1/agents/${"fake-app"}/tester/messages`, {
    method: "POST",
    headers: headers(extra),
    body: JSON.stringify(body),
  });
}

async function readDelivery(
  h: Harness,
  deliveryId: string,
  extra: Record<string, string> = {},
): Promise<Response> {
  return h.app.request(`/api/v1/deliveries/${deliveryId}`, {
    headers: headers(extra),
  });
}

async function waitForTerminal(
  h: Harness,
  deliveryId: string,
  extra: Record<string, string> = {},
): Promise<{ status: string; answer: string | null; turnId: string }> {
  for (let i = 0; i < 200; i++) {
    const res = await readDelivery(h, deliveryId, extra);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      answer: string | null;
      turnId: string;
    };
    if (body.status !== "running") return body;
    await Bun.sleep(10);
  }
  throw new Error(`delivery ${deliveryId} non è mai finito`);
}

describe("core/automation — difese prima del token", () => {
  test("Host diverso da 127.0.0.1:<porta> → 403 senza leggere il token", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const res = await h.app.request("/api/v1/agents/fake-app/tester/messages", {
      method: "POST",
      headers: {
        host: "evil.example",
        "content-type": "application/json",
        authorization: "Bearer fuego_lettononvalido",
      },
      body: JSON.stringify({ content: "ciao" }),
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("FORBIDDEN");
    // La prova che conta: il middleware che legge il token non è mai stato eseguito.
    expect(h.authCalls()).toBe(0);
  });

  test("header Origin presente → 403 senza leggere il token", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const res = await h.app.request("/api/v1/pending", {
      headers: headers({ origin: "https://evil.example" }),
    });

    expect(res.status).toBe(403);
    expect(h.authCalls()).toBe(0);
  });

  test("AUTOMATION=off → 404 e nessun token letto", async () => {
    const h = createHarness({ enabled: false });
    cleanups.push(h.cleanup);

    const res = await h.app.request("/api/v1/pending", { headers: headers() });
    expect(res.status).toBe(404);
    expect(h.authCalls()).toBe(0);
  });

  test("agente fuori allowlist → 404 (la porta non pubblicizza cosa c'è dietro)", async () => {
    const h = createHarness({ allowedAgents: ["books/librarian"] });
    cleanups.push(h.cleanup);

    const res = await send(h, { content: "ciao" });
    expect(res.status).toBe(404);
  });

  test("il token non finisce nei log né in una risposta d'errore", async () => {
    const h = createHarness({ requestsPerHour: 1 });
    cleanups.push(h.cleanup);

    const secret = "fuego_stringasegretadiprova";
    const logs: string[] = [];
    const originals = {
      log: console.log,
      error: console.error,
      warn: console.warn,
    };
    console.log = (...args: unknown[]) => void logs.push(args.join(" "));
    console.error = (...args: unknown[]) => void logs.push(args.join(" "));
    console.warn = (...args: unknown[]) => void logs.push(args.join(" "));

    const bodies: string[] = [];
    try {
      // 403 (host ostile), 429 (quota), 400 (validazione) e un turno vero.
      for (const res of [
        await h.app.request("/api/v1/pending", {
          headers: headers({ host: "evil.example", authorization: `Bearer ${secret}` }),
        }),
        await send(h, { content: "uno" }),
        await send(h, { content: "due" }),
        await send(h, {}),
      ]) {
        bodies.push(await res.text());
      }
    } finally {
      console.log = originals.log;
      console.error = originals.error;
      console.warn = originals.warn;
    }

    for (const line of logs) expect(line).not.toContain(secret);
    for (const body of bodies) expect(body).not.toContain(secret);
  });
});

describe("core/automation — la porta", () => {
  test("202 accoda, il delivery racconta l'esito e restituisce answer", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const res = await send(h, { content: "che giornata è?" });
    expect(res.status).toBe(202);
    const receipt = (await res.json()) as {
      messageId: string;
      deliveryId: string;
    };
    expect(receipt.messageId).toBeTruthy();
    expect(receipt.deliveryId).toBeTruthy();

    const done = await waitForTerminal(h, receipt.deliveryId);
    expect(done.status).toBe("completed");
    expect(done.turnId).toBe(receipt.deliveryId);
    expect(done.answer).toBe("risposta del cron");

    // Il messaggio dell'utente è finito nella chat dell'agente, con la chiave spaziata.
    const rows = h.db.select().from(chatMessages).all();
    const userRow = rows.find((row) => row.role === "user");
    expect(userRow?.content).toBe("che giornata è?");
  });

  test("la chat è occupata → 409 CHAT_BUSY con retryAfterMs", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "primo" });
    const receipt = (await first.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);

    const [chat] = h.db.select().from(chatSessions).all();
    const now = new Date();
    h.db
      .insert(chatTurns)
      .values({
        id: "turno-occupato",
        chatId: chat!.id,
        userId: "user-1",
        status: "running",
        startedAt: now,
        lastHeartbeatAt: now,
        steerCount: 0,
      })
      .run();

    const res = await send(h, { content: "secondo" });
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      code: string;
      retryAfterMs: number;
    };
    expect(body.code).toBe("CHAT_BUSY");
    expect(typeof body.retryAfterMs).toBe("number");
    expect(body.retryAfterMs).toBeGreaterThan(0);

    // Un delivery `running` non promette una risposta che non c'è.
    const running = await readDelivery(h, "turno-occupato");
    expect(running.status).toBe(200);
    expect(await running.json()).toMatchObject({
      status: "running",
      answer: null,
    });
  });

  test("delivery di un altro utente → 404", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const res = await send(h, { content: "solo per Alice" });
    const receipt = (await res.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);

    const other = await readDelivery(h, receipt.deliveryId, {
      "x-test-user": "user-2",
    });
    expect(other.status).toBe(404);
  });
});

describe("core/automation — idempotenza senza tabella nuova", () => {
  test("stesso clientMessageId → stesso deliveryId e un solo messaggio utente", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "stesso lavoro", clientMessageId: "cron-1" });
    const second = await send(h, { content: "stesso lavoro", clientMessageId: "cron-1" });
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);

    const a = (await first.json()) as { deliveryId: string; messageId: string };
    const b = (await second.json()) as { deliveryId: string; messageId: string };
    expect(b.deliveryId).toBe(a.deliveryId);
    expect(b.messageId).toBe(a.messageId);

    await waitForTerminal(h, a.deliveryId);

    const userRows = h.db
      .select()
      .from(chatMessages)
      .all()
      .filter((row) => row.role === "user");
    expect(userRows).toHaveLength(1);
    expect(userRows[0]!.clientMessageId).toBe(
      `${AUTOMATION_KEY_PREFIX}cron-1`,
    );
  });

  test("la ricevuta sopravvive al riavvio (nessuno stato in memoria)", async () => {
    const first = createHarness();
    const res = await send(first, { content: "lavoro del cron", clientMessageId: "cron-2" });
    const receipt = (await res.json()) as { deliveryId: string };
    await waitForTerminal(first, receipt.deliveryId);

    // Un secondo processo (qui: un secondo router) sullo stesso file SQLite.
    const second = createHarness({
      dbFile: path.join(first.dataDir, "app.db"),
      dataDir: first.dataDir,
    });
    cleanups.push(() => second.sqlite.close());
    cleanups.push(first.cleanup);

    const again = await send(second, {
      content: "lavoro del cron",
      clientMessageId: "cron-2",
    });
    expect(again.status).toBe(202);
    expect(((await again.json()) as { deliveryId: string }).deliveryId).toBe(
      receipt.deliveryId,
    );
  });

  test("passate le 24h la stessa chiave è lavoro nuovo (scadenza mossa dall'orologio)", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "giorno 1", clientMessageId: "cron-3" });
    const receipt = (await first.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);

    // La scadenza è pigra: si sposta l'orologio della route, non si aspetta un giorno.
    h.nowRef.current = new Date(
      Date.now() + AUTOMATION_IDEMPOTENCY_WINDOW_MS + 60_000,
    );

    const second = await send(h, { content: "giorno 2", clientMessageId: "cron-3" });
    expect(second.status).toBe(202);
    const fresh = (await second.json()) as { deliveryId: string };
    expect(fresh.deliveryId).not.toBe(receipt.deliveryId);

    await waitForTerminal(h, fresh.deliveryId);

    const rows = h.db.select().from(chatMessages).all();
    const userRows = rows.filter((row) => row.role === "user");
    // Il messaggio di ieri resta: si azzera la chiave, mai la riga.
    expect(userRows).toHaveLength(2);
    expect(userRows.filter((row) => row.clientMessageId !== null)).toHaveLength(1);
  });
});

describe("core/automation — limiti espliciti", () => {
  test("corpo > 32 KiB → 413", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const big = "x".repeat(40 * 1024);
    const res = await h.app.request("/api/v1/agents/fake-app/tester/messages", {
      method: "POST",
      headers: headers({ "content-length": String(big.length) }),
      body: JSON.stringify({ content: big }),
    });

    expect(res.status).toBe(413);
  });

  test("oltre N richieste/ora → 429 con Retry-After, e le letture non consumano quota", async () => {
    const h = createHarness({ requestsPerHour: 2 });
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "uno" });
    expect(first.status).toBe(202);
    const receipt = (await first.json()) as { deliveryId: string };

    const second = await send(h, { content: "due" });
    expect(second.status).toBe(202);
    await waitForTerminal(h, receipt.deliveryId);

    const third = await send(h, { content: "tre" });
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBeTruthy();
    const body = (await third.json()) as { code: string };
    expect(body.code).toBe("RATE_LIMITED");

    // Le letture sono gratuite: la quota esaurita non le tocca.
    for (let i = 0; i < 5; i++) {
      const read = await readDelivery(h, receipt.deliveryId);
      expect(read.status).toBe(200);
    }
    const pending = await h.app.request("/api/v1/pending", {
      headers: headers(),
    });
    expect(pending.status).toBe(200);
  });

  test("la quota non copre le altre rotte montate dopo (plugin compresi)", async () => {
    const h = createHarness({ requestsPerHour: 1 });
    cleanups.push(h.cleanup);
    // Una rotta non-automation registrata DOPO l'automazione, come i plugin in core.ts.
    h.app.post("/api/trips/days", (c) => c.json({ ok: true }, 201));

    const first = await send(h, { content: "uno" });
    expect(first.status).toBe(202);
    const receipt = (await first.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);
    expect((await send(h, { content: "due" })).status).toBe(429);

    const write = await h.app.request("/api/trips/days", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ title: "x" }),
    });
    expect(write.status).toBe(201);
  });

  test("un altro token non eredita la quota esaurita", async () => {
    const h = createHarness({ requestsPerHour: 1 });
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "uno" });
    expect(first.status).toBe(202);
    const receipt = (await first.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);

    expect((await send(h, { content: "due" })).status).toBe(429);
    expect(
      (await send(h, { content: "due" }, { "x-test-token": "token-2" })).status,
    ).toBe(202);
  });
});

describe("core/automation — pending", () => {
  function seedPending(
    h: Harness,
    options: { id: string; status?: "pending" | "expired" },
  ): void {
    const [chat] = h.db.select().from(chatSessions).all();
    const now = new Date();
    h.db
      .insert(pendingActions)
      .values({
        id: options.id,
        userId: "user-1",
        appId: "fake-app",
        chatId: chat!.id,
        turnId: "turno-1",
        actionType: FAKE_ACTION_TYPE,
        payloadJson: JSON.stringify({ title: "una riga" }),
        status: options.status ?? "pending",
        createdAt: now,
      })
      .run();
  }

  async function createChat(h: Harness): Promise<void> {
    const res = await send(h, { content: "apri la chat" });
    const receipt = (await res.json()) as { deliveryId: string };
    await waitForTerminal(h, receipt.deliveryId);
  }

  test("GET /pending elenca le azioni aperte e dice che sono rispondibili", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);
    await createChat(h);
    seedPending(h, { id: "pa-aperta" });
    seedPending(h, { id: "pa-scaduta", status: "expired" });

    const res = await h.app.request("/api/v1/pending", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      pending: Array<{
        id: string;
        kind: string;
        answerable: boolean;
        payload: unknown;
      }>;
    };
    expect(body.pending).toHaveLength(1);
    expect(body.pending[0]).toMatchObject({
      id: "pa-aperta",
      kind: "approval",
      answerable: true,
      payload: { title: "una riga" },
    });
  });

  test("POST /pending/:id/answer conferma l'azione; una scaduta risponde 409, non 500", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);
    await createChat(h);
    seedPending(h, { id: "pa-aperta" });
    seedPending(h, { id: "pa-scaduta", status: "expired" });

    const ok = await h.app.request("/api/v1/pending/pa-aperta/answer", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ payload: { title: "una riga modificata" } }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { ok: boolean; action: { status: string } };
    expect(okBody.ok).toBe(true);
    expect(okBody.action.status).toBe("confirmed");

    const expired = await h.app.request("/api/v1/pending/pa-scaduta/answer", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ payload: { title: "tardi" } }),
    });
    expect(expired.status).toBe(409);
    const expiredBody = (await expired.json()) as { code: string };
    expect(expiredBody.code).toBe("PENDING_EXPIRED");

    const foreign = await h.app.request("/api/v1/pending/pa-aperta/answer", {
      method: "POST",
      headers: headers({ "x-test-user": "user-2" }),
      body: JSON.stringify({ payload: { title: "non mia" } }),
    });
    expect(foreign.status).toBe(404);
  });

  test("senza payload né answer si conferma così com'è (il payload è quello della card)", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);
    await createChat(h);
    seedPending(h, { id: "pa-senza-payload" });

    const res = await h.app.request("/api/v1/pending/pa-senza-payload/answer", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      action: { status: string };
    };
    expect(body.ok).toBe(true);
    expect(body.action.status).toBe("confirmed");
  });

  test("GET /pending si filtra per app e per istanza", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);
    await createChat(h);
    seedPending(h, { id: "pa-app" });

    const mine = await h.app.request("/api/v1/pending?app=fake-app", {
      headers: headers(),
    });
    expect(mine.status).toBe(200);
    expect(
      ((await mine.json()) as { pending: Array<{ id: string }> }).pending.map(
        (action) => action.id,
      ),
    ).toEqual(["pa-app"]);

    const other = await h.app.request("/api/v1/pending?app=altro", {
      headers: headers(),
    });
    expect(other.status).toBe(200);
    expect(
      ((await other.json()) as { pending: unknown[] }).pending,
    ).toEqual([]);
  });
});

describe("core/automation — il turno headless", () => {
  test("un errore del modello chiude il turno come failed e il delivery lo racconta", async () => {
    const h = createHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          onPrompt: () => {
            throw new Error("provider esploso");
          },
        }),
    });
    cleanups.push(h.cleanup);

    const res = await send(h, { content: "rompi tutto" });
    const receipt = (await res.json()) as { deliveryId: string };

    const done = await waitForTerminal(h, receipt.deliveryId);
    expect(done.status).toBe("failed");

    const turn = h.db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.id, receipt.deliveryId)))
      .get();
    expect(turn?.errorCode).toBe("PROVIDER_ERROR");
  });

  test("nessuna bolla vuota resta in cronologia se il turno muore subito", async () => {
    const h = createHarness({
      sessionFactory: async () => {
        throw new Error("sessione non apribile");
      },
    });
    cleanups.push(h.cleanup);

    const res = await send(h, { content: "non parte" });
    const receipt = (await res.json()) as { deliveryId: string };
    const done = await waitForTerminal(h, receipt.deliveryId);
    expect(done.status).toBe("failed");

    const assistants = h.db
      .select()
      .from(chatMessages)
      .all()
      .filter((row) => row.role === "assistant");
    expect(assistants).toHaveLength(0);
  });
});

describe("core/automation — istanza della porta (ticket 210)", () => {
  test("due istanze: senza indicazione VALIDATION, con instanceId/?instance= sceglie quella giusta", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    h.db
      .insert(instances)
      .values({
        id: "inst-fake-app-b",
        appId: "fake-app",
        name: "Seconda",
        createdAt: new Date(),
      })
      .run();
    h.db
      .insert(instanceMembers)
      .values({ instanceId: "inst-fake-app-b", userId: "user-1", role: "owner" })
      .run();

    // Due istanze per user-1 e nessuna default dichiarata: senza parametro è ambiguo.
    const ambiguous = await send(h, { content: "senza istanza" });
    expect(ambiguous.status).toBe(400);
    const ambiguousBody = (await ambiguous.json()) as { code: string; message: string };
    expect(ambiguousBody.code).toBe("VALIDATION");
    expect(ambiguousBody.message).toContain("?instance=<id>");

    // Istanza nel corpo (`instanceId`): la chat nasce su quell'istanza.
    const inBody = await send(h, {
      content: "sulla seconda",
      instanceId: "inst-fake-app-b",
    });
    expect(inBody.status).toBe(202);
    const receiptB = (await inBody.json()) as { deliveryId: string };
    const chatsForB = h.db
      .select()
      .from(chatSessions)
      .all()
      .filter((chat) => chat.instanceId === "inst-fake-app-b");
    expect(chatsForB).toHaveLength(1);
    expect(chatsForB[0]?.userId).toBe("user-1");

    // Istanza nella query (`?instance=`): l'altra istanza, altra chat.
    const viaQuery = await h.app.request(
      "/api/v1/agents/fake-app/tester/messages?instance=inst-fake-app-user-1",
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ content: "sulla prima" }),
      },
    );
    expect(viaQuery.status).toBe(202);
    const receiptA = (await viaQuery.json()) as { deliveryId: string };
    const chatsForA = h.db
      .select()
      .from(chatSessions)
      .all()
      .filter((chat) => chat.instanceId === "inst-fake-app-user-1");
    expect(chatsForA).toHaveLength(1);
    expect(chatsForA[0]?.id).not.toBe(chatsForB[0]?.id);

    const doneA = await waitForTerminal(h, receiptA.deliveryId);
    expect(doneA.status).toBe("completed");
    const doneB = await waitForTerminal(h, receiptB.deliveryId);
    expect(doneB.status).toBe("completed");
  });

  test("un estraneo non usa l'istanza (404); un membro sì e ne legge il delivery", async () => {
    const h = createHarness();
    cleanups.push(h.cleanup);

    const first = await send(h, { content: "di user-1" });
    expect(first.status).toBe(202);
    const receipt = (await first.json()) as { deliveryId: string };

    // user-2 non è membro dell'istanza di user-1 → 404, senza indovinare l'id.
    const foreign = await send(
      h,
      { content: "intruso", instanceId: "inst-fake-app-user-1" },
      { "x-test-user": "user-2" },
    );
    expect(foreign.status).toBe(404);
    const foreignRead = await readDelivery(h, receipt.deliveryId, {
      "x-test-user": "user-2",
    });
    expect(foreignRead.status).toBe(404);

    // Diventato membro, user-2 usa la stessa chat dell'istanza e legge il delivery.
    h.db
      .insert(instanceMembers)
      .values({ instanceId: "inst-fake-app-user-1", userId: "user-2", role: "member" })
      .run();

    const member = await send(
      h,
      { content: "dal membro", instanceId: "inst-fake-app-user-1" },
      { "x-test-user": "user-2" },
    );
    expect(member.status).toBe(202);
    const memberReceipt = (await member.json()) as { deliveryId: string; };
    const chats = h.db
      .select()
      .from(chatSessions)
      .all()
      .filter((chat) => chat.instanceId === "inst-fake-app-user-1");
    expect(chats).toHaveLength(1);

    const memberRead = await readDelivery(h, memberReceipt.deliveryId, {
      "x-test-user": "user-2",
    });
    expect(memberRead.status).toBe(200);
    const ownRead = await readDelivery(h, receipt.deliveryId, {
      "x-test-user": "user-2",
    });
    expect(ownRead.status).toBe(200);
  });
});
