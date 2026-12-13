/**
 * Turni durevoli (ticket 123): `chat_turns` è la fonte di verità.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - il **mutex** vive nel DB: due `POST /messages` concorrenti sulla stessa chat producono
 *   un solo turno (l'altro prende 409 `CHAT_BUSY`), anche fra processi diversi;
 * - un turno `running` senza processo vivo viene chiuso dal recovery all'avvio con
 *   `failed` / `PROCESS_RESTART`, la chat si sblocca e il client vede una bolla
 *   "interrotto" invece di una bolla vuota;
 * - `activeTurnId` in `GET /messages` viene dalla riga `running`, non dal registro in
 *   memoria (dopo un riavvio il registro è vuoto, il DB no);
 * - l'heartbeat aggiorna `last_heartbeat_at` mentre il turno gira;
 * - ogni uscita lascia una riga terminale coerente: `completed`, `aborted`/`USER_ABORT`,
 *   `failed`/`PROVIDER_ERROR`, `failed`/`PROVIDER_BUSY`;
 * - un turno chiuso non blocca il turno successivo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { createCore } from "../../core";
import * as coreSchema from "../../db/schema";
import { chatMessages, chatSessions, chatTurns } from "../../db/schema";
import { parseEnv, type Env } from "../../env";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession, type FakeTurnConfig } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { fakeTextDeltaEvent, parseSseText } from "../../testing/pi";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  PROCESS_RESTART_MESSAGE,
  recoverOrphanedTurns,
  startDurableTurn,
} from "../turns";
import { createChatRoutes } from "../routes";
import { drainChatQueue } from "../queueDrain";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "durable";
const AGENT_ID = "worker";

const appDef: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Worker",
      systemPrompt: "Test",
      createTools: () => [],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

interface Harness {
  app: Hono<AppEnv>;
  tdb: TempTestDb;
  host: PiSessionHost;
  newChat: (userId?: string) => Promise<string>;
  post: (chatId: string, content: string) => Promise<Response>;
  history: (chatId: string) => Promise<{
    messages: Array<{ role: string; content: string; turnId: string }>;
    activeTurnId: string | null;
  }>;
  turnRows: (chatId: string) => Array<typeof chatTurns.$inferSelect>;
  cleanup: () => void;
}

function createHarness(options: {
  tdb?: TempTestDb;
  maxConcurrentTurns?: number;
  heartbeatIntervalMs?: number;
  turnTimeoutMs?: number;
  turn?: () => FakeTurnConfig;
}): Harness {
  const tdb = track(options.tdb ?? createTempTestDb({ fileBacked: true }));
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: options.turnTimeoutMs ?? 5_000,
    ...(options.maxConcurrentTurns !== undefined
      ? { maxConcurrentTurns: options.maxConcurrentTurns }
      : {}),
    sessionFactory: async ({ allowedToolNames }) =>
      new FakeAgentSession({
        activeToolNames: allowedToolNames,
        ...(options.turn ? { turns: [options.turn()] } : {}),
      }),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeSessionUser(c.req.header("x-test-user") || "u1"));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db: tdb.db,
      sessionHost: host,
      getApp: (id) => (id === APP_ID ? appDef : undefined),
      dataDir: tdb.dataDir,
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 60_000,
    }),
  );

  const newChat = async (userId = "u1"): Promise<string> => {
    const res = await app.request(`/api/apps/${APP_ID}/chats`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": userId },
      body: JSON.stringify({ agentId: AGENT_ID }),
    });
    return ((await res.json()) as { id: string }).id;
  };

  return {
    app,
    tdb,
    host,
    newChat,
    post: async (chatId, content) =>
      app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content }),
      }),
    history: async (chatId) =>
      (await (
        await app.request(`/api/chats/${chatId}/messages`)
      ).json()) as {
        messages: Array<{ role: string; content: string; turnId: string }>;
        activeTurnId: string | null;
      },
    turnRows: (chatId) =>
      tdb.db.select().from(chatTurns).where(eq(chatTurns.chatId, chatId)).all(),
    cleanup: () => {
      host.disposeAll();
      tdb.cleanup();
    },
  };
}

/** Aspetta che la condizione sia vera, senza `sleep` fissi nel corpo del test. */
async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

