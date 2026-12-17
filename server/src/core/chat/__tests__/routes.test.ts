import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { StreamPart } from "@fuegolab/shared/sse";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import { Type } from "typebox";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import * as schema from "../../db/schema";
import {
  attachments,
  chatMessages,
  chatSessions,
  chatTurns,
  pendingActions,
  user as userTable,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeCompactionEndEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeThinkingDeltaEvent,
  fakeThinkingEndEvent,
  fakeThinkingStartEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../../pi/fakeSession";
import { sessionsDirFor } from "../../pi/paths";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import {
  stageAttachmentsForAgent,
  stagedAttachmentsDir,
  stagedAttachmentName,
} from "../../attachments/routes";
import { attachmentPathFor, writeAttachment } from "../../attachments/storage";
import { workspaceDirFor } from "../../workspace/paths";
import {
  TURN_TIMEOUT_MESSAGE,
  createChatRoutes,
  parseToolSummaryJson,
} from "../routes";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

function parseSseText(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const blocks = raw.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith(":")) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const joined = dataLines.join("\n");
      let parsed: unknown = joined;
      try {
        parsed = JSON.parse(joined);
      } catch {
        // keep string
      }
      events.push({ event: eventName, data: parsed });
    }
  }
  return events;
}

function makeFakeUser(id: string, name = "Test User"): SessionUser {
  const now = new Date();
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

function createTestHarness(options?: {
  sessionFactory?: PiSessionHost["constructor"] extends never
    ? never
    : ConstructorParameters<typeof PiSessionHost>[0] extends infer O
      ? O extends { sessionFactory?: infer F }
        ? F
        : never
      : never;
  turnTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  /** Politica alla disconnessione (ticket 125): default `"detach"`. */
  disconnectPolicy?: "detach" | "abort";
  onToolCall?: (ctx: { turnId: string; emitHitlProposed: (a: PendingAction) => void }) => void;
  /** Il Libraio ha un workspace: serve solo ai test che toccano `inbox/` (ticket 149). */
  workspace?: boolean;
}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-chat-test-"));
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(userTable)
    .values([
      {
        id: "user-1",
        name: "Alice",
        email: "user-1@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-2",
        name: "Bob",
        email: "user-2@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const fakeApp: BackendAppDefinition = {
    id: "books",
    agents: {
      librarian: {
        id: "librarian",
        name: "Libraio",
        systemPrompt: "Sei un libraio.",
        ...(options?.workspace ? { toolbox: { workspace: true, sandbox: false } } : {}),
        toolLabels: {
          search_books: "Cerco metadati libri...",
          propose_book_actions: "Preparo le schede...",
        },
        createTools: (ctx) => [
          {
            name: "search_books",
            label: "Cerca libri",
            description: "Cerca libri",
            parameters: Type.Object({ query: Type.String() }),
            execute: async () => {
              options?.onToolCall?.({
                turnId: ctx.turnId,
                emitHitlProposed: ctx.emitHitlProposed,
              });
              return {
                content: [{ type: "text", text: "ok" }],
                details: {},
              };
            },
          },
        ],
      },
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };

  const sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: options?.turnTimeoutMs ?? 5_000,
    sessionFactory:
      options?.sessionFactory ??
      (async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames })),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    const uid = c.req.header("x-test-user") || "user-1";
    c.set("user", makeFakeUser(uid));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db,
      sessionHost,
      getApp: (id) => (id === "books" ? fakeApp : undefined),
      dataDir,
      heartbeatIntervalMs: options?.heartbeatIntervalMs ?? 15_000,
      ...(options?.disconnectPolicy
        ? { disconnectPolicy: options.disconnectPolicy }
        : {}),
    }),
  );

  return {
    app,
    db,
    sqlite,
    sessionHost,
    dataDir,
    cleanup: () => {
      sessionHost.disposeAll();
      sqlite.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

describe("core/chat routes", () => {
  test("CRUD chat: POST valida registry, GET ordina updatedAt desc con pendingCount e lastContextTokens nullable, PATCH rinomina/archivia, DELETE pulisce DB e JSONL", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);

    // App sconosciuta -> 404
    const badAppRes = await h.app.request("/api/apps/unknown/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    expect(badAppRes.status).toBe(404);

    // Agente sconosciuto -> 400
    const badAgentRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "nope" }),
    });
    expect(badAgentRes.status).toBe(400);

    // Crea chat 1 e chat 2
    const c1Res = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    expect(c1Res.status).toBe(201);
    const c1 = (await c1Res.json()) as {
      id: string;
      lastContextTokens: number | null;
      pendingCount: number;
      archived: boolean;
    };
    expect(c1.lastContextTokens).toBeNull();
    expect(c1.pendingCount).toBe(0);
    expect(c1.archived).toBe(false);

    const c1Dir = sessionsDirFor("user-1", "books", "librarian", c1.id, h.dataDir);
    expect(fs.existsSync(c1Dir)).toBe(true);
    const dummyJsonl = path.join(c1Dir, "1700000_test.jsonl");
    fs.writeFileSync(dummyJsonl, '{"type":"session","id":"s1"}\n', "utf8");

    await Bun.sleep(5);
    const c2Res = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const c2 = (await c2Res.json()) as { id: string };

    // Inserisci 2 pending actions (1 pending, 1 confirmed) su c1
    const now = new Date();
    h.db
      .insert(pendingActions)
      .values([
        {
          id: "pa-1",
          userId: "user-1",
          appId: "books",
          chatId: c1.id,
          turnId: "t-1",
          actionType: "book.upsert",
          payloadJson: "{}",
          status: "pending",
          createdAt: now,
        },
        {
          id: "pa-2",
          userId: "user-1",
          appId: "books",
          chatId: c1.id,
          turnId: "t-1",
          actionType: "book.upsert",
          payloadJson: "{}",
          status: "confirmed",
          createdAt: now,
        },
      ])
      .run();

    // GET list per user-1: c2 più recente prima di c1; c1 ha pendingCount=1
    const listRes = await h.app.request("/api/apps/books/chats");
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{
      id: string;
      pendingCount: number;
      lastContextTokens: number | null;
    }>;
    expect(list.map((x) => x.id)).toEqual([c2.id, c1.id]);
    expect(list[1]!.pendingCount).toBe(1);
    expect(list[1]!.lastContextTokens).toBeNull();

    // Isolamento multi-utente: user-2 non vede le chat di user-1
    const listUser2 = (await (
      await h.app.request("/api/apps/books/chats", {
        headers: { "x-test-user": "user-2" },
      })
    ).json()) as unknown[];
    expect(listUser2).toEqual([]);

    // PATCH rinomina e archivia c1; user-2 riceve 404
    const patchForbidden = await h.app.request(`/api/chats/${c1.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-2",
      },
      body: JSON.stringify({ title: "Hacked" }),
    });
    expect(patchForbidden.status).toBe(404);

    const patchOk = await h.app.request(`/api/chats/${c1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Letture 2026", archived: true }),
    });
    expect(patchOk.status).toBe(200);
    const patched = (await patchOk.json()) as {
      ok: boolean;
      title: string;
      archived: boolean;
    };
    expect(patched.ok).toBe(true);
    expect(patched.title).toBe("Letture 2026");
    expect(patched.archived).toBe(true);

    // DELETE c1 rimuove DB + pendingActions (cascade) + JSONL
    const delRes = await h.app.request(`/api/chats/${c1.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(dummyJsonl)).toBe(false);
    expect(fs.existsSync(c1Dir)).toBe(false);
    const remainingActions = h.db.select().from(pendingActions).all();
    expect(remainingActions).toHaveLength(0);
  });

  test("paginazione GET /messages con due messaggi aventi lo stesso createdAt non perde né duplica nessun messaggio", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);

    const chatRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const chat = (await chatRes.json()) as { id: string };

    const t1 = new Date(1_700_000_001_000);
    const tSame = new Date(1_700_000_002_000);
    const t3 = new Date(1_700_000_003_000);

    // 4 messaggi, due dei quali con identico timestamp tSame
    h.db
      .insert(chatMessages)
      .values([
        {
          id: "m-1",
          chatId: chat.id,
          turnId: "turn-a",
          role: "user",
          content: "primo",
          seq: 1,
          createdAt: t1,
        },
        {
          id: "m-2-a",
          chatId: chat.id,
          turnId: "turn-b",
          role: "user",
          content: "secondo-a",
          seq: 2,
          createdAt: tSame,
        },
        {
          id: "m-2-b",
          chatId: chat.id,
          turnId: "turn-b",
          role: "assistant",
          content: "secondo-b",
          seq: 3,
          createdAt: tSame,
        },
        {
          id: "m-3",
          chatId: chat.id,
          turnId: "turn-c",
          role: "user",
          content: "terzo",
          seq: 4,
          createdAt: t3,
        },
      ])
      .run();

    const collectedIds: string[] = [];
    let cursor: string | null = null;

    // Pagina 1..4 con limit=1
    for (let page = 0; page < 4; page += 1) {
      const qs = cursor
        ? `?limit=1&before=${encodeURIComponent(cursor)}`
        : "?limit=1";
      const res = await h.app.request(`/api/chats/${chat.id}/messages${qs}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        messages: Array<{ id: string; createdAt: string }>;
        hasMore: boolean;
        nextCursor: string | null;
      };
      expect(body.messages).toHaveLength(1);
      collectedIds.unshift(body.messages[0]!.id);
      if (page < 3) {
        expect(body.hasMore).toBe(true);
        expect(body.nextCursor).toBeString();
        cursor = body.nextCursor;
      } else {
        expect(body.hasMore).toBe(false);
        expect(body.nextCursor).toBeNull();
      }
    }

    // Nessuno perso, nessun duplicato, ordine esatto (createdAt, id)
    expect(collectedIds).toEqual(["m-1", "m-2-a", "m-2-b", "m-3"]);
  });

  test("GET /messages espone `seq` e restituisce un cursore numerico stabile", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);

    const chatRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const chat = (await chatRes.json()) as { id: string };

    // Tre turni reali via SSE: il `seq` lo assegna il server, non il test.
    for (const prompt of ["primo", "secondo", "terzo"]) {
      const res = await h.app.request(`/api/chats/${chat.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: prompt }),
      });
      expect(res.status).toBe(200);
      await res.text();
    }

    const readPage = async (qs: string) => {
      const res = await h.app.request(`/api/chats/${chat.id}/messages${qs}`);
      expect(res.status).toBe(200);
      return (await res.json()) as {
        messages: Array<{ id: string; role: string; content: string; seq: number | null }>;
        hasMore: boolean;
        nextCursor: string | null;
      };
    };

    const first = await readPage("?limit=2");
    expect(first.messages.map((m) => m.seq)).toEqual([5, 6]);
    expect(first.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBe("5");

    const second = await readPage(`?limit=2&before=${first.nextCursor}`);
    expect(second.messages.map((m) => m.seq)).toEqual([3, 4]);
    expect(second.nextCursor).toBe("3");

    const third = await readPage(`?limit=2&before=${second.nextCursor}`);
    expect(third.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();

    // Cursore legacy (PWA non ancora aggiornata): continua a funzionare.
    const legacyPage = await readPage(
      `?limit=2&before=${encodeURIComponent(`${new Date(2_000_000_000_000).toISOString()}|zzz`)}`,
    );
    expect(legacyPage.messages.map((m) => m.seq)).toEqual([5, 6]);

    // Cursore non valido: 400, non una pagina vuota silenziosa.
    const bad = await h.app.request(
      `/api/chats/${chat.id}/messages?before=non-una-data`,
    );
    expect(bad.status).toBe(400);
  });

  test("POST /messages emette sequenza SSE turn_start -> tool_start -> tool_end -> text_delta* -> turn_end ignorando turn_end/message_end intermedi di Pi", async () => {
    const fakePiInternalTurnEnd = {
      type: "turn_end",
      turnIndex: 0,
      message: {
        role: "assistant",
        content: [],
        api: "openai-completions",
        provider: "fake",
        model: "fake",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "toolUse",
        timestamp: Date.now(),
      },
      toolResults: [],
      messageEntryId: "me-1",
      toolResultEntryIds: [],
    } as unknown as AgentSessionEvent;

    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          contextUsage: {
            tokens: 421,
            contextWindow: 1_000_000,
            percent: 0.0421,
          },
          turns: [
            {
              events: [
                fakeToolExecutionStartEvent("tc-1", "search_books", {
                  query: "Solaris",
                }),
                fakeToolExecutionEndEvent("tc-1", "search_books", { ok: true }, false),
                // Pi emette message_end e turn_end dopo il tool call: NON devono troncare lo stream SSE
                fakeMessageEndEvent("", "toolUse"),
                fakePiInternalTurnEnd,
                fakeTextDeltaEvent("Ti consiglio "),
                fakeTextDeltaEvent("Solaris di Lem."),
                fakeMessageEndEvent("Ti consiglio Solaris di Lem.", "stop"),
                fakeAgentSettledEvent(false),
              ],
              // Verifica che getLastAssistantText() sia usato come fonte di verità
              finalText: "Ti consiglio Solaris di Stanisław Lem.",
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chatRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const chat = (await chatRes.json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: "Consigliami un romanzo di fantascienza filosofica molto profondo",
      }),
    });

    expect(msgRes.status).toBe(200);
    expect(msgRes.headers.get("x-accel-buffering")).toBe("no");
    expect(msgRes.headers.get("cache-control")).toBe("no-cache, no-transform");

    const rawSse = await msgRes.text();
    const events = parseSseText(rawSse);

    expect(events.map((e) => e.event)).toEqual([
      "turn_start",
      "tool_start",
      "tool_end",
      "text_delta",
      "turn_end",
    ]);

    expect(events[1]!.data).toEqual({
      toolCallId: "tc-1",
      toolName: "search_books",
      label: "Cerco metadati libri...",
    });
    expect(events[2]!.data).toEqual({
      toolCallId: "tc-1",
      toolName: "search_books",
      ok: true,
    });
    // I due delta di Pi arrivano in un solo frame: stesso testo, meno scritture.
    expect(events[3]!.data).toEqual({ delta: "Ti consiglio Solaris di Lem." });

    const turnEnd = events[4]!.data as {
      turnId: string;
      assistantMessageId: string;
      contextTokens: number | null;
      aborted: boolean;
      chatTitle?: string;
    };
    expect(turnEnd.contextTokens).toBe(421);
    expect(turnEnd.aborted).toBe(false);
    expect(turnEnd.chatTitle).toBe(
      "Consigliami un romanzo di fantascienza filoso...",
    );
    expect(turnEnd.chatTitle!.length).toBeLessThanOrEqual(48);

    // Verifica persistenza DB
    const getRes = await h.app.request(`/api/chats/${chat.id}/messages`);
    const loaded = (await getRes.json()) as {
      messages: Array<{ role: string; content: string; turnId: string }>;
      activeTurnId: string | null;
    };
    expect(loaded.activeTurnId).toBeNull();
    expect(loaded.messages).toHaveLength(2);
    expect(loaded.messages[0]!.role).toBe("user");
    expect(loaded.messages[1]!.role).toBe("assistant");
    expect(loaded.messages[1]!.content).toBe(
      "Ti consiglio Solaris di Stanisław Lem.",
    );
  });

  test("secondo messaggio con run attivo chiama steer(), emette steer_queued senza secondo turn_start, e GET /messages espone activeTurnId", async () => {
    let fakeSession!: FakeAgentSession;
    let resolvePromptWait!: () => void;
    const promptWait = new Promise<void>((r) => {
      resolvePromptWait = r;
    });

    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        fakeSession = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                emit(fakeTextDeltaEvent("Prima parte... "));
                await promptWait;
                emit(fakeTextDeltaEvent("corretta con Solaris."));
              },
            },
          ],
        });
        return fakeSession;
      },
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    // Avvia il primo turno (resta in attesa su promptWait)
    const firstPromise = h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Parlami di Lem" }),
    });

    // Attendi che la sessione sia busy
    for (let i = 0; i < 50 && !h.sessionHost.isBusy("user-1", chat.id); i += 1) {
      await Bun.sleep(5);
    }
    expect(h.sessionHost.isBusy("user-1", chat.id)).toBe(true);

    // Durante il run attivo, DELETE e PATCH rispondono 409 CHAT_BUSY
    const delBusy = await h.app.request(`/api/chats/${chat.id}`, {
      method: "DELETE",
    });
    expect(delBusy.status).toBe(409);
    const delBusyBody = (await delBusy.json()) as { code: string };
    expect(delBusyBody.code).toBe("CHAT_BUSY");

    const patchBusy = await h.app.request(`/api/chats/${chat.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Non permesso" }),
    });
    expect(patchBusy.status).toBe(409);

    // GET /messages durante il run espone activeTurnId (G-41)
    const midLoad = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as { activeTurnId: string | null };
    expect(midLoad.activeTurnId).toBeString();
    const activeTurnId = midLoad.activeTurnId!;

    // Secondo messaggio -> steer("queued")
    const steerRes1 = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "no, intendevo Solaris" }),
    });
    expect(steerRes1.status).toBe(200);
    const steerEvents1 = parseSseText(await steerRes1.text());
    expect(steerEvents1.map((e) => e.event)).toEqual(["steer_queued"]);
    expect(steerEvents1[0]!.data).toMatchObject({
      turnId: activeTurnId,
      status: "queued",
    });
    expect(
      (steerEvents1[0]!.data as { userMessageId: string | null }).userMessageId,
    ).toBeString();

    // Terzo messaggio con steer="handled": ticket 124, ora viene persistito **anche lui**
    // (prima il testo spariva dalla cronologia).
    fakeSession.setSteerDisposition("handled");
    const steerRes2 = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "/comando-estensione" }),
    });
    const steerEvents2 = parseSseText(await steerRes2.text());
    expect(steerEvents2.map((e) => e.event)).toEqual(["steer_queued"]);
    expect(steerEvents2[0]!.data).toMatchObject({
      turnId: activeTurnId,
      status: "handled",
    });
    expect(
      (steerEvents2[0]!.data as { userMessageId: string | null }).userMessageId,
    ).toBeString();

    expect(fakeSession.steerHistory).toEqual([
      { text: "no, intendevo Solaris" },
      { text: "/comando-estensione" },
    ]);

    // Sblocca il primo turno e verifica la chiusura unica
    resolvePromptWait();
    const firstRes = await firstPromise;
    const firstEvents = parseSseText(await firstRes.text());
    expect(firstEvents.filter((e) => e.event === "turn_start")).toHaveLength(1);
    expect(firstEvents.filter((e) => e.event === "turn_end")).toHaveLength(1);

    const finalHistory = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as {
      messages: Array<{ role: string; content: string; turnId: string }>;
      activeTurnId: string | null;
    };
    expect(finalHistory.activeTurnId).toBeNull();
    // 3 user (il primo, lo steer "queued" e lo steer "handled") + 1 assistant.
    expect(finalHistory.messages.map((m) => m.content)).toEqual([
      "Parlami di Lem",
      "no, intendevo Solaris",
      "/comando-estensione",
      "Prima parte... corretta con Solaris.",
    ]);
    expect(
      finalHistory.messages.every((m) => m.turnId === activeTurnId),
    ).toBe(true);
  });

  test("POST /abort su turno attivo: `aborted`/`USER_ABORT`, parziale + '⚠︎ interrotto', secondo Stop idempotente", async () => {
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Testo parziale")],
          hangUntilAbort: true,
        }),
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgPromise = h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Scrivi un saggio lungo" }),
    });

    for (let i = 0; i < 50 && !h.sessionHost.isBusy("user-1", chat.id); i += 1) {
      await Bun.sleep(5);
    }
    await Bun.sleep(10);

    const abortRes = await h.app.request(`/api/chats/${chat.id}/abort`, {
      method: "POST",
    });
    expect(abortRes.status).toBe(200);
    const abortBody = (await abortRes.json()) as {
      aborted: boolean;
      turnId: string | null;
    };
    expect(abortBody.aborted).toBe(true);
    expect(typeof abortBody.turnId).toBe("string");

    // Secondo Stop sullo stesso turno: idempotente, nessun errore, niente da fermare.
    const secondAbort = await h.app.request(`/api/chats/${chat.id}/abort`, {
      method: "POST",
    });
    expect(secondAbort.status).toBe(200);
    expect(await secondAbort.json()).toEqual({ aborted: false, turnId: null });

    const msgRes = await msgPromise;
    const events = parseSseText(await msgRes.text());
    // Lo Stop non è un timeout: nessun `error { code: TURN_TIMEOUT }`.
    expect(events.some((e) => e.event === "error")).toBe(false);
    const turnEnd = events.find((e) => e.event === "turn_end");
    expect(turnEnd).toBeDefined();
    expect((turnEnd!.data as { aborted: boolean }).aborted).toBe(true);

    const history = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(history.messages).toHaveLength(2);
    expect(history.messages[1]!.content).toBe("Testo parziale\n\n⚠︎ interrotto");

    const turns = await h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat.id));
    expect(turns).toHaveLength(1);
    expect(turns[0]!.status).toBe("aborted");
    expect(turns[0]!.errorCode).toBe("USER_ABORT");
  });

  test("POST /abort su chat idle: 200 { aborted: false, turnId: null }, ripetibile e senza errori", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);

    const res = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const chat = (await res.json()) as { id: string };

    for (let i = 0; i < 2; i += 1) {
      const idleAbort = await h.app.request(`/api/chats/${chat.id}/abort`, {
        method: "POST",
      });
      expect(idleAbort.status).toBe(200);
      expect(await idleAbort.json()).toEqual({ aborted: false, turnId: null });
    }
  });

  test("politica 'abort': la disconnessione ferma il turno come uno Stop (aborted/USER_ABORT + marcatore)", async () => {
    let fakeSession!: FakeAgentSession;

    const h = createTestHarness({
      disconnectPolicy: "abort",
      sessionFactory: async ({ allowedToolNames }) => {
        fakeSession = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Metà del discorso")],
          hangUntilAbort: true,
        });
        return fakeSession;
      },
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Parla a lungo" }),
    });

    // Si disconnette a metà stream, senza leggere tutto.
    const reader = msgRes.body!.getReader();
    await reader.read();
    await reader.cancel();

    // La politica `abort` chiama `session.abort()`: la sessione si sblocca e il turno
    // chiude come uno Stop esplicito.
    for (let i = 0; i < 200 && fakeSession.abortCount === 0; i += 1) {
      await Bun.sleep(5);
    }
    expect(fakeSession.abortCount).toBe(1);
    for (let i = 0; i < 200 && h.sessionHost.isBusy("user-1", chat.id); i += 1) {
      await Bun.sleep(5);
    }
    expect(h.sessionHost.isBusy("user-1", chat.id)).toBe(false);

    const history = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as { messages: Array<{ role: string; content: string }> };
    expect(history.messages[1]!.content).toBe(
      "Metà del discorso\n\n⚠︎ interrotto",
    );

    const turns = await h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat.id));
    expect(turns[0]!.status).toBe("aborted");
    expect(turns[0]!.errorCode).toBe("USER_ABORT");
  });

  test("nessuna unhandled rejection se la socket si chiude a metà stream (detach)", async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);

    try {
      let releaseSecondDelta!: () => void;
      const secondDeltaGate = new Promise<void>((r) => {
        releaseSecondDelta = r;
      });
      const h = createTestHarness({
        sessionFactory: async ({ allowedToolNames }) =>
          new FakeAgentSession({
            activeToolNames: allowedToolNames,
            turns: [
              {
                onPrompt: async ({ emit }) => {
                  emit(fakeTextDeltaEvent("Parte 1 "));
                  await secondDeltaGate;
                  // Tre frame dopo la disconnessione: il writer è chiuso, nessuno
                  // di questi `writeSSE` deve diventare una rejection non gestita.
                  emit(fakeTextDeltaEvent("Parte 2 "));
                  emit(fakeTextDeltaEvent("Parte 3"));
                },
              },
            ],
          }),
      });
      cleanups.push(h.cleanup);

      const chat = (await (
        await h.app.request("/api/apps/books/chats", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentId: "librarian" }),
        })
      ).json()) as { id: string };

      const res = await h.app.request(`/api/chats/${chat.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "Dimmi tutto" }),
      });

      const reader = res.body!.getReader();
      await reader.read();
      await reader.cancel();

      releaseSecondDelta();
      for (let i = 0; i < 200 && h.sessionHost.isBusy("user-1", chat.id); i += 1) {
        await Bun.sleep(5);
      }
      expect(h.sessionHost.isBusy("user-1", chat.id)).toBe(false);
      // Un giro di event loop per lasciare emergere eventuali rejection del pump.
      await Bun.sleep(20);
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });

  test("timeout di turno salva il parziale con '⚠︎ interrotto' e rilascia il mutex", async () => {
    const h = createTestHarness({
      turnTimeoutMs: 30,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Quasi finito")],
          hangUntilAbort: true,
        }),
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Timeout test" }),
    });

    const events = parseSseText(await msgRes.text());
    // Timeout: `error { code: TURN_TIMEOUT }` **prima** di `turn_end { aborted: true }`,
    // così il client mostra il messaggio stabile e chiude comunque la bolla.
    const errorIdx = events.findIndex((e) => e.event === "error");
    const turnEndIdx = events.findIndex((e) => e.event === "turn_end");
    expect(errorIdx).toBeGreaterThanOrEqual(0);
    expect(errorIdx).toBeLessThan(turnEndIdx);
    expect(events[errorIdx]!.data).toEqual({
      code: "TURN_TIMEOUT",
      message: TURN_TIMEOUT_MESSAGE,
    });
    const turnEnd = events[turnEndIdx]!;
    expect((turnEnd.data as { aborted: boolean }).aborted).toBe(true);
    expect(h.sessionHost.isBusy("user-1", chat.id)).toBe(false);

    const timeoutTurns = await h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat.id));
    expect(timeoutTurns[0]!.status).toBe("aborted");
    expect(timeoutTurns[0]!.errorCode).toBe("TURN_TIMEOUT");

    const history = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(history.messages[1]!.content).toBe("Quasi finito\n\n⚠︎ interrotto");
  });

  test("disconnessione del client a metà stream NON chiama session.abort() e salva comunque la risposta", async () => {
    let fakeSession!: FakeAgentSession;
    let releaseSecondDelta!: () => void;
    const secondDeltaGate = new Promise<void>((r) => {
      releaseSecondDelta = r;
    });

    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        fakeSession = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                emit(fakeTextDeltaEvent("Parte 1 "));
                await secondDeltaGate;
                emit(fakeTextDeltaEvent("Parte 2"));
              },
            },
          ],
        });
        return fakeSession;
      },
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const res = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Dimmi tutto" }),
    });

    const reader = res.body!.getReader();
    // Leggi il primo chunk (turn_start / Parte 1) poi simula disconnessione client
    await reader.read();
    await reader.cancel();

    // Sblocca la generazione lato server
    releaseSecondDelta();

    // Attendi il completamento del turno in background
    for (let i = 0; i < 50 && h.sessionHost.isBusy("user-1", chat.id); i += 1) {
      await Bun.sleep(10);
    }
    expect(h.sessionHost.isBusy("user-1", chat.id)).toBe(false);
    expect(fakeSession.abortCount).toBe(0);

    const history = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(history.messages).toHaveLength(2);
    expect(history.messages[1]!.content).toBe("Parte 1 Parte 2");
  });

  test("lastContextTokens nullable: se getContextUsage().tokens è null, omette il campo e non scrive 0", async () => {
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          contextUsage: {
            tokens: null,
            contextWindow: 1_000_000,
            percent: null,
          },
          events: [fakeTextDeltaEvent("Ciao!"), fakeAgentSettledEvent(false)],
        }),
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Ciao" }),
    });
    const events = parseSseText(await msgRes.text());
    const turnEnd = events.find((e) => e.event === "turn_end")!;
    expect((turnEnd.data as { contextTokens: number | null }).contextTokens).toBeNull();

    const chats = (await (
      await h.app.request("/api/apps/books/chats")
    ).json()) as Array<{ id: string; lastContextTokens: number | null }>;
    expect(chats[0]!.lastContextTokens).toBeNull();
  });

  test("cap lunghezza messaggio > 8000 caratteri risponde 413", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const res = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "a".repeat(8001) }),
    });
    expect(res.status).toBe(413);
  });

  test("heartbeat SSE ': ping' emesso durante turni lenti e hitl_proposed instradato su turnRef", async () => {
    const emittedAction: PendingAction = {
      id: "act-1",
      appId: "books",
      chatId: "placeholder",
      turnId: "placeholder",
      actionType: "book.upsert",
      status: "pending",
      payload: { title: "Solaris" },
      createdAt: new Date().toISOString(),
    };

    const h = createTestHarness({
      heartbeatIntervalMs: 15,
      sessionFactory: async ({ allowedToolNames, toolCtx }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async ({ emit }) => {
                await Bun.sleep(40);
                emit(fakeToolExecutionStartEvent("tc-h1", "propose_book_actions"));
                toolCtx.emitHitlProposed({
                  ...emittedAction,
                  chatId: toolCtx.chatId,
                  turnId: toolCtx.turnId,
                });
                emit(fakeToolExecutionEndEvent("tc-h1", "propose_book_actions"));
                emit(fakeTextDeltaEvent("Fatto."));
              },
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Aggiungi Solaris" }),
    });
    const raw = await msgRes.text();
    expect(raw).toContain(": ping\n\n");

    const events = parseSseText(raw);
    expect(events.map((e) => e.event)).toEqual([
      "turn_start",
      "tool_start",
      "hitl_proposed",
      "tool_end",
      "text_delta",
      "turn_end",
    ]);
    const hitlEv = events[2]!.data as { action: PendingAction };
    expect(hitlEv.action.turnId).toBe(
      (events[0]!.data as { turnId: string }).turnId,
    );
  });

  test("la proposta HITL dell'agente notifica i membri dell'istanza (ticket 191)", async () => {
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames, toolCtx }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async () => {
                toolCtx.emitHitlProposed({
                  id: "act-191",
                  appId: "books",
                  chatId: toolCtx.chatId,
                  turnId: toolCtx.turnId,
                  actionType: "book.upsert",
                  status: "pending",
                  payload: { title: "Solaris" },
                  createdAt: new Date().toISOString(),
                });
              },
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const now = Date.now();
    h.sqlite.exec(
      `INSERT INTO instances (id, app_id, name, created_at) VALUES ('inst-191', 'books', 'Club', ${now});` +
        `INSERT INTO instance_members (instance_id, user_id, role) VALUES` +
        ` ('inst-191', 'user-1', 'owner'), ('inst-191', 'user-2', 'member');`,
    );

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };
    h.sqlite.exec(
      `UPDATE chat_sessions SET instance_id = 'inst-191' WHERE id = '${chat.id}';`,
    );

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Aggiungi Solaris" }),
    });
    expect(msgRes.status).toBe(200);
    await msgRes.text();

    const rows = h.sqlite
      .query(
        "SELECT recipient_id, instance_id, type, title, link_kind, link_chat_id, actor_id FROM notifications",
      )
      .all() as Array<{
      recipient_id: string;
      instance_id: string;
      type: string;
      title: string;
      link_kind: string;
      link_chat_id: string;
      actor_id: string | null;
    }>;
    expect(rows.map((row) => row.recipient_id).sort()).toEqual([
      "user-1",
      "user-2",
    ]);
    for (const row of rows) {
      expect(row.instance_id).toBe("inst-191");
      expect(row.type).toBe("hitl");
      expect(row.title).toBe("Il Libraio propone: Solaris");
      expect(row.link_kind).toBe("chat");
      expect(row.link_chat_id).toBe(chat.id);
      expect(row.actor_id).toBeNull();
    }
  });

  test("due POST /messages simultanei in fase di acquire(): il secondo va in coda con la sua posizione", async () => {
    let releaseFactory!: () => void;
    const factoryGate = new Promise<void>((r) => {
      releaseFactory = r;
    });

    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        await factoryGate;
        return new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Ok"), fakeAgentSettledEvent(false)],
        });
      },
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const p1 = h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Primo" }),
    });
    await Bun.sleep(5);
    const p2 = h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Secondo simultaneo" }),
    });

    // Ticket 152: la chat è occupata a metà acquire (turno durevole aperto, sessione non
    // ancora registrata) e il secondo messaggio non prende più 409 — prende la coda.
    const res2 = await p2;
    expect(res2.status).toBe(202);
    const receipt = (await res2.json()) as {
      messageId: string;
      delivery: { status: string; position: number | null };
    };
    expect(receipt.delivery.status).toBe("queued");
    expect(receipt.delivery.position).toBe(1);
    expect(receipt.messageId).toBeString();

    releaseFactory();
    const res1 = await p1;
    expect(res1.status).toBe(200);
    const firstEvents = parseSseText(await res1.text());
    // Il client che sta guardando il turno riceve la coda sullo stesso stream: la
    // fotografia (`queue_changed`) e il passaggio di consegna (`delivery_updated`) con il
    // turno appena nato. Nessuna seconda connessione, nessun polling.
    const queueEvent = firstEvents.find((ev) => ev.event === "queue_changed");
    expect(queueEvent).toBeDefined();
    const snapshot = queueEvent!.data as {
      waiting: number;
      items: Array<{ position: number | null; status: string; turnId: string | null }>;
    };
    expect(snapshot.items.length).toBeGreaterThanOrEqual(1);

    const deliveryEvent = firstEvents.find(
      (ev) => ev.event === "delivery_updated",
    );
    expect(deliveryEvent).toBeDefined();
    expect(deliveryEvent!.data).toMatchObject({
      status: "running",
      text: "Secondo simultaneo",
    });
  });

  test("emette eventi SSE thinking_* e persiste parti ordinate pensiero -> tool -> testo (e testo->tool->testo) leggendo anche il formato vecchio", async () => {
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              events: [
                fakeThinkingStartEvent(),
                fakeThinkingDeltaEvent("Valuto Solaris."),
                fakeThinkingEndEvent("Valuto Solaris."),
                fakeTextDeltaEvent("Cerco subito."),
                fakeToolExecutionStartEvent("tc-1", "search_books", {
                  query: "Solaris",
                }),
                fakeToolExecutionEndEvent("tc-1", "search_books", { ok: true }, false),
                fakeTextDeltaEvent("Ecco Solaris di Lem."),
                fakeAgentSettledEvent(false),
              ],
            },
          ],
        }),
    });
    cleanups.push(h.cleanup);

    const chat = (await (
      await h.app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    const msgRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Parlami di Solaris" }),
    });
    expect(msgRes.status).toBe(200);

    const events = parseSseText(await msgRes.text());
    expect(events.map((e) => e.event)).toEqual([
      "turn_start",
      "thinking_start",
      "thinking_delta",
      "thinking_end",
      "text_delta",
      "tool_start",
      "tool_end",
      "text_delta",
      "turn_end",
    ]);

    // Inserisci anche un messaggio con il formato legacy (array piatto) in DB
    h.db
      .insert(chatMessages)
      .values({
        id: "legacy-msg",
        chatId: chat.id,
        turnId: "legacy-turn",
        role: "assistant",
        content: "Risposta storica",
        seq: 3,
        toolSummaryJson: JSON.stringify([
          { toolName: "search_books", ok: true },
        ]),
        createdAt: new Date(Date.now() - 10_000),
      })
      .run();

    const loaded = (await (
      await h.app.request(`/api/chats/${chat.id}/messages`)
    ).json()) as {
      messages: Array<{
        id: string;
        role: string;
        content: string;
        toolSummary?: Array<{ toolName: string; ok: boolean }>;
        parts?: StreamPart[];
      }>;
    };

    const legacyMsg = loaded.messages.find((m) => m.id === "legacy-msg")!;
    expect(legacyMsg.toolSummary).toEqual([
      { toolName: "search_books", ok: true },
    ]);
    expect(legacyMsg.parts).toBeUndefined();

    const newAssistantMsg = loaded.messages.find(
      (m) => m.role === "assistant" && m.id !== "legacy-msg",
    )!;
    expect(newAssistantMsg.toolSummary).toEqual([
      { toolName: "search_books", ok: true },
    ]);
    expect(newAssistantMsg.parts).toEqual([
      { kind: "thinking", text: "Valuto Solaris.", done: true },
      { kind: "text", text: "Cerco subito.", done: true },
      {
        kind: "tool",
        id: "tc-1",
        name: "search_books",
        label: "Cerco metadati libri...",
        status: "done",
      },
      { kind: "text", text: "Ecco Solaris di Lem.", done: true },
    ]);

    // Verifica diretta parser legacy vs { parts }
    expect(
      parseToolSummaryJson('[{"toolName":"get_library","ok":false}]'),
    ).toEqual({
      toolSummary: [{ toolName: "get_library", ok: false }],
      parts: null,
    });
    expect(parseToolSummaryJson("{bad-json")).toEqual({
      toolSummary: null,
      parts: null,
    });
  });
});

describe("core/chat routes: /compact (ticket 147)", () => {
  async function createChat(h: ReturnType<typeof createTestHarness>): Promise<string> {
    const res = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    const chat = (await res.json()) as { id: string };
    return chat.id;
  }

  test("`/compact` senza istruzioni: emette compaction_start/end, non crea messaggi e rilascia la chat", async () => {
    let fake!: FakeAgentSession;
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        fake = new FakeAgentSession({ activeToolNames: allowedToolNames });
        return fake;
      },
    });
    cleanups.push(h.cleanup);
    const chatId = await createChat(h);

    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "/compact" }),
    });
    expect(res.status).toBe(200);

    const events = parseSseText(await res.text());
    expect(events.map((e) => e.event)).toEqual([
      "compaction_start",
      "compaction_end",
    ]);
    expect(events[0]!.data).toEqual({ reason: "manual" });
    expect(events[1]!.data).toEqual({
      reason: "manual",
      tokensBefore: 120_000,
      tokensAfter: 8_000,
      aborted: false,
      willRetry: false,
    });

    // Nessuna istruzione, nessuna bolla in cronologia, nessun turn_end.
    expect(fake.compactHistory).toEqual([{ instructions: undefined }]);
    const history = (await (
      await h.app.request(`/api/chats/${chatId}/messages`)
    ).json()) as { messages: unknown[] };
    expect(history.messages).toHaveLength(0);
    expect(h.sessionHost.isBusy("user-1", chatId)).toBe(false);
  });

  test("`/compact istruzioni` passa il testo a session.compact() e la compaction resta nel JSONL", async () => {
    let fake!: FakeAgentSession;
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        fake = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          onCompact: ({ instructions, emit }) => {
            emit(
              fakeCompactionEndEvent({
                reason: "manual",
                tokensBefore: 42_000,
                tokensAfter: 3_100,
              }),
            );
            // `compact()` emette da sé start/end: qui ne emettiamo uno in più solo per
            // verificare che il testo delle istruzioni arrivi intatto.
            expect(instructions).toBe("riassumi solo le decisioni prese");
            return { tokensBefore: 42_000, tokensAfter: 3_100 };
          },
        });
        return fake;
      },
    });
    cleanups.push(h.cleanup);
    const chatId = await createChat(h);

    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "  /compact riassumi solo le decisioni prese  " }),
    });
    expect(res.status).toBe(200);

    const events = parseSseText(await res.text()).filter(
      (e) => e.event === "compaction_end",
    );
    // Un solo `compaction_end` finale con i token veri (quello del fake ha i suoi).
    expect(events).toHaveLength(2);
    expect((events[1]!.data as { tokensAfter: number }).tokensAfter).toBe(3_100);
    expect(fake.compactHistory).toEqual([
      { instructions: "riassumi solo le decisioni prese" },
    ]);
  });

  test("`/compact` su chat occupata risponde 409 CHAT_BUSY senza toccare la sessione", async () => {
    let fake!: FakeAgentSession;
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) => {
        fake = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("sto lavorando")],
          hangUntilAbort: true,
        });
        return fake;
      },
    });
    cleanups.push(h.cleanup);
    const chatId = await createChat(h);

    const turnPromise = h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Scrivi molto" }),
    });
    for (let i = 0; i < 100 && !h.sessionHost.isBusy("user-1", chatId); i += 1) {
      await Bun.sleep(5);
    }
    expect(h.sessionHost.isBusy("user-1", chatId)).toBe(true);

    const compactRes = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "/compact" }),
    });
    expect(compactRes.status).toBe(409);
    expect(((await compactRes.json()) as { code: string }).code).toBe("CHAT_BUSY");
    expect(fake.compactHistory).toEqual([]);

    await h.app.request(`/api/chats/${chatId}/abort`, { method: "POST" });
    await turnPromise;
  });

  test("compaction fallita: evento error COMPACTION_FAILED, chat ancora usabile", async () => {
    let compactCalls = 0;
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          onCompact: () => {
            compactCalls += 1;
            return { error: "summarization failed: generation hit the token cap" };
          },
        }),
    });
    cleanups.push(h.cleanup);
    const chatId = await createChat(h);

    const res = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "/compact" }),
    });
    expect(res.status).toBe(200);

    const events = parseSseText(await res.text());
    expect(events.map((e) => e.event)).toEqual([
      "compaction_start",
      "compaction_end",
      "error",
    ]);
    expect(events[2]!.data).toEqual({
      code: "COMPACTION_FAILED",
      message: "summarization failed: generation hit the token cap",
    });
    expect((events[1]!.data as { aborted: boolean }).aborted).toBe(false);
    expect(compactCalls).toBe(1);
    expect(h.sessionHost.isBusy("user-1", chatId)).toBe(false);

    // Il turno dopo funziona: la sessione è stata rilasciata davvero.
    const next = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Ciao" }),
    });
    expect(next.status).toBe(200);
    expect(parseSseText(await next.text()).some((e) => e.event === "turn_end")).toBe(
      true,
    );
  });

  test("`/compact` non è un comando se è dentro un testo, e con allegati è VALIDATION", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);
    const chatId = await createChat(h);

    // "guarda /compact" è un messaggio normale: nessuna compaction.
    const normal = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "guarda /compact" }),
    });
    const normalEvents = parseSseText(await normal.text()).map((e) => e.event);
    expect(normalEvents).toContain("turn_start");
    expect(normalEvents).not.toContain("compaction_start");

    const withAttachment = await h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "/compact", attachmentIds: ["a1"] }),
    });
    expect(withAttachment.status).toBe(400);
    expect(((await withAttachment.json()) as { code: string }).code).toBe(
      "VALIDATION",
    );
  });
});

// ---------------------------------------------------------------------------
// Ticket 124 — steer idempotente: il secondo messaggio è **sempre** persistito.
// ---------------------------------------------------------------------------

interface SteerJson {
  accepted: boolean;
  deduplicated: boolean;
  turnId: string;
  userMessageId: string;
  seq: number;
  disposition: "queued" | "handled";
}

type Harness = ReturnType<typeof createTestHarness>;

interface LoadedHistory {
  messages: Array<{
    id: string;
    role: string;
    content: string;
    turnId: string;
    seq: number | null;
    clientMessageId?: string | null;
  }>;
  activeTurnId: string | null;
}

async function createChatViaApi(h: Harness): Promise<string> {
  const res = await h.app.request("/api/apps/books/chats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agentId: "librarian" }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function postSteer(
  h: Harness,
  chatId: string,
  body: unknown,
  userId?: string,
): Promise<{ status: number; body: SteerJson & { code?: string } }> {
  const res = await h.app.request(`/api/chats/${chatId}/steer`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(userId ? { "x-test-user": userId } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as SteerJson & { code?: string },
  };
}

async function loadHistory(h: Harness, chatId: string): Promise<LoadedHistory> {
  const res = await h.app.request(`/api/chats/${chatId}/messages`);
  expect(res.status).toBe(200);
  return (await res.json()) as LoadedHistory;
}

function chatMessageRows(h: Harness, chatId: string) {
  // Solo le righe numerate: la bolla dell'assistente di un turno in corso ha `seq` nullo e
  // non fa ancora parte della cronologia paginata.
  return h.db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.chatId, chatId))
    .all()
    .filter((row) => row.seq !== null);
}

/** Harness con un turno che resta aperto finché il test non chiama `release()`. */
function createGatedHarness() {
  let fakeSession!: FakeAgentSession;
  let releaseTurn!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });

  const h = createTestHarness({
    sessionFactory: async ({ allowedToolNames }) => {
      fakeSession = new FakeAgentSession({
        activeToolNames: allowedToolNames,
        turns: [
          {
            onPrompt: async ({ emit }) => {
              emit(fakeTextDeltaEvent("Prima parte. "));
              await gate;
              emit(fakeTextDeltaEvent("Fine."));
            },
          },
        ],
      });
      return fakeSession;
    },
  });
  cleanups.push(h.cleanup);

  return {
    h,
    get fakeSession() {
      return fakeSession;
    },
    release: () => releaseTurn(),
  };
}

async function startFirstTurn(
  h: Harness,
  chatId: string,
  content = "Parlami di Lem",
): Promise<Response> {
  const promise = h.app.request(`/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  for (let i = 0; i < 100 && !h.sessionHost.isBusy("user-1", chatId); i += 1) {
    await Bun.sleep(5);
  }
  expect(h.sessionHost.isBusy("user-1", chatId)).toBe(true);
  return promise;
}

