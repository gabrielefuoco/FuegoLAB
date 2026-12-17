import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { isPlaceholderCover, setCoverProbe } from "../googleBooks";

const realProbe = isPlaceholderCover;
import type { BookItem, BookUpsertPayload } from "@fuegolab/shared/books";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { createHitlRoutes, type HitlDatabase } from "@core/hitl";
import { errorHandler, jsonError } from "@core/http/errors";
import { getBackendApp } from "@core/registry";
import type { ToolContext } from "@core/registry/types";
import { books } from "../schema";
import {
  GoogleBooksError,
  createBooksBackendApp,
  createBooksService,
  createBooksTools,
  dedupeKey,
  downloadCoverLocally,
  scoreCandidate,
  searchGoogleBooks,
  type BooksDatabase,
  type FetchLike,
} from "../index";
import { LIBRARIAN_SYSTEM_PROMPT } from "../prompt";

const schema = { ...coreSchema, books };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const WEBP_MAGIC = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function makeImageBytes(magic: Uint8Array, totalSize = 3500): ArrayBuffer {
  const out = new Uint8Array(new ArrayBuffer(totalSize));
  out.set(magic, 0);
  return out.buffer;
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
  } as SessionUser;
}

interface TestHarness {
  tempDir: string;
  coversRoot: string;
  sqlite: Database;
  db: BooksDatabase;
  hitlDb: HitlDatabase;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function createHarness(): TestHarness {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-books-test-"));
  const coversRoot = path.join(tempDir, "covers");
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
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

  db.insert(coreSchema.instances)
    .values([
      { id: "user-a", appId: "books", name: "La mia libreria", createdAt: now },
      { id: "user-b", appId: "books", name: "La mia libreria", createdAt: now },
    ])
    .run();

  // La proposta HITL è dell'istanza (ticket 174): chi conferma deve esserne membro.
  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "user-a", userId: "user-a", role: "owner" },
      { instanceId: "user-b", userId: "user-b", role: "owner" },
    ])
    .run();

  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-a",
      userId: "user-a",
      instanceId: "user-a",
      appId: "books",
      agentId: "librarian",
      title: "Libri",
      piSessionPath: "user-a/books/librarian/chat-a",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-b",
      userId: "user-b",
      instanceId: "user-b",
      appId: "books",
      agentId: "librarian",
      title: "Libri B",
      piSessionPath: "user-b/books/librarian/chat-b",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const cleanup = () => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };
  cleanups.push(cleanup);

  return {
    tempDir,
    coversRoot,
    sqlite,
    db: db as unknown as BooksDatabase,
    hitlDb: db as unknown as HitlDatabase,
    cleanup,
  };
}

function createTestServer(
  harness: TestHarness,
  options: { fetchImpl?: FetchLike; requireCookieHeader?: boolean } = {},
) {
  const appDef = createBooksBackendApp({
    db: harness.db,
    coversRoot: harness.coversRoot,
    fetchImpl: options.fetchImpl,
    // Nei test l'id dell'istanza coincide con quello dell'utente (le istanze sono
    // seminate in createHarness): le rotte usano lo stesso scope dei service.
    resolveInstance: ({ userId }) => userId,
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    if (options.requireCookieHeader && !c.req.header("cookie")) {
      return jsonError(c, "UNAUTHENTICATED", "Autenticazione richiesta", 401);
    }
    const userId =
      c.req.header("x-test-user") ??
      c.req.header("cookie")?.match(/user=([^;]+)/)?.[1] ??
      "user-a";
    c.set("user", makeFakeUser(userId));
    await next();
  });

  api.route(
    "/",
    createHitlRoutes({
      database: harness.hitlDb,
      getApp: (appId) => (appId === "books" ? appDef : undefined),
    }),
  );
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  return { app, appDef };
}

