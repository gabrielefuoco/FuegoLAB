import type {
  BookDeletePayload,
  BookUpsertPayload,
  BookUpsertResult,
} from "@personal-os/shared/books";
import { Type } from "typebox";
import type { HitlHandler } from "../../core/registry/types";
import {
  booksService as defaultBooksService,
  fetchValidatedCover,
  removeBookCoverFilesSync,
  writeCoverFileSync,
  type BooksService,
  type DownloadedCover,
  type FetchLike,
} from "./booksService";

export const EditionSchema = Type.Object({
  externalId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  isbn13: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  title: Type.String({ minLength: 1 }),
  authors: Type.Array(Type.String()),
  publishedYear: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  categories: Type.Optional(Type.Array(Type.String())),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  coverUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

export const BookUpsertPayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("add"), Type.Literal("update")]),
  bookId: Type.Optional(Type.String({ minLength: 1 })),
  status: Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
  rating: Type.Union([Type.Number({ minimum: 1, maximum: 10 }), Type.Null()]),
  readAt: Type.Union([Type.String(), Type.Null()]),
  notes: Type.Union([Type.String(), Type.Null()]),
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

interface UpsertAssets {
  downloadedCover: DownloadedCover | null;
  commitTarget: {
    userId: string;
    bookId: string;
  } | null;
}

interface DeleteAssets {
  target: {
    userId: string;
    bookId: string;
  } | null;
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
    "book.upsert": {
      payloadSchema: BookUpsertPayloadSchema,

      async resolveAssets(payload): Promise<UpsertAssets> {
        const parsed = payload as BookUpsertPayload;
        const downloadedCover = await fetchValidatedCover(
          parsed.metadata?.coverUrl,
          { fetchImpl },
        );
        return {
          downloadedCover,
          commitTarget: null,
        };
      },

      async confirm({ userId, editedPayload, assets }) {
        const payload = editedPayload as BookUpsertPayload;
        const upsertAssets = assets as UpsertAssets | undefined;

        const saved = service.upsertFromHitlSync(userId, payload, {
          resolvedCoverExt: upsertAssets?.downloadedCover?.ext ?? null,
        });

        if (upsertAssets) {
          upsertAssets.commitTarget = {
            userId,
            bookId: saved.id,
          };
        }

        const result: BookUpsertResult = {
          bookId: saved.id,
          title: saved.title,
          status: saved.status,
          rating: saved.rating,
        };
        return { result };
      },

      cleanup(assets) {
        const upsertAssets = assets as UpsertAssets | undefined;
        if (!upsertAssets?.downloadedCover || !upsertAssets.commitTarget) {
          return;
        }
        writeCoverFileSync(
          upsertAssets.commitTarget.userId,
          upsertAssets.commitTarget.bookId,
          upsertAssets.downloadedCover.ext,
          upsertAssets.downloadedCover.bytes,
          service.coversRoot,
        );
      },
    },

    "book.delete": {
      payloadSchema: BookDeletePayloadSchema,

      async resolveAssets(): Promise<DeleteAssets> {
        return { target: null };
      },

      async confirm({ userId, editedPayload, assets }) {
        const payload = editedPayload as BookDeletePayload;
        const deleteAssets = assets as DeleteAssets | undefined;

        service.removeSync(userId, payload.bookId, { skipFileDelete: true });
        if (deleteAssets) {
          deleteAssets.target = { userId, bookId: payload.bookId };
        }

        return {
          result: {
            deletedBookId: payload.bookId,
            title: payload.title,
          },
        };
      },

      cleanup(assets) {
        const deleteAssets = assets as DeleteAssets | undefined;
        if (!deleteAssets?.target) return;
        removeBookCoverFilesSync(
          deleteAssets.target.userId,
          deleteAssets.target.bookId,
          service.coversRoot,
        );
      },
    },
  };
}

export const booksHitlHandlers = createBooksHitlHandlers();
