-- Migration del plugin di prova del gate `instance` (ticket 180).
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
CREATE TABLE IF NOT EXISTS `journal_entries` (
  `id` text PRIMARY KEY NOT NULL,
  `instance_id` text NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_journal_entries_instance` ON `journal_entries` (`instance_id`, `updated_at`);
