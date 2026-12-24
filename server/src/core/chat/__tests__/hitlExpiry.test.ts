/**
 * Ticket 146 + ticket film-v2/01 — scadenza delle proposte HITL **per evento e per lettura**,
 * mai per un timer che gira da solo.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - archiviare la chat porta a `expired` tutte le sue `pending` (anche i `post`) **nella
 *   stessa transazione** dell'update; il ripristino (`archived: false`) non le riapre;
 * - un **nuovo turno** non scade più niente: una card `confirm` scade solo per
 *   **superamento** (nuova card dell'agente dopo un messaggio utente), o per TTL 24h se
 *   superata e indecisa, o a fine run di routine (`require-answer`);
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
import {
  CONFIRM_TTL_MS,
  expireOverdueConfirmActions,
} from "../../hitl/expiry";
import { createHitlRoutes } from "../../hitl/routes";
import { openHitlWait } from "../../hitl/waits";
import { listPendingHitlForUser } from "../../inbox/store";
import { finishDurableTurn, startDurableTurn } from "../turns";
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
/** Card `post` (ticket film-v2/01): non scade mai se non con l'archivio della chat. */
const POST_ACTION_TYPE = "expiry.post";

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
    [POST_ACTION_TYPE]: defineHitlHandler({
      nature: "post",
      payloadSchema: Type.Object({ note: Type.String() }),
      commit: () => ({ ok: true }),
    }),
  },
  mountRoutes: () => {},
};

