import path from "node:path";
import type { BookPatchRequest, BookStatus } from "@fuegolab/shared/books";
import { Hono } from "hono";
import { Type } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import type { HitlDatabase } from "@core/hitl";
import { jsonError } from "@core/http/errors";
import {
  createInstanceResolver,
  requestInstanceId,
  type InstanceResolver,
} from "@core/instances";
import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { booksCapabilities } from "../capabilities";
import { booksViews } from "./views";
import {
  booksService as defaultBooksService,
  BookValidationError,
  createBooksService,
  EXTRA_IMAGE_KINDS,
  MAX_FLAIR_ITEMS,
  MAX_FLAIR_LENGTH,
  MAX_GALLERY_IMAGE_BYTES,
  type BooksDatabase,
  type BooksService,
  type BookSort,
  type FetchLike,
} from "./booksService";
import {
  searchGoogleBooks as defaultSearchGoogleBooks,
  type SearchGoogleBooksParams,
} from "./googleBooks";
import { createBooksHitlHandlers } from "./hitlHandlers";
import { LIBRARIAN_SYSTEM_PROMPT } from "./prompt";
import { booksSchema } from "./schema";
import { createBooksTools } from "./tools";

const RatingSchema = Type.Union([
  Type.Number({ minimum: 0, maximum: 10, multipleOf: 0.5 }),
  Type.Null(),
]);

const FlairSchema = Type.Array(Type.String({ minLength: 1, maxLength: MAX_FLAIR_LENGTH }), {
  maxItems: MAX_FLAIR_ITEMS,
});

const BookPatchSchema = Type.Object(
  {
    status: Type.Optional(
      Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
    ),
    // Voto 0–10 con passi di 0,5 (es. 8.5): fuori passo o fuori scala = 400.
    rating: Type.Optional(RatingSchema),
    readAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    longDescription: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    pages: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
    publisher: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    language: Type.Optional(
      Type.Union([Type.String({ maxLength: 40 }), Type.Null()]),
    ),
    flair: Type.Optional(FlairSchema),
    // `gallery` non è modificabile via JSON: solo con POST /api/books/:id/images.
  },
  { additionalProperties: false },
);

const BookCreateSchema = Type.Object(
  {
    title: Type.String({ minLength: 1 }),
    authors: Type.Optional(Type.Array(Type.String())),
    publishedYear: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1, maximum: 2999 }), Type.Null()]),
    ),
    isbn13: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    status: Type.Optional(
      Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
    ),
    rating: Type.Optional(RatingSchema),
    readAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    longDescription: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    pages: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
    publisher: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    language: Type.Optional(
      Type.Union([Type.String({ maxLength: 40 }), Type.Null()]),
    ),
    flair: Type.Optional(FlairSchema),
  },
  { additionalProperties: false },
);

const VALID_STATUS_FILTERS = new Set(["read", "to_read", "all"]);
const VALID_SORTS = new Set<BookSort>(["recent", "rating", "title", "readAt"]);
const VALID_IMAGE_KINDS = new Set(["cover", "spine", "back", "other"]);

const COVER_CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export interface CreateBooksBackendAppOptions {
  db?: BooksDatabase;
  coversRoot?: string;
  fetchImpl?: FetchLike;
  searchGoogleBooks?: (
    params: SearchGoogleBooksParams,
  ) => ReturnType<typeof defaultSearchGoogleBooks>;
  /**
   * Risolve l'istanza di una rotta (`?instance=` o istanza di default dell'utente).
   * Lo fornisce il core con il db vero; senza core (test) si usa `options.db`.
   */
  resolveInstance?: InstanceResolver;
}

