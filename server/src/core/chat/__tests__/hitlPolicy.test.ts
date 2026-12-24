/**
 * Ticket 153 — una domanda HITL aperta durante un run di routine **scade con il run**.
 *
 * Il turno headless è condiviso con la porta locale (`151`), dove una card **deve** restare
 * aperta perché a rispondere è uno script o una persona. La differenza non è nel
 * comportamento del turno, è nella **politica** che gli si passa (`chat/hitlPolicy.ts`):
 *
 * - run di routine → `require-answer`: la card scade e il run finisce `failed` /
 *   `HITL_NO_ANSWER` (il turno dell'agente resta `completed`: manca la conferma, non la
 *   risposta);
 * - porta locale (`POST /api/v1`, automation) → `keep`: la card resta `pending` e il
 *   delivery è `completed`.
 *
 * Le due prove convivono in questo file, ed è il punto: una politica sola non va bene per
 * entrambi i mondi, quindi si sceglie per **origine dell'elemento in coda** — l'unica cosa
 * che il drain può sempre leggere.
 *
 * Ticket film-v2/01: `require-answer` scade solo le card `confirm`; una `post` (dichiarata
 * dall'handler) è esente e resta lì per l'utente, anche se nata in un run di routine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../../auth/types";
import { errorHandler } from "../../http/errors";
import type {
  OpenSessionParams,
  OpenedSession,
  ProviderHost,
} from "../../providers/types";
import type { BackendAppDefinition } from "../../registry/types";
import {
  chatMessages,
  chatQueue,
  chatSessions,
  chatTurns,
  instanceMembers,
  instances,
  pendingActions,
  routineRuns,
} from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defineHitlHandler, proposePendingAction } from "../../hitl";
import { createAutomationGuard } from "../../automation/guard";
import { createAutomationRoutes } from "../../automation/routes";
import { readDelivery } from "../../automation/turns";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { enqueueChatMessage } from "../queue";
import { drainChatQueue, resetQueueDrainState } from "../queueDrain";
import { HITL_NO_ANSWER, HITL_NO_ANSWER_MESSAGE } from "../hitlPolicy";
import {
  enqueueRoutineRun,
  syncRuns,
  type RoutineSchedulerDeps,
} from "../../routines/scheduler";
import { findRoutine, insertRoutine } from "../../routines/store";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  resetQueueDrainState();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "libreria";
const AGENT_ID = "librarian";
const ACTION_TYPE = "books.propose_actions";
/** La stessa app, ma con una card dichiarata `post` (ticket film-v2/01). */
const POST_ACTION_TYPE = "books.post";
const USER_ID = "u1";
/** Porta finta della porta locale: l'host deve essere esattamente questo. */
const AUTOMATION_PORT = 3018;

const appDef: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Bibliotecario",
      systemPrompt: "Test",
      createTools: () => [],
    },
  },
  hitlHandlers: {
    // Solo la `post` è registrata: `books.propose_actions` resta senza handler → natura
    // di default `confirm`, che è ci che i test del ticket 153 si aspettano.
    [POST_ACTION_TYPE]: defineHitlHandler({
      nature: "post",
      payloadSchema: Type.Object({ note: Type.String() }),
      commit: () => ({ ok: true }),
    }),
  },
  mountRoutes: () => {},
};

/** Il turno in corso, come lo vede l'host: serve a proporre la card «dal tool». */
interface RunningTurn {
  turnId: string;
  chatId: string;
}

/**
 * Un host finto che, mentre il turno gira, **propone una card** come farebbe un tool: la
 * proposta arriva dal `turnRuntime`, che è il modo in cui il provider conosce il turno.
 */
function fakeHost(onTurn: (turn: RunningTurn) => void): ProviderHost {
  let running: RunningTurn = { turnId: "", chatId: "" };
  return {
    getActiveTurnCount: () => 0,
    maxConcurrentTurns: 4,
    async openSession(params: OpenSessionParams): Promise<OpenedSession> {
      running = {
        turnId: params.turnRuntime?.turnId ?? "",
        chatId: params.chatId,
      };
      return {
        session: {
          assistantText: () => "Fatto.",
          contextTokens: () => null,
        },
        turnRef: { current: { turnId: running.turnId, emitHitlProposed: () => {} } },
        release: () => {},
        measure: { finish: () => {} },
      } as unknown as OpenedSession;
    },
    async runTurn() {
      onTurn(running);
      return { aborted: false, timedOut: false };
    },
  } as unknown as ProviderHost;
}

