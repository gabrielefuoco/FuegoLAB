import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { HitlErrorResponse, PendingAction } from "@personal-os/shared/hitl";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import { Type } from "typebox";
import { books } from "@plugins/books/server/schema";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import * as coreSchema from "../../db/schema";
import { errorHandler } from "../../http/errors";
import type { BackendAppDefinition } from "../../registry/types";
import {
  HitlConflictError,
  cleanupPendingActionsForChat,
  createHitlRoutes,
  proposePendingAction,
  type HitlDatabase,
} from "../index";

const schema = { ...coreSchema, books };
const migrationsFolder = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const DraftSchema = Type.Object({
  mode: Type.Union([Type.Literal("add"), Type.Literal("update")]),
  bookId: Type.Optional(Type.String()),
  title: Type.String({ minLength: 1 }),
  rating: Type.Union([
    Type.Integer({ minimum: 1, maximum: 10 }),
    Type.Null(),
  ]),
  shouldFail: Type.Optional(Type.Boolean()),
  coverUrl: Type.Optional(Type.String()),
});

interface TestEnv {
  tempDir: string;
  dbPath: string;
  sqlite: Database;
  db: HitlDatabase;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function createTestEnv(options: { fileBacked?: boolean } = {}): TestEnv {
  const tempDir = options.fileBacked
    ? fs.mkdtempSync(path.join(os.tmpdir(), "pos-hitl-test-"))
    : "";
  const dbPath = options.fileBacked
    ? path.join(tempDir, "hitl.db")
    : ":memory:";
  const sqlite = new Database(dbPath, { create: true });
  if (options.fileBacked) {
    sqlite.exec("PRAGMA journal_mode = WAL;");
  }
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const database = drizzle(sqlite, { schema });
  migrate(database, { migrationsFolder });

  const now = new Date();
  database
    .insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  database
    .insert(coreSchema.chatSessions)
    .values([
      {
        id: "chat-a",
        userId: "user-a",
        appId: "fake-books",
        agentId: "librarian",
        title: "Chat A",
        piSessionPath: "sessions/user-a/fake-books/librarian/chat-a",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat-b",
        userId: "user-b",
        appId: "fake-books",
        agentId: "librarian",
        title: "Chat B",
        piSessionPath: "sessions/user-b/fake-books/librarian/chat-b",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const cleanup = () => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Windows SQLite WAL handle cleanup fallback
      }
    }
  };
  cleanups.push(cleanup);

  return {
    tempDir,
    dbPath,
    sqlite,
    db: database as unknown as HitlDatabase,
    cleanup,
  };
}

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "green",
    createdAt: now,
    updatedAt: now,
  };
}

function createTestServer(
  env: TestEnv,
  apps: BackendAppDefinition[],
) {
  const registry = new Map(apps.map((a) => [a.id, a]));
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    const userId = c.req.header("x-test-user") ?? "user-a";
    c.set("user", makeFakeUser(userId));
    await next();
  });
  app.route(
    "/api",
    createHitlRoutes({
      database: env.db,
      getApp: (appId) => registry.get(appId),
    }),
  );
  return app;
}

