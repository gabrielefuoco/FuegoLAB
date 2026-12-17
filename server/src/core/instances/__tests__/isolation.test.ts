import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createBooksBackendApp } from "@fuegolab/plugin-books/server";
import { books } from "@plugins/books/server/schema";
import { createFitnessBackendApp } from "@fuegolab/plugin-fitness/server";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { createArtifactRoutes } from "../../artifacts/routes";
import { createAttachmentRoutes } from "../../attachments/routes";
import { createChatRoutes } from "../../chat/routes";
import { chatMessages } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { FakeAgentSession } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createWorkspaceRoutes } from "../../workspace/routes";
import { createSkillRoutes } from "../../workspace/skillRoutes";
import { workspaceDirFor } from "../../workspace/paths";
import { createInstanceResolver } from "../request";
import { createInstanceRoutes } from "../routes";

/**
 * Isolamento delle rotte dell'istanza (ticket 172).
 *
 * Un'istanza condivisa fra titolare (`user-a`) e membro (`user-b`): il membro vede chat,
 * messaggi, workspace, allegati, Libri e Fitness con lo scope dell'istanza. Un terzo
 * utente (`user-c`) non membro riceve **404** su ogni rotta dell'istanza; tolto il membro,
 * anche lui non vede più nulla. Le rotte sono quelle vere (Core + plugin Libri e Fitness),
 * montate sotto `/api` come fa il core.
 */

let dataDir: string;
let db: TempTestDb["db"];
let cleanupDb: () => void;
let sessionHost: PiSessionHost;
let app: Hono<AppEnv>;

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-172-isolation-"));
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const resolveInstance = createInstanceResolver(db);
  const booksApp = createBooksBackendApp({
    db: db as never,
    coversRoot: path.join(dataDir, "covers"),
    resolveInstance,
  });
  const fitnessApp = createFitnessBackendApp({
    db: db as never,
    resolveInstance,
  });
  const getApp = (appId: string) =>
    appId === "books" ? booksApp : appId === "fitness" ? fitnessApp : undefined;

  sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames }) =>
      new FakeAgentSession({ activeToolNames: allowedToolNames }),
  });

  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });

  const api = new Hono<AppEnv>();
  api.route("/", createInstanceRoutes({ db, getApp }));
  api.route(
    "/",
    createChatRoutes({ db, sessionHost, getApp, dataDir }),
  );
  api.route("/", createAttachmentRoutes({ db, dataDir, getApp }));
  api.route("/", createWorkspaceRoutes({ db, dataDir, getApp }));
  api.route("/", createSkillRoutes({ db, dataDir, getApp }));
  api.route("/", createArtifactRoutes({ db, dataDir }));
  booksApp.mountRoutes(api);
  fitnessApp.mountRoutes(api);
  app.route("/api", api);
});

