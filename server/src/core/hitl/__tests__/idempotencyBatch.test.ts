import { afterEach, describe, expect, test } from "bun:test";
import type {
  BatchPartialResponse,
  HitlErrorResponse,
  PendingAction,
} from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { chatSessions, pendingActions } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  FAKE_ACTION_TYPE,
  FAKE_APP_ID,
  createFakeTestApp,
  createHeaderAuthHono,
  createTestRegistry,
  makeFakeSessionUser,
  type FakeAppState,
} from "../../testing/fakeApp";
import {
  canonicalJson,
  createHitlRoutes,
  payloadHashOf,
  proposePendingAction,
} from "../index";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

interface IdempotencyTestEnv {
  tdb: TempTestDb;
  state: FakeAppState;
  app: ReturnType<typeof createHeaderAuthHono>;
}

function createIdempotencyEnv(): IdempotencyTestEnv {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers();

  const { appDef, state } = createFakeTestApp(tdb.sqlite);
  const registry = createTestRegistry([appDef]);

  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values({
      id: "chat-1",
      userId: "user-a",
      appId: FAKE_APP_ID,
      agentId: "tester",
      title: "Idempotenza",
      piSessionPath: `user-a/${FAKE_APP_ID}/tester/chat-1`,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a"),
  });
  app.route(
    "/api",
    createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
  );

  return { tdb, state, app };
}

function propose(
  env: IdempotencyTestEnv,
  turnId: string,
  payload: Record<string, unknown>,
): PendingAction {
  return proposePendingAction(
    {
      userId: "user-a",
      appId: FAKE_APP_ID,
      chatId: "chat-1",
      turnId,
      actionType: FAKE_ACTION_TYPE,
      payload,
    },
    { database: env.tdb.hitlDb },
  ).action;
}

function confirm(
  env: IdempotencyTestEnv,
  actionId: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return env.app.request(`/api/actions/${actionId}/confirm`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-test-user": "user-a",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function reject(
  env: IdempotencyTestEnv,
  actionId: string,
  headers: Record<string, string> = {},
) {
  return env.app.request(`/api/actions/${actionId}/reject`, {
    method: "POST",
    headers: { "x-test-user": "user-a", ...headers },
  });
}

function batchConfirm(env: IdempotencyTestEnv, body: unknown) {
  return env.app.request("/api/actions/batch-confirm", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": "user-a" },
    body: JSON.stringify(body),
  });
}

