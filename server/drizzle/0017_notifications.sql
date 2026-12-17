-- Ticket 189 — le notifiche del Core: memoria (letto/non letto), preferenze per tipo.
--
-- Due tabelle nuove, nessun dato da migrare: le notifiche nascono adesso (prima l'inbox
-- era una vista derivata, ticket 168, e resta com'è).
--
--   notifications            una riga per avviso: destinatario, istanza, tipo, titolo,
--                            collegamento strutturato, autore (`NULL` = l'agente), data,
--                            `read_at` (`NULL` = non letta). Vive solo il giorno corrente.
--   notification_preferences (user_id, type) -> enabled. L'assenza di riga vale **acceso**:
--                            il default è tutti e quattro i tipi attivi, senza backfill.
--
-- Generata con `drizzle-kit generate`, poi **ridotta a mano** alle sole due tabelle: il
-- config del core elenca anche `plugins/*/server/schema.ts` e la generate emetteva le
-- tabelle di briefing/media/trips, che vivono nelle migration dei loro plugin.
CREATE TABLE `notification_preferences` (
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`user_id`, `type`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`link_kind` text NOT NULL,
	`link_app_id` text NOT NULL,
	`link_chat_id` text,
	`link_artifact_id` text,
	`actor_id` text,
	`created_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_recipient_created` ON `notifications` (`recipient_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_notifications_created` ON `notifications` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_notifications_instance` ON `notifications` (`instance_id`);