describe("Google Books search & ranking", () => {
  test("L'amica geniale (author Ferrante) mette Vol. 1 al primo posto sopra Vol. 3 e guide", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "TOcoCwAAQBAJ",
              volumeInfo: {
                title: "Storia di chi fugge e di chi resta",
                authors: ["Elena Ferrante"],
                publishedDate: "2013-10-15",
                description: "Terzo volume della quadrilogia.",
                language: "it",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9788866324485" },
                ],
                imageLinks: {
                  thumbnail:
                    "http://books.google.com/books/content?id=TOcoCwAAQBAJ&printsec=frontcover&img=1&zoom=1&edge=curl",
                },
              },
            },
            {
              id: "guide-1",
              volumeInfo: {
                title: "L'amica geniale (Analisi del libro)",
                authors: ["Guide Studio"],
                publishedDate: "2020",
                description: "Riassunto e analisi.",
                language: "it",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9780000000001" },
                ],
                imageLinks: {
                  thumbnail:
                    "https://books.google.com/books/content?id=guide-1&printsec=frontcover&img=1&zoom=1",
                },
              },
            },
            {
              id: "m9woCwAAQBAJ",
              volumeInfo: {
                title: "L'amica geniale",
                subtitle: "Infanzia, adolescenza",
                authors: ["Elena Ferrante"],
                publishedDate: "2011",
                description: "Primo volume della serie di Elena Ferrante.",
                language: "it",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9788866320326" },
                ],
                imageLinks: {
                  thumbnail:
                    "http://books.google.com/books/content?id=m9woCwAAQBAJ&printsec=frontcover&img=1&zoom=1&edge=curl",
                },
              },
            },
            // Duplicato externalId per verificare dedup dopo ranking
            {
              id: "m9woCwAAQBAJ",
              volumeInfo: {
                title: "L'amica geniale",
                authors: ["Elena Ferrante"],
                language: "en",
              },
            },
          ],
        }),
      { status: 200 },
    );
    };

    const results = await searchGoogleBooks(
      { query: "L'amica geniale", author: "Ferrante", maxResults: 5 },
      { apiKey: "test-key", fetchImpl: mockFetch },
    );

    expect(requestedUrls).toHaveLength(1);
    const parsedUrl = new URL(requestedUrls[0]!);
    expect(parsedUrl.searchParams.get("q")).toBe(
      "L'amica geniale inauthor:Ferrante",
    );
    expect(parsedUrl.searchParams.get("printType")).toBe("books");
    expect(parsedUrl.searchParams.get("langRestrict")).toBe("it");

    expect(results[0]!.externalId).toBe("m9woCwAAQBAJ");
    expect(results[0]!.coverUrl).toBe(
      "https://books.google.com/books/content?id=m9woCwAAQBAJ&printsec=frontcover&img=1&zoom=2",
    );
    expect(results.filter((r) => r.externalId === "m9woCwAAQBAJ")).toHaveLength(
      1,
    );
    // Vol. 1 (18) > Vol. 3 (15) > Analisi del libro (13)
    expect(results.map((r) => r.externalId)).toEqual([
      "m9woCwAAQBAJ",
      "TOcoCwAAQBAJ",
      "guide-1",
    ]);
  });

  test("La coscienza di Zeno non sceglie Audio-eBook né E-text come prima proposta", async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: "LopXAwAAQBAJ",
              volumeInfo: {
                title: "La coscienza di Zeno (Audio-eBook)",
                authors: ["Italo Svevo"],
                publishedDate: "2014",
                description: "Audiolibro integrale con testo.",
                language: "it",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9788898431111" },
                ],
                imageLinks: {
                  thumbnail:
                    "https://books.google.com/books/content?id=LopXAwAAQBAJ&printsec=frontcover&img=1&zoom=1",
                },
              },
            },
            {
              id: "etext-zeno",
              volumeInfo: {
                title: "La coscienza di Zeno",
                authors: ["Italo Svevo"],
                publishedDate: "2012",
                description: "Edizione E-text gratuita.",
                language: "it",
                // tipico E-text senza ISBN-13
                imageLinks: {
                  thumbnail:
                    "https://books.google.com/books/content?id=etext-zeno&printsec=frontcover&img=1&zoom=1",
                },
              },
            },
            {
              id: "KCPYWNxtDNcC",
              volumeInfo: {
                title: "La coscienza di Zeno",
                authors: ["Italo Svevo"],
                publishedDate: "2002",
                language: "it",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9788807820830" },
                ],
                imageLinks: {
                  thumbnail:
                    "https://books.google.com/books/content?id=KCPYWNxtDNcC&printsec=frontcover&img=1&zoom=1",
                },
              },
            },
          ],
        }),
      { status: 200 },
    );

    const results = await searchGoogleBooks(
      { query: "La coscienza di Zeno" },
      { apiKey: "test-key", fetchImpl: mockFetch },
    );

    expect(results[0]!.externalId).toBe("KCPYWNxtDNcC");
    expect(results[0]!.title).not.toContain("Audio-eBook");
    expect(results[0]!.externalId).not.toBe("etext-zeno");
    expect(
      scoreCandidate(results[0]!, "it", "La coscienza di Zeno"),
    ).toBe(16);
  });

  test("fallback allo stadio 2 senza langRestrict quando stadio 1 è vuoto e propagazione AbortSignal", async () => {
    const calls: string[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      calls.push(String(input));
      if (calls.length === 1) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      expect(init?.signal).toBeDefined();
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "irHPywEACAAJ",
              volumeInfo: {
                title: "Dune",
                authors: ["Frank Herbert"],
                publishedDate: "2019",
                language: "en",
                industryIdentifiers: [
                  { type: "ISBN_13", identifier: "9788834739679" },
                ],
              },
            },
          ],
        }),
      { status: 200 },
    );
    };

    const results = await searchGoogleBooks(
      { query: "Dune", author: "Herbert" },
      { apiKey: "test-key", fetchImpl: mockFetch },
    );
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]!).searchParams.get("langRestrict")).toBe("it");
    expect(new URL(calls[1]!).searchParams.has("langRestrict")).toBe(false);
    expect(results).toHaveLength(1);

    // AbortSignal già abortito dal tool execute
    const ac = new AbortController();
    ac.abort();
    await expect(
      searchGoogleBooks(
        { query: "Dune", signal: ac.signal },
        { apiKey: "test-key", fetchImpl: mockFetch },
      ),
    ).rejects.toThrow(GoogleBooksError);
  });

  test("ricerca senza API key o con HTTP 429/403 lancia GoogleBooksError (mai lista vuota)", async () => {
    const prevKey = process.env.GOOGLE_BOOKS_API_KEY;
    delete process.env.GOOGLE_BOOKS_API_KEY;
    try {
      let caught: unknown;
      try {
        await searchGoogleBooks({ query: "Solaris" });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(GoogleBooksError);
      expect((caught as GoogleBooksError).code).toBe("MISSING_API_KEY");
      expect((caught as GoogleBooksError).message).toContain(
        "quota esaurita o API key mancante",
      );
    } finally {
      if (prevKey !== undefined) process.env.GOOGLE_BOOKS_API_KEY = prevKey;
    }

    const fetch429: FetchLike = async () =>
      new Response(JSON.stringify({ error: { code: 429 } }), {
        status: 429,
      });

    await expect(
      searchGoogleBooks(
        { query: "Solaris" },
        { apiKey: "test-key", fetchImpl: fetch429 },
      ),
    ).rejects.toMatchObject({
      name: "GoogleBooksError",
      code: "QUOTA_EXCEEDED",
      status: 429,
    });
  });
});

