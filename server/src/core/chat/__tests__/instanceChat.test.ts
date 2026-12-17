import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import {
  chatMessages,
  chatSessions,
  chatTurns,
  instanceMembers,
  instances,
  notifications,
  user as userTable,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition, ToolContext } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createChatRoutes } from "../routes";

/**
 * Chat dell'istanza (ticket 173): autore e bolla, `/human`, `@menzione`.
 *
 * Un'istanza Libri condivisa fra Alice (titolare) e Bob (membro): le due persone scrivono
 * nella stessa chat, e ognuna ritrova le bolle con l'autore giusto. I test passano dalle
 * rotte vere (`POST/GET /messages`, `PATCH /chats/:id`), non da query a mano.
 */

let dataDir: string;
let db: TempTestDb["db"];
let cleanupDb: () => void;
let app: Hono<AppEnv>;
let createdSessions: FakeAgentSession[];
let capturedToolCtx: Array<Pick<ToolContext, "authorId" | "chatInstanceId">>;
const CHAT_ID = "chat-shared";
const INSTANCE_ID = "inst-condivisa";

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

const FAKE_APP: BackendAppDefinition = {
  id: "books",
  agents: {
    librarian: {
      id: "librarian",
      name: "Libraio",
      systemPrompt: "Sei un libraio.",
      toolLabels: {},
      createTools: () => [],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-173-chat-"));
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
    .values({
      id: INSTANCE_ID,
      appId: "books",
      name: "Club del libro",
      createdAt: now,
    })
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
      appId: "books",
      agentId: "librarian",
      instanceId: INSTANCE_ID,
      title: "Libri del club",
      piSessionPath: "user-a/books/librarian/chat-shared.jsonl",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  createdSessions = [];
  capturedToolCtx = [];
  const sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames, toolCtx }) => {
      // I getter leggono `turnRef.current`, che `release()` azzera a fine turno: si
      // fotografano qui, quando la sessione nasce.
      capturedToolCtx.push({
        authorId: toolCtx.authorId,
        chatInstanceId: toolCtx.chatInstanceId,
      });
      const session = new FakeAgentSession({ activeToolNames: allowedToolNames });
      createdSessions.push(session);
      return session;
    },
  });

  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  app.route(
    "/api",
    createChatRoutes({
      db,
      sessionHost,
      getApp: (id) => (id === "books" ? FAKE_APP : undefined),
      dataDir,
    }),
  );
});