describe("Idempotenza di richiesta (ticket 127, Q11)", () => {
  test("hash canonico: chiavi ordinate ricorsivamente, stabile fra client", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      '{"a":[{"c":2,"d":1}],"b":1}',
    );
    expect(payloadHashOf({ rating: 9, title: "Solaris" })).toBe(
      payloadHashOf({ title: "Solaris", rating: 9 }),
    );
    expect(payloadHashOf({ rating: 9 })).not.toBe(payloadHashOf({ rating: 7 }));
    expect(payloadHashOf({ rating: 9 })).toMatch(/^[0-9a-f]{64}$/);
  });

  test("due dispositivi con payload diversi: 200 al primo, 409 HITL_CONFLICT con currentAction al secondo", async () => {
    const env = createIdempotencyEnv();
    const action = propose(env, "turn-1", { title: "Solaris" });

    const phone = await confirm(env, action.id, {
      payload: { title: "Solaris" },
      requestId: "req-phone",
    });
    expect(phone.status).toBe(200);
    const phoneBody = (await phone.json()) as PendingAction;
    expect(phoneBody.status).toBe("confirmed");

    // PC con la stessa card aperta ma payload diverso: non deve ricevere 200
    const pc = await confirm(env, action.id, {
      payload: { title: "Solaris (voto 7)" },
      requestId: "req-pc",
    });
    expect(pc.status).toBe(409);
    const pcBody = (await pc.json()) as HitlErrorResponse;
    expect(pcBody.code).toBe("HITL_CONFLICT");
    expect(pcBody.currentAction?.status).toBe("confirmed");
    expect((pcBody.currentAction?.payload as { title: string }).title).toBe(
      "Solaris",
    );

    // Il DB ha un solo effetto: quello del telefono
    expect(env.state.confirmCalls).toBe(1);
    const rows = env.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, action.id))
      .all();
    expect(rows[0].status).toBe("confirmed");
    expect((JSON.parse(rows[0].payloadJson) as { title: string }).title).toBe(
      "Solaris",
    );

    // Stessa requestId riusata con un payload diverso -> 409 IDEMPOTENCY_CONFLICT
    const reuse = await confirm(env, action.id, {
      payload: { title: "Solaris (voto 7)" },
      requestId: "req-phone",
    });
    expect(reuse.status).toBe(409);
    expect(((await reuse.json()) as HitlErrorResponse).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
  });

  test("retry dopo commit: stesso requestId + stesso payload -> 200 con la risposta salvata, nessun secondo commit", async () => {
    const env = createIdempotencyEnv();
    const action = propose(env, "turn-1", { title: "Dune" });

    const first = await confirm(env, action.id, {
      payload: { title: "Dune" },
      requestId: "req-1",
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as PendingAction;
    expect(firstBody.status).toBe("confirmed");
    expect(firstBody.result).not.toBeNull();

    // Replay identico (perdita di rete dopo il commit)
    const retry = await confirm(env, action.id, {
      payload: { title: "Dune" },
      requestId: "req-1",
    });
    expect(retry.status).toBe(200);
    expect((await retry.json()) as PendingAction).toEqual(firstBody);
    expect(env.state.confirmCalls).toBe(1);

    // Double tap legacy (senza requestId) con lo stesso payload: ancora 200
    const legacy = await confirm(env, action.id, { payload: { title: "Dune" } });
    expect(legacy.status).toBe(200);
    expect((await legacy.json()) as PendingAction).toEqual(firstBody);

    // Double tap legacy con payload diverso: 409 con lo stato reale
    const legacyDiff = await confirm(env, action.id, {
      payload: { title: "Dune (voto 6)" },
    });
    expect(legacyDiff.status).toBe(409);
    const legacyDiffBody = (await legacyDiff.json()) as HitlErrorResponse;
    expect(legacyDiffBody.code).toBe("HITL_CONFLICT");
    expect(legacyDiffBody.currentAction?.status).toBe("confirmed");
    expect(env.state.confirmCalls).toBe(1);
  });

  test("reject con requestId: replay 200, conflitto con confirm, 409 dopo una conferma", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-1", { title: "A1" });

    const rej1 = await reject(env, a1.id, { "Idempotency-Key": "rej-1" });
    expect(rej1.status).toBe(200);
    const rejBody = (await rej1.json()) as PendingAction;

    const rejRetry = await reject(env, a1.id, { "Idempotency-Key": "rej-1" });
    expect(rejRetry.status).toBe(200);
    expect((await rejRetry.json()) as PendingAction).toEqual(rejBody);

    // Chiave del reject riusata per un confirm: 409 IDEMPOTENCY_CONFLICT
    const reuse = await confirm(
      env,
      a1.id,
      { payload: { title: "A1" } },
      { "Idempotency-Key": "rej-1" },
    );
    expect(reuse.status).toBe(409);
    expect(((await reuse.json()) as HitlErrorResponse).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );

    // Confirm su azione già rifiutata: 409 HITL_CONFLICT con currentAction
    const confAfterReject = await confirm(env, a1.id, {
      payload: { title: "A1" },
      requestId: "conf-2",
    });
    expect(confAfterReject.status).toBe(409);
    const confBody = (await confAfterReject.json()) as HitlErrorResponse;
    expect(confBody.code).toBe("HITL_CONFLICT");
    expect(confBody.currentAction?.status).toBe("rejected");
  });

  test("batch partial (default): esito per item, 207, gli item validi restano committati", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-b", { title: "Uno" });
    const a2 = propose(env, "turn-b", { title: "Due" });
    const a3 = propose(env, "turn-b", { title: "Tre" });

    const res = await batchConfirm(env, {
      requestId: "batch-1",
      items: [
        { id: a1.id, payload: { title: "Uno" } },
        { id: a2.id, payload: { title: "Due", shouldFail: true } },
        { id: a3.id, payload: { title: "Tre" } },
      ],
    });

    expect(res.status).toBe(207);
    const body = (await res.json()) as BatchPartialResponse;
    expect(body.mode).toBe("partial");
    expect(body.succeeded).toBe(2);
    expect(body.failed).toBe(1);
    expect(body.results.map((r) => [r.id, r.ok])).toEqual([
      [a1.id, true],
      [a2.id, false],
      [a3.id, true],
    ]);
    const failed = body.results[1];
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.status).toBe(409);
      expect(failed.code).toBe("HITL_CONFLICT");
    }

    const rows = env.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.chatId, "chat-1"))
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(a1.id)?.status).toBe("confirmed");
    expect(byId.get(a2.id)?.status).toBe("pending");
    expect(byId.get(a3.id)?.status).toBe("confirmed");
    // Un solo effetto per item committato (il fake conta anche il tentativo fallito)
    expect(env.state.listItems("user-a")).toHaveLength(2);

    // Retry dello stesso batch con la stessa requestId: gli item già committati
    // fanno replay (nessun secondo commit), il fallito fallisce di nuovo.
    const retry = await batchConfirm(env, {
      requestId: "batch-1",
      items: [
        { id: a1.id, payload: { title: "Uno" } },
        { id: a2.id, payload: { title: "Due", shouldFail: true } },
        { id: a3.id, payload: { title: "Tre" } },
      ],
    });
    expect(retry.status).toBe(207);
    const retryBody = (await retry.json()) as BatchPartialResponse;
    expect(retryBody.succeeded).toBe(2);
    expect(retryBody.failed).toBe(1);
    // Nessun nuovo effetto di dominio: gli item già committati sono replay
    expect(env.state.listItems("user-a")).toHaveLength(2);
    // Il replay restituisce la risposta salvata, non una ricalcolata
    const firstOk = body.results[0];
    const retryOk = retryBody.results[0];
    expect(firstOk.ok && retryOk.ok).toBe(true);
    if (firstOk.ok && retryOk.ok) {
      expect(retryOk.action).toEqual(firstOk.action);
    }
  });

  test("batch atomic con un item invalido: rollback totale (409) e nessuno stato cambia", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-b", { title: "Uno" });
    const a2 = propose(env, "turn-b", { title: "Due" });
    const a3 = propose(env, "turn-b", { title: "Tre" });

    const res = await batchConfirm(env, {
      mode: "atomic",
      requestId: "batch-atomic",
      items: [
        { id: a1.id, payload: { title: "Uno" } },
        { id: a2.id, payload: { title: "Due", shouldFail: true } },
        { id: a3.id, payload: { title: "Tre" } },
      ],
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as HitlErrorResponse;
    expect(body.code).toBe("HITL_CONFLICT");
    expect(body.failedActionId).toBe(a2.id);

    const rows = env.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.chatId, "chat-1"))
      .all();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.status).toBe("pending");
      expect(row.resultJson).toBeNull();
      expect(row.requestId).toBeNull();
      expect(row.payloadHash).toBeNull();
    }
    expect(env.state.listItems("user-a")).toHaveLength(0);
    expect(env.state.confirmCalls).toBe(
      // il fake incrementa il contatore anche per il commit che poi fallisce
      2,
    );
    expect(env.state.cleanedAssets).toEqual([]);
  });

  test("batch atomic idempotente: replay con la stessa requestId non ricommmitte", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-b", { title: "Uno" });
    const a2 = propose(env, "turn-b", { title: "Due" });

    const payload = {
      mode: "atomic",
      requestId: "batch-atomic-ok",
      items: [
        { id: a1.id, payload: { title: "Uno" } },
        { id: a2.id, payload: { title: "Due" } },
      ],
    };

    const first = await batchConfirm(env, payload);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as PendingAction[];
    expect(firstBody.map((a) => a.status)).toEqual(["confirmed", "confirmed"]);
    expect(env.state.confirmCalls).toBe(2);

    const retry = await batchConfirm(env, payload);
    expect(retry.status).toBe(200);
    expect((await retry.json()) as PendingAction[]).toEqual(firstBody);
    expect(env.state.confirmCalls).toBe(2);
  });

  test("batch: stessa requestId riusata con item diversi -> 409 IDEMPOTENCY_CONFLICT", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-1", { title: "Uno" });
    const a2 = propose(env, "turn-2", { title: "Due" });

    const first = await batchConfirm(env, {
      requestId: "batch-x",
      items: [{ id: a1.id, payload: { title: "Uno" } }],
    });
    expect(first.status).toBe(200);

    const reuse = await batchConfirm(env, {
      requestId: "batch-x",
      items: [{ id: a2.id, payload: { title: "Due" } }],
    });
    expect(reuse.status).toBe(409);
    expect(((await reuse.json()) as HitlErrorResponse).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );

    const rows = env.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.chatId, "chat-1"))
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(a1.id)?.status).toBe("confirmed");
    expect(byId.get(a2.id)?.status).toBe("pending");
  });

  test("requestId nel body o nell'header Idempotency-Key: stessa chiave, stesso effetto", async () => {
    const env = createIdempotencyEnv();
    const a1 = propose(env, "turn-1", { title: "Header" });

    const viaHeader = await confirm(
      env,
      a1.id,
      { payload: { title: "Header" } },
      { "Idempotency-Key": "key-1" },
    );
    expect(viaHeader.status).toBe(200);

    const replay = await confirm(
      env,
      a1.id,
      { payload: { title: "Header" } },
      { "Idempotency-Key": "key-1" },
    );
    expect(replay.status).toBe(200);
    expect((await replay.json()) as PendingAction).toEqual(
      (await viaHeader.json()) as PendingAction,
    );
    expect(env.state.confirmCalls).toBe(1);
  });
});
