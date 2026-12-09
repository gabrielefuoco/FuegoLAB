ALTER TABLE `foods` ADD `prep_state` text;--> statement-breakpoint
ALTER TABLE `foods` ADD `density_g_per_ml` real;--> statement-breakpoint
ALTER TABLE `foods` ADD `display_unit` text DEFAULT 'g' NOT NULL;--> statement-breakpoint
ALTER TABLE `foods` ADD `fetched_at` integer;