describe("HITL Engine", () => {
  test("doppio confirm sulla stessa azione: un solo effetto e seconda risposta identica (idempotenza)", async () => {
    const env = createTestEnv();
    let confirmCalls = 0;
    let cleanupCalls = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async confirm({ userId, editedPayload }) {
            confirmCalls++;
            const p = editedPayload as {
              mode: "add" | "update";
              title: string;
              rating: number | null;
            };
            const now = new Date();
            const bookId = `book-${confirmCalls}`;
            env.db
              .insert(books)
              .values({
                id: bookId,
                userId,
                title: p.title,
                authorsJson: JSON.stringify(["Stanisław Lem"]),
                dedupeKey: `${p.title.toLowerCase()}|lem-${confirmCalls}`,
                status: "read",
                rating: p.rating,
                createdAt: now,
                updatedAt: now,
              })
              .run();
            return { result: { bookId, title: p.title, rating: p.rating } };
          },
          cleanup() {
            cleanupCalls++;
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Solaris", rating: 7 },
      },
      { database: env.db },
    );

    const editedPayload = { mode: "add", title: "Solaris", rating: 9 };

    const res1 = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: editedPayload }),
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as PendingAction;

    const res2 = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: editedPayload }),
    });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as PendingAction;

    expect(confirmCalls).toBe(1);
    expect(cleanupCalls).toBe(1);
    expect(body1.status).toBe("confirmed");
    expect(body1.payload).toEqual(editedPayload);
    expect(body2).toEqual(body1);

    const savedBooks = env.db
      .select()
      .from(books)
      .where(eq(books.userId, "user-a"))
      .all();
    expect(savedBooks).toHaveLength(1);
    expect(savedBooks[0].rating).toBe(9);
  });

  test("doppio confirm concorrente durante resolveAssets: claim atomico esegue l'handler una sola volta", async () => {
    const env = createTestEnv();
    let confirmCalls = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async resolveAssets() {
            await Bun.sleep(40);
            return { assetToken: "ok" };
          },
          async confirm({ editedPayload, assets }) {
            confirmCalls++;
            const p = editedPayload as { title: string; rating: number | null };
            return { result: { title: p.title, rating: p.rating, assets } };
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Dune", rating: 8 },
      },
      { database: env.db },
    );

    const reqInit = {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        payload: { mode: "add", title: "Dune", rating: 10 },
      }),
    };

    const [r1, r2] = await Promise.all([
      app.request(`/api/actions/${action.id}/confirm`, reqInit),
      app.request(`/api/actions/${action.id}/confirm`, reqInit),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const d1 = (await r1.json()) as PendingAction;
    const d2 = (await r2.json()) as PendingAction;
    expect(confirmCalls).toBe(1);
    expect(d1).toEqual(d2);
  });

  test("confirm su azione già rejected -> 409 e reject su azione già confirmed -> 409", async () => {
    const env = createTestEnv();
    let rejectCalls = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async confirm({ editedPayload }) {
            return { result: editedPayload };
          },
          async reject() {
            rejectCalls++;
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const a1 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "A1", rating: 7 },
      },
      { database: env.db },
    ).action;

    const rej1 = await app.request(`/api/actions/${a1.id}/reject`, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
    });
    expect(rej1.status).toBe(200);
    // Double reject -> idempotent
    const rej2 = await app.request(`/api/actions/${a1.id}/reject`, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
    });
    expect(rej2.status).toBe(200);
    expect(rejectCalls).toBe(1);

    const confAfterReject = await app.request(`/api/actions/${a1.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: { mode: "add", title: "A1", rating: 7 } }),
    });
    expect(confAfterReject.status).toBe(409);

    // Reverse: confirm then reject -> 409
    const a2 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-2",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "A2", rating: 8 },
      },
      { database: env.db },
    ).action;

    const conf = await app.request(`/api/actions/${a2.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: { mode: "add", title: "A2", rating: 8 } }),
    });
    expect(conf.status).toBe(200);

    const rejAfterConfirm = await app.request(`/api/actions/${a2.id}/reject`, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
    });
    expect(rejAfterConfirm.status).toBe(409);
  });

  test("batch-confirm con item che fallisce a metà -> rollback completo (409 con failedActionId) e nessuno stato cambia", async () => {
    const env = createTestEnv();
    let cleanupCalls = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async confirm({ userId, editedPayload }) {
            const p = editedPayload as {
              title: string;
              rating: number | null;
              shouldFail?: boolean;
            };
            const now = new Date();
            env.db
              .insert(books)
              .values({
                id: crypto.randomUUID(),
                userId,
                title: p.title,
                authorsJson: JSON.stringify(["Autore"]),
                dedupeKey: `${p.title.toLowerCase()}|autore`,
                status: "read",
                rating: p.rating,
                createdAt: now,
                updatedAt: now,
              })
              .run();

            if (p.shouldFail) {
              throw new HitlConflictError("bookId inesistente per update");
            }
            return { result: { title: p.title } };
          },
          cleanup() {
            cleanupCalls++;
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const a1 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Libro Uno", rating: 8 },
      },
      { database: env.db },
    ).action;
    const a2 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "update", bookId: "missing", title: "Libro Due", rating: 7 },
      },
      { database: env.db },
    ).action;
    const a3 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Libro Tre", rating: 9 },
      },
      { database: env.db },
    ).action;

    const res = await app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        items: [
          { id: a1.id, payload: { mode: "add", title: "Libro Uno", rating: 9 } },
          {
            id: a2.id,
            payload: {
              mode: "update",
              bookId: "missing",
              title: "Libro Due",
              rating: 7,
              shouldFail: true,
            },
          },
          { id: a3.id, payload: { mode: "add", title: "Libro Tre", rating: 10 } },
        ],
      }),
    });

    expect(res.status).toBe(409);
    const errBody = (await res.json()) as HitlErrorResponse;
    expect(errBody.failedActionId).toBe(a2.id);
    expect(errBody.message).toContain(a2.id);
    expect(errBody.message).toContain("bookId inesistente");
    expect(cleanupCalls).toBe(0);

    // Zero books inserted
    expect(env.db.select().from(books).all()).toHaveLength(0);

    // All three pending actions remain 'pending' with original payload
    const rows = env.db
      .select()
      .from(coreSchema.pendingActions)
      .where(eq(coreSchema.pendingActions.chatId, "chat-a"))
      .all();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.status).toBe("pending");
      expect(r.resultJson).toBeNull();
      expect(r.resolvedAt).toBeNull();
    }
    expect(JSON.parse(rows.find((r) => r.id === a1.id)!.payloadJson).rating).toBe(8);
  });

  test("confirm di un'azione di un altro utente -> 404 senza rivelare esistenza", async () => {
    const env = createTestEnv();
    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async confirm({ editedPayload }) {
            return { result: editedPayload };
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Segreto", rating: 8 },
      },
      { database: env.db },
    );

    const res = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-b" },
      body: JSON.stringify({ payload: { mode: "add", title: "Segreto", rating: 8 } }),
    });
    expect(res.status).toBe(404);

    const row = env.db
      .select()
      .from(coreSchema.pendingActions)
      .where(eq(coreSchema.pendingActions.id, action.id))
      .get();
    expect(row?.status).toBe("pending");
  });

  test("editedPayload con campo invalido -> 400 VALIDATION; update su bookId inesistente -> 409; handler mancante -> 500", async () => {
    const env = createTestEnv();
    let confirmCalls = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async confirm({ editedPayload }) {
            confirmCalls++;
            const p = editedPayload as { mode: string; bookId?: string };
            if (p.mode === "update") {
              throw new HitlConflictError(
                `bookId ${p.bookId ?? ""} non trovato o non autorizzato`,
              );
            }
            return { result: editedPayload };
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Solaris", rating: 7 },
      },
      { database: env.db },
    );

    // Invalid rating (out of 1..10 range)
    const invalidRes = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        payload: { mode: "add", title: "Solaris", rating: 99 },
      }),
    });
    expect(invalidRes.status).toBe(400);
    const invalidJson = (await invalidRes.json()) as HitlErrorResponse;
    expect(invalidJson.code).toBe("VALIDATION");
    expect(confirmCalls).toBe(0);

    // Valid schema, mode: update with missing bookId -> 409
    const conflictRes = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        payload: {
          mode: "update",
          bookId: "non-existent-id",
          title: "Solaris",
          rating: 8,
        },
      }),
    });
    expect(conflictRes.status).toBe(409);

    // Missing handler -> explicit 500 containing actionType
    const missingHandlerAction = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.unknown_action",
        payload: { foo: "bar" },
      },
      { database: env.db },
    ).action;

    const missingRes = await app.request(
      `/api/actions/${missingHandlerAction.id}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-a" },
        body: JSON.stringify({ payload: { foo: "bar" } }),
      },
    );
    expect(missingRes.status).toBe(500);
    const missingJson = (await missingRes.json()) as HitlErrorResponse;
    expect(missingJson.message).toContain("fake.unknown_action");
  });

  test("resolveAssets con fetch lento non sta dentro db.transaction: scrittura SQLite concorrente non viene bloccata", async () => {
    const env = createTestEnv({ fileBacked: true });
    const events: string[] = [];
    let cleanedAssets: unknown = null;

    const slowServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch() {
        await Bun.sleep(160);
        return Response.json({ coverBytes: 2048, tempFile: "tmp-cover.jpg" });
      },
    });
    cleanups.push(() => slowServer.stop(true));

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async resolveAssets(payload) {
            events.push("resolveAssets:start");
            const p = payload as { coverUrl?: string };
            const res = await fetch(p.coverUrl!);
            const data = await res.json();
            events.push("resolveAssets:end");
            return data;
          },
          async confirm({ editedPayload, assets }) {
            events.push("confirm:tx");
            return { result: { editedPayload, assets } };
          },
          cleanup(assets) {
            events.push("cleanup:post-commit");
            cleanedAssets = assets;
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Cover Book", rating: 8 },
      },
      { database: env.db },
    );

    const coverUrl = `http://127.0.0.1:${slowServer.port}/cover.jpg`;
    const confirmPromise = app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        payload: { mode: "add", title: "Cover Book", rating: 9, coverUrl },
      }),
    });

    // Wait 25ms so resolveAssets fetch is actively in flight
    await Bun.sleep(25);

    // Independent SQLite connection writes concurrently while fetch is sleeping
    const otherConn = new Database(env.dbPath);
    otherConn.exec("PRAGMA busy_timeout = 5000;");
    const t0 = performance.now();
    otherConn
      .prepare(
        "UPDATE chat_sessions SET title = ? WHERE id = ? AND user_id = ?",
      )
      .run("Updated During Fetch", "chat-a", "user-a");
    const concurrentWriteMs = performance.now() - t0;
    otherConn.close();
    events.push("concurrentWrite:done");

    const res = await confirmPromise;
    expect(res.status).toBe(200);

    // Concurrent write finished rapidly without blocking on the 160ms fetch lock
    expect(concurrentWriteMs).toBeLessThan(80);
    expect(events).toEqual([
      "resolveAssets:start",
      "concurrentWrite:done",
      "resolveAssets:end",
      "confirm:tx",
      "cleanup:post-commit",
    ]);
    expect(cleanedAssets).toEqual({
      coverBytes: 2048,
      tempFile: "tmp-cover.jpg",
    });
  });

  test("deduplica su (chatId, turnId, actionType, bookId) e cleanup alla cancellazione chat", async () => {
    const env = createTestEnv();

    const first = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "update", bookId: "book-42", title: "Titolo", rating: 7 },
      },
      { database: env.db },
    );
    expect(first.deduplicated).toBe(false);

    // Same (chatId, turnId, actionType, bookId) -> deduplicated
    const duplicate = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "update", bookId: "book-42", title: "Titolo", rating: 9 },
      },
      { database: env.db },
    );
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.action.id).toBe(first.action.id);

    // Different turnId -> creates a new pending action
    const nextTurn = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-2",
        actionType: "fake.upsert",
        payload: { mode: "update", bookId: "book-42", title: "Titolo", rating: 9 },
      },
      { database: env.db },
    );
    expect(nextTurn.deduplicated).toBe(false);
    expect(nextTurn.action.id).not.toBe(first.action.id);

    const removed = cleanupPendingActionsForChat("user-a", "chat-a", {
      database: env.db,
    });
    expect(removed).toBe(2);
    expect(env.db.select().from(coreSchema.pendingActions).all()).toHaveLength(0);
  });

  test("batch-confirm happy path: risolve asset prima della tx, applica tutto atomico, esegue cleanup e resta idempotente", async () => {
    const env = createTestEnv();
    const order: string[] = [];
    let confirmCount = 0;

    const fakeApp: BackendAppDefinition = {
      id: "fake-books",
      agents: {},
      mountRoutes: () => {},
      hitlHandlers: {
        "fake.upsert": {
          payloadSchema: DraftSchema,
          async resolveAssets(payload) {
            const p = payload as { title: string };
            order.push(`resolve:${p.title}`);
            await Bun.sleep(15);
            return { tag: p.title };
          },
          async confirm({ userId, editedPayload, assets }) {
            confirmCount++;
            const p = editedPayload as { title: string; rating: number | null };
            order.push(`confirm:${p.title}`);
            const now = new Date();
            env.db
              .insert(books)
              .values({
                id: crypto.randomUUID(),
                userId,
                title: p.title,
                authorsJson: JSON.stringify(["Autore"]),
                dedupeKey: `${p.title.toLowerCase()}|autore`,
                status: "read",
                rating: p.rating,
                createdAt: now,
                updatedAt: now,
              })
              .run();
            return { result: { title: p.title, assets } };
          },
          cleanup(assets) {
            order.push(`cleanup:${(assets as { tag: string }).tag}`);
          },
        },
      },
    };

    const app = createTestServer(env, [fakeApp]);
    const a1 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Uno", rating: 7 },
      },
      { database: env.db },
    ).action;
    const a2 = proposePendingAction(
      {
        userId: "user-a",
        appId: "fake-books",
        chatId: "chat-a",
        turnId: "turn-1",
        actionType: "fake.upsert",
        payload: { mode: "add", title: "Due", rating: 8 },
      },
      { database: env.db },
    ).action;

    const reqBody = JSON.stringify({
      items: [
        { id: a1.id, payload: { mode: "add", title: "Uno", rating: 9 } },
        { id: a2.id, payload: { mode: "add", title: "Due", rating: 10 } },
      ],
    });

    const res1 = await app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: reqBody,
    });
    expect(res1.status).toBe(200);
    const list1 = (await res1.json()) as PendingAction[];
    expect(list1).toHaveLength(2);
    expect(list1[0].status).toBe("confirmed");
    expect((list1[0].payload as { rating: number }).rating).toBe(9);
    expect(list1[1].status).toBe("confirmed");
    expect((list1[1].payload as { rating: number }).rating).toBe(10);

    // All resolveAssets finished before any confirm, and all cleanups ran after confirm
    expect(order).toEqual([
      "resolve:Uno",
      "resolve:Due",
      "confirm:Uno",
      "confirm:Due",
      "cleanup:Uno",
      "cleanup:Due",
    ]);

    // Second batch-confirm is idempotent
    const res2 = await app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: reqBody,
    });
    expect(res2.status).toBe(200);
    const list2 = (await res2.json()) as PendingAction[];
    expect(list2).toEqual(list1);
    expect(confirmCount).toBe(2);
  });
});