describe("ticket 123 — turni durevoli", () => {
  test("avvio: turno `running` + messaggio utente nella stessa transazione; se la chat è occupata l'insert non lascia righe", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    tdb.db
      .insert(chatSessions)
      .values({
        id: "c-1",
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        title: "T",
        piSessionPath: "u1/durable/worker/c-1",
        archived: false,
        lastSeq: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const first = startDurableTurn(tdb.db, {
      turnId: "t-1",
      chatId: "c-1",
      userId: "u1",
      messageId: "m-1",
      content: "primo",
    });
    expect(first).toEqual({ ok: true, seq: 1 });

    const row = tdb.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.id, "t-1"))
      .get();
    expect(row?.status).toBe("running");
    expect(row?.startedAt.getTime()).toBe(row?.lastHeartbeatAt.getTime());

    const userMessage = tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.id, "m-1"))
      .get();
    expect(userMessage?.seq).toBe(1);
    expect(userMessage?.turnId).toBe("t-1");

    // Secondo turno concorrente sulla stessa chat: rifiutato dal DB, nessun messaggio.
    expect(
      startDurableTurn(tdb.db, {
        turnId: "t-2",
        chatId: "c-1",
        userId: "u1",
        messageId: "m-2",
        content: "secondo",
      }),
    ).toEqual({ ok: false, reason: "already_running" });
    expect(
      tdb.db.select().from(chatMessages).where(eq(chatMessages.id, "m-2")).get(),
    ).toBeUndefined();
    expect(
      tdb.db.select().from(chatTurns).where(eq(chatTurns.id, "t-2")).get(),
    ).toBeUndefined();
  });

  test("due POST /messages concorrenti sulla stessa chat → un solo turno, l'altro va in coda", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const h = createHarness({
      turn: () => ({
        onPrompt: async ({ emit }) => {
          emit(fakeTextDeltaEvent("risposta"));
          await gate;
        },
      }),
    });
    const chatId = await h.newChat();

    const [first, second] = await Promise.all([
      h.post(chatId, "primo"),
      h.post(chatId, "secondo"),
    ]);

    // Ticket 152: il secondo non prende più `409 CHAT_BUSY`, prende `202` con la ricevuta
    // della coda. Il mutex non si è indebolito: c'è **un** turno durevole.
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 202]);
    const queuedRes = first.status === 202 ? first : second;
    const receipt = (await queuedRes.json()) as {
      messageId: string;
      delivery: { status: string; position: number | null };
    };
    expect(receipt.delivery.status).toBe("queued");
    expect(receipt.delivery.position).toBe(1);
    expect(receipt.messageId).toBeString();

    // Un solo turno durevole, e un solo messaggio utente scritto.
    expect(h.turnRows(chatId)).toHaveLength(1);
    const users = h.tdb.db
      .select()
      .from(chatMessages)
      .where(
        and(eq(chatMessages.chatId, chatId), eq(chatMessages.role, "user")),
      )
      .all();
    expect(users).toHaveLength(1);

    release();
    const ok = first.status === 200 ? first : second;
    await ok.text();

    // A fine turno il drain parte da solo: l'elemento accodato diventa un turno.
    await waitFor(() => h.turnRows(chatId).length === 2, 3_000);
    await waitFor(
      () => h.turnRows(chatId).every((row) => row.status !== "running"),
      3_000,
    );

    const rows = h.turnRows(chatId);
    expect(rows).toHaveLength(2);
    for (const turn of rows) {
      expect(turn.status).toBe("completed");
      expect(turn.finishedAt).toBeInstanceOf(Date);
      expect(turn.errorCode).toBeNull();
    }
    expect(h.host.getActiveTurnCount()).toBe(0);
  });

  test("heartbeat: `last_heartbeat_at` avanza mentre il turno gira e si ferma alla fine", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const h = createHarness({
      heartbeatIntervalMs: 20,
      turn: () => ({
        onPrompt: async () => {
          await gate;
        },
      }),
    });
    const chatId = await h.newChat();

    const pending = h.post(chatId, "ciao");
    await waitFor(() => h.turnRows(chatId).length === 1);

    const started = h.turnRows(chatId)[0]!;
    await waitFor(
      () => h.turnRows(chatId)[0]!.lastHeartbeatAt > started.lastHeartbeatAt,
    );
    const beating = h.turnRows(chatId)[0]!;
    expect(beating.lastHeartbeatAt.getTime()).toBeGreaterThan(
      beating.startedAt.getTime(),
    );

    release();
    await (await pending).text();

    const finished = h.turnRows(chatId)[0]!;
    const lastBeat = finished.lastHeartbeatAt.getTime();
    await Bun.sleep(60);
    // Il timer è stato fermato nel `finally`: nessun battito dopo la chiusura.
    expect(h.turnRows(chatId)[0]!.lastHeartbeatAt.getTime()).toBe(lastBeat);
    expect(finished.status).toBe("completed");
  });

  test("`activeTurnId` viene dal DB: dopo un riavvio del processo il registro è vuoto ma il turno si vede", async () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    tdb.db
      .insert(chatSessions)
      .values({
        id: "c-orphan",
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        title: "Orfana",
        piSessionPath: "u1/durable/worker/c-orphan",
        archived: false,
        lastSeq: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    // Turno lasciato `running` da un processo che non esiste più.
    expect(
      startDurableTurn(tdb.db, {
        turnId: "t-orphan",
        chatId: "c-orphan",
        userId: "u1",
        messageId: "m-orphan",
        content: "sei ancora lì?",
      }).ok,
    ).toBe(true);
    tdb.sqlite.close(false);

    // Nuovo processo: stessa connessione al file, registro dei turni vuoto.
    const reopened = new Database(tdb.dbPath, { create: true });
    reopened.exec("PRAGMA foreign_keys = ON;");
    const db = drizzle(reopened, { schema: coreSchema });
    cleanups.push(() => {
      reopened.close(false);
    });

    const host = new PiSessionHost({
      dataDir: tdb.dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames }),
    });
    cleanups.push(() => host.disposeAll());
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use("/api/*", async (c, next) => {
      c.set("user", makeFakeSessionUser("u1"));
      await next();
    });
    app.route(
      "/api",
      createChatRoutes({
        db,
        sessionHost: host,
        getApp: (id) => (id === APP_ID ? appDef : undefined),
        dataDir: tdb.dataDir,
      }),
    );

    expect(host.getActiveTurnId("u1", "c-orphan")).toBeNull();
    const history = (await (
      await app.request("/api/chats/c-orphan/messages")
    ).json()) as { activeTurnId: string | null };
    expect(history.activeTurnId).toBe("t-orphan");
  });

  test("crash simulato: recovery all'avvio chiude il turno (PROCESS_RESTART) e il POST riparte", async () => {
    // 1. Processo 1: una chat con un turno `running` (il processo muore senza `finally`).
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    tdb.db
      .insert(chatSessions)
      .values({
        id: "c-crash",
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        title: "Crash",
        piSessionPath: "u1/durable/worker/c-crash",
        archived: false,
        lastSeq: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    startDurableTurn(tdb.db, {
      turnId: "t-crash",
      chatId: "c-crash",
      userId: "u1",
      messageId: "m-user",
      content: "elabora",
    });
    // Placeholder dell'assistente: esisteva già quando il processo è morto.
    tdb.db
      .insert(chatMessages)
      .values({
        id: "m-assistant",
        chatId: "c-crash",
        turnId: "t-crash",
        role: "assistant",
        content: "",
        createdAt: new Date(),
      })
      .run();
    tdb.sqlite.close(false);

    // 2. Processo 2: il core fa il recovery all'avvio (createCore).
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "durable-core-"));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const env: Env = (() => {
      const parsed = parseEnv({
        PORT: "3000",
        DATA_DIR: tdb.dataDir,
        DB_PATH: tdb.dbPath,
        PUBLIC_DIR: path.join(dataDir, "public"),
        PUID: "1000",
        PGID: "1000",
        BETTER_AUTH_URL: "http://127.0.0.1:3000",
        TRUSTED_ORIGINS: "http://127.0.0.1:3000",
        BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
        SIGNUP_MODE: "open",
        LLM_PROVIDER: "opencode-go",
        LLM_MODEL: "deepseek-v4.1-flash",
        OPENCODE_API_KEY: "test-key",
        GOOGLE_BOOKS_API_KEY: "test-books-key",
      });
      if (!parsed.ok) throw new Error(parsed.errors.join(" | "));
      return parsed.value;
    })();
    const core = createCore({
      env,
      plugins: [],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cleanups.push(() => {
      void core.shutdown();
    });

    const turn = core.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.id, "t-crash"))
      .get();
    expect(turn?.status).toBe("failed");
    expect(turn?.errorCode).toBe("PROCESS_RESTART");
    expect(turn?.finishedAt).toBeInstanceOf(Date);
    expect(turn?.assistantMessageId).toBe("m-assistant");

    // Il client non trova una bolla vuota: trova una risposta "interrotto" numerata.
    const assistant = core.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.id, "m-assistant"))
      .get();
    expect(assistant?.content).toBe(PROCESS_RESTART_MESSAGE);
    expect(assistant?.seq).toBe(2);

    // La chat è sbloccata: un nuovo turno parte (nessun 409), e il recovery è idempotente.
    expect(
      startDurableTurn(core.db, {
        turnId: "t-after",
        chatId: "c-crash",
        userId: "u1",
        messageId: "m-after",
        content: "riprova",
      }).ok,
    ).toBe(true);
    expect(recoverOrphanedTurns(core.db).map((r) => r.turnId)).toEqual([
      "t-after",
    ]);
    expect(recoverOrphanedTurns(core.db)).toEqual([]);
  });

  test("POST dopo il recovery: il turno orfano non blocca più la chat", async () => {
    const h = createHarness({ turn: () => ({ events: [fakeTextDeltaEvent("ok")] }) });
    const chatId = await h.newChat();

    // Turno `running` rimasto da un processo morto (nessuna sessione in memoria).
    startDurableTurn(h.tdb.db, {
      turnId: "t-dead",
      chatId,
      userId: "u1",
      messageId: "m-dead",
      content: "perso",
    });
    expect(h.host.isBusy("u1", chatId)).toBe(false);

    // Prima del recovery il mutex nel DB blocca: il messaggio va **in coda** (ticket 152),
    // non in un 409 — ma nessun turno nuovo nasce.
    const queued = await h.post(chatId, "ci sei?");
    expect(queued.status).toBe(202);
    expect(h.turnRows(chatId)).toHaveLength(1);

    expect(recoverOrphanedTurns(h.tdb.db).map((r) => r.turnId)).toEqual([
      "t-dead",
    ]);

    // Il turno orfano è chiuso e il drain dell'avvio può riprendere la fila: qui lo si
    // chiama esplicitamente, perché l'harness non passa da `createCore`.
    await drainChatQueue(
      {
        db: h.tdb.db,
        sessionHost: h.host,
        getApp: (id) => (id === APP_ID ? appDef : undefined),
        dataDir: h.tdb.dataDir,
      },
      chatId,
    );
    await waitFor(
      () => h.turnRows(chatId).every((row) => row.status !== "running"),
      3_000,
    );

    const res = await h.post(chatId, "ci sei?");
    expect(res.status).toBe(200);
    const events = parseSseText(await res.text());
    expect(events.some((ev) => ev.event === "turn_end")).toBe(true);

    const rows = h.turnRows(chatId);
    expect(rows.filter((r) => r.status === "running")).toHaveLength(0);
    const dead = rows.find((r) => r.id === "t-dead");
    expect(dead?.status).toBe("failed");
    expect(dead?.errorCode).toBe("PROCESS_RESTART");
    const fresh = rows.find((r) => r.id !== "t-dead");
    expect(fresh?.status).toBe("completed");

    const history = await h.history(chatId);
    expect(history.messages.map((m) => m.content)).toContain(
      PROCESS_RESTART_MESSAGE,
    );
  });

  test("abort: il turno finisce `aborted` con `USER_ABORT` e la chat torna libera", async () => {
    const h = createHarness({
      turn: () => ({ events: [fakeTextDeltaEvent("parziale")], hangUntilAbort: true }),
    });
    const chatId = await h.newChat();

    const pending = h.post(chatId, "scrivi molto");
    await waitFor(() => h.host.isBusy("u1", chatId));

    const abortRes = await h.app.request(`/api/chats/${chatId}/abort`, {
      method: "POST",
    });
    expect(((await abortRes.json()) as { aborted: boolean }).aborted).toBe(true);
    await (await pending).text();

    const [turn] = h.turnRows(chatId);
    expect(turn?.status).toBe("aborted");
    expect(turn?.errorCode).toBe("USER_ABORT");
    expect(turn?.assistantMessageId).toBeString();
    expect(h.host.getActiveTurnCount()).toBe(0);
  });

  test("errore del provider: il turno diventa `failed`/`PROVIDER_ERROR` e non lascia bolle vuote", async () => {
    const h = createHarness({
      turn: () => ({
        onPrompt: async () => {
          throw new Error("provider esploso");
        },
      }),
    });
    const chatId = await h.newChat();

    const res = await h.post(chatId, "ciao");
    expect(res.status).toBe(200);
    const events = parseSseText(await res.text());
    expect(events.map((ev) => ev.event)).toContain("error");

    const [turn] = h.turnRows(chatId);
    expect(turn?.status).toBe("failed");
    expect(turn?.errorCode).toBe("PROVIDER_ERROR");
    expect(turn?.errorMessage).toContain("provider esploso");
    expect(turn?.assistantMessageId).toBeNull();

    // Nessuna bolla vuota in cronologia, e il turno dopo riparte.
    const empty = h.tdb.db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.chatId, chatId),
          eq(chatMessages.role, "assistant"),
        ),
      )
      .all();
    expect(empty).toHaveLength(0);

    const retry = await h.post(chatId, "riprovo");
    expect(retry.status).toBe(200);
    await retry.text();
    expect(h.turnRows(chatId).filter((r) => r.status === "running")).toHaveLength(0);
  });

  test("timeout del turno: riga `aborted` con `TURN_TIMEOUT` (il parziale resta in cronologia)", async () => {
    const h = createHarness({
      turnTimeoutMs: 40,
      turn: () => ({
        events: [fakeTextDeltaEvent("parziale")],
        hangUntilAbort: true,
      }),
    });
    const chatId = await h.newChat();

    const res = await h.post(chatId, "rispondi lentamente");
    const events = parseSseText(await res.text());
    const turnEnd = events.find((ev) => ev.event === "turn_end");
    expect((turnEnd?.data as { aborted?: boolean }).aborted).toBe(true);

    const [turn] = h.turnRows(chatId);
    expect(turn?.status).toBe("aborted");
    expect(turn?.errorCode).toBe("TURN_TIMEOUT");

    const assistant = h.tdb.db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.chatId, chatId),
          eq(chatMessages.role, "assistant"),
        ),
      )
      .get();
    expect(assistant?.content).toContain("interrotto");

    // Chat subito riusabile: nessun turno `running` residuo.
    expect(h.turnRows(chatId).filter((r) => r.status === "running")).toHaveLength(0);
  });

  test("tetto turni globale: il messaggio resta `queued` con `server-busy`, nessun turno nasce failed", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const h = createHarness({
      maxConcurrentTurns: 1,
      turn: () => ({
        onPrompt: async () => {
          await gate;
        },
      }),
    });
    const busyChat = await h.newChat();
    const otherChat = await h.newChat();

    const pending = h.post(busyChat, "occupa il server");
    await waitFor(() => h.host.getActiveTurnCount() === 1);

    // Ticket 152: al tetto **globale** non si fallisce e non si apre un turno — si aspetta.
    const res = await h.post(otherChat, "ci provo lo stesso");
    expect(res.status).toBe(202);
    const receipt = (await res.json()) as {
      delivery: {
        status: string;
        position: number | null;
        holdReason: string | null;
      };
    };
    expect(receipt.delivery.status).toBe("queued");
    expect(receipt.delivery.position).toBe(1);
    expect(receipt.delivery.holdReason).toBe("server-busy");

    // Nessun turno e nessun messaggio: l'elemento in coda non è ancora un turno.
    expect(h.turnRows(otherChat)).toHaveLength(0);
    expect(
      h.tdb.db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.chatId, otherChat))
        .all(),
    ).toHaveLength(0);

    // Quando lo slot si libera, il drain fa partire l'elemento accodato.
    release();
    await (await pending).text();
    await waitFor(() => h.turnRows(otherChat).length === 1, 3_000);
    await waitFor(
      () => h.turnRows(otherChat).every((row) => row.status !== "running"),
      3_000,
    );
    expect(h.turnRows(otherChat)[0]?.status).toBe("completed");
    expect(h.turnRows(busyChat)[0]?.status).toBe("completed");
  });
});
