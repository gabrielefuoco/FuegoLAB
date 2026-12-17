import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

/**
 * Tabelle del plugin Media (ticket 196). Tutte con `instanceId`: i dati vivono
 * nell'istanza, non nell'utente, e la guardia `scopedDb` rifiuta scritture senza istanza.
 *
 * - `media_items`: catalogo per `videoId` (lo stesso id vale per un video e per la sua
 *   traccia musicale). Unico per (instance_id, video_id). Nessuna potatura in v1.
 * - `media_collections`: raccolte; possono mescolare brani e video. Una playlist
 *   esistente di YouTube Music entra come raccolta con `remotePlaylistId`.
 * - `media_collection_items`: appartenenza (collection_id, video_id), unica.
 * - `media_channels`: i canali seguiti di Media (lista propria, non quella di Briefing).
 */
export const mediaItems = sqliteTable(
  "media_items",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    kind: text("kind", { enum: ["music", "video"] }).notNull(),
    title: text("title").notNull(),
    artistsJson: text("artists_json").notNull().default("[]"),
    album: text("album"),
    durationMs: integer("duration_ms"),
    channelTitle: text("channel_title"),
    thumbnailUrl: text("thumbnail_url"),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_media_items_instance_video").on(t.instanceId, t.videoId),
    index("idx_media_items_instance_kind").on(
      t.instanceId,
      t.kind,
      t.firstSeenAt,
    ),
  ],
);

export const mediaCollections = sqliteTable(
  "media_collections",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    remotePlaylistId: text("remote_playlist_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_media_collections_instance").on(t.instanceId, t.updatedAt),
    index("idx_media_collections_remote").on(t.instanceId, t.remotePlaylistId),
  ],
);

export const mediaCollectionItems = sqliteTable(
  "media_collection_items",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    collectionId: text("collection_id")
      .notNull()
      .references(() => mediaCollections.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    position: integer("position").notNull().default(0),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_media_collection_items_video").on(
      t.collectionId,
      t.videoId,
    ),
    index("idx_media_collection_items_order").on(t.collectionId, t.position),
    index("idx_media_collection_items_instance").on(t.instanceId, t.collectionId),
  ],
);

export const mediaChannels = sqliteTable(
  "media_channels",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    channelId: text("channel_id").notNull(),
    url: text("url"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_media_channels_instance_channel").on(
      t.instanceId,
      t.channelId,
    ),
    index("idx_media_channels_instance_active").on(t.instanceId, t.active),
  ],
);

/** Mappa delle tabelle di proprietà del plugin, per `defineBackendApp`. */
export const mediaSchema = {
  mediaItems,
  mediaCollections,
  mediaCollectionItems,
  mediaChannels,
};
