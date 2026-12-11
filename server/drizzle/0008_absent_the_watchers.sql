-- Ticket 122: chiave d'ordine stabile (`seq`), `client_message_id` e tabella `chat_turns`.
--
-- Generato da `drizzle-kit generate` e poi riordinato a mano: il backfill di `seq` deve
-- avvenire **dopo** le `ADD COLUMN` e **prima** dell'indice unico su `(chat_id, seq)`,
-- altrimenti i messaggi già in produzione (tutti `seq = NULL`) entrano nell'indice e la
-- migrazione non è più applicabile. La migrazione gira una volta sola (journal Drizzle),
-- quindi non serve `IF NOT EXISTS`.

-- 1) Contatore monotono per chat: mai `MAX(seq)+1`, così cancellare l'ultimo messaggio
--    non ricicla mai un `seq`.
ALTER TABLE `chat_sessions` ADD `last_seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint

-- 2) Colonna `seq` (nullable: serve il backfill) e idempotenza dello steer (ticket 124).
ALTER TABLE `chat_messages` ADD `seq` integer;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `client_message_id` text;--> statement-breakpoint

-- 3) Backfill deterministico con l'ordine storico `(created_at, id)`.
UPDATE `chat_messages`
SET `seq` = ranked.rn
FROM (
	SELECT
		`id`,
		ROW_NUMBER() OVER (PARTITION BY `chat_id` ORDER BY `created_at` ASC, `id` ASC) AS rn
	FROM `chat_messages`
) AS ranked
WHERE `chat_messages`.`id` = ranked.`id`;--> statement-breakpoint

-- 4) Allinea il contatore al massimo assegnato: il prossimo messaggio riparte da lì.
UPDATE `chat_sessions`
SET `last_seq` = COALESCE(
	(SELECT MAX(`seq`) FROM `chat_messages` WHERE `chat_messages`.`chat_id` = `chat_sessions`.`id`),
	0
);--> statement-breakpoint

-- 5) Indice unico **dopo** il backfill: cursore O(log n) e unicità strutturale.
CREATE UNIQUE INDEX `uq_messages_chat_seq` ON `chat_messages` (`chat_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_messages_chat_client_id` ON `chat_messages` (`chat_id`,`client_message_id`) WHERE "chat_messages"."client_message_id" IS NOT NULL;--> statement-breakpoint

-- 6) Turni durevoli: lo schema nasce qui, la macchina a stati nel ticket 123.
CREATE TABLE `chat_turns` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`last_heartbeat_at` integer NOT NULL,
	`finished_at` integer,
	`assistant_message_id` text,
	`steer_count` integer DEFAULT 0 NOT NULL,
	`error_code` text,
	`error_message` text,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_turns_chat_status` ON `chat_turns` (`chat_id`,`status`);--> statement-breakpoint
-- Un solo turno `running` per chat: il mutex del turno vive nel DB, non in memoria.
CREATE UNIQUE INDEX `uq_turns_single_running_per_chat` ON `chat_turns` (`chat_id`) WHERE "chat_turns"."status" = 'running';