afterEach(() => {
  sessionHost.disposeAll();
  cleanupDb?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function req(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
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

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Un'istanza Libri condivisa fra user-a (titolare) e user-b (membro). */
async function sharedBooksInstance(): Promise<string> {
  const created = await req("POST", "/v1/instances", {
    user: "user-a",
    body: { appId: "books", name: "Club del libro", agentIds: ["librarian"] },
  });
  expect(created.status).toBe(201);
  const instanceId = (await json<{ id: string }>(created)).id;
  const added = await req("POST", `/v1/instances/${instanceId}/members`, {
    user: "user-a",
    body: { userId: "user-b" },
  });
  expect(added.status).toBe(201);
  return instanceId;
}

describe("istanze condivise — il membro vede i dati, l'estraneo no", () => {
  test("chat, messaggi, workspace, allegati, Libri e Fitness con lo scope dell'istanza", async () => {
    const instanceId = await sharedBooksInstance();

    // ── Chat e messaggi ────────────────────────────────────────────────────
    const createdChat = await req("POST", "/apps/books/chats", {
      user: "user-a",
      body: { instanceId, agentId: "librarian" },
    });
    expect(createdChat.status).toBe(201);
    const chatId = (await json<{ id: string }>(createdChat)).id;

    db.insert(chatMessages)
      .values({
        id: "msg-1",
        chatId,
        turnId: "turn-1",
        role: "user",
        content: "ciao club",
        createdAt: new Date(),
        seq: 1,
      })
      .run();

    // Il membro vede la chat nell'elenco dell'istanza e i suoi messaggi.
    const memberChats = await req(
      "GET",
      `/apps/books/chats?instance=${instanceId}`,
      { user: "user-b" },
    );
    expect(memberChats.status).toBe(200);
    expect((await json<Array<{ id: string }>>(memberChats)).map((c) => c.id)).toEqual([
      chatId,
    ]);
    const memberMessages = await req("GET", `/chats/${chatId}/messages`, {
      user: "user-b",
    });
    expect(memberMessages.status).toBe(200);
    expect(
      (await json<{ messages: Array<{ content: string }> }>(memberMessages)).messages[0]
        ?.content,
    ).toBe("ciao club");

    // Anche lo storico senza filtro elenca la chat condivisa, per il membro.
    const allForMember = await req("GET", "/apps/books/chats", { user: "user-b" });
    expect((await json<Array<{ id: string }>>(allForMember)).map((c) => c.id)).toContain(
      chatId,
    );

    // ── Workspace ──────────────────────────────────────────────────────────
    const wsDir = workspaceDirFor(instanceId, dataDir);
    fs.mkdirSync(path.join(wsDir, "out"), { recursive: true });
    fs.writeFileSync(path.join(wsDir, "out", "nota.txt"), "contenuto condiviso");

    const memberWs = await req(
      "GET",
      `/workspace?appId=books&agentId=librarian&instanceId=${instanceId}`,
      { user: "user-b" },
    );
    expect(memberWs.status).toBe(200);
    const memberFile = await req(
      "GET",
      `/workspace/file?appId=books&agentId=librarian&instanceId=${instanceId}&path=out/nota.txt`,
      { user: "user-b" },
    );
    expect(memberFile.status).toBe(200);
    expect(await memberFile.text()).toBe("contenuto condiviso");

    // ── Allegati ───────────────────────────────────────────────────────────
    const upload = new FormData();
    upload.append(
      "file",
      new File([new Uint8Array([1, 2, 3])], "nota.txt", { type: "text/plain" }),
    );
    const uploaded = await app.request(`/api/chats/${chatId}/attachments`, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
      body: upload,
    });
    expect(uploaded.status).toBe(201);
    const attachmentId = (await json<{ attachment: { id: string } }>(uploaded))
      .attachment.id;

    const memberDownload = await req("GET", `/attachments/${attachmentId}`, {
      user: "user-b",
    });
    expect(memberDownload.status).toBe(200);
    expect(new Uint8Array(await memberDownload.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    // ── Libri ──────────────────────────────────────────────────────────────
    // Un'altra istanza dello stesso titolare: i suoi libri non devono comparire qui.
    const otherInstanceRes = await req("POST", "/v1/instances", {
      user: "user-a",
      body: { appId: "books", name: "Altra libreria", agentIds: ["librarian"] },
    });
    const otherInstanceId = (await json<{ id: string }>(otherInstanceRes)).id;
    const now = new Date();
    db.insert(books)
      .values([
        {
          id: "book-1",
          instanceId,
          title: "Il libro condiviso",
          authorsJson: JSON.stringify(["Autrice"]),
          dedupeKey: "il libro condiviso|autrice",
          status: "to_read",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "book-altrui",
          instanceId: otherInstanceId,
          title: "Di un altro",
          authorsJson: JSON.stringify(["Altro"]),
          dedupeKey: "di un altro|altro",
          status: "to_read",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const memberBooks = await req("GET", `/books?instance=${instanceId}`, {
      user: "user-b",
    });
    expect(memberBooks.status).toBe(200);
    const memberList = await json<Array<{ id: string }>>(memberBooks);
    expect(memberList.map((b) => b.id)).toEqual(["book-1"]);

    const memberPatch = await req(
      "PATCH",
      `/books/book-1?instance=${instanceId}`,
      { user: "user-b", body: { status: "read" } },
    );
    expect(memberPatch.status).toBe(200);
    expect((await json<{ status: string }>(memberPatch)).status).toBe("read");

    // ── Fitness ────────────────────────────────────────────────────────────
    const fitnessCreated = await req("POST", "/v1/instances", {
      user: "user-a",
      body: { appId: "fitness", name: "Palestra condivisa", agentIds: ["gym-coach"] },
    });
    const fitnessId = (await json<{ id: string }>(fitnessCreated)).id;
    await req("POST", `/v1/instances/${fitnessId}/members`, {
      user: "user-a",
      body: { userId: "user-b" },
    });

    const profilePut = await req(
      "PUT",
      `/fitness/profile?instance=${fitnessId}`,
      { user: "user-a", body: { sex: "m", heightCm: 180 } },
    );
    expect(profilePut.status).toBe(200);

    const memberProfile = await req(
      "GET",
      `/fitness/profile?instance=${fitnessId}`,
      { user: "user-b" },
    );
    expect(memberProfile.status).toBe(200);
    expect((await json<{ heightCm: number }>(memberProfile)).heightCm).toBe(180);

    // ── Un terzo utente non membro: 404 su ogni rotta dell'istanza ─────────
    const strangerCalls: Array<
      ["GET" | "POST" | "PUT" | "PATCH" | "DELETE", string, unknown?]
    > = [
      ["GET", `/apps/books/chats?instance=${instanceId}`],
      ["POST", "/apps/books/chats", { instanceId, agentId: "librarian" }],
      ["GET", `/chats/${chatId}/messages`],
      ["POST", `/chats/${chatId}/messages`, { content: "intruso" }],
      ["PATCH", `/chats/${chatId}`, { title: "rubata" }],
      ["DELETE", `/chats/${chatId}`],
      ["POST", `/chats/${chatId}/abort`],
      ["POST", `/chats/${chatId}/steer`, { content: "intruso" }],
      ["GET", `/chats/${chatId}/queue`],
      ["POST", `/chats/${chatId}/queue/pause`],
      ["POST", `/chats/${chatId}/queue/resume`],
      ["DELETE", `/chats/${chatId}/queue/item-1`],
      ["POST", `/chats/${chatId}/attachments`],
      ["GET", `/attachments/${attachmentId}`],
      ["GET", `/workspace?appId=books&agentId=librarian&instanceId=${instanceId}`],
      ["GET", `/workspace/usage?appId=books&agentId=librarian&instanceId=${instanceId}`],
      [
        "GET",
        `/workspace/file?appId=books&agentId=librarian&instanceId=${instanceId}&path=out/nota.txt`,
      ],
      ["POST", `/workspace/upload?appId=books&agentId=librarian&instanceId=${instanceId}`],
      [
        "DELETE",
        `/workspace?appId=books&agentId=librarian&instanceId=${instanceId}&path=out/nota.txt`,
      ],
      ["GET", `/skills?appId=books&agentId=librarian&instanceId=${instanceId}`],
      ["PUT", `/skills/x?appId=books&agentId=librarian&instanceId=${instanceId}`, { content: "x" }],
      ["DELETE", `/skills/x?appId=books&agentId=librarian&instanceId=${instanceId}`],
      ["GET", `/books?instance=${instanceId}`],
      ["GET", `/books/stats?instance=${instanceId}`],
      ["PATCH", `/books/book-1?instance=${instanceId}`, { status: "read" }],
      ["DELETE", `/books/book-1?instance=${instanceId}`],
      ["GET", `/fitness/profile?instance=${fitnessId}`],
      ["PUT", `/fitness/profile?instance=${fitnessId}`, { sex: "f", heightCm: 165 }],
      ["GET", `/v1/instances/${instanceId}/members`],
      ["POST", `/v1/instances/${instanceId}/members`, { userId: "user-c" }],
      ["PATCH", `/v1/instances/${instanceId}`, { name: "mia" }],
      ["DELETE", `/v1/instances/${instanceId}`],
    ];

    for (const [method, urlPath, body] of strangerCalls) {
      const res = await req(method, urlPath, { user: "user-c", body });
      expect({ method, urlPath, status: res.status }).toEqual({
        method,
        urlPath,
        status: 404,
      });
    }

    // Senza filtro, l'elenco chat dell'estraneo non contiene la chat condivisa.
    const strangerChats = await req("GET", "/apps/books/chats", { user: "user-c" });
    expect(strangerChats.status).toBe(200);
    expect(await json<Array<{ id: string }>>(strangerChats)).toEqual([]);

    // ── Tolto dall'istanza, il membro non vede più nulla ──────────────────
    const removed = await req(
      "DELETE",
      `/v1/instances/${instanceId}/members/user-b`,
      { user: "user-a" },
    );
    expect(removed.status).toBe(200);

    const afterRemoval: Array<
      ["GET" | "POST" | "PATCH" | "DELETE", string]
    > = [
      ["GET", `/apps/books/chats?instance=${instanceId}`],
      ["POST", "/apps/books/chats"],
      ["GET", `/chats/${chatId}/messages`],
      ["GET", `/attachments/${attachmentId}`],
      ["GET", `/workspace?appId=books&agentId=librarian&instanceId=${instanceId}`],
      ["GET", `/skills?appId=books&agentId=librarian&instanceId=${instanceId}`],
      ["GET", `/books?instance=${instanceId}`],
      ["GET", `/v1/instances/${instanceId}/members`],
    ];
    for (const [method, urlPath] of afterRemoval) {
      const res = await req(method, urlPath, {
        user: "user-b",
        ...(urlPath === "/apps/books/chats"
          ? { body: { instanceId, agentId: "librarian" } }
          : {}),
      });
      expect({ method, urlPath, status: res.status }).toEqual({
        method,
        urlPath,
        status: 404,
      });
    }

    // L'appartenenza è per istanza: tolti da Libri, restano nella Palestra condivisa.
    const stillFitness = await req(
      "GET",
      `/fitness/profile?instance=${fitnessId}`,
      { user: "user-b" },
    );
    expect(stillFitness.status).toBe(200);
    await req("DELETE", `/v1/instances/${fitnessId}/members/user-b`, {
      user: "user-a",
    });
    const fitnessLost = await req(
      "GET",
      `/fitness/profile?instance=${fitnessId}`,
      { user: "user-b" },
    );
    expect(fitnessLost.status).toBe(404);

    // E l'elenco senza filtro resta vuoto per lui.
    const chatsAfter = await req("GET", "/apps/books/chats", { user: "user-b" });
    expect(chatsAfter.status).toBe(200);
    expect(await json<Array<{ id: string }>>(chatsAfter)).toEqual([]);
  });
});
