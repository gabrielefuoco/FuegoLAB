import { afterEach, describe, expect, test } from "bun:test";
import type { BookItem, BookUpsertPayload } from "@fuegolab/shared/books";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createBooksBackendApp } from "@plugins/books/server";
import { createBooksService } from "@plugins/books/server/booksService";
import { ensureDefaultInstance } from "../../instances";
import { apiTokens, chatSessions, user as userTable } from "../../db/schema";
import { createHitlRoutes, proposePendingAction } from "../../hitl";
import { errorHandler, jsonError, notFoundHandler } from "../../http/errors";
import { requestLogger } from "../../http/logger";
import {
  SOLARIS_CANDIDATE,
  VALID_JPEG_BYTES,
  createGoogleBooksFixtureFetch,
} from "../../testing/booksFixtures";
import { createTempTestDb, fullTestSchema } from "../../testing/db";
import { createTestRegistry } from "../../testing/fakeApp";
import { createAuth, createRequireAuth } from "../createAuth";
import { createTokenRoutes } from "../tokenRoutes";
import {
  constantTimeHashEqual,
  createApiToken,
  generateApiToken,
  hashApiToken,
  LEGACY_TOKEN_PREFIX,
  parseBearerHeader,
  TOKEN_PREFIX,
} from "../tokens";
import type { AppEnv } from "../types";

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

function buildTokenTestApp(initialNow = new Date("2026-12-09T12:00:00.000Z")) {
  let currentNow = new Date(initialNow.getTime());
  const now = () => new Date(currentNow.getTime());
  const advanceMs = (ms: number) => {
    currentNow = new Date(currentNow.getTime() + ms);
  };

  const tdb = createTempTestDb({ fileBacked: true });
  cleanups.push(tdb.cleanup);

  const auth = createAuth({
    db: tdb.db,
    schema: fullTestSchema,
    secret: "test-secret-di-almeno-32-caratteri-per-better-auth",
    baseURL: "http://127.0.0.1:3000",
    trustedOrigins: ["http://127.0.0.1:3000"],
    signupMode: "open",
  });

  const fixtureFetch = createGoogleBooksFixtureFetch();
  const booksApp = createBooksBackendApp({
    db: tdb.booksDb,
    coversRoot: tdb.coversRoot,
    fetchImpl: async () =>
      new Response(VALID_JPEG_BYTES, {
        status: 200,
        headers: { "cache-control": "private, max-age=86400" },
      }),
  });
  const registry = createTestRegistry([booksApp]);

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  app.use("*", requestLogger);
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

  const api = new Hono<AppEnv>();
  api.use("*", createRequireAuth(auth, { db: tdb.db, now }));
  api.route("/", createTokenRoutes({ db: tdb.db, now }));
  api.route(
    "/",
    createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
  );
  booksApp.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  async function signUpUser(email: string, name: string) {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "password-sicura-123",
        name,
      }),
    });
    expect(res.status).toBe(200);
    const cookie = extractSessionCookie(res);
    const body = (await res.json()) as { user: { id: string; email: string } };
    return { userId: body.user.id, email: body.user.email, cookie };
  }

  return { app, tdb, now, advanceMs, fixtureFetch, signUpUser };
}

