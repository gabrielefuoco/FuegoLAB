-- Plugin Briefing (ticket 187): lo stato dell'ultimo errore di fetch della fonte.
-- Vive fuori dal journal del core: `__pos_plugin_migrations` la traccia a parte.
ALTER TABLE `briefing_sources` ADD `last_error` text;
--> statement-breakpoint
ALTER TABLE `briefing_sources` ADD `last_error_at` integer;
