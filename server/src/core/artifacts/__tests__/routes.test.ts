import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { chatMessages, chatSessions } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createArtifactRoutes } from "../routes";

let db: TempTestDb["db"];
let cleanup: () => void;

beforeEach(() => {
  const harness = createTempTestDb();
  db = harness.db;
  harness.seedUsers([
    { id: "user-1", name: "Uno", email: "uno@example.com" },
    { id: "user-2", name: "Due", email: "due@example.com" },
  ]);
  cleanup = harness.cleanup;
});

afterEach(() => cleanup?.());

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

const VISTA_GENERALE = {
  id: "library",
  title: "Libreria",
  library: "chat" as const,
  spec: "root = Card([head])\nhead = CardHeader(\"Libreria\", \"1 volume\")",
};

function makeApp(options: { views?: boolean } = {}) {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-1"));
    await next();
  });
  // Montato sotto `/api` **come fa il core**: montarlo a radice nascondeva un prefisso
  // doppio nelle rotte (`/api/api/...`) che in produzione rispondeva «Endpoint non trovato».
  app.route(
    "/api",
    createArtifactRoutes({
      db,
      ...(options.views ? { getApp: () => ({ views: [VISTA_GENERALE] }) } : {}),
    }),
  );
  return app;
}

async function seedChat(id = "chat-1", userId = "user-1", appId = "books") {
  await db.insert(chatSessions).values({
    id,
    userId,
    appId,
    agentId: "librarian",
    title: "Chat",
    piSessionPath: `${userId}/books/librarian/${id}`,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(chatMessages).values({
    id: "msg-1",
    chatId: id,
    turnId: "turn-1",
    role: "assistant",
    content: "```openui-lang\nroot = Card([])\n```",
    createdAt: new Date(),
    seq: 1,
  });
}

function pin(app: Hono<AppEnv>, body: Record<string, unknown>, user = "user-1", appId = "books") {
  return app.request(`/api/apps/${appId}/artifacts`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": user },
    body: JSON.stringify(body),
  });
}

const SPEC = "root = Card([head])\nhead = CardHeader(\"Lettura\", \"3 mesi\")";

describe("artefatti", () => {
  test("fissa un widget e lo restituisce con la sua libreria", async () => {
    const app = makeApp();
    const res = await pin(app, { title: "Lettura", spec: SPEC });

    expect(res.status).toBe(201);
    const dto = await res.json();
    expect(dto).toMatchObject({
      appId: "books",
      scope: "user",
      library: "chat",
      title: "Lettura",
      spec: SPEC,
      hasLiveData: false,
    });
    expect(typeof dto.pinnedAt).toBe("string");
  });

  test("elenca solo i propri, per app, dal più recente", async () => {
    const app = makeApp();
    await pin(app, { title: "Primo", spec: SPEC });
    await pin(app, { title: "Secondo", spec: SPEC });
    await pin(app, { title: "Di un altro", spec: SPEC }, "user-2");
    await pin(app, { title: "Altra app", spec: SPEC }, "user-1", "fitness");

    const res = await app.request("/api/apps/books/artifacts", {
      headers: { "x-test-user": "user-1" },
    });
    expect(res.status).toBe(200);
    const list = (await res.json()) as { title: string }[];
    expect(list.map((a) => a.title)).toEqual(["Secondo", "Primo"]);
  });

  test("un artefatto di un altro utente non esiste (404, non 403)", async () => {
    const app = makeApp();
    const created = (await (await pin(app, { title: "Mio", spec: SPEC })).json()) as { id: string };

    const res = await app.request(`/api/artifacts/${created.id}`, {
      headers: { "x-test-user": "user-2" },
    });
    expect(res.status).toBe(404);
  });

  test("rinomina senza toccare la spec", async () => {
    const app = makeApp();
    const created = (await (await pin(app, { title: "Vecchio", spec: SPEC })).json()) as {
      id: string;
      spec: string;
    };

    const res = await app.request(`/api/artifacts/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ title: "Nuovo" }),
    });
    expect(res.status).toBe(200);
    const dto = (await res.json()) as { title: string; spec: string };
    expect(dto.title).toBe("Nuovo");
    expect(dto.spec).toBe(created.spec);
  });

  test("togliere l artefatto non tocca la chat", async () => {
    const app = makeApp();
    await seedChat();
    const created = (
      await (
        await pin(app, { title: "Lettura", spec: SPEC, chatId: "chat-1", messageId: "msg-1" })
      ).json()
    ) as { id: string };

    const res = await app.request(`/api/artifacts/${created.id}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-1" },
    });
    expect(res.status).toBe(200);

    const again = await app.request(`/api/artifacts/${created.id}`, {
      headers: { "x-test-user": "user-1" },
    });
    expect(again.status).toBe(404);

    const chats = await db.select().from(chatSessions);
    expect(chats).toHaveLength(1);
  });

  test("rifiuta titolo vuoto, spec vuota e libreria sconosciuta", async () => {
    const app = makeApp();
    expect((await pin(app, { title: "  ", spec: SPEC })).status).toBe(400);
    expect((await pin(app, { title: "Titolo", spec: "   " })).status).toBe(400);
    expect((await pin(app, { title: "Titolo", spec: SPEC, library: "voodoo" })).status).toBe(400);
  });

  test("rifiuta di collegare la chat di un altro utente", async () => {
    const app = makeApp();
    await seedChat("chat-alieno", "user-2");
    const res = await pin(app, { title: "X", spec: SPEC, chatId: "chat-alieno" });
    expect(res.status).toBe(404);
  });

  test("rifiuta una chat di un altra app", async () => {
    const app = makeApp();
    await seedChat("chat-fitness", "user-1", "fitness");
    const res = await pin(app, { title: "X", spec: SPEC, chatId: "chat-fitness" });
    expect(res.status).toBe(404);
  });

  test("le viste generali del plugin compaiono nell elenco, in sola lettura", async () => {
    const app = makeApp({ views: true });
    await pin(app, { title: "Mio", spec: SPEC });

    const res = await app.request("/api/apps/books/artifacts", {
      headers: { "x-test-user": "user-1" },
    });
    const list = (await res.json()) as { scope: string; title: string; pinnedAt: string | null }[];

    // Prima le generali (valgono per tutti), poi le proprie.
    expect(list.map((a) => a.title)).toEqual(["Libreria", "Mio"]);
    expect(list[0]?.scope).toBe("global");
    expect(list[0]?.pinnedAt).toBeNull();
  });

  test("una vista generale non si cancella e non si rinomina", async () => {
    const app = makeApp({ views: true });
    const id = "global:books:library";

    const del = await app.request(`/api/artifacts/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-1" },
    });
    expect(del.status).toBe(404);

    const patch = await app.request(`/api/artifacts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ title: "Hack" }),
    });
    expect(patch.status).toBe(404);
  });

  test("accetta la provenienza quando la chat è sua", async () => {
    const app = makeApp();
    await seedChat();
    const res = await pin(app, {
      title: "Lettura",
      spec: SPEC,
      chatId: "chat-1",
      messageId: "msg-1",
    });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as { chatId: string; messageId: string };
    expect(dto.chatId).toBe("chat-1");
    expect(dto.messageId).toBe("msg-1");
  });
});