describe("API Tokens (ticket 034)", () => {
  test("creazione restituisce il token fuego_ una sola volta; GET /api/tokens non espone token né hash; DB salva solo SHA-256", async () => {
    const { app, tdb, signUpUser } = buildTokenTestApp();
    const alice = await signUpUser("alice@example.com", "Alice");

    const createRes = await app.request("/api/tokens", {
      method: "POST",
      headers: {
        cookie: alice.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: "Agente CLI",
        scopes: ["read"],
        expiresInDays: 30,
      }),
    });
    expect(createRes.status).toBe(201);

    const created = (await createRes.json()) as {
      id: string;
      name: string;
      token: string;
      scopes: string[];
      lastUsedAt: string | null;
      expiresAt: string | null;
      revokedAt: string | null;
      createdAt: string;
    };

    expect(created.name).toBe("Agente CLI");
    expect(created.scopes).toEqual(["read"]);
    expect(created.lastUsedAt).toBeNull();
    expect(created.revokedAt).toBeNull();
    expect(created.expiresAt).not.toBeNull();
    expect(created.token.startsWith("fuego_")).toBe(true);
    // 32 byte casuali in base64url => 43 char + 4 char prefisso = 47 char
    expect(created.token.length).toBeGreaterThanOrEqual(47);
    expect((created as Record<string, unknown>).tokenHash).toBeUndefined();

    // Verifica sul DB: solo l'hash SHA-256, mai il token in chiaro
    const [dbRow] = tdb.db
      .select()
      .from(apiTokens)
      .where(eq(apiTokens.id, created.id))
      .all();
    expect(dbRow).toBeDefined();
    expect(dbRow!.tokenHash).not.toBe(created.token);
    expect(dbRow!.tokenHash).toBe(hashApiToken(created.token));

    // Indice univoco su token_hash impedisce duplicati
    expect(() =>
      tdb.db
        .insert(apiTokens)
        .values({
          id: "dup-token-id",
          userId: alice.userId,
          name: "Duplicato",
          tokenHash: dbRow!.tokenHash,
          scopes: '["read"]',
          createdAt: new Date(),
        })
        .run(),
    ).toThrow();

    // GET /api/tokens non contiene né token né tokenHash
    const listRes = await app.request("/api/tokens", {
      headers: { cookie: alice.cookie },
    });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(created.token);
    expect(listText).not.toContain(dbRow!.tokenHash);

    const list = JSON.parse(listText) as Array<Record<string, unknown>>;
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(created.id);
    expect(list[0]!.name).toBe("Agente CLI");
    expect(list[0]!.token).toBeUndefined();
    expect(list[0]!.tokenHash).toBeUndefined();
  });

  test("validazione input POST /api/tokens e blocco se chiamato con Bearer token invece che sessione", async () => {
    const { app, signUpUser } = buildTokenTestApp();
    const alice = await signUpUser("alice@example.com", "Alice");

    // Senza auth -> 401
    expect(
      (
        await app.request("/api/tokens", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "X", scopes: ["read"] }),
        })
      ).status,
    ).toBe(401);

    // Payload non validi -> 400 VALIDATION
    for (const badBody of [
      { name: "   ", scopes: ["read"] },
      { name: "Valid", scopes: [] },
      { name: "Valid", scopes: ["admin"] },
      { name: "Valid", scopes: ["read"], expiresInDays: 0 },
      { name: "Valid", scopes: ["read"], expiresInDays: 1.5 },
      { name: "Valid", scopes: ["read"], extraField: true },
    ]) {
      const badRes = await app.request("/api/tokens", {
        method: "POST",
        headers: { cookie: alice.cookie, "content-type": "application/json" },
        body: JSON.stringify(badBody),
      });
      expect(badRes.status).toBe(400);
      const err = (await badRes.json()) as { code: string };
      expect(err.code).toBe("VALIDATION");
    }

    // Crea un token read+write con sessione, poi prova a usarlo su /api/tokens -> 403 FORBIDDEN
    const createRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Full", scopes: ["read", "write"] }),
    });
    const { id, token } = (await createRes.json()) as {
      id: string;
      token: string;
    };

    const postWithToken = await app.request("/api/tokens", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Escalation", scopes: ["read", "write"] }),
    });
    expect(postWithToken.status).toBe(403);
    expect(((await postWithToken.json()) as { code: string }).code).toBe(
      "FORBIDDEN",
    );

    const getWithToken = await app.request("/api/tokens", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(getWithToken.status).toBe(403);

    const delWithToken = await app.request(`/api/tokens/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delWithToken.status).toBe(403);
  });

  test("Bearer valido su GET /api/books -> 200; revocato -> 401; scaduto -> 401; header malformato -> 401 (no fallback cookie)", async () => {
    const { app, tdb, advanceMs, signUpUser } = buildTokenTestApp(
      new Date("2026-12-09T10:00:00.000Z"),
    );
    const alice = await signUpUser("alice@example.com", "Alice");

    const booksSvc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: async () => new Response(VALID_JPEG_BYTES, { status: 200 }),
    });
    const aliceInstance = ensureDefaultInstance(tdb.db, {
      userId: alice.userId,
      appId: "books",
    })!;
    await booksSvc.upsertFromHitl(aliceInstance.id, {
      mode: "add",
      status: "read",
      rating: 9,
      readAt: "2026-12-01",
      notes: "Capolavoro",
      metadata: SOLARIS_CANDIDATE,
    });

    // Token con scadenza 1 giorno
    const createRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Reader",
        scopes: ["read"],
        expiresInDays: 1,
      }),
    });
    const created = (await createRes.json()) as { id: string; token: string };

    // 1. Bearer valido -> 200 + dati di Alice
    const okRes = await app.request("/api/books", {
      headers: { authorization: `Bearer ${created.token}` },
    });
    expect(okRes.status).toBe(200);
    const books = (await okRes.json()) as BookItem[];
    expect(books).toHaveLength(1);
    expect(books[0]!.title).toBe(SOLARIS_CANDIDATE.title);

    // 2. Header malformati / token sconosciuto (ANCHE con cookie valido!) -> 401, mai fallback al cookie
    for (const badAuth of [
      "",
      "Basic dXNlcjpwYXNz",
      "Bearer",
      "Bearer ",
      "Bearer not_prefixed_token",
      "Bearer pos_",
      `Bearer ${created.token} extra`,
      "Bearer pos_0000000000000000000000000000000000000000000",
    ]) {
      const badRes = await app.request("/api/books", {
        headers: {
          authorization: badAuth,
          cookie: alice.cookie,
        },
      });
      expect(badRes.status).toBe(401);
      const err = (await badRes.json()) as { code: string };
      expect(err.code).toBe("UNAUTHENTICATED");
    }

    // 3. Token scaduto -> 401 (anche con cookie valido presente)
    advanceMs(24 * 60 * 60 * 1000 + 1000);
    const expiredRes = await app.request("/api/books", {
      headers: {
        authorization: `Bearer ${created.token}`,
        cookie: alice.cookie,
      },
    });
    expect(expiredRes.status).toBe(401);

    // 4. Token non scaduto ma revocato -> 401
    const secondRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Revocable", scopes: ["read"] }),
    });
    const second = (await secondRes.json()) as { id: string; token: string };

    const delRes = await app.request(`/api/tokens/${second.id}`, {
      method: "DELETE",
      headers: { cookie: alice.cookie },
    });
    expect(delRes.status).toBe(200);

    const revokedRes = await app.request("/api/books", {
      headers: {
        authorization: `Bearer ${second.token}`,
        cookie: alice.cookie,
      },
    });
    expect(revokedRes.status).toBe(401);
  });

  test("token legacy pos_ emesso prima della rinomina autentica ancora; i nuovi token usano fuego_", async () => {
    const { app, tdb, signUpUser } = buildTokenTestApp();
    const alice = await signUpUser("legacy@example.com", "Legacy");

    const legacyToken = `${LEGACY_TOKEN_PREFIX}token_emesso_prima_della_rinomina`;
    tdb.db
      .insert(apiTokens)
      .values({
        id: crypto.randomUUID(),
        userId: alice.userId,
        name: "CLI legacy",
        tokenHash: hashApiToken(legacyToken),
        scopes: JSON.stringify(["read"]),
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date(),
      })
      .run();

    // Il vecchio token continua a funzionare...
    const legacyRes = await app.request("/api/books", {
      headers: { authorization: `Bearer ${legacyToken}` },
    });
    expect(legacyRes.status).toBe(200);

    // ...e i token nuovi nascono con il prefisso fuego_
    const createRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Nuovo", scopes: ["read"] }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { token: string };
    expect(created.token.startsWith(TOKEN_PREFIX)).toBe(true);
  });

  test("parseBearerHeader accetta fuego_ e il legacy pos_, rifiuta tutto il resto", () => {
    const fresh = generateApiToken().token;
    expect(fresh.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(parseBearerHeader(`Bearer ${fresh}`)).toBe(fresh);
    expect(parseBearerHeader(`Bearer ${LEGACY_TOKEN_PREFIX}abcdef123`)).toBe(
      `${LEGACY_TOKEN_PREFIX}abcdef123`,
    );

    for (const badHeader of [
      "",
      "Basic dXNlcjpwYXNz",
      "Bearer",
      "Bearer ",
      "Bearer not_prefixed_token",
      "Bearer pos_",
      "Bearer fuego_",
      `Bearer ${fresh} extra`,
    ]) {
      expect(parseBearerHeader(badHeader)).toBeNull();
    }
  });

  test("scope enforcement: token read su POST /api/actions/:id/confirm -> 403 FORBIDDEN_SCOPE mentre GET funziona; read+write conferma", async () => {
    const { app, tdb, signUpUser } = buildTokenTestApp();
    const alice = await signUpUser("alice@example.com", "Alice");

    tdb.db
      .insert(chatSessions)
      .values({
        id: "chat-scope-1",
        userId: alice.userId,
        appId: "books",
        agentId: "librarian",
        title: "Scope test",
        piSessionPath: `${alice.userId}/books/librarian/chat-scope-1`,
        archived: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();

    const { action } = await proposePendingAction(
      {
        userId: alice.userId,
        appId: "books",
        chatId: "chat-scope-1",
        turnId: "turn-scope-1",
        actionType: "book.upsert",
        payload: {
          mode: "add",
          status: "read",
          rating: 8,
          readAt: "2026-12-01",
          notes: null,
          metadata: SOLARIS_CANDIDATE,
        } satisfies BookUpsertPayload,
      },
      { database: tdb.hitlDb },
    );

    // Token solo read
    const readRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "ReadOnly", scopes: ["read"] }),
    });
    const readToken = ((await readRes.json()) as { token: string }).token;

    // GET funziona
    const getBooks = await app.request("/api/books", {
      headers: { authorization: `Bearer ${readToken}` },
    });
    expect(getBooks.status).toBe(200);

    // POST /api/actions/:id/confirm con token read -> 403 FORBIDDEN_SCOPE
    const confirmForbidden = await app.request(
      `/api/actions/${action.id}/confirm`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${readToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ payload: action.payload }),
      },
    );
    expect(confirmForbidden.status).toBe(403);
    const forbiddenErr = (await confirmForbidden.json()) as { code: string };
    expect(forbiddenErr.code).toBe("FORBIDDEN_SCOPE");

    // Anche PATCH e DELETE rifiutati con 403 FORBIDDEN_SCOPE
    expect(
      (
        await app.request("/api/books/nonexistent", {
          method: "PATCH",
          headers: {
            authorization: `Bearer ${readToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ rating: 7 }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await app.request("/api/books/nonexistent", {
          method: "DELETE",
          headers: { authorization: `Bearer ${readToken}` },
        })
      ).status,
    ).toBe(403);

    // Token con read+write può confermare
    const rwRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "ReadWrite", scopes: ["read", "write"] }),
    });
    const rwToken = ((await rwRes.json()) as { token: string }).token;

    const confirmOk = await app.request(`/api/actions/${action.id}/confirm`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${rwToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ payload: action.payload }),
    });
    expect(confirmOk.status).toBe(200);

    // Token solo write: GET rifiutato con 403 FORBIDDEN_SCOPE
    const wRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "WriteOnly", scopes: ["write"] }),
    });
    const wToken = ((await wRes.json()) as { token: string }).token;

    const getWithWriteOnly = await app.request("/api/books", {
      headers: { authorization: `Bearer ${wToken}` },
    });
    expect(getWithWriteOnly.status).toBe(403);
  });

  test("lastUsedAt viene aggiornato dopo l'uso del token", async () => {
    const t0 = new Date("2026-12-09T10:00:00.000Z");
    const { app, advanceMs, signUpUser } = buildTokenTestApp(t0);
    const alice = await signUpUser("alice@example.com", "Alice");

    const createRes = await app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "CLI", scopes: ["read"] }),
    });
    const created = (await createRes.json()) as {
      id: string;
      token: string;
      lastUsedAt: string | null;
    };
    expect(created.lastUsedAt).toBeNull();

    advanceMs(5 * 60 * 1000);
    const useRes = await app.request("/api/books", {
      headers: { authorization: `Bearer ${created.token}` },
    });
    expect(useRes.status).toBe(200);

    const listRes = await app.request("/api/tokens", {
      headers: { cookie: alice.cookie },
    });
    const list = (await listRes.json()) as Array<{
      id: string;
      lastUsedAt: string | null;
    }>;
    expect(list[0]!.lastUsedAt).toBe("2026-12-09T10:05:00.000Z");
  });

  test("isolamento multi-utente A/B su Bearer token e revoca, più cascade su delete user", async () => {
    const { app, tdb, signUpUser } = buildTokenTestApp();
    const alice = await signUpUser("alice@example.com", "Alice");
    const bob = await signUpUser("bob@example.com", "Bob");

    const booksSvc = createBooksService({
      db: tdb.booksDb,
      coversRoot: tdb.coversRoot,
      fetchImpl: async () => new Response(VALID_JPEG_BYTES, { status: 200 }),
    });
    const bobInstance = ensureDefaultInstance(tdb.db, {
      userId: bob.userId,
      appId: "books",
    })!;
    const bobBook = await booksSvc.upsertFromHitl(bobInstance.id, {
      mode: "add",
      status: "read",
      rating: 10,
      readAt: "2026-12-01",
      notes: "Segreto di Bob",
      metadata: SOLARIS_CANDIDATE,
    });

    const aliceTokenDto = createApiToken(tdb.db, {
      userId: alice.userId,
      name: "Alice CLI",
      scopes: ["read", "write"],
    });
    const bobTokenDto = createApiToken(tdb.db, {
      userId: bob.userId,
      name: "Bob CLI",
      scopes: ["read"],
    });

    // Il token di Alice non vede i libri di Bob né può modificarli/cancellarli
    const aliceList = await app.request("/api/books", {
      headers: { authorization: `Bearer ${aliceTokenDto.token}` },
    });
    expect(aliceList.status).toBe(200);
    expect(await aliceList.json()).toEqual([]);

    expect(
      (
        await app.request(`/api/books/${bobBook.id}`, {
          method: "PATCH",
          headers: {
            authorization: `Bearer ${aliceTokenDto.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ rating: 1 }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/books/${bobBook.id}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${aliceTokenDto.token}` },
        })
      ).status,
    ).toBe(404);

    // Alice non vede e non può revocare il token di Bob
    const aliceTokensRes = await app.request("/api/tokens", {
      headers: { cookie: alice.cookie },
    });
    const aliceTokens = (await aliceTokensRes.json()) as Array<{ id: string }>;
    expect(aliceTokens.map((t) => t.id)).toEqual([aliceTokenDto.id]);

    expect(
      (
        await app.request(`/api/tokens/${bobTokenDto.id}`, {
          method: "DELETE",
          headers: { cookie: alice.cookie },
        })
      ).status,
    ).toBe(404);

    // Il token di Bob resta valido
    const bobBooks = await app.request("/api/books", {
      headers: { authorization: `Bearer ${bobTokenDto.token}` },
    });
    expect(bobBooks.status).toBe(200);
    expect((await bobBooks.json()) as BookItem[]).toHaveLength(1);

    // Cascade delete: cancellando Alice vengono eliminati anche i suoi api_tokens
    tdb.db.delete(userTable).where(eq(userTable.id, alice.userId)).run();
    const remainingAliceTokens = tdb.db
      .select()
      .from(apiTokens)
      .where(eq(apiTokens.userId, alice.userId))
      .all();
    expect(remainingAliceTokens).toHaveLength(0);
  });

  test("confronto hash in tempo costante e mai alcun token in chiaro nei log", async () => {
    const h1 = hashApiToken("fuego_test_token_1");
    const h2 = hashApiToken("fuego_test_token_2");
    expect(constantTimeHashEqual(h1, h1)).toBe(true);
    expect(constantTimeHashEqual(h1, h2)).toBe(false);
    expect(constantTimeHashEqual(h1, "short")).toBe(false);

    const capturedLogs: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => String(a)).join(" "));
    };
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => String(a)).join(" "));
    };

    try {
      const { app, signUpUser } = buildTokenTestApp();
      const alice = await signUpUser("alice@example.com", "Alice");

      const createRes = await app.request("/api/tokens", {
        method: "POST",
        headers: { cookie: alice.cookie, "content-type": "application/json" },
        body: JSON.stringify({ name: "LogAudit", scopes: ["read"] }),
      });
      const { token } = (await createRes.json()) as { token: string };

      await app.request("/api/books", {
        headers: { authorization: `Bearer ${token}` },
      });
      await app.request("/api/books/123", {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      await app.request("/api/books", {
        headers: { authorization: "Bearer pos_fake_invalid_token_12345" },
      });

      const joined = capturedLogs.join("\n");
      expect(joined).not.toContain(token);
      expect(joined).not.toContain("pos_fake_invalid_token_12345");
      expect(joined).not.toContain("Bearer ");

      // Verifica che il logger registri requestId, path, userId ed esito (status)
      const parsedEntries = capturedLogs
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .filter((e): e is Record<string, unknown> => e !== null && "path" in e);

      const booksGetLog = parsedEntries.find(
        (e) => e.path === "/api/books" && e.status === 200,
      );
      expect(booksGetLog).toBeDefined();
      expect(typeof booksGetLog!.requestId).toBe("string");
      expect(booksGetLog!.userId).toBe(alice.userId);

      const booksDelForbiddenLog = parsedEntries.find(
        (e) => e.path === "/api/books/123" && e.status === 403,
      );
      expect(booksDelForbiddenLog).toBeDefined();
      expect(booksDelForbiddenLog!.userId).toBe(alice.userId);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  });
});
