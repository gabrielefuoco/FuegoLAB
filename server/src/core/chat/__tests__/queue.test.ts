/**
 * Coda durevole per chat (ticket 152).
 *
 * Le cose che devono restare vere, in ordine di rischio:
 *
 * - un messaggio su una chat occupata **non** riceve più `409 CHAT_BUSY`: riceve `202` con
 *   una posizione, e a fine turno parte da solo;
 * - il passaggio `queued → starting` ha **un solo punto di claim**: dieci drain simultanei
 *   producono **un** turno (il test a due connessioni è la prova vera, non la guardia
 *   in-process);
 * - un elemento reclamato che non diventa un turno torna `queued`, mai `failed`;
 * - pausa/ripresa/cancellazione: la pausa non fa partire niente, il `DELETE` di un elemento
 *   non ancora partito non crea un turno;
 * - recovery all'avvio: `starting` senza turno torna in fila, `running` con turno finito si
 *   chiude con l'esito del turno;
 * - il tetto per chat risponde `429` con il numero, non tronca.
 */
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { chatMessages, chatQueue, chatSessions, chatTurns } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { createTempTestDb, MIGRATIONS_DIR, type TempTestDb } from "../../testing/db";
import { fakeAgentSettledEvent, fakeTextDeltaEvent, parseSseText } from "../../testing/pi";
import {
  claimNextQueueItem,
  enqueueChatMessage,
  finishQueueItem,
  readQueueSnapshot,
  requeueOrphanedStarters,
  type QueueRow,
} from "../queue";
import { MAX_CHAT_QUEUE_ITEMS } from "@fuegolab/shared/queue";
import { drainChatQueue, reconcileQueue, resetQueueDrainState } from "../queueDrain";
import { resetChatQueueBus } from "../queueEvents";
import { createChatRoutes } from "../routes";
import { finishDurableTurn } from "../turns";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  resetChatQueueBus();
  resetQueueDrainState();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "queue";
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

function seedChat(tdb: TempTestDb, chatId = "c-1", userId = "u1"): void {
  tdb.db
    .insert(chatSessions)
    .values({
      id: chatId,
      userId,
      appId: APP_ID,
      agentId: AGENT_ID,
      title: "Nuova chat",
      piSessionPath: `${userId}/${APP_ID}/${AGENT_ID}/${chatId}`,
      archived: false,
      lastSeq: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
}

interface Harness {
  tdb: TempTestDb;
  host: PiSessionHost;
  app: Hono<AppEnv>;
  /** Apre la sessione del primo turno (fine della finestra di `acquire`). */
  releaseFirstTurn: () => void;
  post: (chatId: string, content: string, extra?: Record<string, unknown>) => Promise<Response>;
  queue: (chatId: string) => Array<typeof chatQueue.$inferSelect>;
  turnRows: (chatId: string) => Array<typeof chatTurns.$inferSelect>;
  messageRows: (chatId: string) => Array<typeof chatMessages.$inferSelect>;
  drain: (chatId: string) => ReturnType<typeof drainChatQueue>;
  cleanup: () => void;
}

function createHarness(options: { slowFirstTurn?: boolean } = {}): Harness {
  const tdb = track(createTempTestDb({ fileBacked: true }));
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  seedChat(tdb);

  /**
   * La finestra di `acquire` è il caso che la coda esiste per coprire: la chat è occupata
   * nel DB (turno durevole aperto) ma la sessione non è ancora registrata, quindi né
   * `steer` né `isBusy` risponderebbero. Il gate la tiene aperta in modo deterministico.
   */
  let releaseOpen: (() => void) | null = null;
  const openGate = new Promise<void>((resolve) => {
    releaseOpen = resolve;
  });
  let turnCount = 0;

  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames }) => {
      turnCount += 1;
      const isFirst = turnCount === 1;
      if (options.slowFirstTurn && isFirst) await openGate;
      return new FakeAgentSession({
        activeToolNames: allowedToolNames,
        turns: [{ events: [fakeTextDeltaEvent("ok"), fakeAgentSettledEvent(false)] }],
      });
    },
  });
  cleanups.push(() => host.disposeAll());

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
      heartbeatIntervalMs: 60_000,
    }),
  );

  const depsFor = (h: Harness) => ({
    db: tdb.db,
    sessionHost: host,
    getApp: (id: string) => (id === APP_ID ? appDef : undefined),
    dataDir: tdb.dataDir,
  });

  const harness: Harness = {
    tdb,
    host,
    app,
    releaseFirstTurn: () => releaseOpen?.(),
    post: async (chatId, content, extra) =>
      app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content, ...extra }),
      }),
    queue: (chatId) =>
      tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, chatId)).all(),
    turnRows: (chatId) =>
      tdb.db.select().from(chatTurns).where(eq(chatTurns.chatId, chatId)).all(),
    messageRows: (chatId) =>
      tdb.db.select().from(chatMessages).where(eq(chatMessages.chatId, chatId)).all(),
    drain: (chatId) => drainChatQueue(depsFor(harness), chatId),
    cleanup: () => {
      releaseOpen?.();
      host.disposeAll();
      tdb.cleanup();
    },
  };

  cleanups.push(harness.cleanup);
  return harness;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

