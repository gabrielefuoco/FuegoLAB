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
    // La scheda non è più compatta (QA1 BUG-4): `description` c'è sempre (qui `null`, il libro
    // non ne ha) e con pochi libri arriva anche `longDescription`.
    expect(data.longDescriptionsIncluded).toBe(true);
    expect(data.books[0].description).toBeNull();
    expect(data.books[0].longDescription).toBeNull();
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

    // PATCH: voto fuori passo (0,5) o fuori scala -> 400, mai clamp silenzioso
    const badStepPatch = await app.request(`/api/books/${bookA.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: "user=user-a" },
      body: JSON.stringify({ status: "read", rating: 14.6 }),
    });
    expect(badStepPatch.status).toBe(400);
    const badStepPatch2 = await app.request(`/api/books/${bookA.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: "user=user-a" },
      body: JSON.stringify({ status: "read", rating: 8.3 }),
    });
    expect(badStepPatch2.status).toBe(400);

    // PATCH con i nuovi campi: voto a passi di 0,5, pagine, editore, lingua, trama, flair
    const patchRes = await app.request(`/api/books/${bookA.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: "user=user-a",
      },
      body: JSON.stringify({
        status: "read",
        rating: 8.5,
        readAt: "2026-12-08T15:00:00Z",
        notes: "Capolavoro",
        pages: 512,
        publisher: "Bompiani",
        language: "it",
        description: "Sinossi breve",
        longDescription: "Trama lunga del romanzo.",
        flair: ["classico", "giallo"],
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as BookItem;
    expect(patched.status).toBe("read");
    expect(patched.rating).toBe(8.5);
    expect(patched.readAt).toBe("2026-12-08");
    expect(patched.pages).toBe(512);
    expect(patched.publisher).toBe("Bompiani");
    expect(patched.language).toBe("it");
    expect(patched.description).toBe("Sinossi breve");
    expect(patched.longDescription).toBe("Trama lunga del romanzo.");
    expect(patched.flair).toEqual(["classico", "giallo"]);
    expect(patched.gallery).toEqual([
      { kind: "cover", url: `/api/books/covers/${coverFile}` },
    ]);

    // La galleria non si scrive via JSON
    const galleryPatch = await app.request(`/api/books/${bookA.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: "user=user-a" },
      body: JSON.stringify({ gallery: [] }),
    });
    expect(galleryPatch.status).toBe(400);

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

