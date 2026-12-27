import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../../auth/types";
import { CORE_TOOL_LABELS } from "../../attachments/readTool";
import { createAutomationRoutes } from "../../automation/routes";
import { resetQueueDrainState } from "../../chat/queueDrain";
import { createChatRoutes } from "../../chat/routes";
import { runHeadlessTurn } from "../../chat/headlessTurn";
import { finishDurableTurn, startDurableTurn } from "../../chat/turns";
import { applyGuardedMigrations, readJournalEntries } from "../../db/migrationGuard";
import {
  chatMessages,
  chatQueue,
  chatSessions,
  chatTurns,
  hitlWaits,
  instanceMembers,
  instances,
  pendingActions,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition, ToolContext } from "../../registry/types";
import { createTempTestDb, MIGRATIONS_DIR, type TempTestDb } from "../../testing/db";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { defineHitlHandler } from "../handlerTypes";
import { createHitlRoutes } from "../routes";
import { proposePendingAction } from "../propose";
import {
  HITL_STATUS_TOOL,
  HITL_TOOL_NAMES,
  HITL_WAIT_TOOL,
  createHitlTools,
} from "../tools";
import { listOpenHitlWaits } from "../waits";

const cleanups: Array<() => void> = [];
afterEach(() => {
  resetQueueDrainState();
  while (cleanups.length > 0) cleanups.pop()!();
});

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

const APP_ID = "async-hitl";
const AGENT_ID = "worker";
const ACTION_TYPE = "test.item";
/** Card `post` (ticket film-v2/01): non apre attese, resta lì per l'utente. */
const POST_ACTION_TYPE = "test.post";

const ItemPayload = Type.Object({
  name: Type.String({ minLength: 1 }),
  rejectFail: Type.Optional(Type.Boolean()),
});

const testApp: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Worker",
      systemPrompt: "Test",
      toolbox: {},
      createTools: () => [],
    },
  },
  hitlHandlers: {
    [ACTION_TYPE]: defineHitlHandler({
      payloadSchema: ItemPayload,
      commit: (_tx, _plan, ctx) => ({
        savedName: (ctx.editedPayload as { name: string }).name,
        ok: true,
      }),
    }),
    [POST_ACTION_TYPE]: defineHitlHandler({
      nature: "post",
      payloadSchema: ItemPayload,
      commit: (_tx, _plan, ctx) => ({
        savedName: (ctx.editedPayload as { name: string }).name,
        ok: true,
      }),
    }),
  },
  mountRoutes: () => {},
};

interface AsyncHarness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  host: PiSessionHost;
  prompts: string[];
  observedTools: string[][];
  createChat: (opts?: { userId?: string; instanceId?: string | null }) => string;
  propose: (opts: {
    chatId: string;
    turnId: string;
    name: string;
    userId?: string;
    instanceId?: string | null;
    actionType?: string;
  }) => string;
  runTool: (
    toolName: string,
    ctx: Partial<ToolContext> & { chatId: string; turnId: string },
    input: unknown,
  ) => Promise<string>;
}