const testGetApp = (id: string) => (id === APP_ID ? appDef : undefined);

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
      getApp: testGetApp,
      dataDir: tdb.dataDir,
      heartbeatIntervalMs: 60_000,
    }),
  );
  app.route(
    "/api",
    createHitlRoutes({
      database: tdb.hitlDb,
      getApp: testGetApp,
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
  params: {
    chatId: string;
    turnId: string;
    note?: string;
    actionType?: string;
  },
): PendingAction {
  return proposePendingAction(
    {
      userId: "u1",
      appId: APP_ID,
      chatId: params.chatId,
      turnId: params.turnId,
      actionType: params.actionType ?? ACTION_TYPE,
      payload: { note: params.note ?? "nota" },
    },
    // La natura (`confirm`/`post`) si risolve dall'handler registrato: senza `getApp`
    // anche una card `post` verrebbe trattata da `confirm`.
    { database: tdb.hitlDb, getApp: testGetApp },
  ).action;
}

/** Apre e chiude un turno vero: messaggio utente con `seq` e `turn_id` realistici. */
function runTurn(
  tdb: TempTestDb,
  chatId: string,
  turnId: string,
  content = "proponi",
): void {
  const started = startDurableTurn(tdb.db, {
    turnId,
    chatId,
    userId: "u1",
    messageId: `${turnId}-m`,
    content,
  });
  expect(started.ok).toBe(true);
  expect(finishDurableTurn(tdb.db, { turnId, status: "completed" })).toBe(true);
}

/** Retrodata la creazione di una card: serve a provare il TTL 24h senza `sleep`. */
function backdateAction(
  tdb: TempTestDb,
  actionId: string,
  ageMs: number,
): void {
  tdb.db
    .update(pendingActions)
    .set({ createdAt: new Date(Date.now() - ageMs) })
    .where(eq(pendingActions.id, actionId))
    .run();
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

  test("un nuovo turno da solo NON scade più le pending: la card resta confermabile finché l'agente non propone altro", async () => {
    // Ticket film-v2/01: la regola del ticket 146 («un turno nuovo scade i precedenti») è
    // stata sostituita dal **superamento** (vedi il test seguente). Scrivere «altro» in chat
    // non deve far sparire una card che l'utente stava ancora guardando.
    const h = createHarness();
    const chatId = await h.newChat();
    runTurn(h.tdb, chatId, "turn-1");

    const old = propose(h.tdb, { chatId, turnId: "turn-1" });

    const res = await h.post(chatId, "nuovo turno");
    expect(res.status).toBe(200);
    await res.text();

    const row = h.actionRows(chatId).find((r) => r.id === old.id)!;
    expect(row.status).toBe("pending");
    expect(row.resolvedAt).toBeNull();

    // E il turno nuovo può proporre una card sua, che convive con quella vecchia.
    const turn = h.tdb.db
      .select()
      .from(coreSchema.chatTurns)
      .where(eq(coreSchema.chatTurns.chatId, chatId))
      .orderBy(coreSchema.chatTurns.startedAt)
      .all();
    const fresh = propose(h.tdb, { chatId, turnId: turn[turn.length - 1]!.id });
    // La card vecchia è superata dalla nuova (dopo un messaggio utente) → scade qui.
    expect(h.actionRows(chatId).find((r) => r.id === old.id)?.status).toBe(
      "expired",
    );
    expect(h.actionRows(chatId).find((r) => r.id === fresh.id)?.status).toBe(
      "pending",
    );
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

    // Secondo turno rifiutato dal mutex del DB. Da ticket film-v2/01 il turno non scade
    // più niente, ma il mutex resta: se l'insert fallisce (chat occupata) non nasce niente
    // e la card resta `pending` com'era.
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

  test("un turno di risveglio (messaggio nascosto) non è un messaggio dell'utente: non scade e non supera nulla", () => {
    // Ticket film-v2/01: il `keepPending` del ticket 146 non esiste più (nessun turno
    // scade niente). Ciò che resta da garantire è che il messaggio `hidden` di un risveglio
    // non conti come «messaggio utente dopo la card» né per il superamento né per il TTL.
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, { id: "c-wake" });

    runTurn(tdb, "c-wake", "turn-1");
    const pending = propose(tdb, { chatId: "c-wake", turnId: "turn-1" });

    // Il risveglio di uno slave: turno vero, ma messaggio `hidden` (non una persona).
    expect(
      startDurableTurn(tdb.db, {
        turnId: "turn-wake",
        chatId: "c-wake",
        userId: "u1",
        messageId: "m-2",
        content: "[slave] ha finito",
        clientMessageId: "slave:run-1:done:msg-1",
        hidden: true,
      }).ok,
    ).toBe(true);
    expect(
      finishDurableTurn(tdb.db, { turnId: "turn-wake", status: "completed" }),
    ).toBe(true);

    // Anche con una card nuova in un turno successivo, la vecchia non è «superata»:
    // dopo di lei non c'è nessun messaggio di una persona.
    propose(tdb, { chatId: "c-wake", turnId: "turn-wake", note: "nuova" });
    expect(
      tdb.db.select().from(pendingActions).where(eq(pendingActions.id, pending.id)).get()!
        .status,
    ).toBe("pending");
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

/** GET /api/chats/:chatId/messages: le azioni (card) della chat come le vede il client. */
async function readChatActions(
  h: Harness,
  chatId: string,
): Promise<Array<{ id: string; status: string }>> {
  const res = await h.app.request(`/api/chats/${chatId}/messages`, {
    headers: { "x-test-user": "u1" },
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { actions: Array<{ id: string; status: string }> })
    .actions;
}

function actionStatus(tdb: TempTestDb, actionId: string): string | undefined {
  return tdb.db
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.id, actionId))
    .get()?.status;
}

/** L'id dell'ultimo turno della chat: quello che l'utente ha appena aperto. */
function lastTurnId(tdb: TempTestDb, chatId: string): string {
  const turns = tdb.db
    .select()
    .from(coreSchema.chatTurns)
    .where(eq(coreSchema.chatTurns.chatId, chatId))
    .orderBy(coreSchema.chatTurns.startedAt)
    .all();
  return turns[turns.length - 1]!.id;
}

function openWait(
  tdb: TempTestDb,
  params: { id: string; chatId: string; turnId: string; actionId: string },
): string {
  return openHitlWait(tdb.hitlDb, {
    id: params.id,
    userId: "u1",
    appId: APP_ID,
    agentId: AGENT_ID,
    chatId: params.chatId,
    openedTurnId: params.turnId,
    actionId: params.actionId,
  }).wait.id;
}

/**
 * Ticket film-v2/01 — la matrice delle nuove scadenze: `confirm` vs `post`, superamento,
 * persistenza assoluta, TTL 24h lazy. Un test per regola, ognuna con il suo contrario
 * accanto: una regola verificata da sola si può rompere senza che il rosso lo dica.
 */
describe("ticket film-v2/01 — natura delle card e nuove scadenze", () => {
  test("superamento: la nuova card dopo un messaggio utente scade le confirm dei turni precedenti (e chiude l'attesa); non tocca post né stesso turno", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    runTurn(h.tdb, chatId, "turn-1");
    const confirm = propose(h.tdb, { chatId, turnId: "turn-1", note: "la vecchia" });
    const post = propose(h.tdb, {
      chatId,
      turnId: "turn-1",
      note: "il post",
      actionType: POST_ACTION_TYPE,
    });
    const waitId = openWait(h.tdb, {
      id: "w-superseded",
      chatId,
      turnId: "turn-1",
      actionId: confirm.id,
    });

    // L'utente scrive (nuovo turno), senza che l'agente proponga ancora nulla.
    const msg = await h.post(chatId, "nuova richiesta");
    expect(msg.status).toBe(200);
    await msg.text();
    expect(actionStatus(h.tdb, confirm.id)).toBe("pending");

    // Ora l'agente propone una nuova card nel turno nuovo: quella vecchia è superata.
    const turn2 = lastTurnId(h.tdb, chatId);
    const fresh = propose(h.tdb, { chatId, turnId: turn2, note: "la nuova" });
    expect(actionStatus(h.tdb, confirm.id)).toBe("expired");
    expect(actionStatus(h.tdb, fresh.id)).toBe("pending");
    expect(actionStatus(h.tdb, post.id)).toBe("pending");

    const row = h.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, confirm.id))
      .get()!;
    expect(row.resolvedAt).toBeInstanceOf(Date);

    // L'attesa dell'agente sulla card superata si chiude `expired`, senza risveglio.
    const wait = h.tdb.db
      .select()
      .from(coreSchema.hitlWaits)
      .where(eq(coreSchema.hitlWaits.id, waitId))
      .get()!;
    expect(wait.closedReason).toBe("expired");
    expect(wait.closedAt).toBeInstanceOf(Date);

    // Le card dello stesso turno non si scadono a vicenda.
    const sibling = propose(h.tdb, { chatId, turnId: turn2, note: "sorella" });
    expect(actionStatus(h.tdb, fresh.id)).toBe("pending");
    expect(actionStatus(h.tdb, sibling.id)).toBe("pending");
  });

  test("persistenza assoluta: una confirm che è l'ultima cosa in chat non scade mai per tempo", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    runTurn(h.tdb, chatId, "turn-1");
    const card = propose(h.tdb, { chatId, turnId: "turn-1" });
    // Vecchia di tre giorni: se ci fosse un TTL cieco sarebbe già scaduta.
    backdateAction(h.tdb, card.id, CONFIRM_TTL_MS * 3);

    const actions = await readChatActions(h, chatId);
    expect(actions.find((a) => a.id === card.id)?.status).toBe("pending");
    expect(actionStatus(h.tdb, card.id)).toBe("pending");

    // Anche chiamando il TTL direttamente con un orologio nel futuro: nessun messaggio
    // utente dopo la card → non è «superata» → non scade.
    const row = h.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, card.id))
      .get()!;
    expect(
      expireOverdueConfirmActions(h.tdb.hitlDb, {
        rows: [row],
        getApp: testGetApp,
        now: new Date(Date.now() + CONFIRM_TTL_MS * 100),
      }),
    ).toBe(0);
    expect(actionStatus(h.tdb, card.id)).toBe("pending");
  });

  test("TTL 24h lazy: una confirm superata da un messaggio utente scade alla prima lettura (elenco chat, azioni chat) chiudendo l'attesa", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    runTurn(h.tdb, chatId, "turn-1");
    const card = propose(h.tdb, { chatId, turnId: "turn-1" });
    const waitId = openWait(h.tdb, {
      id: "w-ttl",
      chatId,
      turnId: "turn-1",
      actionId: card.id,
    });

    // L'utente ha scritto dopo la card e l'agente non ha proposto altro: è «superata».
    const msg = await h.post(chatId, "ci penso io");
    await msg.text();

    // Entro le 24h resta confermabile.
    expect(
      (await readChatActions(h, chatId)).find((a) => a.id === card.id)?.status,
    ).toBe("pending");

    // Passate le 24h, la prima lettura la fa scadere (qui: l'elenco chat col pallino).
    backdateAction(h.tdb, card.id, CONFIRM_TTL_MS + 60_000);
    const list = (await (
      await h.app.request(`/api/apps/${APP_ID}/chats`, {
        headers: { "x-test-user": "u1" },
      })
    ).json()) as Array<{ id: string; pendingCount: number }>;
    expect(list.find((c) => c.id === chatId)?.pendingCount).toBe(0);
    expect(actionStatus(h.tdb, card.id)).toBe("expired");

    // L'attesa collegata è chiusa `expired` e la card non è più confermabile.
    const wait = h.tdb.db
      .select()
      .from(coreSchema.hitlWaits)
      .where(eq(coreSchema.hitlWaits.id, waitId))
      .get()!;
    expect(wait.closedReason).toBe("expired");
    const confirmRes = await h.app.request(`/api/actions/${card.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "u1" },
      body: JSON.stringify({ payload: { note: "nota" } }),
    });
    expect(confirmRes.status).toBe(409);
  });

  test("TTL 24h: la soglia è stretta — a 24h esatte resta pending, un millisecondo dopo scade", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, { id: "c-ttl" });
    runTurn(tdb, "c-ttl", "turn-1");
    const card = propose(tdb, { chatId: "c-ttl", turnId: "turn-1" });
    // Turno successivo con messaggio utente, nessuna nuova card: «superata» ma indecisa.
    runTurn(tdb, "c-ttl", "turn-2", "ci penso");

    const row = tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, card.id))
      .get()!;
    const createdAt = row.createdAt.getTime();

    expect(
      expireOverdueConfirmActions(tdb.hitlDb, {
        rows: [row],
        getApp: testGetApp,
        now: new Date(createdAt + CONFIRM_TTL_MS),
      }),
    ).toBe(0);
    expect(actionStatus(tdb, card.id)).toBe("pending");

    expect(
      expireOverdueConfirmActions(tdb.hitlDb, {
        rows: [row],
        getApp: testGetApp,
        now: new Date(createdAt + CONFIRM_TTL_MS + 1),
      }),
    ).toBe(1);
    expect(actionStatus(tdb, card.id)).toBe("expired");
  });

  test("TTL 24h anche nell'inbox, con l'orologio iniettato: la scaduta esce dall'inbox e non conta più", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, { id: "c-inbox" });
    runTurn(tdb, "c-inbox", "turn-1");
    const card = propose(tdb, { chatId: "c-inbox", turnId: "turn-1" });
    runTurn(tdb, "c-inbox", "turn-2", "ci penso");

    const before = listPendingHitlForUser(tdb.db, {
      userId: "u1",
      limit: 10,
      offset: 0,
      getApp: testGetApp,
      now: () => new Date(),
    });
    expect(before.items.map((item) => item.id)).toContain(card.id);
    expect(before.total).toBe(1);

    const after = listPendingHitlForUser(tdb.db, {
      userId: "u1",
      limit: 10,
      offset: 0,
      getApp: testGetApp,
      now: () => new Date(Date.now() + CONFIRM_TTL_MS + 60_000),
    });
    expect(after.items).toHaveLength(0);
    expect(after.total).toBe(0);
    expect(actionStatus(tdb, card.id)).toBe("expired");
  });

  test("post: non scade per superamento né per TTL, più post convivono; l'archivio della chat invece li scade", async () => {
    const h = createHarness();
    const chatId = await h.newChat();
    runTurn(h.tdb, chatId, "turn-1");
    const p1 = propose(h.tdb, {
      chatId,
      turnId: "turn-1",
      note: "voti 1",
      actionType: POST_ACTION_TYPE,
    });
    const p2 = propose(h.tdb, {
      chatId,
      turnId: "turn-1",
      note: "voti 2",
      actionType: POST_ACTION_TYPE,
    });

    // Messaggio utente + nuova card dell'agente: è il superamento che scadrebbe una confirm.
    const msg = await h.post(chatId, "messaggio utente");
    await msg.text();
    propose(h.tdb, { chatId, turnId: lastTurnId(h.tdb, chatId), note: "nuova" });

    // Tre giorni di vita e lettura: nessun TTL per i post, e convivono.
    backdateAction(h.tdb, p1.id, CONFIRM_TTL_MS * 3);
    backdateAction(h.tdb, p2.id, CONFIRM_TTL_MS * 3);
    const actions = await readChatActions(h, chatId);
    expect(actions.find((a) => a.id === p1.id)?.status).toBe("pending");
    expect(actions.find((a) => a.id === p2.id)?.status).toBe("pending");

    // L'archivio della chat resta l'unica scadenza anche per i post.
    const archived = await h.patchChat(chatId, { archived: true });
    expect(archived.status).toBe(200);
    expect(actionStatus(h.tdb, p1.id)).toBe("expired");
    expect(actionStatus(h.tdb, p2.id)).toBe("expired");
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
