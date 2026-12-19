import fs from "node:fs";
import type {
  BookDeletePayload,
  BookUpsertPayload,
  BookUpsertResult,
} from "@fuegolab/shared/books";
import { Type } from "typebox";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import { safeResolveUnder } from "@core/pi/paths";
import type { HitlHandler } from "@core/registry/types";
import {
  booksService as defaultBooksService,
  fetchValidatedCover,
  MAX_FLAIR_ITEMS,
  MAX_FLAIR_LENGTH,
  removeBookCoverFilesSync,
  type BooksService,
  type CoverImageExt,
  type FetchLike,
} from "./booksService";
import { bookDeleteDedupeKey, bookUpsertDedupeKey } from "./dedupeKeys";

export const EditionSchema = Type.Object({
  externalId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  isbn13: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  title: Type.String({ minLength: 1 }),
  authors: Type.Array(Type.String()),
  publishedYear: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  // Metadati ricchi (pagina, editore, lingua, trama lunga): arricchiti da Google Books
  // quando ci sono, altrimenti restano null. Mai inventati.
  pageCount: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  publisher: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  language: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  categories: Type.Optional(Type.Array(Type.String())),
  // Sinossi breve.
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  // Trama lunga.
  longDescription: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  coverUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

export const BookUpsertPayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("add"), Type.Literal("update")]),
  bookId: Type.Optional(Type.String({ minLength: 1 })),
  status: Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
  // Voto 0–10 con passi di 0,5 (es. 8.5).
  rating: Type.Union([
    Type.Number({ minimum: 0, maximum: 10, multipleOf: 0.5 }),
    Type.Null(),
  ]),
  readAt: Type.Union([Type.String(), Type.Null()]),
  notes: Type.Union([Type.String(), Type.Null()]),
  // Etichette libere (generi/temi).
  flair: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: MAX_FLAIR_LENGTH }), {
      maxItems: MAX_FLAIR_ITEMS,
    }),
  ),
  metadata: EditionSchema,
  alternatives: Type.Optional(Type.Array(EditionSchema)),
});

export const BookDeletePayloadSchema = Type.Object({
  bookId: Type.String({ minLength: 1 }),
  title: Type.String({ minLength: 1 }),
  authors: Type.Array(Type.String()),
  coverUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  reason: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

/**
 * Piano di `book.upsert`: la copertina è già stata scaricata e validata (magic bytes) fuori
 * transazione e scritta in un file temporaneo dentro `coversRoot/<instanceId>/`.
 */
interface BookUpsertPlan {
  /** File `.stage-<uuid>.<ext>.tmp`, spostato nel path definitivo dopo il commit. */
  stagedTempPath: string | null;
  ext: CoverImageExt | null;
}

export interface BooksHitlHandlersOptions {
  service?: BooksService;
  fetchImpl?: FetchLike;
}

export function createBooksHitlHandlers(
  options: BooksHitlHandlersOptions = {},
): Record<string, HitlHandler> {
  const service = options.service ?? defaultBooksService;
  const fetchImpl = options.fetchImpl;

  return {
    "book.upsert": defineHitlHandler({
      payloadSchema: BookUpsertPayloadSchema,
      computeDedupeKey: bookUpsertDedupeKey,

      // Fase 1: I/O di rete + file temporaneo, fuori dalla transazione.
      async plan(payload, ctx): Promise<BookUpsertPlan> {
        const downloaded = await fetchValidatedCover(
          payload.metadata?.coverUrl,
          { fetchImpl },
        );
        if (!downloaded) {
          return { stagedTempPath: null, ext: null };
        }

        const userDir = safeResolveUnder(service.coversRoot, ctx.instanceId);
        fs.mkdirSync(userDir, { recursive: true });
        const stagedTempPath = safeResolveUnder(
          userDir,
          `.stage-${crypto.randomUUID()}.${downloaded.ext}.tmp`,
        );
        fs.writeFileSync(stagedTempPath, downloaded.bytes);
        return { stagedTempPath, ext: downloaded.ext };
      },

      // Fase 2: NIENTE `async`. Solo query sincrone, tutte sulla transazione `tx`.
      commit(tx, plan, { instanceId: instanceIdValue, editedPayload }) {
        const payload = editedPayload as BookUpsertPayload;
        const saved = service.withTx(tx, () =>
          service.upsertFromHitlSync(instanceIdValue, payload, {
            resolvedCoverExt: plan.ext,
          }),
        );

        const result: BookUpsertResult = {
          bookId: saved.id,
          title: saved.title,
          status: saved.status,
          rating: saved.rating,
        };
        return result;
      },

      // Fase 3a: il file temporaneo diventa la copertina definitiva del libro.
      afterCommit(result, plan, ctx) {
        if (!plan.stagedTempPath || !plan.ext) return;
        const finalPath = safeResolveUnder(
          service.coversRoot,
          ctx.instanceId,
          `${result.bookId}.${plan.ext}`,
        );
        removeBookCoverFilesSync(ctx.instanceId, result.bookId, service.coversRoot);
        fs.renameSync(plan.stagedTempPath, finalPath);
      },

      // Fase 3b: rollback o claim perso → il file temporaneo non deve restare su disco.
      abortPlan(plan) {
        if (!plan.stagedTempPath) return;
        try {
          if (fs.existsSync(plan.stagedTempPath)) {
            fs.unlinkSync(plan.stagedTempPath);
          }
        } catch {
          // best-effort
        }
      },
    }),

    "book.delete": defineHitlHandler({
      payloadSchema: BookDeletePayloadSchema,
      computeDedupeKey: bookDeleteDedupeKey,

      commit(tx, _plan, { instanceId: instanceIdValue, editedPayload }) {
        const payload = editedPayload as BookDeletePayload;
        service.withTx(tx, () => service.removeSync(instanceIdValue, payload.bookId, {
          skipFileDelete: true,
        }));

        return {
          deletedBookId: payload.bookId,
          title: payload.title,
        };
      },

      // La copertina si cancella solo dopo il commit.
      afterCommit(result, _plan, ctx) {
        removeBookCoverFilesSync(
          ctx.instanceId,
          result.deletedBookId,
          service.coversRoot,
        );
      },
    }),
  };
}

export const booksHitlHandlers = createBooksHitlHandlers();