function createHarness(): AsyncHarness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: "u1", name: "Alice", email: "alice@example.com" },
    { id: "u2", name: "Bob", email: "bob@example.com" },
  ]);

  const prompts: string[] = [];
  const observedTools: string[][] = [];

  const host = new PiSessionHost({
    db: tdb.db,
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames }) => {
      observedTools.push([...allowedToolNames]);
      return new FakeAgentSession({
        activeToolNames: allowedToolNames,
        onPrompt: async ({ text }) => {
          prompts.push(text);
        },
      });
    },
  });
  cleanups.push(() => host.disposeAll());

  const getApp = (id: string) => (id === APP_ID ? testApp : undefined);

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    const uid = c.req.header("x-test-user") || "u1";
    c.set("user", makeFakeSessionUser(uid));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db: tdb.db,
      sessionHost: host,
      getApp,
      dataDir: tdb.dataDir,
      heartbeatIntervalMs: 60_000,
    }),
  );
  app.route(
    "/api",
    createHitlRoutes({
      database: tdb.hitlDb,
      getApp,
      wake: { sessionHost: host, getApp, dataDir: tdb.dataDir },
    }),
  );
  app.route(
    "/api",
    createAutomationRoutes({
      db: tdb.db,
      sessionHost: host,
      getApp,
      dataDir: tdb.dataDir,
      env: {
        enabled: true,
        requestsPerHour: 100,
        agents: null,
      },
    }),
  );

  const createChat = (opts: { userId?: string; instanceId?: string | null } = {}) => {
    const chatId = crypto.randomUUID();
    const now = new Date();
    tdb.db
      .insert(chatSessions)
      .values({
        id: chatId,
        userId: opts.userId ?? "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        instanceId: opts.instanceId ?? null,
        title: "Chat HITL",
        piSessionPath: `sessions/${chatId}.jsonl`,
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return chatId;
  };

  const propose = (opts: {
    chatId: string;
    turnId: string;
    name: string;
    userId?: string;
    instanceId?: string | null;
    actionType?: string;
  }) => {
    return proposePendingAction(
      {
        userId: opts.userId ?? "u1",
        instanceId: opts.instanceId ?? null,
        proposedBy: opts.userId ?? "u1",
        appId: APP_ID,
        chatId: opts.chatId,
        turnId: opts.turnId,
        actionType: opts.actionType ?? ACTION_TYPE,
        payload: { name: opts.name },
      },
      { database: tdb.hitlDb, getApp },
    ).action.id;
  };

  const runTool = async (
    toolName: string,
    ctx: Partial<ToolContext> & { chatId: string; turnId: string },
    input: unknown,
  ): Promise<string> => {
    const fullCtx: ToolContext = {
      userId: ctx.userId ?? "u1",
      appId: ctx.appId ?? APP_ID,
      agentId: ctx.agentId ?? AGENT_ID,
      chatId: ctx.chatId,
      turnId: ctx.turnId,
      chatInstanceId: ctx.chatInstanceId ?? null,
      emitHitlProposed: () => {},
    };
    const tool = createHitlTools({
      ctx: fullCtx,
      database: tdb.hitlDb,
      getApp,
    }).find((t) => t.name === toolName);
    if (!tool) throw new Error(`Tool ${toolName} mancante`);
    const res = await tool.execute(
      "tc-1",
      input as never,
      undefined,
      undefined,
      undefined as never,
    );
    return (res as { content: Array<{ text?: string }> }).content
      .map((p) => p.text ?? "")
      .join("\n");
  };

  return { tdb, app, host, prompts, observedTools, createChat, propose, runTool };
}

function createCompletedTurn(
  tdb: TempTestDb,
  params: { chatId: string; turnId: string; userId?: string; content?: string },
) {
  const started = startDurableTurn(tdb.db, {
    turnId: params.turnId,
    chatId: params.chatId,
    userId: params.userId ?? "u1",
    messageId: `${params.turnId}-m`,
    content: params.content ?? "proponi",
  });
  expect(started.ok).toBe(true);
  expect(
    finishDurableTurn(tdb.db, { turnId: params.turnId, status: "completed" }),
  ).toBe(true);
}

describe("HITL asincrono — hitl_status", () => {
  test("restituisce pending → confirmed/rejected/expired con result e label", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const a1 = h.propose({ chatId, turnId: "turn-1", name: "Scheda Forza" });
    const a2 = h.propose({ chatId, turnId: "turn-1", name: "Scheda Cardio" });
    const a3 = h.propose({ chatId, turnId: "turn-1", name: "Scheda Scaduta" });

    // Stato iniziale: tutte pending, senza result
    const initial = JSON.parse(
      await h.runTool(HITL_STATUS_TOOL, { chatId, turnId: "turn-1" }, {}),
    ) as {
      count: number;
      actions: Array<{
        id: string;
        actionType: string;
        status: string;
        label: string | null;
        result?: unknown;
      }>;
    };
    expect(initial.count).toBe(3);
    expect(initial.actions.every((a) => a.status === "pending")).toBe(true);
    expect(initial.actions.find((a) => a.id === a1)?.label).toBe("Scheda Forza");
    expect(initial.actions.find((a) => a.id === a1)?.result).toBeUndefined();

    // Conferma a1, rifiuta a2, scadi a3
    const cRes = await h.app.request(`/api/actions/${a1}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ payload: { name: "Scheda Forza" } }),
    });
    expect(cRes.status).toBe(200);

    const rRes = await h.app.request(`/api/actions/${a2}/reject`, {
      method: "POST",
      headers: { "x-test-user": "u1" },
    });
    expect(rRes.status).toBe(200);

    h.tdb.db
      .update(pendingActions)
      .set({ status: "expired", resolvedAt: new Date() })
      .where(eq(pendingActions.id, a3))
      .run();

    const after = JSON.parse(
      await h.runTool(
        HITL_STATUS_TOOL,
        { chatId, turnId: "turn-1" },
        { ids: [a1, a2, a3] },
      ),
    ) as {
      count: number;
      actions: Array<{
        id: string;
        actionType: string;
        status: string;
        label: string | null;
        result: unknown;
      }>;
    };

    expect(after.count).toBe(3);
    const r1 = after.actions.find((a) => a.id === a1)!;
    expect(r1.status).toBe("confirmed");
    expect(r1.actionType).toBe(ACTION_TYPE);
    expect(r1.label).toBe("Scheda Forza");
    expect(r1.result).toEqual({ savedName: "Scheda Forza", ok: true });

    const r2 = after.actions.find((a) => a.id === a2)!;
    expect(r2.status).toBe("rejected");
    expect(r2.result).toBeNull();

    const r3 = after.actions.find((a) => a.id === a3)!;
    expect(r3.status).toBe("expired");
    expect(r3.result).toBeNull();
  });

  test("visibilità: azione di un'altra chat o di un altro utente non visibile; membro istanza sì", async () => {
    const h = createHarness();
    const chatA = h.createChat({ userId: "u1" });
    const chatB = h.createChat({ userId: "u1" });
    const chatOtherUser = h.createChat({ userId: "u2" });

    const actionA = h.propose({ chatId: chatA, turnId: "t-1", name: "In Chat A" });
    const actionB = h.propose({ chatId: chatB, turnId: "t-1", name: "In Chat B" });
    const actionU2 = h.propose({
      chatId: chatOtherUser,
      turnId: "t-1",
      name: "Di Bob",
      userId: "u2",
    });

    // Da chatA: actionB (altra chat dello stesso utente) e actionU2 non sono visibili
    const out = JSON.parse(
      await h.runTool(
        HITL_STATUS_TOOL,
        { chatId: chatA, turnId: "t-1", userId: "u1" },
        { ids: [actionA, actionB, actionU2] },
      ),
    ) as {
      count: number;
      actions: Array<{ id: string }>;
      notFoundIds?: string[];
    };
    expect(out.actions.map((a) => a.id)).toEqual([actionA]);
    expect(out.notFoundIds).toEqual([actionB, actionU2]);

    // Anche omettendo gli id: ritorna solo le azioni di chatA
    const recent = JSON.parse(
      await h.runTool(HITL_STATUS_TOOL, { chatId: chatA, turnId: "t-1", userId: "u1" }, {}),
    ) as { actions: Array<{ id: string }> };
    expect(recent.actions.map((a) => a.id)).toEqual([actionA]);

    // Istanza condivisa: u1 e u2 membri -> u2 in sharedChat vede la proposta
    const now = new Date();
    h.tdb.db
      .insert(instances)
      .values({ id: "inst-shared", appId: APP_ID, name: "Shared", createdAt: now })
      .run();
    h.tdb.db
      .insert(instanceMembers)
      .values([
        { instanceId: "inst-shared", userId: "u1", role: "owner" },
        { instanceId: "inst-shared", userId: "u2", role: "member" },
      ])
      .run();
    const sharedChat = h.createChat({ userId: "u1", instanceId: "inst-shared" });
    const sharedAction = h.propose({
      chatId: sharedChat,
      turnId: "t-s",
      name: "Condivisa",
      userId: "u1",
      instanceId: "inst-shared",
    });

    const seenByBob = JSON.parse(
      await h.runTool(
        HITL_STATUS_TOOL,
        { chatId: sharedChat, turnId: "t-s", userId: "u2", chatInstanceId: "inst-shared" },
        { actionId: sharedAction },
      ),
    ) as { count: number; actions: Array<{ id: string }> };
    expect(seenByBob.count).toBe(1);
    expect(seenByBob.actions[0]!.id).toBe(sharedAction);
  });
});

describe("HITL asincrono — hitl_wait e risveglio", () => {
  test("apre l'attesa, conferma → messaggio accodato + turno parte con esito + hidden (il risveglio non conta come messaggio utente)", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const a1 = h.propose({ chatId, turnId: "turn-1", name: "Piano A" });
    const a2 = h.propose({ chatId, turnId: "turn-1", name: "Altra Card" });

    const waitOutput = await h.runTool(
      HITL_WAIT_TOOL,
      { chatId, turnId: "turn-1" },
      { actionId: a1, note: "crea anche il promemoria dopo" },
    );
    const waits = listOpenHitlWaits(h.tdb.hitlDb, chatId);
    expect(waits).toHaveLength(1);
    expect(waits[0]!.actionId).toBe(a1);
    expect(waitOutput).toContain(waits[0]!.id);
    expect(waitOutput).toContain("CHIUDI IL TURNO");

    // Chiamata ripetuta sulla stessa azione pending è idempotente (niente duplicati)
    await h.runTool(HITL_WAIT_TOOL, { chatId, turnId: "turn-1" }, { actionId: a1 });
    expect(listOpenHitlWaits(h.tdb.hitlDb, chatId)).toHaveLength(1);

    // Conferma tramite HTTP POST /api/actions/:id/confirm
    const res = await h.app.request(`/api/actions/${a1}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ payload: { name: "Piano A" } }),
    });
    expect(res.status).toBe(200);

    // Il turno di risveglio parte tramite coda + FakeAgentSession
    await waitFor(() => h.prompts.length === 1);
    const prompt = h.prompts[0]!;
    expect(prompt).toContain("[sistema] Risveglio attesa HITL");
    expect(prompt).toContain("CONFERMATA");
    expect(prompt).toContain("Piano A");
    expect(prompt).toContain('"savedName":"Piano A"');
    expect(prompt).toContain("crea anche il promemoria dopo");

    // L'attesa è chiusa come woken
    const row = h.tdb.db
      .select()
      .from(hitlWaits)
      .where(eq(hitlWaits.id, waits[0]!.id))
      .get()!;
    expect(row.closedReason).toBe("woken");
    expect(row.closedAt).not.toBeNull();

    // L'altra card pending NON è stata toccata dal turno di risveglio: il messaggio del
    // risveglio è `hidden` e non conta come «messaggio utente dopo la card».
    const other = h.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, a2))
      .get()!;
    expect(other.status).toBe("pending");

    // Il messaggio utente sintetico di risveglio in chat_messages è hidden: true
    const queueRows = h.tdb.db
      .select()
      .from(chatQueue)
      .where(eq(chatQueue.chatId, chatId))
      .all();
    expect(queueRows).toHaveLength(1);
    expect(queueRows[0]!.clientMessageId).toBe(`hitl:${waits[0]!.id}`);

    const wakeUserMsg = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.clientMessageId, `hitl:${waits[0]!.id}`))
      .get()!;
    expect(wakeUserMsg.hidden).toBe(true);
  });

  test("hitl_wait su una card post: non apre attese e dice all'agente che è un post", async () => {
    // Ticket film-v2/01: una `post` non è una domanda — resta in chat per l'utente e non
    // c'è niente da aspettare: aprire un'attesa lascerebbe l'agente appeso a un risveglio
    // che (giustamente) non arriverà mai da un hitl_wait su un post.
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });
    const post = h.propose({
      chatId,
      turnId: "turn-1",
      name: "Voti da dare",
      actionType: POST_ACTION_TYPE,
    });

    const output = await h.runTool(
      HITL_WAIT_TOOL,
      { chatId, turnId: "turn-1" },
      { actionId: post },
    );
    expect(listOpenHitlWaits(h.tdb.hitlDb, chatId)).toHaveLength(0);
    expect(output).toContain("post");
    expect(output).not.toContain("CHIUDI IL TURNO ADESSO");
    expect(
      h.tdb.db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.id, post))
        .get()!.status,
    ).toBe("pending");
  });

  test("hitl_wait misto: apre l'attesa solo sulle confirm e nomina i post senza aspettarli", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });
    const post = h.propose({
      chatId,
      turnId: "turn-1",
      name: "Voti da dare",
      actionType: POST_ACTION_TYPE,
    });
    const confirm = h.propose({ chatId, turnId: "turn-1", name: "Cancella profilo" });

    const output = await h.runTool(
      HITL_WAIT_TOOL,
      { chatId, turnId: "turn-1" },
      { ids: [post, confirm] },
    );
    const waits = listOpenHitlWaits(h.tdb.hitlDb, chatId);
    expect(waits).toHaveLength(1);
    expect(waits[0]!.actionId).toBe(confirm);
    expect(output).toContain("CHIUDI IL TURNO ADESSO");
    expect(output).toContain("post");
  });

  test("rifiuto → risveglia con esito ANNULLATA", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const actionId = h.propose({ chatId, turnId: "turn-1", name: "Da Rifiutare" });
    await h.runTool(HITL_WAIT_TOOL, { chatId, turnId: "turn-1" }, { actionId });

    const res = await h.app.request(`/api/actions/${actionId}/reject`, {
      method: "POST",
      headers: { "x-test-user": "u1" },
    });
    expect(res.status).toBe(200);

    await waitFor(() => h.prompts.length === 1);
    expect(h.prompts[0]).toContain("[sistema] Risveglio attesa HITL");
    expect(h.prompts[0]).toContain("ANNULLATA dall'utente");
    expect(h.prompts[0]).toContain("Da Rifiutare");
  });

  test("nessuna attesa aperta → nessun messaggio accodato né turno di risveglio", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const actionId = h.propose({ chatId, turnId: "turn-1", name: "Senza Attesa" });

    const res = await h.app.request(`/api/actions/${actionId}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ payload: { name: "Senza Attesa" } }),
    });
    expect(res.status).toBe(200);

    await Bun.sleep(40);
    expect(h.prompts).toHaveLength(0);
    expect(
      h.tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, chatId)).all(),
    ).toHaveLength(0);
  });

  test("batch-confirm atomico e /api/v1/pending/:id/answer svegliano senza doppi risvegli", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const a1 = h.propose({ chatId, turnId: "turn-1", name: "Batch 1" });
    const a2 = h.propose({ chatId, turnId: "turn-1", name: "Batch 2" });
    const a3 = h.propose({ chatId, turnId: "turn-1", name: "Auto 3" });

    await h.runTool(
      HITL_WAIT_TOOL,
      { chatId, turnId: "turn-1" },
      { ids: [a1, a2, a3] },
    );
    expect(listOpenHitlWaits(h.tdb.hitlDb, chatId)).toHaveLength(3);

    // 1) batch-confirm atomic su a1, a2 -> un solo risveglio con entrambi
    const batchRes = await h.app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({
        mode: "atomic",
        requestId: "batch-req-1",
        items: [
          { id: a1, payload: { name: "Batch 1" } },
          { id: a2, payload: { name: "Batch 2" } },
        ],
      }),
    });
    expect(batchRes.status).toBe(200);
    await waitFor(() => h.prompts.length === 1);
    expect(h.prompts[0]).toContain("Batch 1");
    expect(h.prompts[0]).toContain("Batch 2");

    // Replay idempotente del batch NON deve svegliare di nuovo
    const replayRes = await h.app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({
        mode: "atomic",
        requestId: "batch-req-1",
        items: [
          { id: a1, payload: { name: "Batch 1" } },
          { id: a2, payload: { name: "Batch 2" } },
        ],
      }),
    });
    expect(replayRes.status).toBe(200);

    // 2) /api/v1/pending/:id/answer su a3 -> sveglia anche a3
    const answerRes = await h.app.request(`/api/v1/pending/${a3}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ decision: "reject" }),
    });
    expect(answerRes.status).toBe(200);
    await waitFor(() => h.prompts.length === 2);
    expect(h.prompts[1]).toContain("ANNULLATA");
    expect(h.prompts[1]).toContain("Auto 3");
    expect(listOpenHitlWaits(h.tdb.hitlDb, chatId)).toHaveLength(0);
  });

  test("hitl_wait su azione già decisa risponde in modo coerente e non apre un'attesa", async () => {
    const h = createHarness();
    const chatId = h.createChat();
    createCompletedTurn(h.tdb, { chatId, turnId: "turn-1" });

    const actionId = h.propose({ chatId, turnId: "turn-1", name: "Già Confermata" });
    await h.app.request(`/api/actions/${actionId}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ payload: { name: "Già Confermata" } }),
    });

    const out = await h.runTool(
      HITL_WAIT_TOOL,
      { chatId, turnId: "turn-1" },
      { actionId },
    );
    expect(out).toContain("già state decise");
    expect(out).toContain("confirmed");
    expect(out).toContain("Già Confermata");
    expect(out).toContain("NON chiudere il turno in attesa");
    expect(listOpenHitlWaits(h.tdb.hitlDb, chatId)).toHaveLength(0);
  });

  test("scadenza (superamento, archiviazione chat, require-answer) chiude le attese collegate senza svegliare", async () => {
    const h = createHarness();

    // Case A (ticket film-v2/01): non è più il turno nuovo a far scadere, ma la **nuova
    // card** proposta dall'agente dopo un messaggio utente (superamento).
    const chat1 = h.createChat();
    createCompletedTurn(h.tdb, { chatId: chat1, turnId: "t1" });
    const a1 = h.propose({ chatId: chat1, turnId: "t1", name: "Scade con superamento" });
    await h.runTool(HITL_WAIT_TOOL, { chatId: chat1, turnId: "t1" }, { actionId: a1 });
    expect(listOpenHitlWaits(h.tdb.hitlDb, chat1)).toHaveLength(1);

    // L'utente scrive: il turno nuovo da solo non scade niente, l'attesa resta aperta.
    const msgRes = await h.app.request(`/api/chats/${chat1}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ content: "Lascia perdere, cambia discorso" }),
    });
    expect(msgRes.status).toBe(200);
    await msgRes.text();
    expect(listOpenHitlWaits(h.tdb.hitlDb, chat1)).toHaveLength(1);

    // Arriva la nuova card dell'agente nello stesso turno appena aperto: superamento.
    const turns = h.tdb.db
      .select({ id: chatTurns.id })
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat1))
      .all();
    const currentTurn = turns[turns.length - 1]!.id;
    h.propose({ chatId: chat1, turnId: currentTurn, name: "La nuova" });

    expect(listOpenHitlWaits(h.tdb.hitlDb, chat1)).toHaveLength(0);
    const w1 = h.tdb.db
      .select()
      .from(hitlWaits)
      .where(eq(hitlWaits.actionId, a1))
      .get()!;
    expect(w1.closedReason).toBe("expired");
    expect(
      h.tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, chat1)).all(),
    ).toHaveLength(0);

    // Case B: archiviazione chat chiude l'attesa senza svegliare
    const chat2 = h.createChat();
    createCompletedTurn(h.tdb, { chatId: chat2, turnId: "t2" });
    const a2 = h.propose({ chatId: chat2, turnId: "t2", name: "Scade con archivio" });
    await h.runTool(HITL_WAIT_TOOL, { chatId: chat2, turnId: "t2" }, { actionId: a2 });
    const archRes = await h.app.request(`/api/chats/${chat2}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ archived: true }),
    });
    expect(archRes.status).toBe(200);
    expect(listOpenHitlWaits(h.tdb.hitlDb, chat2)).toHaveLength(0);
    const w2 = h.tdb.db
      .select()
      .from(hitlWaits)
      .where(eq(hitlWaits.actionId, a2))
      .get()!;
    expect(w2.closedReason).toBe("expired");

    // Case C: turno headless require-answer chiude l'attesa senza svegliare
    const chat3 = h.createChat();
    const t3 = "t3-routine";
    expect(
      startDurableTurn(h.tdb.db, {
        turnId: t3,
        chatId: chat3,
        userId: "u1",
        messageId: "m-t3",
        content: "run routine",
      }).ok,
    ).toBe(true);
    const a3 = h.propose({ chatId: chat3, turnId: t3, name: "Scade require-answer" });
    await h.runTool(HITL_WAIT_TOOL, { chatId: chat3, turnId: t3 }, { actionId: a3 });
    await runHeadlessTurn(
      {
        db: h.tdb.db,
        sessionHost: h.host,
        getApp: (id) => (id === APP_ID ? testApp : undefined),
        dataDir: h.tdb.dataDir,
      },
      {
        userId: "u1",
        appId: APP_ID,
        agentId: AGENT_ID,
        chatId: chat3,
        chatTitle: "Chat 3",
        turnId: t3,
        assistantMessageId: "asst-t3",
        content: "run routine",
        hitlPolicy: "require-answer",
      },
    );
    expect(listOpenHitlWaits(h.tdb.hitlDb, chat3)).toHaveLength(0);
    const w3 = h.tdb.db
      .select()
      .from(hitlWaits)
      .where(eq(hitlWaits.actionId, a3))
      .get()!;
    expect(w3.closedReason).toBe("expired");
  });

  test("tool disponibili a tutti gli agenti + etichette in CORE_TOOL_LABELS", async () => {
    const h = createHarness();
    for (const name of HITL_TOOL_NAMES) {
      expect(CORE_TOOL_LABELS[name]).toBeTruthy();
    }

    const chatId = h.createChat();
    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ content: "Ciao" }),
    });
    expect(res.status).toBe(200);
    await res.text();

    expect(h.observedTools[0]).toEqual(
      expect.arrayContaining([HITL_STATUS_TOOL, HITL_WAIT_TOOL]),
    );
  });
});

describe("migration 0024 hitl_waits", () => {
  test("applica la 0024 sopra la 0023 con when successivo e rispetta i cascade", () => {
    const entries = readJournalEntries(MIGRATIONS_DIR);
    const idx24 = entries.findIndex((e) => e.tag === "0024_hitl_waits");
    expect(idx24).toBeGreaterThan(0);
    const e24 = entries[idx24]!;
    const e23 = entries[idx24 - 1]!;
    expect(e23.tag).toBe("0023_artifacts_frontmatter");
    expect(e24.when).toBeGreaterThan(e23.when);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hitl-waits-mig-"));
    const migrationsFolder = path.join(dir, "drizzle");
    fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });
    const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
    };
    const removed = journal.entries.splice(idx24);
    const removedSql = removed.map((entry) => {
      const p = path.join(migrationsFolder, `${entry.tag}.sql`);
      const sql = fs.readFileSync(p, "utf8");
      fs.rmSync(p);
      return { entry, sql };
    });
    fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));

    const dbPath = path.join(dir, "app.db");
    const sqlite = new Database(dbPath, { create: true });
    sqlite.exec("PRAGMA foreign_keys = ON;");
    cleanups.push(() => {
      try {
        sqlite.close(true);
      } catch {
        try {
          sqlite.close(false);
        } catch {
          // already closed
        }
      }
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore WAL lock on Windows
      }
    });

    const db = drizzle(sqlite);
    applyGuardedMigrations({ sqlite, db }, { dbPath, migrationsFolder });
    expect(
      sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hitl_waits'")
        .get(),
    ).toBeNull();

    // Ripristina 0024 e applica
    for (const item of removedSql) {
      fs.writeFileSync(
        path.join(migrationsFolder, `${item.entry.tag}.sql`),
        item.sql,
      );
      journal.entries.push(item.entry);
    }
    fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));

    const applied = applyGuardedMigrations({ sqlite, db }, { dbPath, migrationsFolder });
    expect(applied.pending.map((e) => e.tag)).toEqual([
      "0024_hitl_waits",
      // La coda del journal viene ripristinata in blocco: dopo la 0024 ci sono la 0025 dei Libri,
      // la 0026 dei pin app e la 0027 dell'aspetto (D9).
      "0025_books_metadata",
      "0026_app_pins",
      "0027_appearance",
      "0028_fitness_rest_seconds",
      "0029_fitness_session_flags",
      "0030_places",
      "0031_fitness_vbt",
      "0032_fitness_vbt_backfill_slug",
    ]);
    expect(
      sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hitl_waits'")
        .get(),
    ).toBeTruthy();

    // Verifica cascade: cancellare la pending_action porta via la wait
    sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
      VALUES ('u1', 'Alice', 'a@example.com', 1, 1, 1);
      INSERT INTO chat_sessions
        (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at)
      VALUES ('c1', 'u1', 'books', 'librarian', 'C1', 'p', 0, 1, 1);
      INSERT INTO pending_actions
        (id, user_id, app_id, chat_id, turn_id, action_type, payload_json, status, created_at)
      VALUES ('pa1', 'u1', 'books', 'c1', 't1', 'book.upsert', '{}', 'pending', 1);
      INSERT INTO hitl_waits
        (id, user_id, app_id, agent_id, chat_id, opened_turn_id, action_id, note, opened_at)
      VALUES ('hw1', 'u1', 'books', 'librarian', 'c1', 't1', 'pa1', 'nota', 1);
    `);
    sqlite.exec("DELETE FROM pending_actions WHERE id = 'pa1';");
    expect(
      sqlite.query("SELECT COUNT(*) AS n FROM hitl_waits").get(),
    ).toEqual({ n: 0 });
  });
});
