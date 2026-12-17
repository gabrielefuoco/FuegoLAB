-- Migration del plugin Media (ticket 196).
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
CREATE TABLE IF NOT EXISTS `media_items` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `video_id` text NOT NULL,
  `kind` text NOT NULL,
  `title` text NOT NULL,
  `artists_json` text DEFAULT '[]' NOT NULL,
  `album` text,
  `duration_ms` integer,
  `channel_title` text,
  `thumbnail_url` text,
  `first_seen_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_media_items_instance_video` ON `media_items` (`instance_id`, `video_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_items_instance_kind` ON `media_items` (`instance_id`, `kind`, `first_seen_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `media_collections` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `name` text NOT NULL,
  `description` text,
  `remote_playlist_id` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_collections_instance` ON `media_collections` (`instance_id`, `updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_collections_remote` ON `media_collections` (`instance_id`, `remote_playlist_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `media_collection_items` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `collection_id` text NOT NULL,
  `video_id` text NOT NULL,
  `position` integer DEFAULT 0 NOT NULL,
  `added_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`collection_id`) REFERENCES `media_collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_media_collection_items_video` ON `media_collection_items` (`collection_id`, `video_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_collection_items_order` ON `media_collection_items` (`collection_id`, `position`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_collection_items_instance` ON `media_collection_items` (`instance_id`, `collection_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `media_channels` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `name` text NOT NULL,
  `channel_id` text NOT NULL,
  `url` text,
  `active` integer DEFAULT 1 NOT NULL,
  `added_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_media_channels_instance_channel` ON `media_channels` (`instance_id`, `channel_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_channels_instance_active` ON `media_channels` (`instance_id`, `active`);
