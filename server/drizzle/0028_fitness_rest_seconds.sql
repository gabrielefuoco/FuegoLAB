-- Recupero tra le serie (mappa 12, ticket 233): secondi di riposo per esercizio, con
-- default 90 s. Denormalizzato su `workout_exercises` alla nascita della sessione, cosi'
-- cambiare il valore nel catalogo non cambia una sessione gia' in corso.
ALTER TABLE `exercises` ADD `rest_seconds` integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_exercises` ADD `rest_seconds` integer DEFAULT 90 NOT NULL;
