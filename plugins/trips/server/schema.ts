import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

/**
 * Tabelle del plugin Viaggi (ticket 177), portate da Viaggetto
 * (`supabase_schema.sql` + `types.ts`).
 *
 * Tre tabelle, tutte con `instance_id` (FK `instances.id`, cascade): **non c'è una tabella
 * `trips`**, perché il viaggio è l'istanza del Core (il titolo è il nome dell'istanza).
 * Niente `public_share_token`, RLS o Supabase: fuori scope (mappa 4).
 *
 * Le migration che le creano vivono in `plugins/trips/server/drizzle/`.
 */

export const tripsDays = sqliteTable(
  "trips_days",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    zones: text("zones"),
    dateStr: text("date_str"),
    dayName: text("day_name"),
    anchorAddress: text("anchor_address"),
    anchorLat: real("anchor_lat"),
    anchorLng: real("anchor_lng"),
    // `true` = coordinate stimate da Nominatim (pin approssimativo, «posizione stimata»).
    anchorApprox: integer("anchor_approx", { mode: "boolean" }).notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_trips_days_instance_order").on(t.instanceId, t.sortOrder, t.createdAt),
  ],
);

export const tripsStages = sqliteTable(
  "trips_stages",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    dayId: text("day_id")
      .notNull()
      .references(() => tripsDays.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    timeSlot: text("time_slot"),
    icon: text("icon"),
    activityTitle: text("activity_title").notNull(),
    description: text("description"),
    lat: real("lat"),
    lng: real("lng"),
    locationAddress: text("location_address"),
    // `place_id` Google (da `google_maps_place`): identifica la scheda esatta del posto nel link Maps.
    placeId: text("place_id"),
    // Array di stringhe in JSON, come `books.authors_json`: il servizio lo legge e scrive.
    subStepsJson: text("sub_steps_json").notNull().default("[]"),
    imageUrl: text("image_url"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_trips_stages_instance_day").on(t.instanceId, t.dayId, t.sortOrder),
  ],
);

export const tripsDocuments = sqliteTable(
  "trips_documents",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    stageId: text("stage_id")
      .notNull()
      .references(() => tripsStages.id, { onDelete: "cascade" }),
    // Path relativo al workspace dell'istanza (`inbox/…` o `out/…`): il file, non un bucket.
    file: text("file").notNull(),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_trips_documents_instance_stage").on(
      t.instanceId,
      t.stageId,
      t.createdAt,
    ),
  ],
);

/**
 * Mappa delle tabelle di proprietà del plugin: serve a `defineBackendApp` per verificare
 * il prefisso dichiarato in `plugins/trips/capabilities.ts` e a pianificare le migration.
 */
export const tripsSchema = { tripsDays, tripsStages, tripsDocuments };
