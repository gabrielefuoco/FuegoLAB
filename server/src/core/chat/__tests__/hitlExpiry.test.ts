/**
 * Ticket 146 — scadenza delle proposte HITL **per evento**, non per orologio.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - archiviare la chat porta a `expired` tutte le sue `pending` **nella stessa
 *   transazione** dell'update; il ripristino (`archived: false`) non le riapre;
 * - un **nuovo turno** scade le `pending` dei turni precedenti nella stessa transazione
 *   del turno: se il turno non nasce (chat occupata) non scade niente, mai stati intermedi;
 * - `steer` **non** fa scadere nulla: entra nello stesso turno, il contesto non cambia;
 * - `pendingCount` conta solo `status = 'pending'`: le scadute non fanno pallino;
 * - conferma (o scarto) su una scaduta → `409 HITL_CONFLICT` con `currentAction`, anche
 *   ripetendo la stessa `requestId` (la scadenza non è un esito della richiesta: niente 200
 *   su una card che l'utente non può più confermare).
 */
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../../auth/types";
import * as coreSchema from "../../db/schema";
import { chatSessions, pendingActions } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession, type FakeTurnConfig } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defineHitlHandler, proposePendingAction } from "../../hitl";
import { createHitlRoutes } from "../../hitl/routes";
import { startDurableTurn } from "../turns";
import { createChatRoutes } from "../routes";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const APP_ID = "expiry";
const AGENT_ID = "worker";
const ACTION_TYPE = "expiry.log";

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
  hitlHandlers: {
    [ACTION_TYPE]: defineHitlHandler({
      payloadSchema: Type.Object({ note: Type.String() }),
      commit: () => ({ ok: true }),
    }),
  },
  mountRoutes: () => {},
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

interface Harness {
  app: Hono<AppEnv>;
  tdb: TempTestDb;
  host: PiSessionHost;
  newChat: (userId?: string) => Promise<string>;
  post: (chatId: string, content: string) => Promise<Response>;
  patchChat: (chatId: string, body: unknown) => Promise<Response>;
  actionRows: (chatId: string) => Array<typeof pendingActions.$inferSelect>;
  cleanup: () => void;
}

function createHarness(options: { turn?: () => FakeTurnConfig } = {}): Harness {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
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
      heartbeatIntervalMs: 60_000,
    }),
  );
  app.route(
    "/api",
    createHitlRoutes({
      database: tdb.hitlDb,
      getApp: (id) => (id === APP_ID ? appDef : undefined),
    }),
  );

  return {
    app,
    tdb,
    host,
    newChat: async (userId = "u1") => {
      const res = await app.request(`/api/apps/${APP_ID}/chats`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": userId },
        body: JSON.stringify({ agentId: AGENT_ID }),
      });
      return ((await res.json()) as { id: string }).id;
    },
    post: async (chatId, content) =>
      await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "u1" },
        body: JSON.stringify({ content }),
      }),
    patchChat: async (chatId, body) =>
      await app.request(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-test-user": "u1" },
        body: JSON.stringify(body),
      }),
    actionRows: (chatId) =>
      tdb.db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.chatId, chatId))
        .all(),
    cleanup: () => {
      host.disposeAll();
      tdb.cleanup();
    },
  };
}