describe("Books tools, HITL commit & deduplica", () => {
  // Le fixture usano id di volume finti: un HEAD verso Google vero risponderebbe col
  // placeholder. Qui il probe è neutralizzato, il filtro copertine ha test propri.
  beforeAll(() => setCoverProbe(async () => false));
  afterAll(() => setCoverProbe(realProbe));
  test("propose_book_actions con 3 libri crea 3 pending_actions nello stesso turnId e zero in books; confirm crea 3 libri e copertine", async () => {
    const harness = createHarness();
    const fetchCover: FetchLike = async () =>
      new Response(makeImageBytes(JPEG_MAGIC, 4096), {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, max-age=86400",
        },
      });

    const service = createBooksService({
      db: harness.db,
      coversRoot: harness.coversRoot,
      fetchImpl: fetchCover,
    });

    const emitted: PendingAction[] = [];
    const ctx: ToolContext = {
      userId: "user-a",
      instanceId: "user-a",
      appId: "books",
      agentId: "librarian",
      chatId: "chat-a",
      turnId: "turn-1",
      emitHitlProposed: (a) => emitted.push(a),
    };

    const tools = createBooksTools(ctx, {
      service,
      database: harness.hitlDb,
    });
    expect(tools.map((t) => t.name)).toEqual([
      "search_books",
      "get_library",
      "propose_book_actions",
      "propose_book_delete",
    ]);
    for (const tool of tools) {
      expect(tool.label.length).toBeGreaterThan(0);
    }

    const proposeTool = tools.find((t) => t.name === "propose_book_actions")!;
    const makeAction = (
      id: string,
      title: string,
      author: string,
      rating: number,
    ): BookUpsertPayload => ({
      mode: "add",
      status: "read",
      rating,
      readAt: "2026-12-08",
      notes: null,
      metadata: {
        externalId: id,
        isbn13: `978000000000${id.slice(-1)}`,
        title,
        authors: [author],
        publishedYear: 2020,
        categories: ["Narrativa"],
        description: "Sinossi",
        coverUrl: `https://books.google.com/books/content?id=${id}&printsec=frontcover&img=1&zoom=2`,
      },
    });

    const res = await proposeTool.execute(
      "tc-1",
      {
        actions: [
          makeAction("vol1", "Solaris", "Stanislaw Lem", 9),
          makeAction("vol2", "Dune", "Frank Herbert", 8),
          makeAction("vol3", "Le città invisibili", "Italo Calvino", 10),
        ],
      },
      undefined,
      undefined,
      {} as any,
    );

    const parsed = JSON.parse((res.content[0] as { text: string }).text);
    expect(parsed.status).toBe("pending_user_confirmation");
    expect(parsed.createdActionIds).toHaveLength(3);
    expect(emitted).toHaveLength(3);

    const pendingRows = harness.hitlDb
      .select()
      .from(coreSchema.pendingActions)
      .where(eq(coreSchema.pendingActions.turnId, "turn-1"))
      .all();
    expect(pendingRows).toHaveLength(3);

    // Zero righe in books prima della conferma HITL
    expect(service.listSync("user-a")).toHaveLength(0);

    // Conferma tutte e 3 tramite motore HITL reale
    const { app } = createTestServer(harness, { fetchImpl: fetchCover });
    const confirmRes = await app.request("/api/actions/batch-confirm", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        items: emitted.map((a) => ({ id: a.id, payload: a.payload })),
      }),
    });
    expect(confirmRes.status).toBe(200);

    const saved = service.listSync("user-a");
    expect(saved).toHaveLength(3);
    for (const book of saved) {
      expect(book.coverUrl).toMatch(/^\/api\/books\/covers\/.+\.jpg$/);
      const coverFile = service.resolveCoverFilePath(
        "user-a",
        path.basename(book.coverUrl!),
      );
      expect(coverFile).not.toBeNull();
      expect(fs.existsSync(coverFile!)).toBe(true);
    }

    // Riproporre lo stesso libro (anche con accenti/spazi diversi e externalId diverso) aggiorna senza duplicare
    const ctx2: ToolContext = { ...ctx, turnId: "turn-2" };
    const tools2 = createBooksTools(ctx2, {
      service,
      database: harness.hitlDb,
    });
    const emitted2: PendingAction[] = [];
    ctx2.emitHitlProposed = (a) => emitted2.push(a);

    await tools2
      .find((t) => t.name === "propose_book_actions")!
      .execute(
        "tc-2",
        {
          actions: [
            {
              mode: "add",
              status: "read",
              rating: 9,
              readAt: "2026-12-09",
              notes: "Riletto",
              metadata: {
                externalId: "different-edition-id",
                title: "Le  citta   invisibili",
                authors: ["Italo   Calvino"],
                coverUrl: null,
              },
            },
          ],
        },
        undefined,
        undefined,
        {} as any,
      );

    const confirmDup = await app.request(
      `/api/actions/${emitted2[0]!.id}/confirm`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user-a",
        },
        body: JSON.stringify({ payload: emitted2[0]!.payload }),
      },
    );
    expect(confirmDup.status).toBe(200);
    expect(service.listSync("user-a")).toHaveLength(3);
  });

  test("due libri con stesso titolo/autore ma externalId nullo: il secondo aggiorna tramite dedupeKey, mai un secondo insert", async () => {
    const harness = createHarness();
    const { app } = createTestServer(harness);
    const service = createBooksService({
      db: harness.db,
      coversRoot: harness.coversRoot,
    });

    const emitted: PendingAction[] = [];
    const tools = createBooksTools(
      {
        userId: "user-a",
        instanceId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-a",
        turnId: "turn-null-ext",
        emitHitlProposed: (a) => emitted.push(a),
      },
      { service, database: harness.hitlDb },
    );
    const propose = tools.find((t) => t.name === "propose_book_actions")!;

    await propose.execute(
      "tc-1",
      {
        actions: [
          {
            mode: "add",
            status: "to_read",
            metadata: {
              externalId: null,
              title: "Il deserto dei Tartari",
              authors: ["Dino Buzzati"],
            },
          },
          {
            mode: "add",
            status: "read",
            rating: 9,
            readAt: "2026-12-09",
            metadata: {
              externalId: null,
              title: "Il deserto dei Tartari",
              authors: ["Dino Buzzati"],
            },
          },
        ],
      },
      undefined,
      undefined,
      {} as any,
    );

    expect(emitted).toHaveLength(2);
    const res1 = await app.request(`/api/actions/${emitted[0]!.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: emitted[0]!.payload }),
    });
    expect(res1.status).toBe(200);

    const res2 = await app.request(`/api/actions/${emitted[1]!.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: emitted[1]!.payload }),
    });
    expect(res2.status).toBe(200);

    const list = service.listSync("user-a");
    expect(list).toHaveLength(1);
    expect(list[0]!.status).toBe("read");
    expect(list[0]!.rating).toBe(9);
    expect(dedupeKey("Il deserto dei Tartari", ["Dino Buzzati"])).toBe(
      "il deserto dei tartari|dino buzzati",
    );
  });

  test("mode=update con bookId inesistente o altrui -> 409; payload invalido -> 400; book.delete rimuove riga e file", async () => {
    const harness = createHarness();
    const fetchCover: FetchLike = async () =>
      new Response(makeImageBytes(PNG_MAGIC, 3200), {
        status: 200,
        headers: { "cache-control": "private, max-age=86400" },
      });

    const { app } = createTestServer(harness, { fetchImpl: fetchCover });
    const service = createBooksService({
      db: harness.db,
      coversRoot: harness.coversRoot,
      fetchImpl: fetchCover,
    });

    const saved = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "read",
      rating: 8,
      readAt: "2026-12-01",
      notes: null,
      metadata: {
        externalId: "id-del",
        title: "1984",
        authors: ["George Orwell"],
        coverUrl:
          "https://books.google.com/books/content?id=id-del&printsec=frontcover&img=1&zoom=2",
      },
    });
    const coverName = path.basename(saved.coverUrl!);
    expect(service.resolveCoverFilePath("user-a", coverName)).not.toBeNull();

    // Update su bookId inesistente tramite motore HITL -> 409
    const emitted: PendingAction[] = [];
    const tools = createBooksTools(
      {
        userId: "user-b",
        instanceId: "user-b",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-b",
        turnId: "turn-err",
        emitHitlProposed: (a) => emitted.push(a),
      },
      { service, database: harness.hitlDb },
    );

    // Proposta valida di add, poi tamper client su mode=update con bookId di user-a
    const resPropose = await tools
      .find((t) => t.name === "propose_book_actions")!
      .execute(
        "tc-add",
        {
          actions: [
            {
              mode: "add",
              status: "read",
              metadata: { title: "1984", authors: ["George Orwell"] },
            },
          ],
        },
        undefined,
        undefined,
        {} as any,
      );
    const { createdActionIds } = JSON.parse(
      (resPropose.content[0] as { text: string }).text,
    );

    const tamperUpdate = await app.request(
      `/api/actions/${createdActionIds[0]}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-b" },
        body: JSON.stringify({
          payload: {
            mode: "update",
            bookId: saved.id,
            status: "read",
            rating: 5,
            readAt: "2026-12-09",
            notes: null,
            metadata: { title: "1984", authors: ["George Orwell"] },
          },
        }),
      },
    );
    expect(tamperUpdate.status).toBe(409);

    // Payload invalido -> 400
    const badPayload = await app.request(
      `/api/actions/${createdActionIds[0]}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-b" },
        body: JSON.stringify({
          payload: {
            mode: "add",
            status: "read",
            rating: 11,
            readAt: null,
            notes: null,
            metadata: { title: "1984", authors: ["George Orwell"] },
          },
        }),
      },
    );
    expect(badPayload.status).toBe(400);

    // propose_book_delete + confirm rimuove riga e file copertina
    const delEmitted: PendingAction[] = [];
    const toolsA = createBooksTools(
      {
        userId: "user-a",
        instanceId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-a",
        turnId: "turn-del",
        emitHitlProposed: (a) => delEmitted.push(a),
      },
      { service, database: harness.hitlDb },
    );
    await toolsA
      .find((t) => t.name === "propose_book_delete")!
      .execute(
        "tc-del",
        { bookId: saved.id, reason: "Doppio" },
        undefined,
        undefined,
        {} as any,
      );
    expect(delEmitted).toHaveLength(1);

    const confirmDel = await app.request(
      `/api/actions/${delEmitted[0]!.id}/confirm`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-a" },
        body: JSON.stringify({ payload: delEmitted[0]!.payload }),
      },
    );
    expect(confirmDel.status).toBe(200);
    expect(service.getByIdSync("user-a", saved.id)).toBeNull();
    expect(service.resolveCoverFilePath("user-a", coverName)).toBeNull();
  });

  test("get_library ordina dal più recente al più vecchio gestendo read_at e created_at ms", async () => {
    const harness = createHarness();
    const service = createBooksService({
      db: harness.db,
      coversRoot: harness.coversRoot,
    });

    const b1 = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "read",
      rating: 7,
      readAt: "2025-01-10",
      notes: null,
      metadata: { title: "Libro Vecchio", authors: ["Autore A"] },
    });
    const b2 = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: null,
      metadata: { title: "Libro Da Leggere Oggi", authors: ["Autore B"] },
    });
    const b3 = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "read",
      rating: 9,
      readAt: "2026-06-15",
      notes: "Ottimo",
      metadata: { title: "Libro Medio", authors: ["Autore C"] },
    });
    // Forza created_at di b2 a un giorno successivo a b3 per testare coalesce(read_at, date(created_at/1000, 'unixepoch'))
    harness.db
      .update(books)
      .set({ createdAt: new Date("2026-12-09T12:00:00Z") })
      .where(eq(books.id, b2.id))
      .run();

    const tools = createBooksTools(
      {
        userId: "user-a",
        instanceId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-a",
        turnId: "turn-ord",
        emitHitlProposed: () => {},
      },
      { service, database: harness.hitlDb },
    );

    const res = await tools
      .find((t) => t.name === "get_library")!
      .execute("tc-lib", {}, undefined, undefined, {} as any);
    const data = JSON.parse((res.content[0] as { text: string }).text);

    expect(data.totalMatched).toBe(3);
    expect(data.books.map((b: BookItem) => b.id)).toEqual([b2.id, b3.id, b1.id]);
    expect(data.books[0].description).toBeUndefined();
  });
});

