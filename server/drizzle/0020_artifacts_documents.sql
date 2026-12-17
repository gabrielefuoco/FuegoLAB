-- Ticket 182 — gli artefatti sono **documenti**, non spec di widget fissate (ADR 0002).
--
-- La tabella cambia forma: `instance_id`, `path` (relativo al workspace dell'istanza,
-- **unico per istanza**), `kind` (md | html), `title`, `created_by_kind`/`created_by`,
-- provenienza (`chat_id`), `created_at`, `updated_at`. Non ci sono più `user_id`, `scope`,
-- `library`, `spec`, `data_bindings_json` (erano la vecchia forma).
--
-- Le righe esistenti **non si buttano**: si parcheggiano in `artifacts_legacy` e le
-- converte in file markdown (con la fence `openui-lang`) `migrateLegacyArtifacts()`, che
-- gira subito dopo `migrate()` (come i workspace del 170): il migrator SQL non scrive file.
-- La tabella parcheggiata sparisce quando non resta niente da convertire.
--
-- Scritta a mano (drizzle-kit voleva un prompt interattivo per i conflitti di colonne):
-- lo schema di riferimento è `meta/0020_snapshot.json`, allineato a `schema.ts`.
ALTER TABLE `artifacts` RENAME TO `artifacts_legacy`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_artifacts_user_app`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_artifacts_chat`;--> statement-breakpoint
CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`app_id` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`created_by_kind` text NOT NULL,
	`created_by` text NOT NULL,
	`chat_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_artifacts_instance_path` ON `artifacts` (`instance_id`,`path`);--> statement-breakpoint
CREATE INDEX `idx_artifacts_instance_updated` ON `artifacts` (`instance_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_artifacts_chat` ON `artifacts` (`chat_id`);