describe("core/chat routes: POST /steer idempotente (ticket 124)", () => {
  test("disposizione 'handled' → messaggio in cronologia, ordine [user, steer, assistant], stesso turn_id e steer_count a 1", async () => {
    const g = createGatedHarness();
    const chatId = await createChatViaApi(g.h);
    const firstTurn = await startFirstTurn(g.h, chatId);

    // Il fake risponde "handled": prima del ticket 124 il testo spariva dalla cronologia.
    g.fakeSession.setSteerDisposition("handled");

    const steer = await postSteer(g.h, chatId, {
      content: "/skill:riassunto",
      clientMessageId: "cmid-handled",
    });
    expect(steer.status).toBe(200);
    expect(steer.body).toMatchObject({
      accepted: true,
      deduplicated: false,
      disposition: "handled",
      seq: 2,
    });
    expect(steer.body.turnId).toBeString();
    expect(steer.body.userMessageId).toBeString();
    expect(g.fakeSession.steerHistory).toEqual([{ text: "/skill:riassunto" }]);

    // Visibile in cronologia **mentre** il turno gira.
    const mid = await loadHistory(g.h, chatId);
    expect(mid.messages.map((m) => m.content)).toEqual([
      "Parlami di Lem",
      "/skill:riassunto",
    ]);

    g.release();
    const firstEvents = parseSseText(await (await firstTurn).text());
    expect(firstEvents.filter((e) => e.event === "turn_start")).toHaveLength(1);
    const turnEnd = firstEvents.find((e) => e.event === "turn_end")!;
    // La risposta prende l'ultimo seq: dopo lo steer, non prima.
    expect((turnEnd.data as { seq: number }).seq).toBe(3);

    const history = await loadHistory(g.h, chatId);
    expect(history.activeTurnId).toBeNull();
    expect(history.messages.map((m) => m.content)).toEqual([
      "Parlami di Lem",
      "/skill:riassunto",
      "Prima parte. Fine.",
    ]);
    expect(history.messages.map((m) => m.seq)).toEqual([1, 2, 3]);
    expect(history.messages.map((m) => m.role)).toEqual([
      "user",
      "user",
      "assistant",
    ]);
    // Stesso turno per tutti e tre i messaggi (steer incluso).
    expect(new Set(history.messages.map((m) => m.turnId))).toEqual(
      new Set([steer.body.turnId]),
    );
    expect(history.messages[1]!.clientMessageId).toBe("cmid-handled");

    const turn = g.h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.id, steer.body.turnId))
      .get();
    expect(turn?.steerCount).toBe(1);
  });

  test("doppio tap e retry (anche a turno finito): una riga sola, una sola chiamata a steer, stessa risposta", async () => {
    const g = createGatedHarness();
    const chatId = await createChatViaApi(g.h);
    const firstTurn = await startFirstTurn(g.h, chatId);

    const first = await postSteer(g.h, chatId, {
      content: "Aggiungi anche Dune",
      clientMessageId: "cmid-a",
    });
    expect(first.status).toBe(200);
    expect(first.body.deduplicated).toBe(false);
    expect(first.body.disposition).toBe("queued");

    // Doppio tap: stessa richiesta, stesso id.
    const second = await postSteer(g.h, chatId, {
      content: "Aggiungi anche Dune",
      clientMessageId: "cmid-a",
    });
    expect(second.status).toBe(200);
    expect(second.body.deduplicated).toBe(true);
    expect(second.body.userMessageId).toBe(first.body.userMessageId);
    expect(second.body.seq).toBe(first.body.seq);
    expect(second.body.turnId).toBe(first.body.turnId);
    expect(second.body.disposition).toBe("queued");
    expect(g.fakeSession.steerHistory).toEqual([
      { text: "Aggiungi anche Dune" },
    ]);
    expect(chatMessageRows(g.h, chatId)).toHaveLength(2);

    // Il turno finisce; un retry che arriva dopo (timeout di rete del client) non deve
    // né duplicare né rispondere 409: la riga esiste, si risponde con quella.
    g.release();
    await (await firstTurn).text();

    const retryAfterEnd = await postSteer(g.h, chatId, {
      content: "Aggiungi anche Dune",
      clientMessageId: "cmid-a",
    });
    expect(retryAfterEnd.status).toBe(200);
    expect(retryAfterEnd.body.deduplicated).toBe(true);
    expect(retryAfterEnd.body.userMessageId).toBe(first.body.userMessageId);
    expect(g.fakeSession.steerHistory).toHaveLength(1);
    expect(chatMessageRows(g.h, chatId)).toHaveLength(3); // user + steer + assistant
    const turn = g.h.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.id, first.body.turnId))
      .get();
    expect(turn?.steerCount).toBe(1);
  });

  test("contenuto diverso ma stesso clientMessageId: la riga vince, la seconda non arriva a Pi", async () => {
    const g = createGatedHarness();
    const chatId = await createChatViaApi(g.h);
    const firstTurn = await startFirstTurn(g.h, chatId);

    const first = await postSteer(g.h, chatId, {
      content: "prima versione",
      clientMessageId: "cmid-race",
    });
    const second = await postSteer(g.h, chatId, {
      content: "seconda versione",
      clientMessageId: "cmid-race",
    });
    expect(second.body.deduplicated).toBe(true);
    expect(second.body.userMessageId).toBe(first.body.userMessageId);
    expect(g.fakeSession.steerHistory).toEqual([{ text: "prima versione" }]);
    const rows = chatMessageRows(g.h, chatId);
    expect(rows.map((r) => r.content)).toEqual([
      "Parlami di Lem",
      "prima versione",
    ]);

    g.release();
    await (await firstTurn).text();
  });

  test("POST /messages resta retrocompatibile: steer con clientMessageId deduplica sullo stesso id", async () => {
    const g = createGatedHarness();
    const chatId = await createChatViaApi(g.h);
    const firstTurn = await startFirstTurn(g.h, chatId);

    const steerPayload = {
      content: "no, intendevo Solaris",
      clientMessageId: "cmid-legacy",
    };
    const res1 = await g.h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(steerPayload),
    });
    expect(res1.status).toBe(200);
    const events1 = parseSseText(await res1.text());
    expect(events1.map((e) => e.event)).toEqual(["steer_queued"]);
    const data1 = events1[0]!.data as {
      turnId: string;
      userMessageId: string;
      status: string;
      seq: number;
      clientMessageId?: string;
    };
    expect(data1.status).toBe("queued");
    expect(data1.clientMessageId).toBe("cmid-legacy");
    expect(data1.seq).toBe(2);

    // Stessa richiesta via endpoint dedicato: deduplicata, una sola riga.
    const viaDedicated = await postSteer(g.h, chatId, steerPayload);
    expect(viaDedicated.body.deduplicated).toBe(true);
    expect(viaDedicated.body.userMessageId).toBe(data1.userMessageId);
    expect(g.fakeSession.steerHistory).toHaveLength(1);

    // E il retry via /messages, a turno finito, non apre un secondo turno.
    g.release();
    await (await firstTurn).text();
    const retry = await g.h.app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(steerPayload),
    });
    expect(retry.status).toBe(200);
    const retryEvents = parseSseText(await retry.text());
    expect(retryEvents.map((e) => e.event)).toEqual(["steer_queued"]);
    expect(
      (retryEvents[0]!.data as { userMessageId: string }).userMessageId,
    ).toBe(data1.userMessageId);

    const history = await loadHistory(g.h, chatId);
    expect(history.activeTurnId).toBeNull();
    expect(history.messages.map((m) => m.content)).toEqual([
      "Parlami di Lem",
      "no, intendevo Solaris",
      "Prima parte. Fine.",
    ]);
  });

  test("casi limite: idle 409, chat inesistente 404, chat di un altro 404, vuoto 400, /compact 409", async () => {
    const h = createTestHarness();
    cleanups.push(h.cleanup);
    const chatId = await createChatViaApi(h);

    // Nessun turno attivo -> 409 CHAT_BUSY, nessuna riga scritta.
    const idle = await postSteer(h, chatId, { content: "ci sei?" });
    expect(idle.status).toBe(409);
    expect(idle.body.code).toBe("CHAT_BUSY");
    expect(chatMessageRows(h, chatId)).toHaveLength(0);

    const missing = await postSteer(h, "chat-inesistente", { content: "ciao" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("NOT_FOUND");

    const otherUser = await postSteer(h, chatId, { content: "ciao" }, "user-2");
    expect(otherUser.status).toBe(404);

    const empty = await postSteer(h, chatId, { content: "   " });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe("VALIDATION");

    const tooLong = await postSteer(h, chatId, { content: "x".repeat(20_001) });
    expect(tooLong.status).toBe(413);

    const compact = await postSteer(h, chatId, { content: "/compact riassumi" });
    expect(compact.status).toBe(409);
    expect(chatMessageRows(h, chatId)).toHaveLength(0);
  });

  test("steer su un turno vivo con /compact non arriva a Pi", async () => {
    const g = createGatedHarness();
    const chatId = await createChatViaApi(g.h);
    const firstTurn = await startFirstTurn(g.h, chatId);

    const compact = await postSteer(g.h, chatId, { content: "/compact" });
    expect(compact.status).toBe(409);
    expect(g.fakeSession.steerHistory).toEqual([]);
    expect(chatMessageRows(g.h, chatId)).toHaveLength(1);

    g.release();
    await (await firstTurn).text();
  });
});