describe("Cover download difese, magic bytes e placeholder", () => {
  test("scarta placeholder < 2500 B e placeholder con Cache-Control max-age <= 60", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-cover-test-"));
    cleanups.push(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    // < 2500 B
    const smallRes = await downloadCoverLocally(
      "user-a",
      "book-1",
      "https://books.google.com/books/content?id=x&printsec=frontcover&img=1&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () =>
          new Response(makeImageBytes(PNG_MAGIC, 1269), {
            status: 200,
            headers: { "cache-control": "private, max-age=86400" },
          }),
      },
    );
    expect(smallRes).toBeNull();

    // Cache-Control max-age=30 anche se > 2500 B (come zoom=2 placeholder 9103 B)
    const maxAgeRes = await downloadCoverLocally(
      "user-a",
      "book-2",
      "https://books.google.com/books/content?id=wE8_DwAAQBAJ&printsec=frontcover&img=1&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () =>
          new Response(makeImageBytes(PNG_MAGIC, 9103), {
            status: 200,
            headers: { "cache-control": "private, max-age=30" },
          }),
      },
    );
    expect(maxAgeRes).toBeNull();
  });

  test("valida magic bytes (ignora Content-Type), allowlist host, max 2 redirect, limite 2 MB e pulizia vecchi <bookId>.*", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-cover-sec-"));
    cleanups.push(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    // SVG spacciato per image/jpeg -> rifiutato
    const svgPayload = new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>${" ".repeat(3000)}`,
    ).buffer as ArrayBuffer;
    const svgRes = await downloadCoverLocally(
      "user-a",
      "book-svg",
      "https://books.google.com/books/content?id=svg&printsec=frontcover&img=1&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () =>
          new Response(svgPayload, {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
      },
    );
    expect(svgRes).toBeNull();

    // Host non in allowlist -> rifiutato senza chiamare fetch
    let calledEvil = false;
    const evilRes = await downloadCoverLocally(
      "user-a",
      "book-evil",
      "https://127.0.0.1/secret.jpg",
      {
        coversRoot: tempDir,
        fetchImpl: async () => {
          calledEvil = true;
          return new Response(makeImageBytes(JPEG_MAGIC, 3000), { status: 200 });
        },
      },
    );
    expect(evilRes).toBeNull();
    expect(calledEvil).toBe(false);

    // Redirect verso host non allowlisted -> bloccato
    const badRedirectRes = await downloadCoverLocally(
      "user-a",
      "book-redir-bad",
      "https://books.google.com/books/content?id=r&printsec=frontcover&img=1&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example.com/a.jpg" },
          }),
      },
    );
    expect(badRedirectRes).toBeNull();

    // Redirect consentito verso lh3.googleusercontent.com + JPEG -> OK, poi sostituito da WebP rimuovendo .jpg
    let hops = 0;
    const jpgSaved = await downloadCoverLocally(
      "user-a",
      "book-swap",
      "http://books.google.com/books/content?id=swap&zoom=1&edge=curl",
      {
        coversRoot: tempDir,
        fetchImpl: async (url) => {
          hops++;
          if (hops === 1) {
            expect(String(url)).toBe(
              "https://books.google.com/books/content?id=swap&zoom=2&printsec=frontcover&img=1",
            );
            return new Response(null, {
              status: 302,
              headers: {
                location: "https://lh3.googleusercontent.com/cover-swap",
              },
            });
          }
          return new Response(makeImageBytes(JPEG_MAGIC, 3500), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        },
      },
    );
    expect(jpgSaved).toBe("user-a/book-swap.jpg");
    expect(fs.existsSync(path.join(tempDir, "user-a", "book-swap.jpg"))).toBe(
      true,
    );

    const webpSaved = await downloadCoverLocally(
      "user-a",
      "book-swap",
      "https://books.google.com/books/content?id=swap2&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () =>
          new Response(makeImageBytes(WEBP_MAGIC, 3500), {
            status: 200,
          }),
      },
    );
    expect(webpSaved).toBe("user-a/book-swap.webp");
    expect(fs.existsSync(path.join(tempDir, "user-a", "book-swap.jpg"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(tempDir, "user-a", "book-swap.webp"))).toBe(
      true,
    );

    // Stream > 2 MB abortito a chunk
    const oversizedRes = await downloadCoverLocally(
      "user-a",
      "book-big",
      "https://books.google.com/books/content?id=big&zoom=2",
      {
        coversRoot: tempDir,
        fetchImpl: async () => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const chunk = new Uint8Array(makeImageBytes(JPEG_MAGIC, 600 * 1024));
              for (let i = 0; i < 5; i++) {
                controller.enqueue(chunk);
              }
              controller.close();
            },
          });
          return new Response(stream, { status: 200 });
        },
      },
    );
    expect(oversizedRes).toBeNull();
  });
});

describe("REST /api/books, copertine, path traversal e registry", () => {
  test("GET/PATCH/DELETE /api/books e sicurezza copertine (401, ownership, path traversal)", async () => {
    const harness = createHarness();
    const fetchCover: FetchLike = async () =>
      new Response(makeImageBytes(JPEG_MAGIC, 3500), {
        status: 200,
        headers: { "cache-control": "private, max-age=86400" },
      });

    const { app } = createTestServer(harness, {
      fetchImpl: fetchCover,
      requireCookieHeader: true,
    });
    const service = createBooksService({
      db: harness.db,
      coversRoot: harness.coversRoot,
      fetchImpl: fetchCover,
    });

    const bookA = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: null,
      metadata: {
        externalId: "ext-rest-a",
        title: "Il nome della rosa",
        authors: ["Umberto Eco"],
        coverUrl:
          "https://books.google.com/books/content?id=ext-rest-a&printsec=frontcover&img=1&zoom=2",
      },
    });
    const coverFile = path.basename(bookA.coverUrl!);

    // Senza cookie -> 401
    const unauth = await app.request(`/api/books/covers/${coverFile}`);
    expect(unauth.status).toBe(401);

    // Con cookie dell'altro utente -> 404
    const otherUser = await app.request(`/api/books/covers/${coverFile}`, {
      headers: { cookie: "user=user-b" },
    });
    expect(otherUser.status).toBe(404);

    // Path traversal -> 404/400, mai app.db
    fs.writeFileSync(path.join(harness.tempDir, "app.db"), "SECRET_DB");
    const traversal1 = await app.request("/api/books/covers/../app.db", {
      headers: { cookie: "user=user-a" },
    });
    expect([400, 404]).toContain(traversal1.status);
    expect(await traversal1.text()).not.toContain("SECRET_DB");

    const traversal2 = await app.request("/api/books/covers/%2e%2e%2Fapp.db", {
      headers: { cookie: "user=user-a" },
    });
    expect([400, 404]).toContain(traversal2.status);
    expect(await traversal2.text()).not.toContain("SECRET_DB");
    expect(service.resolveCoverFilePath("user-a", "../app.db")).toBeNull();

    // Proprietario -> 200 con header sicuri
    const ownerCover = await app.request(`/api/books/covers/${coverFile}`, {
      headers: { cookie: "user=user-a" },
    });
    expect(ownerCover.status).toBe(200);
    expect(ownerCover.headers.get("content-type")).toBe("image/jpeg");
    expect(ownerCover.headers.get("cache-control")).toBe(
      "private, max-age=604800, immutable",
    );
    expect(ownerCover.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ownerCover.headers.get("content-disposition")).toBe("inline");
    expect(ownerCover.headers.get("content-security-policy")).toBe("sandbox");

    // PATCH clamp rating 1..10 e normalizzazione readAt
    const patchRes = await app.request(`/api/books/${bookA.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: "user=user-a",
      },
      body: JSON.stringify({
        status: "read",
        rating: 14.6,
        readAt: "2026-12-08T15:00:00Z",
        notes: "Capolavoro",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as BookItem;
    expect(patched.status).toBe("read");
    expect(patched.rating).toBe(10);
    expect(patched.readAt).toBe("2026-12-08");

    // GET /api/books con filtri
    const listRes = await app.request("/api/books?status=read&q=eco", {
      headers: { cookie: "user=user-a" },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as BookItem[];
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(bookA.id);

    // DELETE /api/books/:id rimuove riga e copertina
    const delOther = await app.request(`/api/books/${bookA.id}`, {
      method: "DELETE",
      headers: { cookie: "user=user-b" },
    });
    expect(delOther.status).toBe(404);

    const delOwner = await app.request(`/api/books/${bookA.id}`, {
      method: "DELETE",
      headers: { cookie: "user=user-a" },
    });
    expect(delOwner.status).toBe(200);
    expect(service.resolveCoverFilePath("user-a", coverFile)).toBeNull();
  });

  test("registry espone app books con agente librarian, thinkingLevel low e 4 tool", () => {
    const app = getBackendApp("books");
    if (!app) {
      throw new Error("App books non registrata");
    }
    expect(app.id).toBe("books");

    const librarian = app.agents.librarian as (typeof app.agents)[string] & {
      toolNames?: string[];
    };
    expect(librarian).toBeDefined();
    expect(librarian.thinkingLevel).toBe("low");
    expect(librarian.toolNames).toEqual([
      "search_books",
      "get_library",
      "propose_book_actions",
      "propose_book_delete",
    ]);
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("REGOLE SULLA LIBRERIA (ANTI-STALE)");
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("REGISTRAZIONE E MODIFICA LIBRI");
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("CONSIGLI DI LETTURA");
    expect(app.hitlHandlers["book.upsert"]).toBeDefined();
    expect(app.hitlHandlers["book.delete"]).toBeDefined();
  });
});
