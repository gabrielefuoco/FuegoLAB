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
  createBooksService,
  type BooksDatabase,
  type BooksService,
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

const BookPatchSchema = Type.Object(
  {
    status: Type.Optional(
      Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
    ),
    rating: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
    readAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const VALID_STATUS_FILTERS = new Set(["read", "to_read", "all"]);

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
      // GET /api/books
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

        const q = c.req.query("q");
        const list = await service.list(instanceId, {
          status: rawStatus as BookStatus | "all" | undefined,
          search: q,
        });
        return c.json(list);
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

        const updated = await service.patchDirect(
          instanceId,
          c.req.param("id"),
          body as BookPatchRequest,
        );
        if (!updated) {
          return jsonError(c, "NOT_FOUND", "Libro non trovato", 404);
        }
        return c.json(updated);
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