describe("core/chat routes: inbox del workspace alla cancellazione (ticket 149)", () => {
  test("DELETE /chats/:id toglie le copie di quella chat e lascia il resto", async () => {
    const h = createTestHarness({ workspace: true });
    cleanups.push(h.cleanup);

    const chatRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    expect(chatRes.status).toBe(201);
    const chat = (await chatRes.json()) as { id: string };

    const workspaceDir = workspaceDirFor("inst-books-user-1", h.dataDir);
    const file = { id: "dddddddd-4444-4444-8444-444444444444", filename: "mia nota.txt" };
    writeAttachment("user-1", file.id, new Uint8Array([1, 2]), h.dataDir);
    h.db
      .insert(attachments)
      .values({
        id: file.id,
        userId: "user-1",
        chatId: chat.id,
        messageId: null,
        filename: file.filename,
        mime: "text/plain",
        size: 2,
        createdAt: new Date(),
      })
      .run();

    // come fa il turno: copia in <ws>/inbox
    stageAttachmentsForAgent({
      userId: "user-1",
      agentId: "librarian",
      sandboxDir: path.join(h.dataDir, "sandbox"),
      workspaceDir,
      files: [{ ...file, mime: "text/plain" }],
      dataDir: h.dataDir,
    });

    const staged = path.join(
      stagedAttachmentsDir({ userId: "user-1", sandboxDir: "", workspaceDir }),
      stagedAttachmentName(file),
    );
    expect(fs.existsSync(staged)).toBe(true);

    // file dell'agente: non è una copia di un allegato, deve restare
    const produced = path.join(workspaceDir, "out", "report.csv");
    fs.mkdirSync(path.dirname(produced), { recursive: true });
    fs.writeFileSync(produced, "a,b\n");

    const del = await h.app.request(`/api/chats/${chat.id}`, { method: "DELETE" });
    expect(del.status).toBe(200);

    expect(fs.existsSync(staged)).toBe(false);
    expect(fs.existsSync(produced)).toBe(true);
    // e la copia in uploads sparisce come sempre
    expect(fs.existsSync(attachmentPathFor("user-1", file.id, h.dataDir))).toBe(false);
  });
});