afterEach(() => {
  cleanupDb?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function req(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  urlPath: string,
  options: { user?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["x-test-user"] = options.user;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return Promise.resolve(
    app.request(`/api${urlPath}`, {
      method,
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }),
  );
}

interface MessageDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  author?: { id: string; name: string; username: string; image: string | null } | null;
  seq: number | null;
}

async function sendTurn(user: string, content: string): Promise<void> {
  const res = await req("POST", `/chats/${CHAT_ID}/messages`, {
    user,
    body: { content },
  });
  expect(res.status).toBe(200);
  // Lo stream SSE si legge tutto: il turno si chiude nel `finally` prima della fine.
  await res.text();
}

async function listMessages(user: string): Promise<MessageDto[]> {
  const res = await req("GET", `/chats/${CHAT_ID}/messages`, { user });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { messages: MessageDto[] };
  return body.messages;
}

describe("chat dell'istanza: autore, nome e avatar (173)", () => {
  test("due membri scrivono: ogni bolla ha il suo autore; il membro rinomina e archivia", async () => {
    await sendTurn("user-a", "Prima io");
    await sendTurn("user-b", "Poi io");

    const messages = await listMessages("user-b");
    const utenti = messages.filter((m) => m.role === "user");
    expect(utenti.map((m) => m.content)).toEqual(["Prima io", "Poi io"]);
    // L'autore è risolto dal server: nome, username derivato dalla parte locale
    // dell'email, avatar (null = iniziali).
    expect(utenti[0]!.author).toEqual({
      id: "user-a",
      name: "Alice",
      username: "alice",
      image: null,
    });
    expect(utenti[1]!.author).toEqual({
      id: "user-b",
      name: "Bob",
      username: "bob",
      image: null,
    });
    // La bolla dell'assistente non ha autore.
    const assistente = messages.find((m) => m.role === "assistant");
    expect(assistente?.author).toBeUndefined();

    // Un membro (non titolare) può rinominare e archiviare la chat.
    const rename = await req("PATCH", `/chats/${CHAT_ID}`, {
      user: "user-b",
      body: { title: "Rinominata da Bob" },
    });
    expect(rename.status).toBe(200);
    const archive = await req("PATCH", `/chats/${CHAT_ID}`, {
      user: "user-b",
      body: { archived: true },
    });
    expect(archive.status).toBe(200);

    // Un estraneo no: 404, come se la chat non esistesse.
    const stranger = await req("PATCH", `/chats/${CHAT_ID}`, {
      user: "user-c",
      body: { title: "Hacked" },
    });
    expect(stranger.status).toBe(404);
  });

  test("tolto il membro, i suoi messaggi restano col suo nome; lui non vede più la chat", async () => {
    await sendTurn("user-b", "Ciao dal club");

    db.delete(instanceMembers)
      .where(eq(instanceMembers.userId, "user-b"))
      .run();

    const forAlice = await listMessages("user-a");
    const bubble = forAlice.find((m) => m.content === "Ciao dal club");
    expect(bubble?.author?.name).toBe("Bob");

    const forBob = await req("GET", `/chats/${CHAT_ID}/messages`, {
      user: "user-b",
    });
    expect(forBob.status).toBe(404);
  });
});

describe("/human (173)", () => {
  test("salva il messaggio senza aprire un turno, e il turno dopo lo trova nello storico", async () => {
    const human = await req("POST", `/chats/${CHAT_ID}/messages`, {
      user: "user-a",
      body: { content: "/human ci vediamo alle 20 in libreria" },
    });
    expect(human.status).toBe(200);
    const saved = (await human.json()) as {
      ok: boolean;
      mode: string;
      messageId: string;
      seq: number | null;
    };
    expect(saved.ok).toBe(true);
    expect(saved.mode).toBe("human");
    expect(saved.seq).toBeGreaterThan(0);

    // Nessun turno: la riga in `chat_turns` non esiste, l'agente non è stato aperto.
    expect(db.select().from(chatTurns).all().length).toBe(0);
    expect(createdSessions.length).toBe(0);

    // Il messaggio è in cronologia, col suo autore e col `seq` del contatore della chat.
    const rows = db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, CHAT_ID))
      .all();
    expect(rows.map((r) => r.content)).toEqual(["/human ci vediamo alle 20 in libreria"]);
    expect(rows[0]!.authorId).toBe("user-a");
    expect(rows[0]!.seq).toBe(saved.seq);

    // Un turno vero dopo: il prompt che arriva all'agente contiene il testo `/human`
    // (senza il comando) e il nome di chi l'ha scritto.
    await sendTurn("user-b", "che si dice?");
    expect(createdSessions.length).toBe(1);
    const prompt = createdSessions[0]!.promptHistory[0]!.text;
    expect(prompt).toContain("Alice: ci vediamo alle 20 in libreria");
    expect(prompt).toContain("che si dice?");

    // Il turno successivo non riporta due volte lo stesso `/human`.
    await sendTurn("user-b", "ancora?");
    const secondPrompt = createdSessions[1]!.promptHistory[0]!.text;
    expect(secondPrompt).not.toContain("ci vediamo alle 20 in libreria");
  });

  test("il ToolContext del turno sa chi ha scritto (authorId) e l'istanza vera della chat", async () => {
    // Il tool di un plugin propone con questi due campi (ticket 174): il turno di Bob in
    // un'istanza condivisa deve portare Bob, non il titolare della chat.
    await sendTurn("user-b", "proponi qualcosa");
    expect(capturedToolCtx.length).toBe(1);
    expect(capturedToolCtx[0]!.authorId).toBe("user-b");
    expect(capturedToolCtx[0]!.chatInstanceId).toBe(INSTANCE_ID);
  });

  test("un messaggio che non comincia con /human resta un turno normale", async () => {
    const res = await req("POST", `/chats/${CHAT_ID}/messages`, {
      user: "user-a",
      body: { content: "cito /human in mezzo" },
    });
    expect(res.status).toBe(200);
    await res.text();
    expect(db.select().from(chatTurns).all().length).toBe(1);
  });
});

describe("@menzione (173)", () => {
  test("notifica il membro taggato e il messaggio sveglia l'agente", async () => {
    await sendTurn("user-a", "ciao @bob, dai un'occhiata");

    // Il messaggio è un turno: l'agente è partito.
    expect(createdSessions.length).toBe(1);
    expect(db.select().from(chatTurns).all().length).toBe(1);

    const rows = db.select().from(notifications).all();
    expect(rows.length).toBe(1);
    expect(rows[0]!.recipientId).toBe("user-b");
    expect(rows[0]!.instanceId).toBe(INSTANCE_ID);
    expect(rows[0]!.type).toBe("mention");
    expect(rows[0]!.actorId).toBe("user-a");
    expect(rows[0]!.title).toContain("Alice");
    expect(rows[0]!.linkKind).toBe("chat");
    expect(rows[0]!.linkChatId).toBe(CHAT_ID);

    // Un messaggio senza menzioni non crea notifiche.
    await sendTurn("user-a", "nessuno qui");
    expect(db.select().from(notifications).all().length).toBe(1);

    // Chi si taglia da solo non si notifica; un utente fuori dall'istanza non c'è.
    await sendTurn("user-a", "@alice sono io");
    expect(
      db
        .select()
        .from(notifications)
        .all()
        .filter((n) => n.recipientId === "user-a").length,
    ).toBe(0);
  });

  test("anche un /human con menzione notifica, senza svegliare l'agente", async () => {
    const res = await req("POST", `/chats/${CHAT_ID}/messages`, {
      user: "user-a",
      body: { content: "/human @bob stasera?" },
    });
    expect(res.status).toBe(200);
    expect(db.select().from(chatTurns).all().length).toBe(0);
    const rows = db.select().from(notifications).all();
    expect(rows.length).toBe(1);
    expect(rows[0]!.recipientId).toBe("user-b");
  });
});

// Garantisce che gli utenti seminati esistano anche nella tabella `user` vera (FK di
// `chat_messages.author_id`): il seed di `createTempTestDb` li inserisce, qui si legge.
test("seed: gli utenti del test sono in tabella", () => {
  expect(
    db.select({ id: userTable.id }).from(userTable).all().map((u) => u.id).sort(),
  ).toEqual(["user-a", "user-b", "user-c"]);
  expect(path.basename(dataDir)).toContain("pos-173-chat-");
});
