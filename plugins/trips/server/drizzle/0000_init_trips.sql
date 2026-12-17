-- Migration del plugin Viaggi (ticket 177).
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
-- Il viaggio è l'istanza: niente tabella `trips`, solo giorni, tappe e documenti.
CREATE TABLE IF NOT EXISTS `trips_days` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `title` text NOT NULL,
  `subtitle` text,
  `zones` text,
  `date_str` text,
  `day_name` text,
  `anchor_address` text,
  `anchor_lat` real,
  `anchor_lng` real,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_trips_days_instance_order` ON `trips_days` (`instance_id`,`sort_order`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `trips_stages` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `day_id` text NOT NULL,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `time_slot` text,
  `icon` text,
  `activity_title` text NOT NULL,
  `description` text,
  `lat` real,
  `lng` real,
  `location_address` text,
  `sub_steps_json` text DEFAULT '[]' NOT NULL,
  `image_url` text,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`day_id`) REFERENCES `trips_days`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_trips_stages_instance_day` ON `trips_stages` (`instance_id`,`day_id`,`sort_order`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `trips_documents` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `stage_id` text NOT NULL,
  `file` text NOT NULL,
  `file_name` text NOT NULL,
  `file_type` text NOT NULL,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`stage_id`) REFERENCES `trips_stages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_trips_documents_instance_stage` ON `trips_documents` (`instance_id`,`stage_id`,`created_at`);
