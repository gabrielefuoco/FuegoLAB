import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import {
  chatMessages,
  chatSessions,
  instanceMembers,
  instances,
  pendingActions,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { listPendingHitlForUser } from "../../inbox/store";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defineHitlHandler } from "../handlerTypes";
import { createHitlRoutes } from "../routes";
import { proposePendingAction } from "../propose";

/**
 * Proposte HITL dell'istanza (ticket 174): la proposta nasce dalla richiesta di A, la
 * conferma (o l'annulla) qualunque membro, e la card sa dire chi ha proposto e chi ha
 * deciso. Un non-membro non la vede e riceve 404.
 *
 * L'handler di prova committa un effetto osservabile — il titolo della chat — così il
 * test guarda il **commit vero** dentro la transazione del motore, senza toccare i plugin.
 */

let db: TempTestDb["db"];
let cleanupDb: () => void;
let app: Hono<AppEnv>;
const INSTANCE_ID = "inst-club";
const CHAT_ID = "chat-club";
const TURN_ID = "turn-1";

function fakeUser(id: string): SessionUser {
  const now = new Date();
  const name = id === "user-a" ? "Alice" : id === "user-b" ? "Bob" : "Carla";
  return {
    id,
    name,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

const RenamePayload = Type.Object({ title: Type.String({ minLength: 1 }) });

const renameHandler = defineHitlHandler({
  payloadSchema: RenamePayload,
  commit(tx, _plan, ctx) {
    tx.update(chatSessions)
      .set({ title: String((ctx.editedPayload as { title: string }).title) })
      .where(eq(chatSessions.id, ctx.action.chatId))
      .run();
    return { renamed: true };
  },
});

const FAKE_APP = {
  id: "golden",
  agents: {},
  hitlHandlers: { "test.rename": renameHandler },
  mountRoutes: () => {},
} as never;

beforeEach(() => {
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const now = new Date();
  db.insert(instances)
    .values({ id: INSTANCE_ID, appId: "golden", name: "Club", createdAt: now })
    .run();
  db.insert(instanceMembers)
    .values([
      { instanceId: INSTANCE_ID, userId: "user-a", role: "owner" },
      { instanceId: INSTANCE_ID, userId: "user-b", role: "member" },
    ])
    .run();
  db.insert(chatSessions)
    .values({
      id: CHAT_ID,
      userId: "user-a",
      appId: "golden",
      agentId: "writer",
      instanceId: INSTANCE_ID,
      title: "Titolo originale",
      piSessionPath: "user-a/golden/writer/chat-club.jsonl",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  // Il messaggio che ha generato il turno: l'autore è Alice.
  db.insert(chatMessages)
    .values({
      id: "msg-1",
      chatId: CHAT_ID,
      turnId: TURN_ID,
      role: "user",
      authorId: "user-a",
      content: "rinomina la chat",
      seq: 1,
      createdAt: now,
    })
    .run();

  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  app.route(
    "/api",
    createHitlRoutes({
      database: db as never,
      getApp: (id) => (id === "golden" ? FAKE_APP : undefined),
    }),
  );
});

afterEach(() => {
  cleanupDb?.();
});

/** Una proposta nata nella chat dell'istanza: la fa il turno di Alice. */
function propose(title: string): PendingAction {
  const { action } = proposePendingAction(
    {
      userId: "user-a",
      appId: "golden",
      chatId: CHAT_ID,
      turnId: TURN_ID,
      actionType: "test.rename",
      payload: { title },
      // Come fanno i tool veri: l'istanza e l'autore arrivano dal `ToolContext`.
      instanceId: INSTANCE_ID,
      proposedBy: "user-a",
    },
    { database: db as never },
  );
  return action;
}

function post(
  urlPath: string,
  user: string,
  body?: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request(`/api${urlPath}`, {
      method: "POST",
      headers: {
        "x-test-user": user,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

describe("HITL dell'istanza (174)", () => {
  test("proposta di A, confermata da B: commit fatto, decidedBy = B, card con entrambi i nomi", async () => {
    const action = propose("Titolo nuovo");
    // La proposta porta l'istanza e chi l'ha proposta (l'autore del messaggio del turno).
    const row = db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, action.id))
      .get();
    expect(row?.instanceId).toBe(INSTANCE_ID);
    expect(row?.proposedBy).toBe("user-a");
    expect(action.proposedBy).toEqual({ id: "user-a", name: "Alice" });
    expect(action.decidedBy ?? null).toBeNull();

    // B (membro) la vede nell'inbox; C (non membro) no.
    expect(
      listPendingHitlForUser(db as never, { userId: "user-b", limit: 20, offset: 0 })
        .items.map((i) => i.id),
    ).toEqual([action.id]);
    expect(
      listPendingHitlForUser(db as never, { userId: "user-c", limit: 20, offset: 0 })
        .total,
    ).toBe(0);

    // B conferma: il commit dell'handler gira, `decided_by` è B.
    const res = await post(`/actions/${action.id}/confirm`, "user-b", {
      payload: { title: "Titolo nuovo" },
      requestId: "req-b-1",
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as PendingAction;
    expect(updated.status).toBe("confirmed");
    expect(updated.decidedBy).toEqual({ id: "user-b", name: "Bob" });
    expect(updated.proposedBy).toEqual({ id: "user-a", name: "Alice" });
    expect(updated.decidedAt).toBeTruthy();

    // L'effetto dell'handler è committato.
    const chat = db
      .select({ title: chatSessions.title })
      .from(chatSessions)
      .where(eq(chatSessions.id, CHAT_ID))
      .get();
    expect(chat?.title).toBe("Titolo nuovo");
    const stored = db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, action.id))
      .get();
    expect(stored?.decidedBy).toBe("user-b");
    expect(stored?.resolvedAt).toBeTruthy();
  });

  test("C (non membro) non può confermare né annullare: 404, e la proposta resta com'era", async () => {
    const action = propose("Hacked");

    const confirm = await post(`/actions/${action.id}/confirm`, "user-c", {
      payload: { title: "Hacked" },
    });
    expect(confirm.status).toBe(404);
    const reject = await post(`/actions/${action.id}/reject`, "user-c");
    expect(reject.status).toBe(404);

    const stored = db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, action.id))
      .get();
    expect(stored?.status).toBe("pending");
    expect(stored?.decidedBy).toBeNull();
    const chat = db
      .select({ title: chatSessions.title })
      .from(chatSessions)
      .where(eq(chatSessions.id, CHAT_ID))
      .get();
    expect(chat?.title).toBe("Titolo originale");
  });

  test("un solo decidedBy: dopo la conferma di B, l'annulla di A è un 409 e non riscrive chi ha deciso", async () => {
    const action = propose("Di Bob");

    const confirm = await post(`/actions/${action.id}/confirm`, "user-b", {
      payload: { title: "Di Bob" },
      requestId: "req-b-2",
    });
    expect(confirm.status).toBe(200);

    // Alice (autrice del turno) prova ad annullare: già confermata → conflitto.
    const reject = await post(`/actions/${action.id}/reject`, "user-a");
    expect(reject.status).toBe(409);
    const body = (await reject.json()) as {
      currentAction?: PendingAction;
    };
    expect(body.currentAction?.status).toBe("confirmed");
    expect(body.currentAction?.decidedBy).toEqual({ id: "user-b", name: "Bob" });

    const stored = db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, action.id))
      .get();
    expect(stored?.status).toBe("confirmed");
    expect(stored?.decidedBy).toBe("user-b");
  });

  test("B può anche annullare: decidedBy = B, nessun commit", async () => {
    const action = propose("Non si tocca");

    const res = await post(`/actions/${action.id}/reject`, "user-b");
    expect(res.status).toBe(200);
    const rejected = (await res.json()) as PendingAction;
    expect(rejected.status).toBe("rejected");
    expect(rejected.decidedBy).toEqual({ id: "user-b", name: "Bob" });
    expect(rejected.decidedAt).toBeTruthy();

    const chat = db
      .select({ title: chatSessions.title })
      .from(chatSessions)
      .where(eq(chatSessions.id, CHAT_ID))
      .get();
    expect(chat?.title).toBe("Titolo originale");
  });
});
