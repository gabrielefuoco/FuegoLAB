-- Luoghi / POI (ticket 244): catalogo globale dei posti (Nominatim + scraping Google Maps).
-- `place_id` e `osm_id` opzionali con indici unici parziali; `photos_json` tiene solo URL.
CREATE TABLE `places` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text,
	`osm_id` text,
	`name` text NOT NULL,
	`name_secondary` text,
	`address_local` text NOT NULL,
	`address_en` text,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`hours_json` text,
	`rating` real,
	`reviews` integer,
	`photos_json` text,
	`source` text NOT NULL,
	`approx` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_places_place_id` ON `places` (`place_id`) WHERE "places"."place_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_places_osm_id` ON `places` (`osm_id`) WHERE "places"."osm_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_places_name` ON `places` (`name`);
