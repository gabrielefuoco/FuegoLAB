-- Ticket 202: le proprietà del frontmatter sugli artefatti.
-- Le cinque proprietà standard come colonne (per filtrare e ordinare in SQL) più il
-- frontmatter grezzo in JSON. La `date` delle righe esistenti si riempie con `created_at`:
-- un artefatto senza data dichiarata vale la data in cui è stato salvato.
ALTER TABLE `artifacts` ADD `date` integer;--> statement-breakpoint
UPDATE `artifacts` SET `date` = `created_at` WHERE `date` IS NULL;--> statement-breakpoint
ALTER TABLE `artifacts` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `artifacts` ADD `status` text;--> statement-breakpoint
ALTER TABLE `artifacts` ADD `sort_order` real;--> statement-breakpoint
ALTER TABLE `artifacts` ADD `frontmatter` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_artifacts_instance_date` ON `artifacts` (`instance_id`,`date`);--> statement-breakpoint
CREATE INDEX `idx_artifacts_instance_status` ON `artifacts` (`instance_id`,`status`);
