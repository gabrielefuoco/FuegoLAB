import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { BookItem, BookUpsertPayload } from "@fuegolab/shared/books";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createBooksBackendApp } from "@plugins/books/server";
import {
  createBooksService,
  downloadCoverLocally,
  type FetchLike,
} from "@plugins/books/server/booksService";
import { books } from "@plugins/books/server/schema";
import { createBooksTools } from "@plugins/books/server/tools";
import { createChatRoutes } from "../chat/routes";
import { chatMessages, chatSessions, pendingActions } from "../db/schema";
import { createHitlRoutes, proposePendingAction } from "../hitl";
import { sessionsDirFor } from "../pi/paths";
import { PiSessionHost } from "../pi/sessionHost";
import { getBackendApp } from "../registry";
import type { ToolContext } from "../registry/types";
import {
  SMALL_PLACEHOLDER_PNG_BYTES,
  SOLARIS_CANDIDATE,
  SVG_XSS_TEXT,
  VALID_JPEG_BYTES,
  makeFakeImageBytes,
  JPEG_MAGIC,
} from "../testing/booksFixtures";
import { createTempTestDb } from "../testing/db";
import {
  FAKE_ACTION_TYPE,
  FAKE_APP_ID,
  createFakeTestApp,
  createHeaderAuthHono,
  createTestRegistry,
  makeFakeSessionUser,
} from "../testing/fakeApp";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
  parseSseText,
} from "../testing/pi";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