describe("Libri: voto 0,5, metadati ricchi, flair e galleria immagini", () => {
  test("POST /api/books accetta i nuovi campi e valida rating 0-10 a passi di 0,5, flair e pagine", async () => {
    const harness = createHarness();
    const { app } = createTestServer(harness);

    const create = await app.request("/api/books", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "user=user-a" },
      body: JSON.stringify({
        title: "Il gioco dell'angelo",
        authors: ["Carlos Ruiz Zafón"],
        publishedYear: 2008,
        status: "read",
        rating: 8.5,
        pages: 512,
        publisher: "Mondadori",
        language: "it",
        description: "Sinossi breve",
        longDescription: "Trama lunga: un giovane scrittore a Barcellona.",
        flair: ["  gotico ", "mistero", "GOTICO"],
      }),
    });
    expect(create.status).toBe(201);
    const created = (await create.json()) as BookItem;
    expect(created.rating).toBe(8.5);
    expect(created.pages).toBe(512);
    expect(created.publisher).toBe("Mondadori");
    expect(created.language).toBe("it");
    expect(created.description).toBe("Sinossi breve");
    expect(created.longDescription).toBe("Trama lunga: un giovane scrittore a Barcellona.");
    // trim + dedupe case-insensitive conservando il primo ordine
    expect(created.flair).toEqual(["gotico", "mistero"]);
    expect(created.gallery).toEqual([]);
    expect(created.readAt).toBeTruthy();

    // Stesso titolo/autore → aggiorna, non duplica
    const again = await app.request("/api/books", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "user=user-a" },
      body: JSON.stringify({ title: "Il gioco dell'angelo", authors: ["Carlos Ruiz Zafón"], rating: 9 }),
    });
    expect(again.status).toBe(201);
    const updated = (await again.json()) as BookItem;
    expect(updated.id).toBe(created.id);
    expect(updated.rating).toBe(9);
    expect(updated.pages).toBe(512);
    expect(updated.flair).toEqual(["gotico", "mistero"]);

    // Fuori passo / fuori scala / tipi sbagliati → 400
    for (const body of [
      { title: "X", rating: 8.3 },
      { title: "X", rating: 10.5 },
      { title: "X", rating: -0.5 },
      { title: "X", pages: 0 },
      { title: "X", pages: 12.5 },
      { title: "X", flair: "non-un-array" },
      { title: "X", flair: Array.from({ length: 21 }, (_, i) => `tag-${i}`) },
      { title: "X", flair: ["x".repeat(41)] },
      { title: "X", gallery: [] },
      { title: "" },
    ]) {
      const res = await app.request("/api/books", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "user=user-a" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }

    // Valori di confine validi: 0 e 10 con mezzo punto
    for (const rating of [0, 0.5, 9.5, 10]) {
      const res = await app.request("/api/books", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "user=user-a" },
        body: JSON.stringify({ title: `Confine ${rating}`, status: "read", rating }),
      });
      expect(res.status).toBe(201);
      expect(((await res.json()) as BookItem).rating).toBe(rating);
    }
  });

  test("GET /api/books: filtro ?flair= e ordinamento ?sort=rating|title|readAt", async () => {
    const harness = createHarness();
    const { app } = createTestServer(harness);
    const service = createBooksService({ db: harness.db, coversRoot: harness.coversRoot });

    const post = async (body: Record<string, unknown>) => {
      const res = await app.request("/api/books", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "user=user-a" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as BookItem;
    };

    const low = await post({ title: "Zeta", authors: ["A"], status: "read", rating: 5, readAt: "2024-01-10", flair: ["saggio"] });
    const high = await post({ title: "Alfa", authors: ["B"], status: "read", rating: 9.5, readAt: "2026-03-01", flair: ["fantascienza", "distopia"] });
    const mid = await post({ title: "Medio", authors: ["C"], status: "to_read", flair: ["fantascienza"] });

    const listRes = await app.request("/api/books?flair=FANTASCIENZA", {
      headers: { cookie: "user=user-a" },
    });
    expect(listRes.status).toBe(200);
    const byFlair = (await listRes.json()) as BookItem[];
    expect(byFlair.map((b) => b.id).sort()).toEqual([high.id, mid.id].sort());

    const byRating = (await (
      await app.request("/api/books?sort=rating", { headers: { cookie: "user=user-a" } })
    ).json()) as BookItem[];
    // Senza voto in fondo, poi dal voto più alto al più basso
    expect(byRating.map((b) => b.id)).toEqual([high.id, low.id, mid.id]);

    const byTitle = (await (
      await app.request("/api/books?sort=title", { headers: { cookie: "user=user-a" } })
    ).json()) as BookItem[];
    expect(byTitle.map((b) => b.title)).toEqual(["Alfa", "Medio", "Zeta"]);

    const sorted = (await (
      await app.request("/api/books?sort=readAt&status=read", { headers: { cookie: "user=user-a" } })
    ).json()) as BookItem[];
    expect(sorted.map((b) => b.id)).toEqual([high.id, low.id]);

    const badSort = await app.request("/api/books?sort=autore", {
      headers: { cookie: "user=user-a" },
    });
    expect(badSort.status).toBe(400);

    // Filtri di voto del service in unità API (0-10 con mezzi punti)
    expect(service.listSync("user-a", { minRating: 9 }).map((b) => b.id)).toEqual([high.id]);
    expect(service.listSync("user-a", { maxRating: 5 }).map((b) => b.id)).toEqual([low.id]);
    expect(service.listSync("user-a", { flair: "Distopia" }).map((b) => b.id)).toEqual([high.id]);
  });

  test("service: upsert HITL con metadati ricchi; i dati già dell'utente non vengono sovrascritti", async () => {
    const harness = createHarness();
    const service = createBooksService({ db: harness.db, coversRoot: harness.coversRoot });

    const created = await service.upsertFromHitl("user-a", {
      mode: "add",
      status: "read",
      rating: 8.5,
      readAt: "2026-02-01",
      notes: null,
      flair: ["distopia", "classico"],
      metadata: {
        externalId: "vol-1984",
        title: "1984",
        authors: ["George Orwell"],
        publishedYear: 1949,
        pageCount: 328,
        publisher: "Mondadori",
        language: "it",
        description: "Sinossi breve",
        longDescription: "Trama lunga di 1984.",
      },
    });
    expect(created.rating).toBe(8.5);
    expect(created.pages).toBe(328);
    expect(created.publisher).toBe("Mondadori");
    expect(created.language).toBe("it");
    expect(created.longDescription).toBe("Trama lunga di 1984.");
    expect(created.flair).toEqual(["distopia", "classico"]);

    // L'utente corregge a mano le pagine e l'editore
    const patched = await service.patchDirect("user-a", created.id, {
      pages: 400,
      publisher: "Einaudi",
    });
    expect(patched!.pages).toBe(400);
    expect(patched!.publisher).toBe("Einaudi");

    // Un arricchimento successivo (stessa entità, metadata diversi) non sovrascrive quei dati
    const enriched = await service.upsertFromHitl("user-a", {
      mode: "update",
      bookId: created.id,
      status: "read",
      rating: 9,
      readAt: "2026-02-01",
      notes: null,
      metadata: {
        externalId: "vol-1984",
        title: "1984",
        authors: ["George Orwell"],
        pageCount: 100,
        publisher: "Altro editore",
        language: "en",
        longDescription: "Altra trama",
      },
    });
    expect(enriched.id).toBe(created.id);
    expect(enriched.rating).toBe(9);
    expect(enriched.pages).toBe(400);
    expect(enriched.publisher).toBe("Einaudi");
    expect(enriched.language).toBe("it");
    expect(enriched.longDescription).toBe("Trama lunga di 1984.");
    // flair non passato → resta quello esistente
    expect(enriched.flair).toEqual(["distopia", "classico"]);

    // Voto fuori passo nel service → errore di validazione, mai clamp silenzioso
    await expect(
      service.upsertFromHitl("user-a", {
        mode: "update",
        bookId: created.id,
        status: "read",
        rating: 8.3,
        readAt: null,
        notes: null,
        metadata: { title: "1984", authors: ["George Orwell"] },
      }),
    ).rejects.toThrow(/Voto non valido/);
    await expect(
      service.patchDirect("user-a", created.id, { rating: 11 }),
    ).rejects.toThrow(/Voto non valido/);
    await expect(
      service.patchDirect("user-a", created.id, { pages: 0 }),
    ).rejects.toThrow(/pages/);
  });

  test("immagini della galleria: upload multipart, GET servita, DELETE, errori e pulizia su delete libro", async () => {
    const harness = createHarness();
    const { app } = createTestServer(harness, { requireCookieHeader: true });
    const service = createBooksService({ db: harness.db, coversRoot: harness.coversRoot });

    const book = await service.createDirect("user-a", {
      title: "La coscienza di Zeno",
      authors: ["Italo Svevo"],
      status: "read",
      rating: 8,
    });

    const upload = async (
      userId: string,
      bookId: string,
      kind: string,
      bytes: ArrayBuffer,
      name = "img.jpg",
    ) => {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", new File([bytes], name, { type: "image/jpeg" }));
      return app.request(`/api/books/${bookId}/images`, {
        method: "POST",
        headers: { cookie: `user=${userId}` },
        body: form,
      });
    };

    // Senza cookie → 401
    const unauth = await app.request(`/api/books/${book.id}/images/spine`);
    expect(unauth.status).toBe(401);

    // Upload dorso (JPEG) → 200 con la galleria aggiornata
    const spineRes = await upload("user-a", book.id, "spine", makeImageBytes(JPEG_MAGIC, 4000));
    expect(spineRes.status).toBe(200);
    const withSpine = (await spineRes.json()) as BookItem;
    expect(withSpine.gallery).toEqual([
      { kind: "spine", url: `/api/books/${book.id}/images/spine` },
    ]);
    expect(fs.existsSync(path.join(harness.coversRoot, "user-a", `${book.id}.spine.jpg`))).toBe(true);

    // Upload retro (PNG) → due immagini
    const backRes = await upload("user-a", book.id, "back", makeImageBytes(PNG_MAGIC, 4000), "back.png");
    expect(backRes.status).toBe(200);
    const withBack = (await backRes.json()) as BookItem;
    expect(withBack.gallery.map((g) => g.kind)).toEqual(["spine", "back"]);

    // GET immagine: proprietario 200, altro utente 404, tipo non valido 404
    const getImg = await app.request(`/api/books/${book.id}/images/spine`, {
      headers: { cookie: "user=user-a" },
    });
    expect(getImg.status).toBe(200);
    expect(getImg.headers.get("content-type")).toBe("image/jpeg");
    expect(getImg.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await getImg.arrayBuffer()).byteLength).toBe(4000);

    const otherImg = await app.request(`/api/books/${book.id}/images/spine`, {
      headers: { cookie: "user=user-b" },
    });
    expect(otherImg.status).toBe(404);

    const unknownKind = await app.request(`/api/books/${book.id}/images/posteriore`, {
      headers: { cookie: "user=user-a" },
    });
    expect(unknownKind.status).toBe(404);

    // Validazioni upload: kind non ammesso (cover no via JSON), magic bytes errati, troppo grande, libro altrui
    const coverUpload = await upload("user-a", book.id, "cover", makeImageBytes(JPEG_MAGIC, 3000));
    expect(coverUpload.status).toBe(400);

    const svgUpload = await upload(
      "user-a",
      book.id,
      "other",
      new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>").buffer as ArrayBuffer,
      "fake.jpg",
    );
    expect(svgUpload.status).toBe(400);

    const bigBytes = makeImageBytes(JPEG_MAGIC, 5 * 1024 * 1024 + 10);
    const bigUpload = await upload("user-a", book.id, "other", bigBytes);
    expect(bigUpload.status).toBe(413);

    const otherUserUpload = await upload("user-b", book.id, "other", makeImageBytes(JPEG_MAGIC, 3000));
    expect(otherUserUpload.status).toBe(404);

    // Sostituzione con WebP: la vecchia .jpg sparisce
    const replace = await upload("user-a", book.id, "spine", makeImageBytes(WEBP_MAGIC, 3000), "spine.webp");
    expect(replace.status).toBe(200);
    expect(fs.existsSync(path.join(harness.coversRoot, "user-a", `${book.id}.spine.jpg`))).toBe(false);
    expect(fs.existsSync(path.join(harness.coversRoot, "user-a", `${book.id}.spine.webp`))).toBe(true);

    // DELETE immagine extra
    const delSpine = await app.request(`/api/books/${book.id}/images/spine`, {
      method: "DELETE",
      headers: { cookie: "user=user-a" },
    });
    expect(delSpine.status).toBe(200);
    const afterDel = (await delSpine.json()) as BookItem;
    expect(afterDel.gallery.map((g) => g.kind)).toEqual(["back"]);
    expect(
      (await app.request(`/api/books/${book.id}/images/spine`, { headers: { cookie: "user=user-a" } })).status,
    ).toBe(404);

    // La copertina non si cancella con DELETE /images/cover
    const delCover = await app.request(`/api/books/${book.id}/images/cover`, {
      method: "DELETE",
      headers: { cookie: "user=user-a" },
    });
    expect(delCover.status).toBe(400);

    // DELETE del libro pulisce anche i file della galleria
    const delBook = await app.request(`/api/books/${book.id}`, {
      method: "DELETE",
      headers: { cookie: "user=user-a" },
    });
    expect(delBook.status).toBe(200);
    expect(fs.existsSync(path.join(harness.coversRoot, "user-a", `${book.id}.back.png`))).toBe(false);
  });

  test("tool e HITL: propose_book_actions con voto 8.5, flair, pagine, editore, lingua e trama lunga", async () => {
    const harness = createHarness();
    const service = createBooksService({ db: harness.db, coversRoot: harness.coversRoot });
    const { app } = createTestServer(harness);

    const emitted: PendingAction[] = [];
    const tools = createBooksTools(
      {
        userId: "user-a",
        instanceId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-a",
        turnId: "turn-rich",
        emitHitlProposed: (a) => emitted.push(a),
      },
      { service, database: harness.hitlDb },
    );

    const res = await tools
      .find((t) => t.name === "propose_book_actions")!
      .execute(
        "tc-rich",
        {
          actions: [
            {
              mode: "add",
              status: "read",
              rating: 8.5,
              readAt: "2026-12-05",
              notes: null,
              flair: ["distopia", "fantascienza"],
              metadata: {
                externalId: "vol-dune",
                title: "Dune",
                authors: ["Frank Herbert"],
                publishedYear: 1965,
                pageCount: 688,
                publisher: "Fanucci",
                language: "it",
                description: "Sinossi breve di Dune",
                longDescription: "Trama lunga di Dune, il pianeta delle spezie.",
                coverUrl: null,
              },
            },
          ],
        },
        undefined,
        undefined,
        {} as any,
      );
    expect(JSON.parse((res.content[0] as { text: string }).text).status).toBe(
      "pending_user_confirmation",
    );
    expect(emitted).toHaveLength(1);
    const richPayload = emitted[0]!.payload as BookUpsertPayload;
    expect(richPayload.rating).toBe(8.5);
    expect(richPayload.flair).toEqual(["distopia", "fantascienza"]);

    const confirm = await app.request(`/api/actions/${emitted[0]!.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({ payload: emitted[0]!.payload }),
    });
    expect(confirm.status).toBe(200);

    const [saved] = service.listSync("user-a");
    expect(saved!.rating).toBe(8.5);
    expect(saved!.pages).toBe(688);
    expect(saved!.publisher).toBe("Fanucci");
    expect(saved!.language).toBe("it");
    expect(saved!.description).toBe("Sinossi breve di Dune");
    expect(saved!.longDescription).toBe("Trama lunga di Dune, il pianeta delle spezie.");
    expect(saved!.flair).toEqual(["distopia", "fantascienza"]);

    // get_library espone flair/pagine/editore/lingua e filtra per flair
    const libRes = await tools
      .find((t) => t.name === "get_library")!
      .execute("tc-lib", { flair: "distopia" }, undefined, undefined, {} as any);
    const lib = JSON.parse((libRes.content[0] as { text: string }).text);
    expect(lib.totalMatched).toBe(1);
    expect(lib.books[0].flair).toEqual(["distopia", "fantascienza"]);
    expect(lib.books[0].pages).toBe(688);
    expect(lib.books[0].publisher).toBe("Fanucci");
    expect(lib.books[0].language).toBe("it");
    // QA1 BUG-4: la scheda completa (sinossi + trama lunga) arriva al modello quando la
    // selezione è ristretta: senza, il Libraio dichiarava che autore/editore/trama mancavano.
    expect(lib.longDescriptionsIncluded).toBe(true);
    expect(lib.books[0].authors).toEqual(["Frank Herbert"]);
    expect(lib.books[0].description).toBe("Sinossi breve di Dune");
    expect(lib.books[0].longDescription).toBe(
      "Trama lunga di Dune, il pianeta delle spezie.",
    );

    // Con una selezione ampia (> 6 libri) la trama lunga resta fuori (budget di token) ma la
    // sinossi breve c'è sempre; il flag dice al modello di rileggere la scheda con `search`.
    const many = createBooksTools(
      {
        userId: "user-b",
        instanceId: "user-b",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-b",
        turnId: "turn-many",
        emitHitlProposed: () => {},
      },
      { service, database: harness.hitlDb },
    ).find((t) => t.name === "get_library")!;
    for (let i = 0; i < 7; i += 1) {
      service.createDirectSync("user-b", {
        title: `Libro ${i}`,
        authors: [`Autore ${i}`],
        status: "read",
        description: `Sinossi ${i}`,
        longDescription: `Trama lunga ${i}`,
      });
    }
    const wideRes = await many.execute("tc-many", {}, undefined, undefined, {} as any);
    const wide = JSON.parse((wideRes.content[0] as { text: string }).text);
    expect(wide.totalMatched).toBe(7);
    expect(wide.longDescriptionsIncluded).toBe(false);
    expect(wide.books[0].description).toBeTruthy();
    expect(wide.books[0]).not.toHaveProperty("longDescription");
    const narrowRes = await many.execute(
      "tc-many-one",
      { search: "Libro 3" },
      undefined,
      undefined,
      {} as any,
    );
    const narrow = JSON.parse((narrowRes.content[0] as { text: string }).text);
    expect(narrow.longDescriptionsIncluded).toBe(true);
    expect(narrow.books[0].longDescription).toBe("Trama lunga 3");

    // La regola di prompt: non dichiarare assenze senza aver letto il payload.
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("Non dichiarare MAI che un campo di un libro manca");
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("longDescriptionsIncluded");

    // HITL: voto fuori passo (8.3) rifiutato dallo schema → 400
    const emittedBad: PendingAction[] = [];
    const toolsBad = createBooksTools(
      {
        userId: "user-a",
        instanceId: "user-a",
        appId: "books",
        agentId: "librarian",
        chatId: "chat-a",
        turnId: "turn-rich-bad",
        emitHitlProposed: (a) => emittedBad.push(a),
      },
      { service, database: harness.hitlDb },
    );
    await toolsBad
      .find((t) => t.name === "propose_book_actions")!
      .execute(
        "tc-rich-bad",
        {
          actions: [
            {
              mode: "update",
              bookId: saved!.id,
              status: "read",
              rating: 9,
              readAt: "2026-12-05",
              notes: null,
              metadata: { title: "Dune", authors: ["Frank Herbert"] },
            },
          ],
        },
        undefined,
        undefined,
        {} as any,
      );
    expect(emittedBad).toHaveLength(1);
    const badRating = await app.request(`/api/actions/${emittedBad[0]!.id}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-a" },
      body: JSON.stringify({
        payload: { ...(emittedBad[0]!.payload as BookUpsertPayload), rating: 8.3 },
      }),
    });
    expect(badRating.status).toBe(400);
  });

  test("Google Books mappa pageCount, publisher, language, description breve e trama lunga", async () => {
    const longText = "Una trama molto lunga. ".repeat(40).trim();
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: "vol-meta",
              volumeInfo: {
                title: "Il nome della rosa",
                authors: ["Umberto Eco"],
                publishedDate: "1980",
                description: longText,
                pageCount: 512,
                publisher: "Bompiani",
                language: "it",
                categories: ["Narrativa"],
                industryIdentifiers: [{ type: "ISBN_13", identifier: "9788845200000" }],
              },
            },
          ],
        }),
        { status: 200 },
      );
    const results = await searchGoogleBooks(
      { query: "Il nome della rosa" },
      { apiKey: "test-key", fetchImpl: mockFetch },
    );
    expect(results[0]!.pageCount).toBe(512);
    expect(results[0]!.publisher).toBe("Bompiani");
    expect(results[0]!.language).toBe("it");
    expect(results[0]!.longDescription).toBe(longText);
    expect(results[0]!.description!.length).toBe(450);
  });

  test("migrazione 0025: DB con libri esistenti → colonne nuove, flair '[]' e voto 2n (stesso valore API)", () => {
    const fullDir = MIGRATIONS_DIR;
    const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-books-mig-old-"));
    cleanups.push(() => fs.rmSync(oldDir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(oldDir, "meta"), { recursive: true });
    for (const name of fs.readdirSync(fullDir)) {
      if (!name.endsWith(".sql")) continue;
      if (name >= "0025") continue;
      fs.copyFileSync(path.join(fullDir, name), path.join(oldDir, name));
    }
    const journal = JSON.parse(
      fs.readFileSync(path.join(fullDir, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number }> };
    journal.entries = journal.entries.filter((e) => e.idx < 25);
    fs.writeFileSync(
      path.join(oldDir, "meta", "_journal.json"),
      JSON.stringify(journal, null, 2),
    );

    const sqlite = new Database(":memory:");
    cleanups.push(() => sqlite.close(false));
    sqlite.exec("PRAGMA foreign_keys = ON;");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: oldDir });

    const now = new Date();
    // SQL crudo: il DB è fermo alla 0024, e lo schema Drizzle di oggi conosce già `appearance`
    // (0026, D9), che lì non esiste ancora.
    sqlite
      .query(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run("user-a", "Alice", "alice@example.com", 1, now.getTime(), now.getTime());
    db.insert(coreSchema.instances)
      .values({ id: "inst-a", appId: "books", name: "Libreria", createdAt: now })
      .run();

    // Vecchio schema: niente colonne nuove, voto intero 1..10
    const oldCols = (sqlite.query("PRAGMA table_info(books)").all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(oldCols).toContain("rating");
    expect(oldCols).not.toContain("pages");
    expect(oldCols).not.toContain("flair_json");

    sqlite
      .query(
        "INSERT INTO books (id, instance_id, title, authors_json, categories_json, description, dedupe_key, status, rating, notes, read_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "book-old",
        "inst-a",
        "Solaris",
        '["Stanislaw Lem"]',
        "[]",
        "Sinossi",
        "solaris|stanislaw lem",
        "read",
        8,
        null,
        "2025-05-01",
        now.getTime(),
        now.getTime(),
      );

    migrate(db, { migrationsFolder: fullDir });

    const newCols = (sqlite.query("PRAGMA table_info(books)").all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    for (const col of ["pages", "publisher", "language", "long_description", "flair_json", "gallery_json"]) {
      expect(newCols).toContain(col);
    }

    const row = sqlite
      .query("SELECT rating, flair_json, gallery_json, pages, publisher, language, long_description FROM books WHERE id = 'book-old'")
      .get() as {
      rating: number;
      flair_json: string;
      gallery_json: string;
      pages: number | null;
      publisher: string | null;
      language: string | null;
      long_description: string | null;
    };
    // Backfill: il vecchio voto 8 diventa 16 mezzi punti → lo stesso 8 nel DTO
    expect(row.rating).toBe(16);
    expect(row.flair_json).toBe("[]");
    expect(row.gallery_json).toBe("[]");
    expect(row.pages).toBeNull();
    expect(row.publisher).toBeNull();
    expect(row.language).toBeNull();
    expect(row.long_description).toBeNull();

    const service = createBooksService({
      db: db as unknown as BooksDatabase,
      coversRoot: path.join(os.tmpdir(), "pos-books-mig-old-covers"),
    });
    const item = service.getByIdSync("inst-a", "book-old");
    expect(item!.rating).toBe(8);
    expect(item!.flair).toEqual([]);
    expect(item!.gallery).toEqual([]);
  });
});
