-- Plugin Briefing (ticket 184): fonti e item, ognuno con la sua istanza.
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
CREATE TABLE IF NOT EXISTS `briefing_sources` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `name` text NOT NULL,
  `url` text NOT NULL,
  `kind` text NOT NULL,
  `tier` text DEFAULT 'normal' NOT NULL,
  `category` text,
  `active` integer DEFAULT true NOT NULL,
  `added_at` integer NOT NULL,
  `last_fetch_at` integer,
  `etag` text,
  `last_modified` text,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_briefing_sources_instance` ON `briefing_sources` (`instance_id`, `added_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_briefing_sources_instance_url` ON `briefing_sources` (`instance_id`, `url`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `briefing_items` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `source_id` text NOT NULL,
  `guid` text NOT NULL,
  `url` text NOT NULL,
  `title` text NOT NULL,
  `summary` text,
  `published_at` integer,
  `fetched_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`source_id`) REFERENCES `briefing_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_briefing_items_instance_guid` ON `briefing_items` (`instance_id`, `guid`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_briefing_items_instance_url` ON `briefing_items` (`instance_id`, `url`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_briefing_items_instance_published` ON `briefing_items` (`instance_id`, `published_at`, `fetched_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_briefing_items_instance_source` ON `briefing_items` (`instance_id`, `source_id`, `fetched_at`);
