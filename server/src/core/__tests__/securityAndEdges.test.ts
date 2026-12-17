import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { BookItem } from "@fuegolab/shared/books";
import { Hono } from "hono";
import { createBooksBackendApp } from "@plugins/books/server";
import { createBooksService } from "@plugins/books/server/booksService";
import { searchGoogleBooks } from "@plugins/books/server/googleBooks";
import { createAuth, createRequireAuth } from "../auth/createAuth";
import type { AppEnv } from "../auth/types";
import { createChatRoutes } from "../chat/routes";
import { chatMessages } from "../db/schema";
import { createHitlRoutes } from "../hitl";
import { errorHandler, jsonError, notFoundHandler } from "../http/errors";
import {
  MAX_MESSAGE_CHARS,
  createMessageLengthCap,
  createUserTokenBucketLimiter,
} from "../http/rateLimit";
import { PiSessionHost, type SessionFactory } from "../pi/sessionHost";
import {
  SOLARIS_CANDIDATE,
  VALID_JPEG_BYTES,
  createGoogleBooksFixtureFetch,
} from "../testing/booksFixtures";
import { createTempTestDb, fullTestSchema } from "../testing/db";
import { ensureDefaultInstance } from "../instances";
import { createTestRegistry } from "../testing/fakeApp";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  parseSseText,
} from "../testing/pi";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function extractSessionCookie(res: Response): string {
  const getSetCookie = (
    res.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const cookies = getSetCookie
    ? getSetCookie.call(res.headers)
    : [res.headers.get("set-cookie") ?? ""].filter(Boolean);
  if (cookies.length === 0) {
    throw new Error("Cookie di sessione mancante nella risposta Auth");
  }
  return cookies.map((c) => c.split(";")[0]!).join("; ");
}

function buildFullTestApp(options: {
  signupMode?: "invite" | "closed" | "open";
  inviteCode?: string;
  sessionFactory?: SessionFactory;
  enableRateLimit?: boolean;
}) {
  const tdb = createTempTestDb({ fileBacked: true });
  cleanups.push(tdb.cleanup);

  const auth = createAuth({
    db: tdb.db,
    schema: fullTestSchema,
    secret: "test-secret-di-almeno-32-caratteri-per-better-auth",
    baseURL: "http://127.0.0.1:3000",
    trustedOrigins: ["http://127.0.0.1:3000"],
    signupMode: options.signupMode ?? "invite",
    inviteCode: options.inviteCode ?? "codice-invito-segreto-1234",
  });

  const fixtureFetch = createGoogleBooksFixtureFetch();
  const booksApp = createBooksBackendApp({
    db: tdb.booksDb,
    coversRoot: tdb.coversRoot,
    fetchImpl: fixtureFetch,
    searchGoogleBooks: (params) =>
      searchGoogleBooks(params, {
        apiKey: "test-key",
        fetchImpl: fixtureFetch,
      }),
  });
  const registry = createTestRegistry([booksApp]);

  const sessionHost = new PiSessionHost({
    dataDir: tdb.dataDir,
    sessionFactory:
      options.sessionFactory ??
      (async ({ allowedToolNames }) =>
        new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("Risposta test")],
        })),
  });
  cleanups.push(() => sessionHost.disposeAll());

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

  const api = new Hono<AppEnv>();
  api.use("*", createRequireAuth(auth));
  if (options.enableRateLimit) {
    api.use(
      "/chats/:chatId/messages",
      createUserTokenBucketLimiter({ capacity: 3, refillPerMinute: 10 }),
      createMessageLengthCap(MAX_MESSAGE_CHARS),
    );
  } else {
    api.use("/chats/:chatId/messages", createMessageLengthCap(MAX_MESSAGE_CHARS));
  }
  api.route(
    "/",
    createChatRoutes({
      db: tdb.db,
      sessionHost,
      getApp: registry.getApp,
      dataDir: tdb.dataDir,
    }),
  );
  api.route(
    "/",
    createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
  );
  booksApp.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  async function signUp(
    email: string,
    name: string,
    inviteCode?: string,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (inviteCode !== undefined) {
      headers["x-invite-code"] = inviteCode;
    }
    return app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        email,
        password: "password-sicura-123",
        name,
      }),
    });
  }

  return { app, tdb, sessionHost, fixtureFetch, signUp };
}

