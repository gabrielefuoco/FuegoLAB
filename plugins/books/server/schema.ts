import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@core/db/schema";

export const books = sqliteTable(
  "books",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    externalId: text("external_id"),
    isbn13: text("isbn13"),
    title: text("title").notNull(),
    authorsJson: text("authors_json").notNull(),
    publishedYear: integer("published_year"),
    categoriesJson: text("categories_json").notNull().default("[]"),
    description: text("description"),
    coverPath: text("cover_path"),
    // lower(title)|lower(primo autore), normalizzato senza accenti ne spazi doppi
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status", { enum: ["read", "to_read"] }).notNull(),
    rating: integer("rating"),
    notes: text("notes"),
    // Data di calendario ISO YYYY-MM-DD (valorizzata solo se status = "read")
    readAt: text("read_at"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_books_user_read_order").on(t.userId, t.status, t.readAt, t.createdAt),
    index("idx_books_user_rating").on(t.userId, t.status, t.rating),
    uniqueIndex("uq_books_user_dedupe").on(t.userId, t.dedupeKey),
    uniqueIndex("uq_books_user_external").on(t.userId, t.externalId),
  ],
);

/**
 * Mappa delle tabelle di proprietà del plugin (ticket 133): serve a `defineBackendApp`
 * per verificare il prefisso dichiarato in `plugins/books/capabilities.ts`.
 */
export const booksSchema = { books };