describe("11 Invarianti Core + App Libri (M0)", () => {
  test("1. isolamento A/B su ogni endpoint", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([
      { id: "user-a", name: "Alice", email: "alice@example.com" },
      { id: "user-b", name: "Bob", email: "bob@example.com" },
    ]);
    tdb.seedInstances();

    const okCoverFetch: FetchLike = async () =>
      new Response(VALID_JPEG_BYTES, {
        status: 200,
        headers: { "cache-control": "private, max-age=86400" },
      });

    const booksApp = createBooksBackendApp({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: okCoverFetch,
    });
    const registry = createTestRegistry([booksApp]);

    const sessionHost = new PiSessionHost({
      dataDir: tdb.dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("ok")],
        }),
    });
    cleanups.push(() => sessionHost.disposeAll());

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a", "Alice"),
      "user-b": makeFakeSessionUser("user-b", "Bob"),
    });
    const api = new Hono<any>();
    api.route("/", createChatRoutes({ db: tdb.db, sessionHost, getApp: registry.getApp, dataDir: tdb.dataDir }));
    api.route("/", createHitlRoutes({ database: tdb.hitlDb }));
    booksApp.mountRoutes(api);
    app.route("/api", api);

    // Bob crea chat, messaggio, pending action, libro e copertina su disco
    const bobChatRes = await app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "x-test-user": "user-b", "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    expect(bobChatRes.status).toBe(201);
    const bobChat = (await bobChatRes.json()) as { id: string };

    const bobMsgRes = await app.request(`/api/chats/${bobChat.id}/messages`, {
      method: "POST",
      headers: { "x-test-user": "user-b", "content-type": "application/json" },
      body: JSON.stringify({ content: "Ciao da Bob" }),
    });
    expect(bobMsgRes.status).toBe(200);
    await bobMsgRes.text();

    const { action: bobAction } = await proposePendingAction(
      {
        userId: "user-b",
        appId: "books",
        chatId: bobChat.id,
        turnId: "turn-bob-1",
        actionType: "book.upsert",
        payload: {
          mode: "add",
          status: "read",
          rating: 9,
          readAt: "2026-12-01",
          notes: "Privato di Bob",
          metadata: SOLARIS_CANDIDATE,
        } satisfies BookUpsertPayload,
      },
      { database: tdb.hitlDb },
    );

    const booksSvc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: okCoverFetch,
    });
    const bobBook = await booksSvc.upsertFromHitl("inst-books-user-b", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: "Segreto di Bob",
      metadata: {
        ...SOLARIS_CANDIDATE,
        externalId: "bob-book-ext-1",
      },
    });
    const bobCoverFile = path.basename(bobBook.coverUrl!);

    // Alice non legge, non modifica, non conferma né cancella nulla di Bob
    const aChats = await app.request("/api/apps/books/chats", {
      headers: { "x-test-user": "user-a" },
    });
    expect(aChats.status).toBe(200);
    expect(await aChats.json()).toEqual([]);

    expect(
      (
        await app.request(`/api/chats/${bobChat.id}/messages`, {
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/chats/${bobChat.id}`, {
          method: "PATCH",
          headers: { "x-test-user": "user-a", "content-type": "application/json" },
          body: JSON.stringify({ title: "Hijack" }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/chats/${bobChat.id}`, {
          method: "DELETE",
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/chats/${bobChat.id}/abort`, {
          method: "POST",
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/chats/${bobChat.id}/messages`, {
          method: "POST",
          headers: { "x-test-user": "user-a", "content-type": "application/json" },
          body: JSON.stringify({ content: "Intruso" }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/actions/${bobAction.id}/confirm`, {
          method: "POST",
          headers: { "x-test-user": "user-a", "content-type": "application/json" },
          body: JSON.stringify({ payload: bobAction.payload }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/actions/${bobAction.id}/reject`, {
          method: "POST",
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request("/api/actions/batch-confirm", {
          method: "POST",
          headers: { "x-test-user": "user-a", "content-type": "application/json" },
          body: JSON.stringify({
            items: [{ id: bobAction.id, payload: bobAction.payload }],
          }),
        })
      ).status,
    ).toBe(404);

    const aBooks = await app.request("/api/books", {
      headers: { "x-test-user": "user-a" },
    });
    expect(aBooks.status).toBe(200);
    expect(await aBooks.json()).toEqual([]);

    expect(
      (
        await app.request(`/api/books/${bobBook.id}`, {
          method: "PATCH",
          headers: { "x-test-user": "user-a", "content-type": "application/json" },
          body: JSON.stringify({ rating: 1 }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/books/${bobBook.id}`, {
          method: "DELETE",
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/books/covers/${bobCoverFile}`, {
          headers: { "x-test-user": "user-a" },
        })
      ).status,
    ).toBe(404);

    // Stato di Bob completamente intatto
    const bobList = await booksSvc.list("inst-books-user-b");
    expect(bobList).toHaveLength(1);
    expect(bobList[0]!.id).toBe(bobBook.id);
    const [bobActionRow] = tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, bobAction.id))
      .all();
    expect(bobActionRow?.status).toBe("pending");
  });

  test("2. confirm idempotente (doppio tap non duplica il libro)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    tdb.db
      .insert(chatSessions)
      .values({
        id: "chat-idem",
        userId: "user-a",
        appId: "books",
        agentId: "librarian",
        title: "Idem",
        piSessionPath: "user-a/books/librarian/chat-idem",
        archived: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const booksApp = createBooksBackendApp({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: async () => new Response(VALID_JPEG_BYTES, { status: 200 }),
    });
    const registry = createTestRegistry([booksApp]);

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a"),
    });
    app.route(
      "/api",
      createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
    );

    const { action } = await proposePendingAction(
      {
        userId: "user-a",
        appId: "books",
        chatId: "chat-idem",
        turnId: "turn-1",
        actionType: "book.upsert",
        payload: {
          mode: "add",
          status: "read",
          rating: 8,
          readAt: "2026-12-01",
          notes: null,
          metadata: { ...SOLARIS_CANDIDATE, externalId: null },
        } satisfies BookUpsertPayload,
      },
      { database: tdb.hitlDb },
    );

    // Doppio tap concorrente + terzo tap sequenziale
    const [r1, r2] = await Promise.all([
      app.request(`/api/actions/${action.id}/confirm`, {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ payload: action.payload }),
      }),
      app.request(`/api/actions/${action.id}/confirm`, {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ payload: action.payload }),
      }),
    ]);
    const r3 = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: JSON.stringify({ payload: action.payload }),
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);

    const body1 = (await r1.json()) as PendingAction;
    const body2 = (await r2.json()) as PendingAction;
    const body3 = (await r3.json()) as PendingAction;
    expect(body1.status).toBe("confirmed");
    expect(body2).toEqual(body1);
    expect(body3).toEqual(body1);

    const allBooks = tdb.db.select().from(books).all();
    expect(allBooks).toHaveLength(1);
  });

  test("3. batch-confirm atomico (un item invalido non lascia stati intermedi)", async () => {
    const tdb = createTempTestDb({ fileBacked: true });
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    const { appDef: fakeApp, state } = createFakeTestApp(tdb.sqlite);
    const registry = createTestRegistry([fakeApp]);

    tdb.db
      .insert(chatSessions)
      .values({
        id: "chat-batch",
        userId: "user-a",
        appId: FAKE_APP_ID,
        agentId: "tester",
        title: "Batch",
        piSessionPath: `user-a/${FAKE_APP_ID}/tester/chat-batch`,
        archived: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const a1 = (
      await proposePendingAction(
        {
          userId: "user-a",
          appId: FAKE_APP_ID,
          chatId: "chat-batch",
          turnId: "turn-b",
          actionType: FAKE_ACTION_TYPE,
          payload: { title: "Uno", assetKey: "a1.jpg" },
        },
        { database: tdb.hitlDb },
      )
    ).action;
    const a2 = (
      await proposePendingAction(
        {
          userId: "user-a",
          appId: FAKE_APP_ID,
          chatId: "chat-batch",
          turnId: "turn-b",
          actionType: FAKE_ACTION_TYPE,
          payload: { title: "Due", assetKey: "a2.jpg" },
        },
        { database: tdb.hitlDb },
      )
    ).action;
    const a3 = (
      await proposePendingAction(
        {
          userId: "user-a",
          appId: FAKE_APP_ID,
          chatId: "chat-batch",
          turnId: "turn-b",
          actionType: FAKE_ACTION_TYPE,
          payload: { title: "Tre", shouldFail: true, assetKey: "a3.jpg" },
        },
        { database: tdb.hitlDb },
      )
    ).action;

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a"),
    });
    app.route(
      "/api",
      createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
    );

    const res = await app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: JSON.stringify({
        // Invariante #3: tutto o niente -> `atomic` esplicito (default: `partial`)
        mode: "atomic",
        items: [
          { id: a1.id, payload: a1.payload },
          { id: a2.id, payload: a2.payload },
          { id: a3.id, payload: a3.payload },
        ],
      }),
    });

    expect(res.status).toBe(409);
    const errBody = (await res.json()) as { failedActionId?: string };
    expect(errBody.failedActionId).toBe(a3.id);

    // Nessuno stato intermedio: 0 righe nel dominio, tutte le pending ancora "pending", asset puliti
    expect(state.listItems("user-a")).toHaveLength(0);
    const rows = tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.chatId, "chat-batch"))
      .all();
    expect(rows.every((r) => r.status === "pending" && r.resultJson === null)).toBe(true);
    // plan eseguito prima della tx, ma afterCommit NON eseguito dopo il rollback
    expect(state.resolvedAssets).toHaveLength(3);
    expect(state.cleanedAssets).toEqual([]);
  });

  test("4. i tool di scrittura non toccano il dominio (dopo propose_* la tabella books è invariata)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    tdb.db
      .insert(chatSessions)
      .values({
        id: "chat-tools",
        userId: "user-a",
        appId: "books",
        agentId: "librarian",
        title: "Tools",
        piSessionPath: "user-a/books/librarian/chat-tools",
        archived: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const booksSvc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
    });
    const existingBook = await booksSvc.upsertFromHitl("inst-books-user-a", {
      mode: "add",
      status: "read",
      rating: 8,
      readAt: "2026-11-01",
      notes: "Originale",
      metadata: { ...SOLARIS_CANDIDATE, externalId: "existing-solaris" },
    });

    const emitted: PendingAction[] = [];
    const ctx: ToolContext = {
      userId: "user-a",
      instanceId: "inst-books-user-a",
      appId: "books",
      agentId: "librarian",
      chatId: "chat-tools",
      turnId: "turn-tools-1",
      emitHitlProposed: (a) => emitted.push(a),
    };

    const tools = createBooksTools(ctx, {
      service: booksSvc,
      database: tdb.hitlDb,
    });
    const proposeAdd = tools.find((t) => t.name === "propose_book_actions")!;
    const proposeDel = tools.find((t) => t.name === "propose_book_delete")!;

    await proposeAdd.execute(
      "tc-1",
      {
        actions: [
          {
            mode: "add",
            status: "to_read",
            metadata: {
              externalId: "new-ext-1",
              title: "Le città invisibili",
              authors: ["Italo Calvino"],
            },
          },
        ],
      },
      undefined,
      undefined,
      {} as any,
    );
    await proposeDel.execute(
      "tc-2",
      {
        bookId: existingBook.id,
        reason: "Test delete proposal",
      },
      undefined,
      undefined,
      {} as any,
    );

    // Pending create e segnali emessi, ma la tabella `books` è rimasta identica
    expect(emitted).toHaveLength(2);
    expect(tdb.db.select().from(pendingActions).all()).toHaveLength(2);
    const currentBooks = tdb.db.select().from(books).all();
    expect(currentBooks).toHaveLength(1);
    expect(currentBooks[0]!.id).toBe(existingBook.id);
    expect(currentBooks[0]!.notes).toBe("Originale");
  });

  test("5. secondo messaggio = steer senza corrompere il turno", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((r) => {
      releaseTurn = r;
    });

    let fakeSession!: FakeAgentSession;
    const booksApp = createBooksBackendApp({ db: tdb.booksDb });
    const registry = createTestRegistry([booksApp]);

    const sessionHost = new PiSessionHost({
      dataDir: tdb.dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        fakeSession = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                emit(fakeTextDeltaEvent("Inizio... "));
                await turnGate;
                emit(fakeTextDeltaEvent("aggiornato con steer."));
              },
            },
          ],
        });
        return fakeSession;
      },
    });
    cleanups.push(() => sessionHost.disposeAll());

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a"),
    });
    app.route(
      "/api",
      createChatRoutes({
        db: tdb.db,
        sessionHost,
        getApp: registry.getApp,
        dataDir: tdb.dataDir,
      }),
    );

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const firstTurnPromise = app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: JSON.stringify({ content: "Primo messaggio" }),
    });

    for (let i = 0; i < 50 && !sessionHost.isBusy("user-a", chat.id); i++) {
      await Bun.sleep(5);
    }
    expect(sessionHost.isBusy("user-a", chat.id)).toBe(true);

    const steerRes = await app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: JSON.stringify({ content: "Secondo messaggio steer" }),
    });
    expect(steerRes.status).toBe(200);
    const steerEvents = parseSseText(await steerRes.text());
    expect(steerEvents.map((e) => e.event)).toEqual(["steer_queued"]);
    expect(fakeSession.steerHistory).toEqual([
      { text: "Secondo messaggio steer" },
    ]);

    releaseTurn();
    const firstTurnRes = await firstTurnPromise;
    const firstTurnEvents = parseSseText(await firstTurnRes.text());
    expect(firstTurnEvents.filter((e) => e.event === "turn_start")).toHaveLength(1);
    expect(firstTurnEvents.filter((e) => e.event === "turn_end")).toHaveLength(1);

    const historyRes = await app.request(`/api/chats/${chat.id}/messages`, {
      headers: { "x-test-user": "user-a" },
    });
    const history = (await historyRes.json()) as {
      messages: Array<{ role: string; content: string; turnId: string }>;
      activeTurnId: string | null;
    };
    expect(history.activeTurnId).toBeNull();
    expect(history.messages.map((m) => m.content)).toEqual([
      "Primo messaggio",
      "Secondo messaggio steer",
      "Inizio... aggiornato con steer.",
    ]);
    expect(new Set(history.messages.map((m) => m.turnId)).size).toBe(1);
  });

  test("6. sequenza SSE turn_start → (tool_start → tool_end)* → text_delta* → turn_end (emesso su agent_settled)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    const booksApp = createBooksBackendApp({ db: tdb.booksDb });
    const registry = createTestRegistry([booksApp]);

    const sessionHost = new PiSessionHost({
      dataDir: tdb.dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [
            fakeToolExecutionStartEvent("tc-1", "search_books", { query: "Solaris" }),
            fakeToolExecutionEndEvent("tc-1", "search_books"),
            // message_end intermedio NON deve chiudere il turno SSE
            fakeMessageEndEvent(""),
            fakeToolExecutionStartEvent("tc-2", "get_library", {}),
            fakeToolExecutionEndEvent("tc-2", "get_library"),
            fakeTextDeltaEvent("Ecco "),
            fakeTextDeltaEvent("Solaris."),
            fakeMessageEndEvent("Ecco Solaris."),
            fakeAgentSettledEvent(false),
          ],
        }),
    });
    cleanups.push(() => sessionHost.disposeAll());

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a"),
    });
    app.route(
      "/api",
      createChatRoutes({
        db: tdb.db,
        sessionHost,
        getApp: registry.getApp,
        dataDir: tdb.dataDir,
      }),
    );

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: JSON.stringify({ content: "Cerca Solaris" }),
    });
    expect(msgRes.status).toBe(200);
    expect(msgRes.headers.get("x-accel-buffering")).toBe("no");
    expect(msgRes.headers.get("cache-control")).toBe("no-cache, no-transform");

    const events = parseSseText(await msgRes.text());
    // Il writer con coda limitata fonde i `text_delta` consecutivi in un frame: la
    // granularità cambia, il testo consegnato no.
    expect(events.map((e) => e.event)).toEqual([
      "turn_start",
      "tool_start",
      "tool_end",
      "tool_start",
      "tool_end",
      "text_delta",
      "turn_end",
    ]);
    const text = events
      .filter((e) => e.event === "text_delta")
      .map((e) => (e.data as { delta: string }).delta)
      .join("");
    expect(text).toBe("Ecco Solaris.");
  });

  test("7. delete chat → cascade su pending_actions e chat_messages + JSONL rimosso", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    const booksApp = createBooksBackendApp({ db: tdb.booksDb });
    const registry = createTestRegistry([booksApp]);

    const sessionHost = new PiSessionHost({
      dataDir: tdb.dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames }),
    });
    cleanups.push(() => sessionHost.disposeAll());

    const app = createHeaderAuthHono({
      "user-a": makeFakeSessionUser("user-a"),
    });
    app.route(
      "/api",
      createChatRoutes({
        db: tdb.db,
        sessionHost,
        getApp: registry.getApp,
        dataDir: tdb.dataDir,
      }),
    );

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const chatDir = sessionsDirFor("user-a", "books", "librarian", chat.id, tdb.dataDir);
    const jsonlFile = path.join(chatDir, "session.jsonl");
    fs.writeFileSync(jsonlFile, '{"type":"session","version":1}\n', "utf8");

    tdb.db
      .insert(chatMessages)
      .values({
        id: "msg-del-1",
        chatId: chat.id,
        turnId: "turn-del-1",
        role: "user",
        content: "Da cancellare",
        createdAt: new Date(),
      })
      .run();

    await proposePendingAction(
      {
        userId: "user-a",
        appId: "books",
        chatId: chat.id,
        turnId: "turn-del-1",
        actionType: "book.upsert",
        payload: {
          mode: "add",
          status: "to_read",
          rating: null,
          readAt: null,
          notes: null,
          metadata: SOLARIS_CANDIDATE,
        } satisfies BookUpsertPayload,
      },
      { database: tdb.hitlDb },
    );

    const delRes = await app.request(`/api/chats/${chat.id}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-a" },
    });
    expect(delRes.status).toBe(200);

    expect(fs.existsSync(jsonlFile)).toBe(false);
    expect(fs.existsSync(chatDir)).toBe(false);
    expect(tdb.db.select().from(chatSessions).all()).toHaveLength(0);
    expect(tdb.db.select().from(chatMessages).all()).toHaveLength(0);
    expect(tdb.db.select().from(pendingActions).all()).toHaveLength(0);
  });

  test("8. ordinamento libreria con timestamp_ms (regressione G-01)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    // Inserimenti con read_at null (usa created_at / 1000 in ms) e read_at esplicito
    tdb.db
      .insert(books)
      .values([
        {
          id: "b-2024",
          instanceId: "inst-books-user-a",
          externalId: "e-2024",
          title: "Libro 2024",
          authorsJson: JSON.stringify(["Autore A"]),
          categoriesJson: "[]",
          dedupeKey: "libro 2024|autore a",
          status: "read",
          readAt: "2024-06-15",
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
          updatedAt: new Date("2026-12-01T10:00:00.000Z"),
        },
        {
          id: "b-2025-to-read",
          instanceId: "inst-books-user-a",
          externalId: "e-2025",
          title: "Da leggere 2025",
          authorsJson: JSON.stringify(["Autore B"]),
          categoriesJson: "[]",
          dedupeKey: "da leggere 2025|autore b",
          status: "to_read",
          readAt: null,
          createdAt: new Date("2025-09-20T12:00:00.000Z"),
          updatedAt: new Date("2025-09-20T12:00:00.000Z"),
        },
        {
          id: "b-2026-read",
          instanceId: "inst-books-user-a",
          externalId: "e-2026-r",
          title: "Letto 2026-03",
          authorsJson: JSON.stringify(["Autore C"]),
          categoriesJson: "[]",
          dedupeKey: "letto 2026-03|autore c",
          status: "read",
          readAt: "2026-03-10",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
        {
          id: "b-2026-latest-to-read",
          instanceId: "inst-books-user-a",
          externalId: "e-2026-tr",
          title: "Da leggere 2026-12",
          authorsJson: JSON.stringify(["Autore D"]),
          categoriesJson: "[]",
          dedupeKey: "da leggere 2026-12|autore d",
          status: "to_read",
          readAt: null,
          createdAt: new Date("2026-12-08T18:00:00.000Z"),
          updatedAt: new Date("2026-12-08T18:00:00.000Z"),
        },
      ])
      .run();

    const svc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
    });
    const list = await svc.list("inst-books-user-a", { status: "all" });
    expect(list.map((b) => b.id)).toEqual([
      "b-2026-latest-to-read", // 2026-12-08 (timestamp_ms -> date)
      "b-2026-read", // 2026-03-10 (read_at)
      "b-2025-to-read", // 2025-09-20 (timestamp_ms -> date)
      "b-2024", // 2024-06-15 (read_at)
    ]);
  });

  test("9. libro senza externalId non duplicabile (regressione G-02)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();

    const svc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
    });

    const first = await svc.upsertFromHitl("inst-books-user-a", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: "Prima aggiunta",
      metadata: {
        externalId: null,
        title: "Le città invisibili",
        authors: ["Italo Calvino"],
      },
    });

    const second = await svc.upsertFromHitl("inst-books-user-a", {
      mode: "add",
      status: "read",
      rating: 10,
      readAt: "2026-12-05",
      notes: "Seconda aggiunta",
      metadata: {
        externalId: null,
        title: "  le   citta invisibili ",
        authors: ["ITALO CALVINO"],
      },
    });

    expect(second.id).toBe(first.id);
    const all = tdb.db.select().from(books).all();
    expect(all).toHaveLength(1);
    expect(all[0]!.status).toBe("read");
    // Il voto è in mezzi punti nel DB: il 10 letto diventa rating_half 20.
    expect(all[0]!.ratingHalf).toBe(20);

    // Anche a livello DB puro, l'indice univoco uq_books_user_dedupe blocca un insert duplicato
    expect(() =>
      tdb.sqlite
        .query(
          "INSERT INTO books (id, instance_id, title, authors_json, categories_json, dedupe_key, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "raw-dup",
          "inst-books-user-a",
          "Le città invisibili",
          '["Italo Calvino"]',
          "[]",
          all[0]!.dedupeKey,
          "read",
          Date.now(),
          Date.now(),
        ),
    ).toThrow();
  });

  test("10. copertina non ammessa rifiutata (regressione G-05)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    // 1) SVG con content-type image/svg+xml -> rifiutata (XSS)
    const svgRes = await downloadCoverLocally(
      "inst-books-user-a",
      "book-svg",
      "https://books.google.com/books/content?id=svg1&zoom=2",
      {
        coversRoot: tdb.coversRoot,
        fetchImpl: async () =>
          new Response(SVG_XSS_TEXT, {
            status: 200,
            headers: { "content-type": "image/svg+xml" },
          }),
      },
    );
    expect(svgRes).toBeNull();

    // 2) Placeholder piccolo < 2500 B / max-age <= 60 -> rifiutata
    const placeholderRes = await downloadCoverLocally(
      "inst-books-user-a",
      "book-ph",
      "https://books.google.com/books/content?id=wE8_DwAAQBAJ&zoom=2",
      {
        coversRoot: tdb.coversRoot,
        fetchImpl: async () =>
          new Response(SMALL_PLACEHOLDER_PNG_BYTES, {
            status: 200,
            headers: {
              "content-type": "image/png",
              "cache-control": "private, max-age=30",
            },
          }),
      },
    );
    expect(placeholderRes).toBeNull();

    // 3) Dimensione oltre il limite 2 MB -> rifiutata
    const tooBigRes = await downloadCoverLocally(
      "inst-books-user-a",
      "book-big",
      "https://books.google.com/books/content?id=big1&zoom=2",
      {
        coversRoot: tdb.coversRoot,
        fetchImpl: async () =>
          new Response(makeFakeImageBytes(JPEG_MAGIC, 2 * 1024 * 1024 + 512), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
      },
    );
    expect(tooBigRes).toBeNull();

    // 4) Host non in allowlist e redirect verso host non in allowlist -> rifiutati
    const ssrfRes = await downloadCoverLocally(
      "inst-books-user-a",
      "book-ssrf",
      "http://127.0.0.1:8080/internal.jpg",
      { coversRoot: tdb.coversRoot },
    );
    expect(ssrfRes).toBeNull();

    const badRedirectRes = await downloadCoverLocally(
      "inst-books-user-a",
      "book-redir",
      "https://books.google.com/books/content?id=redir&zoom=2",
      {
        coversRoot: tdb.coversRoot,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example.com/payload.jpg" },
          }),
      },
    );
    expect(badRedirectRes).toBeNull();

    // Nessun file scritto su disco per i tentativi rifiutati
    const userDir = path.join(tdb.coversRoot, "inst-books-user-a");
    expect(fs.existsSync(userDir)).toBe(false);
  });

  test("11. tool attivi = esattamente quelli dichiarati (regressione probe noTools)", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const booksApp = getBackendApp("books")!;
    const librarian = booksApp.agents.librarian as (typeof booksApp.agents)[string] & {
      toolNames?: string[];
    };
    expect(librarian.toolNames).toEqual([
      "search_books",
      "get_library",
      "propose_book_actions",
      "propose_book_delete",
    ]);

    const host = new PiSessionHost({
      dataDir: tdb.dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });
    cleanups.push(() => host.disposeAll());

    const acquired = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent: librarian,
      chatId: "chat-tools-check",
    });

    try {
      const active = acquired.session.getActiveToolNames();
      // I tool dichiarati dal plugin, i tool del web (ticket 212, estensione pi-web-access),
      // più lettura/scrittura/consegna del core. `bash` non c'è perché nel test manca la
      // configurazione del sandbox: è spento di default.
      expect([...active].sort()).toEqual(
        [
          "search_books",
          "get_library",
          "propose_book_actions",
          "propose_book_delete",
          // core: lettura (allegati + workspace), HITL asincrono, scrittura/spostamento/rimozione nel workspace
          // e registrazione degli artefatti (ticket 182).
          "read",
          "hitl_status",
          "hitl_wait",
          "propose_form",
          "notify_user",
          // posti senza chiave: Nominatim in blocco, indirizzo singolo, scraping Maps validato.
          "enrich_places",
          "geocode_place",
          "google_maps_place",
          "write",
          "append_file",
          "move_file",
          "delete_file",
          "deliver_file",
          "save_artifact",
          // web: l'estensione pi-web-access, caricata in ogni sessione Pi del server.
          "web_search",
          "source_check",
          "fetch_content",
          "get_search_content",
        ].sort(),
      );
      // `read` c'è ma è il nostro, confinato alla cartella degli allegati (vedi
      // attachments/__tests__): qui si verifica che non arrivino gli altri tool di sistema.
      // `read` e `write` sono nostri e confinati (allegati + workspace); questi no.
      for (const forbidden of ["bash", "edit", "grep", "find", "ls"]) {
        expect(active).not.toContain(forbidden);
      }
    } finally {
      acquired.release();
    }
  });
});