interface Harness {
  tdb: TempTestDb;
  host: ProviderHost;
  deps: RoutineSchedulerDeps;
  /** La chat dell'automazione (quella in cui la routine fa il suo lavoro). */
  newChat: (chatId?: string) => string;
  /** La routine pronta all'uso: l'id è stabile, così il test può leggerne i run. */
  newRoutine: () => string;
  propose: (params: {
    chatId: string;
    turnId: string;
    actionType?: string;
  }) => string;
  actionRows: () => Array<typeof pendingActions.$inferSelect>;
  /** La porta locale vera (`/api/v1`), con la sua guardia: nessun finto di comodo. */
  automation: Hono<AppEnv>;
}

function createHarness(onTurn: (turn: RunningTurn) => void): Harness {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([{ id: USER_ID, name: "Alice", email: "alice@example.com" }]);
  // Ticket 210: la porta AUTOMATION risolve l'istanza (qui una sola per l'app finta).
  const seededAt = new Date();
  tdb.db
    .insert(instances)
    .values({ id: `inst-${APP_ID}-${USER_ID}`, appId: APP_ID, name: "Libreria", createdAt: seededAt })
    .onConflictDoNothing()
    .run();
  tdb.db
    .insert(instanceMembers)
    .values({ instanceId: `inst-${APP_ID}-${USER_ID}`, userId: USER_ID, role: "owner" })
    .onConflictDoNothing()
    .run();

  const host = fakeHost(onTurn);
  const getApp = (id: string) => (id === APP_ID ? appDef : undefined);
  const now = () => new Date();

  let chatSeq = 0;
  let routineSeq = 0;

  const automation = new Hono<AppEnv>();
  automation.onError(errorHandler);
  automation.use(
    "/api/v1/*",
    createAutomationGuard({
      enabled: true,
      port: AUTOMATION_PORT,
      trustedOrigins: [],
    }),
  );
  automation.use("/api/*", async (c, next) => {
    c.set("user", makeFakeSessionUser(USER_ID));
    c.set("authMethod", "token");
    await next();
  });
  automation.route(
    "/api",
    createAutomationRoutes({
      db: tdb.db,
      sessionHost: host,
      getApp,
      dataDir: tdb.dataDir,
      now,
      env: { enabled: true, agents: null, requestsPerHour: 30 },
    }),
  );

  return {
    tdb,
    host,
    automation,
    deps: { db: tdb.db, sessionHost: host, getApp, dataDir: tdb.dataDir, now },
    newChat: (chatId) => {
      chatSeq += 1;
      const id = chatId ?? `c-${chatSeq}`;
      const at = new Date();
      tdb.db
        .insert(chatSessions)
        .values({
          id,
          userId: USER_ID,
          appId: APP_ID,
          agentId: AGENT_ID,
          title: "Nuova chat",
          piSessionPath: `${USER_ID}/${APP_ID}/${AGENT_ID}/${id}`,
          archived: false,
          lastSeq: 0,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      return id;
    },
    newRoutine: () => {
      routineSeq += 1;
      const id = `r-${routineSeq}`;
      insertRoutine(tdb.db, {
        id,
        userId: USER_ID,
        appId: APP_ID,
        agentId: AGENT_ID,
        name: `Novità ${routineSeq}`,
        instruction: "Cerca le novità degli autori in libreria.",
        triggerKind: "schedule",
        cron: "0 9 * * 0",
        timezone: "Europe/Rome",
        limitPolicy: "wait",
      });
      return id;
    },
    propose: ({ chatId, turnId, actionType }) =>
      proposePendingAction(
        {
          userId: USER_ID,
          appId: APP_ID,
          chatId,
          turnId,
          actionType: actionType ?? ACTION_TYPE,
          payload: { note: "fissa questa pagina" },
        },
        { database: tdb.hitlDb, getApp },
      ).action.id,
    actionRows: () => tdb.db.select().from(pendingActions).all(),
  };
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

function runRow(tdb: TempTestDb, runId: string) {
  return tdb.db.select().from(routineRuns).where(eq(routineRuns.id, runId)).get()!;
}

function actionRow(tdb: TempTestDb, id: string) {
  return tdb.db.select().from(pendingActions).where(eq(pendingActions.id, id)).get()!;
}

/** L'elemento in coda è uscito dalla fila (il drain è `void`, non si può attendere). */
function queueItemSettled(tdb: TempTestDb): boolean {
  const item = tdb.db.select().from(chatQueue).all()[0];
  return (
    item !== undefined && item.status !== "queued" && item.status !== "running"
  );
}

/** Apre il run di routine e aspetta che il turno sia finito. */
async function runRoutine(
  h: Harness,
  params: { routineId: string },
): Promise<string> {
  const enqueued = await enqueueRoutineRun(h.deps, {
    routine: findRoutine(h.tdb.db, params.routineId)!,
    source: "manual",
  });
  expect(enqueued.ok).toBe(true);
  await waitFor(() => queueItemSettled(h.tdb));
  // La proiezione sul run la fa `syncRuns`, che un tick dello scheduler chiama ogni 30 s.
  syncRuns(h.deps);
  return enqueued.runId!;
}

describe("ticket 153 — HITL in un run di routine", () => {
  test("require-answer: il run propone una card → run failed / HITL_NO_ANSWER e card expired", async () => {
    let proposed = "";
    const h = createHarness((turn) => {
      // Il turno è aperto: qui il modello chiama il tool che propone (identico al vero).
      proposed = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
    });

    const routineId = h.newRoutine();
    h.newChat();
    const runId = await runRoutine(h, { routineId });

    const run = runRow(h.tdb, runId);
    expect(run.status).toBe("failed");
    expect(run.errorCode).toBe(HITL_NO_ANSWER);
    expect(run.errorMessage).toBe(HITL_NO_ANSWER_MESSAGE);
    expect(run.turnId).toBeString();

    // La card è chiusa: `expired`, non più confermabile, con la data di chiusura.
    const card = actionRow(h.tdb, proposed);
    expect(card.status).toBe("expired");
    expect(card.resolvedAt).not.toBeNull();

    // Il turno dell'agente resta `completed`: la risposta c'è, è la conferma che manca.
    const turn = h.tdb.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.id, run.turnId!))
      .get()!;
    expect(turn.status).toBe("completed");
    expect(turn.errorCode).toBe(HITL_NO_ANSWER);

    // Il prossimo run non si porta dietro la card: in chat non resta niente `pending`.
    expect(h.actionRows().filter((row) => row.status === "pending")).toHaveLength(0);
  });

  test("require-answer esenta i post: il run di routine è completed e la card resta lì per l'utente", async () => {
    // Ticket film-v2/01: una card `post` nasce proprio per sopravvivere al run che l'ha
    // creata (es. i voti da proporre la mattina). Non è una domanda senza risposta: non
    // deve far fallire il run né scadere. Una `confirm` nello stesso run scade come prima.
    let post = "";
    let confirm = "";
    const h = createHarness((turn) => {
      post = h.propose({
        chatId: turn.chatId,
        turnId: turn.turnId,
        actionType: POST_ACTION_TYPE,
      });
      confirm = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
    });

    const routineId = h.newRoutine();
    h.newChat();
    const runId = await runRoutine(h, { routineId });

    // La `post` resta `pending`; la `confirm` di quel turno fa scattare `HITL_NO_ANSWER`.
    expect(actionRow(h.tdb, post).status).toBe("pending");
    expect(actionRow(h.tdb, post).resolvedAt).toBeNull();
    expect(actionRow(h.tdb, confirm).status).toBe("expired");
    const run = runRow(h.tdb, runId);
    expect(run.status).toBe("failed");
    expect(run.errorCode).toBe(HITL_NO_ANSWER);
  });

  test("require-answer con solo post: nessun HITL_NO_ANSWER, il run è completed", async () => {
    let post = "";
    const h = createHarness((turn) => {
      post = h.propose({
        chatId: turn.chatId,
        turnId: turn.turnId,
        actionType: POST_ACTION_TYPE,
      });
    });

    const routineId = h.newRoutine();
    h.newChat();
    const runId = await runRoutine(h, { routineId });

    const run = runRow(h.tdb, runId);
    expect(run.status).toBe("completed");
    expect(run.errorCode).toBeNull();
    expect(actionRow(h.tdb, post).status).toBe("pending");
  });

  test("keep: la porta locale (/api/v1) lascia la card pending e il delivery completed", async () => {
    let proposed = "";
    const h = createHarness((turn) => {
      proposed = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
    });

    const headers = {
      host: `127.0.0.1:${AUTOMATION_PORT}`,
      "content-type": "application/json",
    };
    const sent = await h.automation.request(
      `/api/v1/agents/${APP_ID}/${AGENT_ID}/messages`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ content: "Fissa questa pagina", clientMessageId: "req-1" }),
      },
    );
    expect(sent.status).toBe(202);
    const { deliveryId } = (await sent.json()) as { deliveryId: string };

    // L'esito si legge dalla porta, esattamente come farebbe uno script.
    let delivery: { status: string; error: unknown } | null = null;
    await waitFor(async () => {
      const res = await h.automation.request(`/api/v1/deliveries/${deliveryId}`, {
        headers,
      });
      expect(res.status).toBe(200);
      delivery = (await res.json()) as { status: string; error: unknown };
      return (delivery as { status: string }).status !== "running";
    });

    expect((delivery as unknown as { status: string }).status).toBe("completed");
    expect((delivery as unknown as { error: unknown }).error).toBeNull();

    // La card è ancora lì, confermabile: è il comportamento su cui il 151 conta.
    const card = actionRow(h.tdb, proposed);
    expect(card.status).toBe("pending");
    expect(card.resolvedAt).toBeNull();
  });

  test("card confermata durante il run: il run è completed (non si uccide un lavoro approvato)", async () => {
    let proposed = "";
    const h = createHarness((turn) => {
      proposed = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
      // La persona conferma mentre il turno è ancora aperto.
      h.tdb.db
        .update(pendingActions)
        .set({ status: "confirmed", resolvedAt: new Date() })
        .where(eq(pendingActions.id, proposed))
        .run();
    });

    const routineId = h.newRoutine();
    h.newChat();
    const runId = await runRoutine(h, { routineId });

    const run = runRow(h.tdb, runId);
    expect(run.status).toBe("completed");
    expect(run.errorCode).toBeNull();
    expect(actionRow(h.tdb, proposed).status).toBe("confirmed");
  });

  test("require-answer non tocca la card di un altro turno nella stessa chat", async () => {
    let mine = "";
    let otherCard = "";
    const h = createHarness((turn) => {
      mine = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
      // Una card nata in un altro turno della stessa chat: non è affare di questo run.
      otherCard = h.propose({ chatId: turn.chatId, turnId: "turno-di-un-altra-persona" });
    });

    const routineId = h.newRoutine();
    h.newChat();
    await runRoutine(h, { routineId });

    expect(actionRow(h.tdb, mine).status).toBe("expired");
    expect(actionRow(h.tdb, otherCard).status).toBe("pending");
  });

  test("la risposta del turno resta in chat: la card che scade non è un turno perso", async () => {
    const h = createHarness((turn) => {
      h.propose({ chatId: turn.chatId, turnId: turn.turnId });
    });

    const routineId = h.newRoutine();
    h.newChat();
    const runId = await runRoutine(h, { routineId });

    const answers = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.role, "assistant"))
      .all();
    expect(answers).toHaveLength(1);
    expect(answers[0]?.content).toBe("Fatto.");

    // E il delivery del turno (la porta pubblica) lo legge come `completed`.
    const delivery = readDelivery(h.tdb.db, {
      userId: USER_ID,
      deliveryId: runRow(h.tdb, runId).turnId!,
    });
    expect(delivery?.status).toBe("completed");
    expect(delivery?.error).toBeNull();
  });

  test("un messaggio accodato da una persona (nessun run) resta su keep", async () => {
    let proposed = "";
    const h = createHarness((turn) => {
      proposed = h.propose({ chatId: turn.chatId, turnId: turn.turnId });
    });

    const chatId = h.newChat();
    const item = enqueueChatMessage(h.tdb.db, {
      chatId,
      userId: USER_ID,
      text: "Fissa questa pagina",
      clientMessageId: "user-send:1",
    });
    expect(item.ok).toBe(true);

    const drained = await drainChatQueue(h.deps, chatId);
    expect(drained.started).toBe(1);

    const queueRow = h.tdb.db.select().from(chatQueue).all()[0]!;
    expect(queueRow.status).toBe("completed");
    expect(queueRow.errorCode).toBeNull();
    expect(actionRow(h.tdb, proposed).status).toBe("pending");
  });
});
