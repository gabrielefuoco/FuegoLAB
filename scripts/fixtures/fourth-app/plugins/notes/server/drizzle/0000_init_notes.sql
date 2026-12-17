-- Migration del plugin di prova (gate "quarta app", ticket 133).
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
CREATE TABLE IF NOT EXISTS `notes_entries` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_notes_entries_instance` ON `notes_entries` (`instance_id`, `updated_at`);
