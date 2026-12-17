import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

/**
 * Tabella di prova del gate `instance` (ticket 180): prefisso `journal_` e `instance_id`
 * come ogni tabella di plugin. La migration che la crea vive in
 * `plugins/journal/server/drizzle/0000_init_journal.sql`.
 */
export const journalEntries = sqliteTable(
  "journal_entries",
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
  (t) => [index("idx_journal_entries_instance").on(t.instanceId, t.updatedAt)],
);

export const journalSchema = { journalEntries };
