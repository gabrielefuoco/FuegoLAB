import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

export const books = sqliteTable(
  "books",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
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
    // Voto in **mezzi punti** (0..20): il DTO espone `rating` 0..10 con passi di 0,5
    // (`rating = rating_half / 2`). In DB resta intero: niente virgola mobile sui voti.
    ratingHalf: integer("rating"),
    notes: text("notes"),
    // Metadati ricchi (arricchiti da Google Books o dall'utente, mai inventati).
    pages: integer("pages"),
    publisher: text("publisher"),
    // Codice lingua (ISO 639-1, es. "it", "ko") o nome se il codice non c'è.
    language: text("language"),
    // Trama lunga; `description` resta la sinossi breve.
    longDescription: text("long_description"),
    // Etichette libere (generi/temi), filtrabili: JSON array di stringhe.
    flairJson: text("flair_json").notNull().default("[]"),
    // Immagini extra della galleria (la cover resta in `cover_path`), JSON array di
    // `{ kind: "spine"|"back"|"other", path: "<instanceId>/<file>" }`.
    galleryJson: text("gallery_json").notNull().default("[]"),
    // Data di calendario ISO YYYY-MM-DD (valorizzata solo se status = "read")
    readAt: text("read_at"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_books_instance_read_order").on(t.instanceId, t.status, t.readAt, t.createdAt),
    index("idx_books_instance_rating").on(t.instanceId, t.status, t.ratingHalf),
    uniqueIndex("uq_books_instance_dedupe").on(t.instanceId, t.dedupeKey),
    uniqueIndex("uq_books_instance_external").on(t.instanceId, t.externalId),
  ],
);

/**
 * Mappa delle tabelle di proprietà del plugin (ticket 133): serve a `defineBackendApp`
 * per verificare il prefisso dichiarato in `plugins/books/capabilities.ts`.
 */
export const booksSchema = { books };
