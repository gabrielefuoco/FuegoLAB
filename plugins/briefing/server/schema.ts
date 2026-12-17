import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

/**
 * Le fonti dell'app Briefing (ticket 184).
 *
 * Ogni riga appartiene a un'istanza (`instanceId`, FK su `instances` cascade): le fonti
 * di un'istanza non si vedono da un'altra. Lo stato del fetch (ETag, Last-Modified,
 * ultimo fetch riuscito) sta qui, non in un file `.state.json` separato.
 */
export const briefingSources = sqliteTable(
  "briefing_sources",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    kind: text("kind", { enum: ["rss", "youtube"] }).notNull(),
    tier: text("tier", { enum: ["important", "normal"] })
      .notNull()
      .default("normal"),
    /** Etichetta libera facoltativa: raggruppa le fonti nel pannello, non è un elenco chiuso. */
    category: text("category"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
    /** Ultimo fetch riuscito (200 o 304): da qui parte la finestra del prossimo fetch. */
    lastFetchAt: integer("last_fetch_at", { mode: "timestamp_ms" }),
    etag: text("etag"),
    lastModified: text("last_modified"),
    /**
     * L'esito dell'ultimo fetch quando è andato male (ticket 187): il pannello Fonti lo
     * mostra accanto all'ultimo fetch riuscito. Si azzera al primo fetch che riesce.
     */
    lastError: text("last_error"),
    lastErrorAt: integer("last_error_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("idx_briefing_sources_instance").on(t.instanceId, t.addedAt),
    uniqueIndex("uq_briefing_sources_instance_url").on(t.instanceId, t.url),
  ],
);

/**
 * Gli item scaricati dalle fonti (ticket 184): un contenuto per `guid` e per URL
 * normalizzato (senza `utm_*`) dentro la stessa istanza. Sono il materiale del Curatore;
 * la persona non li vede, legge il briefing (artefatto).
 */
export const briefingItems = sqliteTable(
  "briefing_items",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    sourceId: text("source_id")
      .notNull()
      .references(() => briefingSources.id, { onDelete: "cascade" }),
    guid: text("guid").notNull(),
    /** URL normalizzato: niente `utm_*`, niente fragment. */
    url: text("url").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_briefing_items_instance_guid").on(t.instanceId, t.guid),
    uniqueIndex("uq_briefing_items_instance_url").on(t.instanceId, t.url),
    index("idx_briefing_items_instance_published").on(
      t.instanceId,
      t.publishedAt,
      t.fetchedAt,
    ),
    index("idx_briefing_items_instance_source").on(
      t.instanceId,
      t.sourceId,
      t.fetchedAt,
    ),
  ],
);

/** Mappa delle tabelle del plugin, per `defineBackendApp` (confine + migration). */
export const briefingSchema = { briefingSources, briefingItems };