export function createBooksBackendApp(
  options: CreateBooksBackendAppOptions = {},
): RegisteredBackendApp {
  const service: BooksService =
    options.db || options.coversRoot || options.fetchImpl
      ? createBooksService({
          db: options.db,
          coversRoot: options.coversRoot,
          fetchImpl: options.fetchImpl,
        })
      : defaultBooksService;

  const searchGoogleBooks =
    options.searchGoogleBooks ?? defaultSearchGoogleBooks;
  const database = options.db as unknown as HitlDatabase | undefined;
  const resolveInstance =
    options.resolveInstance ??
    createInstanceResolver(options.db ?? defaultDb);

  const librarianAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "librarian",
    name: "Libraio",
    systemPrompt: LIBRARIAN_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "search_books",
      "get_library",
      "propose_book_actions",
      "propose_book_delete",
    ],
    // File sì, comandi no: tiene note nel suo workspace, legge e scrive, ma non esegue
    // nulla. Con `sandbox: false` non nasce nemmeno il container.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    toolLabels: {
      search_books: "Cerco metadati...",
      get_library: "Leggo la tua libreria...",
      propose_book_actions: "Preparo le schede...",
      propose_book_delete: "Preparo rimozione...",
    },
    createTools: (ctx) =>
      createBooksTools(ctx, {
        service,
        searchGoogleBooks,
        database,
      }),
  };

  return defineBackendApp({
    id: "books",
    capabilities: booksCapabilities,
    schema: booksSchema,
    views: booksViews,
    agents: {
      librarian: librarianAgent,
    },
    hitlHandlers: createBooksHitlHandlers({
      service,
      fetchImpl: options.fetchImpl,
    }),

    mountRoutes(api: Hono<AppEnv>) {
      // GET /api/books?status=&q=&flair=&sort=&minRating=&maxRating=
      api.get("/books", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        const rawStatus = c.req.query("status");
        if (rawStatus !== undefined && !VALID_STATUS_FILTERS.has(rawStatus)) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro status non valido (attesi: read, to_read, all)",
            400,
          );
        }
        const rawSort = c.req.query("sort");
        if (rawSort !== undefined && !VALID_SORTS.has(rawSort as BookSort)) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro sort non valido (attesi: recent, rating, title, readAt)",
            400,
          );
        }
        const rawMinRating = c.req.query("minRating");
        const rawMaxRating = c.req.query("maxRating");
        const minRating = rawMinRating !== undefined ? Number(rawMinRating) : undefined;
        const maxRating = rawMaxRating !== undefined ? Number(rawMaxRating) : undefined;
        if (
          (minRating !== undefined && !Number.isFinite(minRating)) ||
          (maxRating !== undefined && !Number.isFinite(maxRating))
        ) {
          return jsonError(c, "VALIDATION", "Parametri voto non validi", 400);
        }

        const q = c.req.query("q");
        const flair = c.req.query("flair");
        const limitRaw = c.req.query("limit");
        const limit = limitRaw !== undefined ? Number(limitRaw) : undefined;
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
          return jsonError(c, "VALIDATION", "Parametro limit non valido", 400);
        }

        const list = await service.list(instanceId, {
          status: rawStatus as BookStatus | "all" | undefined,
          search: q,
          ...(flair !== undefined ? { flair } : {}),
          ...(rawSort !== undefined ? { sort: rawSort as BookSort } : {}),
          ...(minRating !== undefined ? { minRating } : {}),
          ...(maxRating !== undefined ? { maxRating } : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
        return c.json(list);
      });

      // POST /api/books (creazione diretta senza agente; idempotente per titolo+autore)
      api.post("/books", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        let body: unknown;
        try {
          body = await c.req.json();
        } catch {
          return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
        }
        if (!Value.Check(BookCreateSchema, body)) {
          return jsonError(c, "VALIDATION", "Dati libro non validi", 400);
        }
        try {
          const created = await service.createDirect(instanceId, body as never);
          return c.json(created, 201);
        } catch (err) {
          if (err instanceof BookValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // GET /api/books/stats
      //
      // Gli aggregati che l'agente chiede sempre (quanti letti, quanti in coda, voto medio).
      // Esistono perché chiederglieli a lui significa chiedergli di scrivere `@Filter` e `@Avg`
      // dentro lo spec, e sbagliarli in silenzio: `@Filter` con tre argomenti invece di quattro
      // restituisce una lista vuota, e la pagina mostra 0 come se fosse un dato. Qui il conto
      // lo fa il plugin, il modello lo mostra soltanto.
      //
      // Registrata **prima** di `/books/:id`, che altrimenti catturerebbe "stats" come id.
      api.get("/books/stats", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        return c.json(await service.stats(instanceId));
      });

      // GET /api/books/rows
      //
      // Le stesse righe di `/books`, ma già pronte per una tabella: autore unito in una stringa,
      // anno/voto/data come testo, stato in italiano. Registrata prima di `/books/:id`.
      api.get("/books/rows", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        return c.json(await service.widgetRows(instanceId));
      });

      // PATCH /api/books/:id
      api.patch("/books/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        let body: unknown;
        try {
          body = await c.req.json();
        } catch {
          return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
        }

        if (!Value.Check(BookPatchSchema, body)) {
          return jsonError(c, "VALIDATION", "Dati aggiornamento non validi", 400);
        }

        try {
          const updated = await service.patchDirect(
            instanceId,
            c.req.param("id"),
            body as BookPatchRequest,
          );
          if (!updated) {
            return jsonError(c, "NOT_FOUND", "Libro non trovato", 404);
          }
          return c.json(updated);
        } catch (err) {
          if (err instanceof BookValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // DELETE /api/books/:id
      api.delete("/books/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        const removed = await service.remove(instanceId, c.req.param("id"));
        if (!removed) {
          return jsonError(c, "NOT_FOUND", "Libro non trovato", 404);
        }
        return c.json({ ok: true });
      });

      // POST /api/books/:id/images (multipart: `kind` = spine|back|other + `file`)
      api.post("/books/:id/images", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);

        let form: FormData;
        try {
          form = await c.req.formData();
        } catch {
          return jsonError(c, "VALIDATION", "Corpo multipart non valido", 400);
        }

        const kind = String(form.get("kind") ?? "").trim();
        if (!(EXTRA_IMAGE_KINDS as readonly string[]).includes(kind)) {
          return jsonError(
            c,
            "VALIDATION",
            "Tipo immagine non valido (attesi: spine, back, other)",
            400,
          );
        }

        const file = form.get("file");
        if (!(file instanceof Blob)) {
          return jsonError(c, "VALIDATION", "File immagine mancante", 400);
        }
        if (file.size > MAX_GALLERY_IMAGE_BYTES) {
          return jsonError(c, "VALIDATION", "Immagine troppo grande (max 5 MB)", 413);
        }
        const bytes = new Uint8Array(await file.arrayBuffer());

        try {
          const updated = await service.addGalleryImage(
            instanceId,
            c.req.param("id"),
            kind as never,
            bytes,
          );
          if (!updated) {
            return jsonError(c, "NOT_FOUND", "Libro non trovato", 404);
          }
          return c.json(updated);
        } catch (err) {
          if (err instanceof BookValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // DELETE /api/books/:id/images/:kind (rimuove un'immagine extra della galleria)
      api.delete("/books/:id/images/:kind", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        const kind = c.req.param("kind");
        if (!(EXTRA_IMAGE_KINDS as readonly string[]).includes(kind)) {
          return jsonError(
            c,
            "VALIDATION",
            "Tipo immagine non rimovibile (attesi: spine, back, other)",
            400,
          );
        }
        const updated = await service.removeGalleryImage(
          instanceId,
          c.req.param("id"),
          kind as never,
        );
        if (!updated) {
          return jsonError(c, "NOT_FOUND", "Libro non trovato", 404);
        }
        return c.json(updated);
      });

      // GET /api/books/:id/images/:kind (serve l'immagine del libro all'utente proprietario)
      api.get("/books/:id/images/:kind", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        const kind = c.req.param("kind");
        if (!VALID_IMAGE_KINDS.has(kind)) {
          return jsonError(c, "NOT_FOUND", "Immagine non trovata", 404);
        }
        const filePath = service.resolveGalleryImagePath(
          instanceId,
          c.req.param("id"),
          kind as never,
        );
        if (!filePath) {
          return jsonError(c, "NOT_FOUND", "Immagine non trovata", 404);
        }
        const ext = path.extname(filePath).toLowerCase();
        const contentType = COVER_CONTENT_TYPES[ext] ?? "application/octet-stream";
        return new Response(Bun.file(filePath), {
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "private, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
            "Content-Security-Policy": "sandbox",
          },
        });
      });

      // GET /api/books/covers/:file (serve solo copertine appartenenti all'utente loggato)
      api.get("/books/covers/:file", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "books", resolveInstance);
        const filePath = service.resolveCoverFilePath(
          instanceId,
          c.req.param("file"),
        );
        if (!filePath) {
          return jsonError(c, "NOT_FOUND", "Copertina non trovata", 404);
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = COVER_CONTENT_TYPES[ext] ?? "application/octet-stream";
        const file = Bun.file(filePath);

        return new Response(file, {
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "private, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
            "Content-Security-Policy": "sandbox",
          },
        });
      });
    },
  });
}

export const booksBackendApp: RegisteredBackendApp = createBooksBackendApp();

export {
  booksService,
  createBooksService,
  dedupeKey,
  downloadCoverLocally,
  type BooksDatabase,
  type FetchLike,
} from "./booksService";
export { GoogleBooksError, scoreCandidate, searchGoogleBooks } from "./googleBooks";
export { booksHitlHandlers, createBooksHitlHandlers } from "./hitlHandlers";
export { LIBRARIAN_SYSTEM_PROMPT } from "./prompt";
export { createBooksTools } from "./tools";
export { booksViews } from "./views";

export default booksBackendApp;
