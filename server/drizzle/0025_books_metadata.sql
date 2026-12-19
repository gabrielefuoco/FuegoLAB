-- Libri (ticket 219): metadati ricchi, voto in mezzi punti, flair, galleria immagini.
-- Vive nella catena del Core: `books` è un plugin storico, le sue tabelle sono nate qui
-- (la baseline di `__pos_plugin_migrations` salterebbe qualsiasi file in plugins/books/server/drizzle).
ALTER TABLE `books` ADD `pages` integer;--> statement-breakpoint
ALTER TABLE `books` ADD `publisher` text;--> statement-breakpoint
ALTER TABLE `books` ADD `language` text;--> statement-breakpoint
ALTER TABLE `books` ADD `long_description` text;--> statement-breakpoint
ALTER TABLE `books` ADD `flair_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `books` ADD `gallery_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
-- Backfill voto: la colonna `rating` resta intera ma cambia unità (mezzi punti 0..20).
-- Un vecchio voto n (1..10) diventa 2n, cioè lo stesso valore n nel DTO (rating = rating/2).
UPDATE `books` SET `rating` = `rating` * 2 WHERE `rating` IS NOT NULL;