describe("ticket 152 — coda durevole per chat", () => {
  test("due messaggi in rapida successione: il secondo è `queued` con position 1 e parte da solo a fine turno", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const chatId = "c-1";

    const first = h.post(chatId, "primo");
    // La prima richiesta è in fase di acquire: il turno durevole esiste, la sessione no.
    await waitFor(() => h.turnRows(chatId).length === 1);

    const second = await h.post(chatId, "secondo");
    expect(second.status).toBe(202);
    const receipt = (await second.json()) as {
      messageId: string;
      delivery: {
        id: string;
        status: string;
        position: number | null;
        holdReason: string | null;
        turnId: string | null;
      };
    };
    expect(receipt.delivery.status).toBe("queued");
    expect(receipt.delivery.position).toBe(1);
    expect(receipt.delivery.turnId).toBeNull();
    expect(receipt.messageId).toBe(receipt.delivery.id);

    // Il messaggio in coda **non** è in cronologia: esiste solo quando il turno nasce.
    expect(h.messageRows(chatId).filter((m) => m.role === "user")).toHaveLength(1);

    // A fine turno il drain parte da solo (nessun secondo POST, nessun polling).
    h.releaseFirstTurn();
    const firstRes = await first;
    expect(firstRes.status).toBe(200);
    await firstRes.text();

    await waitFor(() => h.turnRows(chatId).length === 2);
    await waitFor(() => h.turnRows(chatId).every((t) => t.status !== "running"));

    const rows = h.turnRows(chatId);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === "completed")).toBe(true);

    // Il testo accodato è diventato la richiesta utente del secondo turno, in ordine.
    const userTexts = h
      .messageRows(chatId)
      .filter((m) => m.role === "user")
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
      .map((m) => m.content);
    expect(userTexts).toEqual(["primo", "secondo"]);

    // L'elemento ha l'esito del turno: `completed`, con `turn_id` valorizzato.
    const [item] = h.queue(chatId);
    expect(item?.status).toBe("completed");
    expect(item?.turnId).toBe(rows[1]!.id);
    expect(item?.position).toBe(0);

    // La fotografia pubblica è vuota: niente da mostrare, niente in fila.
    const snapshot = readQueueSnapshot(h.tdb.db, chatId);
    expect(snapshot.items).toHaveLength(0);
    expect(snapshot.waiting).toBe(0);
  });

  test("un solo punto di claim: 10 drain simultanei → 1 turno", async () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);

    const enqueued = enqueueChatMessage(tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: "uno solo deve partire",
    });
    expect(enqueued.ok).toBe(true);

    const calls: string[] = [];
    const deps = {
      db: tdb.db,
      sessionHost: {
        getActiveTurnCount: () => 0,
        maxConcurrentTurns: 4,
      } as unknown as PiSessionHost,
      getApp: () => appDef,
      dataDir: tdb.dataDir,
      runTurn: async (
        turnDeps: { db: typeof tdb.db },
        input: { turnId: string },
      ): Promise<void> => {
        calls.push(input.turnId);
        // Il turno è già stato aperto dal drain: qui si chiude soltanto.
        finishDurableTurn(turnDeps.db, {
          turnId: input.turnId,
          status: "completed",
          assistantMessageId: null,
        });
      },
    };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => drainChatQueue(deps, "c-1")),
    );
    const startedTotal = results.reduce((sum, r) => sum + r.started, 0);

    expect(startedTotal).toBe(1);
    expect(calls).toHaveLength(1);
    expect(
      tdb.db.select().from(chatTurns).where(eq(chatTurns.chatId, "c-1")).all(),
    ).toHaveLength(1);

    // E il claim in sé è idempotente: dieci chiamate, un solo vincitore.
    const claims = Array.from({ length: 10 }, () =>
      claimNextQueueItem(tdb.db, { chatId: "c-1" }),
    ).filter((row): row is QueueRow => row !== null);
    expect(claims).toHaveLength(0); // l'elemento è già terminale

    // Con un secondo elemento in fila, dieci claim ne reclamano **uno**.
    enqueueChatMessage(tdb.db, { chatId: "c-1", userId: "u1", text: "secondo" });
    const secondClaims = Array.from({ length: 10 }, () =>
      claimNextQueueItem(tdb.db, { chatId: "c-1" }),
    ).filter((row): row is QueueRow => row !== null);
    expect(secondClaims).toHaveLength(1);
    expect(secondClaims[0]?.status).toBe("starting");
  });

  test("claim da una seconda connessione: l'elemento già `starting` non si reclama, e il predicato sta nella UPDATE", () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);
    enqueueChatMessage(tdb.db, { chatId: "c-1", userId: "u1", text: "chi vince?" });

    // Seconda connessione sullo stesso file = il secondo processo. Nessuna guardia in
    // memoria da attraversare: l'arbitro è la riga.
    const other = new Database(tdb.dbPath, { create: true });
    other.exec("PRAGMA journal_mode = WAL;");
    other.exec("PRAGMA busy_timeout = 5000;");
    cleanups.push(() => {
      try {
        other.close(false);
      } catch {
        // già chiusa
      }
    });
    const otherDb = drizzle(other, { schema: { chatQueue } });

    // Il primo claim vince: la UPDATE porta con sé `AND status = 'queued'`, quindi la
    // decisione sta nella stessa istruzione che scrive (niente read-then-write).
    const claimedByA = claimNextQueueItem(tdb.db, { chatId: "c-1" });
    expect(claimedByA?.status).toBe("starting");

    // Il secondo processo rilegge la riga: è `starting`, per lui non c'è niente da
    // reclamare. Nessun secondo turno possibile, nemmeno fra processi diversi.
    const claimedByB = claimNextQueueItem(otherDb as unknown as typeof tdb.db, {
      chatId: "c-1",
    });
    expect(claimedByB).toBeNull();
    expect(
      tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, "c-1")).all(),
    ).toHaveLength(1);
  });


  test("idempotenza: stesso clientMessageId → stessa ricevuta; chiave nuova → lavoro nuovo", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const chatId = "c-1";

    const first = h.post(chatId, "primo");
    await waitFor(() => h.turnRows(chatId).length === 1);

    const a = await h.post(chatId, "retry", { clientMessageId: "k-1" });
    const b = await h.post(chatId, "retry", { clientMessageId: "k-1" });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    const bodyA = (await a.json()) as { messageId: string; delivery: { position: number | null } };
    const bodyB = (await b.json()) as { messageId: string; delivery: { position: number | null } };
    expect(bodyB.messageId).toBe(bodyA.messageId);
    expect(bodyB.delivery.position).toBe(bodyA.delivery.position);
    expect(h.queue(chatId)).toHaveLength(1);

    // Una chiave nuova è lavoro nuovo: secondo elemento in fila, posizione 2.
    const c = await h.post(chatId, "altro", { clientMessageId: "k-2" });
    const bodyC = (await c.json()) as { delivery: { position: number | null } };
    expect(bodyC.delivery.position).toBe(2);

    // Oltre la finestra di 24h la stessa chiave è lavoro nuovo (la vecchia riga resta).
    const row = h.queue(chatId).find((item) => item.clientMessageId === "k-1")!;
    h.tdb.db
      .update(chatQueue)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(chatQueue.id, row.id))
      .run();
    const fresh = await h.post(chatId, "retry", { clientMessageId: "k-1" });
    expect(fresh.status).toBe(202);
    const freshBody = (await fresh.json()) as { messageId: string };
    expect(freshBody.messageId).not.toBe(bodyA.messageId);
    expect(
      h.queue(chatId).filter((item) => item.clientMessageId === "k-1"),
    ).toHaveLength(1);

    h.releaseFirstTurn();
    await (await first).text();
  });

  test("pausa: il drain non parte e gli elementi hanno `holdReason = paused`; la ripresa li fa partire", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const chatId = "c-1";

    const first = h.post(chatId, "primo");
    await waitFor(() => h.turnRows(chatId).length === 1);

    // Un elemento in fila, poi la pausa **prima** che il turno finisca.
    const queued = await h.post(chatId, "secondo");
    expect(queued.status).toBe(202);

    const pausedRes = await h.app.request(`/api/chats/${chatId}/queue/pause`, {
      method: "POST",
    });
    expect(pausedRes.status).toBe(200);
    const pausedBody = (await pausedRes.json()) as {
      paused: boolean;
      items: Array<{ holdReason: string | null }>;
    };
    expect(pausedBody.paused).toBe(true);
    expect(pausedBody.items[0]?.holdReason).toBe("paused");

    // A fine turno il drain parte ma si ferma sulla pausa: nessun secondo turno.
    h.releaseFirstTurn();
    await (await first).text();
    await Bun.sleep(50);
    expect(h.turnRows(chatId)).toHaveLength(1);
    const waiting = h.queue(chatId).filter((item) => item.status === "queued");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.holdReason).toBe("paused");

    // Ripresa: il drain riparte subito, senza aspettare un altro messaggio.
    const resumed = await h.app.request(`/api/chats/${chatId}/queue/resume`, {
      method: "POST",
    });
    expect(resumed.status).toBe(200);
    await waitFor(() => h.turnRows(chatId).length === 2);
    await waitFor(() => h.turnRows(chatId).every((t) => t.status !== "running"));
    expect(h.turnRows(chatId).every((t) => t.status === "completed")).toBe(true);

    const snapshot = readQueueSnapshot(h.tdb.db, chatId);
    expect(snapshot.paused).toBe(false);
    expect(snapshot.waiting).toBe(0);
  });

  test("DELETE di un elemento in coda: nessun turno, e un elemento partito non si cancella", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const chatId = "c-1";

    const first = h.post(chatId, "primo");
    await waitFor(() => h.turnRows(chatId).length === 1);

    const queued = await h.post(chatId, "da cancellare");
    const queuedBody = (await queued.json()) as { delivery: { id: string } };

    const del = await h.app.request(
      `/api/chats/${chatId}/queue/${queuedBody.delivery.id}`,
      { method: "DELETE" },
    );
    expect(del.status).toBe(200);
    const delBody = (await del.json()) as { ok: boolean; queue: { waiting: number } };
    expect(delBody.ok).toBe(true);
    expect(delBody.queue.waiting).toBe(0);
    expect(h.queue(chatId)).toHaveLength(0);

    // Fine del turno: il drain non trova niente, quindi nessun secondo turno.
    h.releaseFirstTurn();
    await (await first).text();
    await Bun.sleep(30);
    expect(h.turnRows(chatId)).toHaveLength(1);

    // Un elemento già partito non si cancella da qui.
    const delStarted = await h.app.request(
      `/api/chats/${chatId}/queue/${h.queue(chatId)[0]?.id ?? "nope"}`,
      { method: "DELETE" },
    );
    expect(delStarted.status).toBe(404);
  });

  test("recovery all'avvio: `starting` senza turno torna in fila, `running` con turno finito si chiude", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);

    const now = new Date();

    // (a) claim rimasto appeso: nessun turno.
    tdb.db
      .insert(chatQueue)
      .values({
        id: "q-starting",
        chatId: "c-1",
        userId: "u1",
        text: "appeso",
        status: "starting",
        position: 0,
        turnId: null,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 86_400_000),
      })
      .run();

    // (b) elemento `running` il cui turno è stato chiuso dal recovery dei turni.
    tdb.db
      .insert(chatTurns)
      .values({
        id: "t-done",
        chatId: "c-1",
        userId: "u1",
        status: "completed",
        startedAt: now,
        lastHeartbeatAt: now,
        finishedAt: now,
        steerCount: 0,
      })
      .run();
    tdb.db
      .insert(chatQueue)
      .values({
        id: "q-running",
        chatId: "c-1",
        userId: "u1",
        text: "finito",
        status: "running",
        position: 0,
        turnId: "t-done",
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 86_400_000),
      })
      .run();

    expect(requeueOrphanedStarters(tdb.db)).toBe(1);
    expect(reconcileQueue(tdb.db, "c-1")).toBe(1);

    const byId = new Map(
      tdb.db.select().from(chatQueue).all().map((row) => [row.id, row]),
    );
    expect(byId.get("q-starting")?.status).toBe("queued");
    expect(byId.get("q-starting")?.position).toBe(1);
    expect(byId.get("q-running")?.status).toBe("completed");
  });

  test("un elemento reclamato che non diventa un turno torna `queued`, mai `failed`", async () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);
    enqueueChatMessage(tdb.db, { chatId: "c-1", userId: "u1", text: "aspetto" });

    // Un turno già `running` (aperto da un altro percorso) con l'elemento reclamato: il
    // drain non può aprire il turno e deve rimettere l'elemento in testa.
    tdb.sqlite.exec(
      `INSERT INTO chat_turns (id, chat_id, user_id, status, started_at, last_heartbeat_at, steer_count)
       VALUES ('t-other', 'c-1', 'u1', 'running', ${Date.now()}, ${Date.now()}, 0)`,
    );

    const claimed = claimNextQueueItem(tdb.db, { chatId: "c-1" });
    expect(claimed?.status).toBe("starting");

    const deps = {
      db: tdb.db,
      sessionHost: {
        getActiveTurnCount: () => 0,
        maxConcurrentTurns: 4,
      } as unknown as PiSessionHost,
      getApp: () => appDef,
    };
    const result = await drainChatQueue(deps, "c-1");
    expect(result.started).toBe(0);

    const [row] = tdb.db.select().from(chatQueue).all();
    expect(row?.status).toBe("queued");
    expect(row?.turnId).toBeNull();
  });

  test("tetto globale: `holdReason = server-busy`, e quando lo slot si libera parte da solo", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const busy = "c-1";
    seedChat(h.tdb, "c-2");

    const first = h.post(busy, "occupa");
    await waitFor(() => h.turnRows(busy).length === 1);

    // Tetto simulato: un turno attivo su un massimo di uno. Si rimette com'era appena
    // il test ha finito di misurare, così il secondo elemento può partire davvero.
    const host = h.host as unknown as {
      maxConcurrentTurns: number;
      getActiveTurnCount: () => number;
    };
    const realMax = host.maxConcurrentTurns;
    const realCount = host.getActiveTurnCount.bind(h.host);
    let saturated = true;
    Object.defineProperty(h.host, "maxConcurrentTurns", {
      get: () => (saturated ? 1 : realMax),
      configurable: true,
    });
    Object.defineProperty(h.host, "getActiveTurnCount", {
      get: () => (saturated ? () => 1 : realCount),
      configurable: true,
    });

    const held = await h.post("c-2", "aspetto il tetto");
    expect(held.status).toBe(202);
    const heldBody = (await held.json()) as {
      delivery: { status: string; holdReason: string | null; position: number | null };
    };
    expect(heldBody.delivery.status).toBe("queued");
    expect(heldBody.delivery.holdReason).toBe("server-busy");
    expect(heldBody.delivery.position).toBe(1);

    // Nessun turno, nessun messaggio: la richiesta aspetta, non fallisce.
    expect(h.turnRows("c-2")).toHaveLength(0);
    expect(h.messageRows("c-2")).toHaveLength(0);

    // Lo slot si libera: il drain del turno finito riprende **anche** le altre chat
    // ferme per `server-busy`, senza aspettare un messaggio nuovo.
    saturated = false;
    h.releaseFirstTurn();
    await (await first).text();
    await waitFor(() => h.turnRows("c-2").length === 1);
    await waitFor(() => h.turnRows("c-2").every((t) => t.status !== "running"));
    expect(h.turnRows("c-2")[0]?.status).toBe("completed");
  });

  test("tetto per chat: la cinquantunesima risposta è `429` con il numero, non un troncamento", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);

    for (let i = 0; i < MAX_CHAT_QUEUE_ITEMS; i += 1) {
      const result = enqueueChatMessage(tdb.db, {
        chatId: "c-1",
        userId: "u1",
        text: `messaggio ${i}`,
      });
      expect(result.ok).toBe(true);
    }

    const overflow = enqueueChatMessage(tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: "uno di troppo",
    });
    expect(overflow).toEqual({ ok: false, reason: "full" });

    // Nulla è stato scritto: il rifiuto è esplicito, non una perdita silenziosa.
    expect(
      tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, "c-1")).all(),
    ).toHaveLength(MAX_CHAT_QUEUE_ITEMS);
  });

  test("snapshot: posizioni 1..n, l'elemento in corso non ha posizione, il terminale non compare", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb);

    for (const text of ["a", "b", "c"]) {
      enqueueChatMessage(tdb.db, { chatId: "c-1", userId: "u1", text });
    }

    const first = claimNextQueueItem(tdb.db, { chatId: "c-1" })!;
    expect(first.text).toBe("a");

    const snapshot = readQueueSnapshot(tdb.db, "c-1");
    expect(snapshot.waiting).toBe(2);
    expect(snapshot.items.map((item) => [item.text, item.position])).toEqual([
      ["a", null],
      ["b", 1],
      ["c", 2],
    ]);

    finishQueueItem(tdb.db, { itemId: first.id, status: "completed" });
    const after = readQueueSnapshot(tdb.db, "c-1");
    expect(after.items.map((item) => item.text)).toEqual(["b", "c"]);
    expect(after.items.map((item) => item.position)).toEqual([1, 2]);
  });

  test("SSE: un client che non conosce i nuovi eventi continua a funzionare (li riceve e li ignora)", async () => {
    const h = createHarness({ slowFirstTurn: true });
    const chatId = "c-1";

    const first = h.post(chatId, "primo");
    await waitFor(() => h.turnRows(chatId).length === 1);
    await h.post(chatId, "secondo", { clientMessageId: "sse-1" });

    h.releaseFirstTurn();
    const res = await first;
    const events = parseSseText(await res.text());
    // Gli eventi esistenti ci sono ancora, nell'ordine di sempre.
    expect(events.map((ev) => ev.event)).toContain("turn_start");
    expect(events.map((ev) => ev.event)).toContain("turn_end");
    // E i nuovi arrivano **dopo** `turn_end`: la fotografia è quella del drain, non quella
    // letta prima del commit.
    const turnEndIndex = events.findIndex((ev) => ev.event === "turn_end");
    const queueIndex = events.findIndex((ev) => ev.event === "queue_changed");
    expect(queueIndex).toBeGreaterThan(turnEndIndex);

    const delivery = events.find((ev) => ev.event === "delivery_updated");
    expect(delivery?.data).toMatchObject({ status: "running", clientMessageId: "sse-1" });

    await waitFor(() => h.turnRows(chatId).length === 2);
  });
});
