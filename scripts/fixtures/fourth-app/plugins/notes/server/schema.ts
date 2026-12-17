import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

/**
 * Tabella di prova del gate "quarta app": prefisso `notes_`, nessuna modifica al core.
 * La migration che la crea vive in `plugins/notes/server/drizzle/0000_init_notes.sql`.
 */
export const notesEntries = sqliteTable(
  "notes_entries",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_notes_entries_instance").on(t.instanceId, t.updatedAt)],
);

export const notesSchema = { notesEntries };