function seedChat(
  tdb: TempTestDb,
  params: { id: string; userId?: string },
): void {
  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values({
      id: params.id,
      userId: params.userId ?? "u1",
      appId: APP_ID,
      agentId: AGENT_ID,
      title: params.id,
      piSessionPath: `${params.userId ?? "u1"}/${APP_ID}/${AGENT_ID}/${params.id}`,
      archived: false,
      lastSeq: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function propose(
  tdb: TempTestDb,
  params: { chatId: string; turnId: string; note?: string },
): PendingAction {
  return proposePendingAction(
    {
      userId: "u1",
      appId: APP_ID,
      chatId: params.chatId,
      turnId: params.turnId,
      actionType: ACTION_TYPE,
      payload: { note: params.note ?? "nota" },
    },
    { database: tdb.hitlDb },
  ).action;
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

describe("ticket 146 — scadenza delle proposte HITL", () => {
  test("archiviare la chat scade le sue pending; il ripristino non le riapre e le altre chat non sono toccate", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    const otherChatId = await h.newChat();

    const a1 = propose(h.tdb, { chatId, turnId: "turn-1" });
    const a2 = propose(h.tdb, { chatId, turnId: "turn-2" });
    const other = propose(h.tdb, { chatId: otherChatId, turnId: "turn-1" });

    const archived = await h.patchChat(chatId, { archived: true });
    expect(archived.status).toBe(200);
    expect(((await archived.json()) as { archived: boolean }).archived).toBe(
      true,
    );

    const rows = h.actionRows(chatId);
    expect(rows.map((r) => r.status)).toEqual(["expired", "expired"]);
    for (const row of rows) {
      expect(row.resolvedAt).toBeInstanceOf(Date);
    }

    // Le proposte di un'altra chat non c'entrano niente.
    expect(
      h.actionRows(otherChatId).find((r) => r.id === other.id)?.status,
    ).toBe("pending");

    // Ripristino: le scadute restano scadute.
    const restored = await h.patchChat(chatId, { archived: false });
    expect(restored.status).toBe(200);
    expect(h.actionRows(chatId).map((r) => r.status)).toEqual([
      "expired",
      "expired",
    ]);

    // `pendingCount` conta solo `pending`: la chat scaduta non fa più pallino.
    const list = (await (await h.app.request(`/api/apps/${APP_ID}/chats`))
      .json()) as Array<{ id: string; pendingCount: number }>;
    expect(list.find((c) => c.id === chatId)?.pendingCount).toBe(0);
    expect(list.find((c) => c.id === otherChatId)?.pendingCount).toBe(1);
    expect(a1.id).not.toBe(a2.id);
  });

  test("un nuovo turno scade le pending dei turni precedenti; quelle del nuovo turno restano valide", async () => {
    const h = createHarness();
    const chatId = await h.newChat();

    const old = propose(h.tdb, { chatId, turnId: "turn-old" });

    const res = await h.post(chatId, "nuovo turno");
    expect(res.status).toBe(200);
    await res.text();

    const row = h.actionRows(chatId).find((r) => r.id === old.id)!;
    expect(row.status).toBe("expired");
    expect(row.resolvedAt).toBeInstanceOf(Date);

    // Il turno nuovo è nato e la sua proposta resta confermabile.
    const turn = h.tdb.db
      .select()
      .from(coreSchema.chatTurns)
      .where(eq(coreSchema.chatTurns.chatId, chatId))
      .get()!;
    expect(turn.status).toBe("completed");
    const fresh = propose(h.tdb, { chatId, turnId: turn.id });
    expect(
      h.actionRows(chatId).find((r) => r.id === fresh.id)?.status,
    ).toBe("pending");
  });

  test("se il turno non nasce (chat occupata) non scade niente: nessuno stato intermedio", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, { id: "c-atomic" });

    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-1",
        chatId: "c-atomic",
        userId: "u1",
        messageId: "m-1",
        content: "primo",
      }).ok,
    ).toBe(true);

    const pending = propose(tdb, { chatId: "c-atomic", turnId: "turn-1" });

    // Secondo turno rifiutato dal mutex del DB: la scadenza è nella stessa transazione,
    // quindi non è avvenuta.
    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-2",
        chatId: "c-atomic",
        userId: "u1",
        messageId: "m-2",
        content: "secondo",
      }),
    ).toEqual({ ok: false, reason: "already_running" });

    const row = tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, pending.id))
      .get()!;
    expect(row.status).toBe("pending");
    expect(row.resolvedAt).toBeNull();
  });

  test("un turno di risveglio (keepPending) non fa scadere le proposte degli altri turni", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, { id: "c-wake" });

    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-1",
        chatId: "c-wake",
        userId: "u1",
        messageId: "m-1",
        content: "primo",
      }).ok,
    ).toBe(true);
    const pending = propose(tdb, { chatId: "c-wake", turnId: "turn-1" });
    const chiudi = (turnId: string) =>
      tdb.db
        .update(coreSchema.chatTurns)
        .set({ status: "completed", finishedAt: new Date() })
        .where(eq(coreSchema.chatTurns.id, turnId))
        .run();
    chiudi("turn-1");

    // Il risveglio di uno slave non è una richiesta della persona: la card resta valida.
    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-wake",
        chatId: "c-wake",
        userId: "u1",
        messageId: "m-2",
        content: "[slave] ha finito",
        clientMessageId: "slave:run-1:done:msg-1",
        keepPending: true,
      }).ok,
    ).toBe(true);
    expect(
      tdb.db.select().from(pendingActions).where(eq(pendingActions.id, pending.id)).get()!
        .status,
    ).toBe("pending");

    // Un turno normale, invece, la scade come sempre.
    chiudi("turn-wake");
    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-3",
        chatId: "c-wake",
        userId: "u1",
        messageId: "m-3",
        content: "terzo",
      }).ok,
    ).toBe(true);
    expect(
      tdb.db.select().from(pendingActions).where(eq(pendingActions.id, pending.id)).get()!
        .status,
    ).toBe("expired");
  });

  test("steer non fa scadere nulla: il messaggio entra nello stesso turno", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const h = createHarness({
      turn: () => ({
        onPrompt: async () => {
          await gate;
        },
      }),
    });
    const chatId = await h.newChat();

    const first = h.post(chatId, "primo");
    await waitFor(() => h.actionRows(chatId).length === 0 && h.host.getActiveTurnId("u1", chatId) !== null);
    const activeTurnId = h.host.getActiveTurnId("u1", chatId)!;

    const early = propose(h.tdb, { chatId, turnId: activeTurnId });

    // Steer: stesso turno, nessuna scadenza.
    const steer = await h.post(chatId, "intendevo un'altra cosa");
    expect(steer.status).toBe(200);
    await steer.text();

    const row = h.actionRows(chatId).find((r) => r.id === early.id)!;
    expect(row.status).toBe("pending");
    expect(row.turnId).toBe(activeTurnId);
    expect(h.tdb.db
      .select()
      .from(coreSchema.chatTurns)
      .where(eq(coreSchema.chatTurns.chatId, chatId))
      .all()).toHaveLength(1);

    release();
    await (await first).text();
  });

  test("confirm e reject su una scaduta → 409 HITL_CONFLICT con currentAction, anche ripetendo la requestId", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    const action = propose(h.tdb, { chatId, turnId: "turn-1" });

    const archived = await h.patchChat(chatId, { archived: true });
    expect(archived.status).toBe(200);

    const confirmHeaders = {
      "content-type": "application/json",
      "x-test-user": "u1",
      "Idempotency-Key": "req-1",
    };
    const body = JSON.stringify({
      payload: { note: "nota" },
      requestId: "req-1",
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await h.app.request(`/api/actions/${action.id}/confirm`, {
        method: "POST",
        headers: confirmHeaders,
        body,
      });
      expect(res.status).toBe(409);
      const error = (await res.json()) as {
        code: string;
        message: string;
        currentAction?: PendingAction;
      };
      expect(error.code).toBe("HITL_CONFLICT");
      expect(error.message).toContain("scaduta");
      expect(error.currentAction?.id).toBe(action.id);
      expect(error.currentAction?.status).toBe("expired");
    }

    const rejectRes = await h.app.request(`/api/actions/${action.id}/reject`, {
      method: "POST",
      headers: { "x-test-user": "u1", "Idempotency-Key": "req-2" },
    });
    expect(rejectRes.status).toBe(409);
    const rejectError = (await rejectRes.json()) as { code: string };
    expect(rejectError.code).toBe("HITL_CONFLICT");

    // Nessun effetto collaterale: la riga è ancora `expired` e senza risultato.
    const row = h.actionRows(chatId).find((r) => r.id === action.id)!;
    expect(row.status).toBe("expired");
    expect(row.resultJson).toBeNull();
  });
});

/** Sanity: la migration applicata non conosce il CHECK sullo stato (enum solo TS). */
describe("ticket 146 — enum `status` solo lato TypeScript", () => {
  test("la colonna accetta `expired` senza migrazione: il CHECK non esiste", () => {
    const sqlite = new Database(":memory:");
    cleanups.push(() => {
      sqlite.close(false);
    });
    const db = drizzle(sqlite, { schema: coreSchema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });

    const ddl = sqlite
      .query<{ sql: string }, []>(
        "SELECT sql FROM sqlite_master WHERE name = 'pending_actions'",
      )
      .get()!;
    expect(ddl.sql).not.toContain("CHECK");
  });
});