describe("core/chat routes: messaggi silenziosi (hidden)", () => {
  test("roundtrip hidden: POST silenzioso -> GET emette hidden: true solo per i silenziosi e non cambia il titolo", async () => {
    const promptsRicevuti: string[] = [];
    const h = createTestHarness({
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          onPrompt: async ({ text, emit }) => {
            promptsRicevuti.push(text);
            emit(fakeTextDeltaEvent("ok"));
            emit(fakeMessageEndEvent("ok"));
            emit(fakeAgentSettledEvent());
          },
        }),
    });
    cleanups.push(h.cleanup);

    const chatRes = await h.app.request("/api/apps/books/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "librarian" }),
    });
    expect(chatRes.status).toBe(201);
    const chat = (await chatRes.json()) as { id: string; title: string };
    expect(chat.title).toBe("Nuova chat");

    // 1. Messaggio silenzioso: il modello riceve il prompt, il titolo non cambia.
    const hiddenRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Ripara il widget", hidden: true }),
    });
    expect(hiddenRes.status).toBe(200);
    await hiddenRes.text();
    expect(promptsRicevuti).toEqual(["Ripara il widget"]);

    // 2. Messaggio normale: anche con valore non booleano `hidden: "true"` resta visibile.
    const normalRes = await h.app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Mostrami i libri", hidden: "true" }),
    });
    expect(normalRes.status).toBe(200);
    await normalRes.text();

    // Il titolo è stato preso dal primo messaggio visibile, non da quello silenzioso.
    const listRes = await h.app.request("/api/apps/books/chats");
    expect(listRes.status).toBe(200);
    const chats = (await listRes.json()) as Array<{ id: string; title: string }>;
    expect(chats.find((c) => c.id === chat.id)?.title).toBe("Mostrami i libri");

    // GET /messages: `hidden: true` solo sul messaggio silenzioso, assente sugli altri.
    const getRes = await h.app.request(`/api/chats/${chat.id}/messages`);
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as {
      messages: Array<{ role: string; content: string; hidden?: boolean }>;
    };
    expect(data.messages).toHaveLength(4);

    const hiddenMsg = data.messages[0]!;
    const hiddenAssistant = data.messages[1]!;
    const normalMsg = data.messages[2]!;
    const normalAssistant = data.messages[3]!;

    expect(hiddenMsg.role).toBe("user");
    expect(hiddenMsg.content).toBe("Ripara il widget");
    expect(hiddenMsg.hidden).toBe(true);

    expect(hiddenAssistant.role).toBe("assistant");
    expect("hidden" in hiddenAssistant).toBe(false);

    expect(normalMsg.role).toBe("user");
    expect(normalMsg.content).toBe("Mostrami i libri");
    expect("hidden" in normalMsg).toBe(false);

    expect(normalAssistant.role).toBe("assistant");
    expect("hidden" in normalAssistant).toBe(false);
  });
});