describe("Review & Security Edges (Core + Books)", () => {
  test("signupGate: 403 senza codice o codice errato, 403 in mode closed, 200 con codice valido", async () => {
    const inviteEnv = buildFullTestApp({
      signupMode: "invite",
      inviteCode: "invito-valido-1234",
    });

    // Senza header x-invite-code -> 403
    const noCode = await inviteEnv.signUp("no@example.com", "NoCode");
    expect(noCode.status).toBe(403);

    // Codice sbagliato -> 403
    const wrongCode = await inviteEnv.signUp(
      "wrong@example.com",
      "WrongCode",
      "codice-sbagliato-1234",
    );
    expect(wrongCode.status).toBe(403);

    // Codice valido -> 200 + session cookie
    const okRes = await inviteEnv.signUp(
      "ok@example.com",
      "ValidUser",
      "invito-valido-1234",
    );
    expect(okRes.status).toBe(200);
    const cookie = extractSessionCookie(okRes);
    expect(cookie).toContain("better-auth.session_token");

    // Mode closed -> 403 anche con header
    const closedEnv = buildFullTestApp({ signupMode: "closed" });
    const closedRes = await closedEnv.signUp(
      "closed@example.com",
      "Closed",
      "invito-valido-1234",
    );
    expect(closedRes.status).toBe(403);
  });

  test("401 su ogni endpoint /api/* senza cookie di sessione", async () => {
    const { app } = buildFullTestApp({});

    // /api/health resta pubblico
    expect((await app.request("/api/health")).status).toBe(200);

    const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "GET", path: "/api/apps/books/chats" },
      {
        method: "POST",
        path: "/api/apps/books/chats",
        body: { agentId: "librarian" },
      },
      { method: "GET", path: "/api/chats/c1/messages" },
      { method: "PATCH", path: "/api/chats/c1", body: { title: "X" } },
      { method: "DELETE", path: "/api/chats/c1" },
      { method: "POST", path: "/api/chats/c1/abort" },
      {
        method: "POST",
        path: "/api/chats/c1/messages",
        body: { content: "ciao" },
      },
      {
        method: "POST",
        path: "/api/actions/a1/confirm",
        body: { payload: {} },
      },
      { method: "POST", path: "/api/actions/a1/reject" },
      {
        method: "POST",
        path: "/api/actions/batch-confirm",
        body: { items: [{ id: "a1", payload: {} }] },
      },
      { method: "GET", path: "/api/books" },
      { method: "PATCH", path: "/api/books/b1", body: { rating: 8 } },
      { method: "DELETE", path: "/api/books/b1" },
      { method: "GET", path: "/api/books/covers/test.jpg" },
    ];

    for (const ep of endpoints) {
      const res = await app.request(ep.path, {
        method: ep.method,
        headers: ep.body ? { "content-type": "application/json" } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      expect(res.status).toBe(401);
      const err = (await res.json()) as { code: string };
      expect(err.code).toBe("UNAUTHENTICATED");
    }
  });

  test("GET /api/books/covers/:file con/senza cookie reale, cookie altrui e path traversal", async () => {
    const { app, tdb, signUp } = buildFullTestApp({
      inviteCode: "invito-valido-1234",
    });

    const aliceRes = await signUp("alice@example.com", "Alice", "invito-valido-1234");
    const aliceCookie = extractSessionCookie(aliceRes);
    const aliceUser = (await aliceRes.json()) as { user: { id: string } };

    const bobRes = await signUp("bob@example.com", "Bob", "invito-valido-1234");
    const bobCookie = extractSessionCookie(bobRes);

    const svc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: async () =>
        new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { "cache-control": "private, max-age=86400" },
        }),
    });

    const aliceInstance = ensureDefaultInstance(tdb.db, {
      userId: aliceUser.user.id,
      appId: "books",
    })!;
    const book = await svc.upsertFromHitl(aliceInstance.id, {
      mode: "add",
      status: "read",
      rating: 9,
      readAt: "2026-12-01",
      notes: null,
      metadata: SOLARIS_CANDIDATE,
    });
    const coverFile = path.basename(book.coverUrl!);

    // Senza cookie -> 401
    expect(
      (await app.request(`/api/books/covers/${coverFile}`)).status,
    ).toBe(401);

    // Con cookie di Bob -> 404
    expect(
      (
        await app.request(`/api/books/covers/${coverFile}`, {
          headers: { cookie: bobCookie },
        })
      ).status,
    ).toBe(404);

    // Con cookie di Alice -> 200 + header di sicurezza
    const okCover = await app.request(`/api/books/covers/${coverFile}`, {
      headers: { cookie: aliceCookie },
    });
    expect(okCover.status).toBe(200);
    expect(okCover.headers.get("content-type")).toBe("image/jpeg");
    expect(okCover.headers.get("x-content-type-options")).toBe("nosniff");
    expect(okCover.headers.get("content-security-policy")).toBe("sandbox");

    // Path traversal sulle copertine -> mai 200 né lettura file esterni
    fs.writeFileSync(path.join(tdb.tempDir, "secret.txt"), "TOP_SECRET");
    for (const attempt of [
      "/api/books/covers/../secret.txt",
      "/api/books/covers/%2e%2e%2Fsecret.txt",
      "/api/books/covers/..",
      "/api/books/covers/.",
      "/api/books/covers/subdir%5Cfile.jpg",
    ]) {
      const travRes = await app.request(attempt, {
        headers: { cookie: aliceCookie },
      });
      expect([400, 404]).toContain(travRes.status);
      expect(await travRes.text()).not.toContain("TOP_SECRET");
    }
    expect(svc.resolveCoverFilePath(aliceInstance.id, "../secret.txt")).toBeNull();
    expect(svc.resolveCoverFilePath(aliceInstance.id, ".")).toBeNull();
  });

  test("disconnessione a metà stream con salvataggio del messaggio e POST /abort (attivo + idle)", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlow = r;
    });
    let fakeSession!: FakeAgentSession;
    let factoryCalls = 0;

    const { app, sessionHost, signUp } = buildFullTestApp({
      inviteCode: "invito-valido-1234",
      sessionFactory: async ({ allowedToolNames }) => {
        factoryCalls += 1;
        // Una sessione per turno: il primo turno ha il gate lento, il secondo è
        // interrompibile con abort().
        fakeSession =
          factoryCalls === 1
            ? new FakeAgentSession({
                activeToolNames: allowedToolNames,
                turns: [
                  {
                    onPrompt: async ({ emit }) => {
                      emit(fakeTextDeltaEvent("Chunk A "));
                      await slowGate;
                      emit(fakeTextDeltaEvent("Chunk B"));
                    },
                  },
                ],
              })
            : new FakeAgentSession({
                activeToolNames: allowedToolNames,
                turns: [
                  {
                    events: [fakeTextDeltaEvent("Parziale prima di abort")],
                    hangUntilAbort: true,
                  },
                ],
              });
        return fakeSession;
      },
    });

    const userRes = await signUp("stream@example.com", "Stream", "invito-valido-1234");
    const cookie = extractSessionCookie(userRes);
    const userJson = (await userRes.json()) as { user: { id: string } };

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    // Idle abort -> { aborted: false, turnId: null } (idempotente, nessun errore)
    const idleAbort = await app.request(`/api/chats/${chat.id}/abort`, {
      method: "POST",
      headers: { cookie },
    });
    expect(idleAbort.status).toBe(200);
    expect(await idleAbort.json()).toEqual({ aborted: false, turnId: null });

    // Disconnessione a metà stream: non chiama abort(), salva tutto il messaggio
    const sseRes = await app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ content: "Messaggio 1" }),
    });
    const reader = sseRes.body!.getReader();
    await reader.read();
    await reader.cancel();

    releaseSlow();
    for (let i = 0; i < 50 && sessionHost.isBusy(userJson.user.id, chat.id); i++) {
      await Bun.sleep(10);
    }
    expect(fakeSession.abortCount).toBe(0);

    // Turno 2 con POST /abort esplicito -> salva testo parziale con marcatore
    const turn2Promise = app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ content: "Messaggio 2 da interrompere" }),
    });
    for (let i = 0; i < 50 && !sessionHost.isBusy(userJson.user.id, chat.id); i++) {
      await Bun.sleep(5);
    }
    // La sessione nuova del secondo turno deve aver già chiamato prompt(): abort() prima
    // di prompt() non interromperebbe niente.
    for (let i = 0; i < 100 && fakeSession.promptHistory.length === 0; i++) {
      await Bun.sleep(5);
    }
    expect(fakeSession.promptHistory).toHaveLength(1);

    const activeAbort = await app.request(`/api/chats/${chat.id}/abort`, {
      method: "POST",
      headers: { cookie },
    });
    expect(activeAbort.status).toBe(200);
    expect(await activeAbort.json()).toMatchObject({ aborted: true });

    const turn2Res = await turn2Promise;
    const turn2Events = parseSseText(await turn2Res.text());
    const turnEnd = turn2Events.find((e) => e.event === "turn_end");
    expect((turnEnd?.data as { aborted: boolean }).aborted).toBe(true);

    const hist = (await (
      await app.request(`/api/chats/${chat.id}/messages`, {
        headers: { cookie },
      })
    ).json()) as { messages: Array<{ content: string }> };
    expect(hist.messages.map((m) => m.content)).toEqual([
      "Messaggio 1",
      "Chunk A Chunk B",
      "Messaggio 2 da interrompere",
      "Parziale prima di abort\n\n⚠︎ interrotto",
    ]);
  });

  test("paginazione ai confini (multiplo esatto di limit e timestamp uguali)", async () => {
    const { app, tdb, signUp } = buildFullTestApp({
      inviteCode: "invito-valido-1234",
    });
    const userRes = await signUp("page@example.com", "Page", "invito-valido-1234");
    const cookie = extractSessionCookie(userRes);

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    // Esattamente 4 messaggi: con limit=2 -> 2 pagine esatte, seconda pagina hasMore=false
    const tSame = new Date(1_700_000_010_000);
    tdb.db
      .insert(chatMessages)
      .values([
        {
          id: "p-1",
          chatId: chat.id,
          turnId: "t1",
          role: "user",
          content: "m1",
          seq: 1,
          createdAt: new Date(1_700_000_005_000),
        },
        {
          id: "p-2",
          chatId: chat.id,
          turnId: "t1",
          role: "assistant",
          content: "m2",
          seq: 2,
          createdAt: tSame,
        },
        {
          id: "p-3",
          chatId: chat.id,
          turnId: "t2",
          role: "user",
          content: "m3",
          seq: 3,
          createdAt: tSame,
        },
        {
          id: "p-4",
          chatId: chat.id,
          turnId: "t2",
          role: "assistant",
          content: "m4",
          seq: 4,
          createdAt: new Date(1_700_000_020_000),
        },
      ])
      .run();

    const page1 = (await (
      await app.request(`/api/chats/${chat.id}/messages?limit=2`, {
        headers: { cookie },
      })
    ).json()) as {
      messages: Array<{ id: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    expect(page1.messages.map((m) => m.id)).toEqual(["p-3", "p-4"]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeString();

    const page2 = (await (
      await app.request(
        `/api/chats/${chat.id}/messages?limit=2&before=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { cookie } },
      )
    ).json()) as {
      messages: Array<{ id: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    expect(page2.messages.map((m) => m.id)).toEqual(["p-1", "p-2"]);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
  });

  test("cap sul prompt (8000 OK, 8001 -> 413) e rate limit (burst 3 -> 429)", async () => {
    const { app, signUp } = buildFullTestApp({
      inviteCode: "invito-valido-1234",
      enableRateLimit: true,
    });
    const userRes = await signUp("limit@example.com", "Limiter", "invito-valido-1234");
    const cookie = extractSessionCookie(userRes);

    const chat = (await (
      await app.request("/api/apps/books/chats", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ agentId: "librarian" }),
      })
    ).json()) as { id: string };

    // 8001 caratteri -> 413 dal middleware prima ancora di acquisire la sessione
    // (nota: rateLimitMessages gira prima del lengthCap, quindi consuma 1 token del burst da 3)
    const overCap = await app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ content: "x".repeat(8001) }),
    });
    expect(overCap.status).toBe(413);

    // I restanti 2 token del burst da 3 (compreso il confine esatto 8000) -> 200; la 4a richiesta -> 429
    for (let i = 0; i < 2; i++) {
      const ok = await app.request(`/api/chats/${chat.id}/messages`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ content: i === 0 ? "x".repeat(8000) : `msg-${i}` }),
      });
      expect(ok.status).toBe(200);
      await ok.text();
    }

    const throttled = await app.request(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ content: "quarta richiesta" }),
    });
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBeString();
    const err = (await throttled.json()) as { code: string };
    expect(err.code).toBe("RATE_LIMITED");
  });

  test("fixture Google Books (casi brutti: senza copertina/ISBN, inglese, Audio-eBook, doppione, fallback stadio 2)", async () => {
    const fetchImpl = createGoogleBooksFixtureFetch();

    // Il nome della rosa: Bompiani completo batte edizione 1980 senza copertina/ISBN e guida "Analisi del libro"
    const eco = await searchGoogleBooks(
      { query: "Il nome della rosa", author: "Eco" },
      { apiKey: "test-key", fetchImpl },
    );
    expect(eco[0]!.externalId).toBe("5A_YDwAAQBAJ");
    // adkHAQAAIAAJ (senza copertina/ISBN/sinossi) e analisi-nome-rosa (-5 guida) stanno sotto 5A_YDwAAQBAJ
    expect(eco.map((b) => b.externalId)).toContain("adkHAQAAIAAJ");
    expect(eco.map((b) => b.externalId)).toContain("analisi-nome-rosa");

    // La coscienza di Zeno: Feltrinelli batte doppione ebook e Audio-eBook
    const zeno = await searchGoogleBooks(
      { query: "La coscienza di Zeno", author: "Svevo" },
      { apiKey: "test-key", fetchImpl },
    );
    expect(zeno[0]!.externalId).toBe("KCPYWNxtDNcC");
    expect(zeno.map((b) => b.externalId)).toContain("LopXAwAAQBAJ");
    expect(zeno.map((b) => b.externalId)).toContain("zeno-ebook-dup");

    // Norwegian Wood: Einaudi IT batte Random House EN
    const nw = await searchGoogleBooks(
      { query: "Norwegian Wood", author: "Murakami" },
      { apiKey: "test-key", fetchImpl },
    );
    expect(nw[0]!.externalId).toBe("HU5O_l8XGyMC");

    // Dune: stadio 1 (langRestrict=it) vuoto -> fallback stadio 2 trova edizione EN
    const dune = await searchGoogleBooks(
      { query: "Dune", author: "Herbert" },
      { apiKey: "test-key", fetchImpl },
    );
    expect(dune).toHaveLength(1);
    expect(dune[0]!.externalId).toBe("T2qR0QEACAAJ");

    // Placeholder copertina piccolo (< 2500 B, max-age=30) viene scartato all'upsert
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();
    tdb.seedInstances();
    const svc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl,
    });
    const bookWithPlaceholder: BookItem = await svc.upsertFromHitl("inst-books-user-a", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: null,
      metadata: {
        externalId: "zeno-ebook-dup",
        title: "La coscienza di Zeno",
        authors: ["Italo Svevo"],
        coverUrl:
          "https://books.google.com/books/content?id=wE8_DwAAQBAJ&printsec=frontcover&img=1&zoom=2",
      },
    });
    expect(bookWithPlaceholder.coverUrl).toBeNull();
  });
});
