-- FTS5 per la ricerca alimenti (ticket 144, docs/spec/09-soglie-sqlite.md §2.1).
--
-- FTS5 non è esprimibile in Drizzle: la SQL è scritta a mano e vive solo qui e in
-- `server/src/core/db/fts.ts`. La tabella è "external content" (`content='foods'`), quindi
-- non duplica i dati: l'indice legge il testo da `foods` tramite il rowid.
--
-- Tokenizer: `unicode61 remove_diacritics 2` -> `caffe` trova `Caffè` e viceversa (il LIKE
-- precedente non lo faceva). `prefix='2 3'` copre le query parziali (`pom`, `pomo`, `pomod`).
CREATE VIRTUAL TABLE `foods_fts` USING fts5(
	`name`,
	`category`,
	content='foods',
	content_rowid='rowid',
	tokenize='unicode61 remove_diacritics 2',
	prefix='2 3'
);--> statement-breakpoint
CREATE TRIGGER `foods_fts_ai` AFTER INSERT ON `foods` BEGIN
	INSERT INTO `foods_fts` (`rowid`, `name`, `category`)
	VALUES (new.`rowid`, new.`name`, new.`category`);
END;--> statement-breakpoint
CREATE TRIGGER `foods_fts_ad` AFTER DELETE ON `foods` BEGIN
	INSERT INTO `foods_fts` (`foods_fts`, `rowid`, `name`, `category`)
	VALUES ('delete', old.`rowid`, old.`name`, old.`category`);
END;--> statement-breakpoint
CREATE TRIGGER `foods_fts_au` AFTER UPDATE ON `foods` BEGIN
	INSERT INTO `foods_fts` (`foods_fts`, `rowid`, `name`, `category`)
	VALUES ('delete', old.`rowid`, old.`name`, old.`category`);
	INSERT INTO `foods_fts` (`rowid`, `name`, `category`)
	VALUES (new.`rowid`, new.`name`, new.`category`);
END;--> statement-breakpoint
-- Backfill: 'rebuild' rilegge i ~900 alimenti CREA gia' presenti e riempie l'indice.
INSERT INTO `foods_fts` (`foods_fts`) VALUES ('rebuild');
