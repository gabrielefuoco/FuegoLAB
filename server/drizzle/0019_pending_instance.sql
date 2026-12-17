-- Ticket 174 — la proposta HITL è dell'istanza: autore, confermatore, e la conferma è di
-- qualunque membro.
--
--   instance_id  l'istanza della chat che ha generato la proposta (backfill da
--                `chat_sessions.instance_id`; `NULL` solo per chat storiche senza istanza)
--   proposed_by  chi ha proposto: l'autore del messaggio che ha generato il turno
--   decided_by   chi ha confermato o annullato; la data è `resolved_at` (valorizzata anche
--                dalle scadenze, dove `decided_by` resta `NULL`)
--
-- `user_id` resta: è chi ha fatto il turno, e per le proposte legacy senza istanza è ancora
-- l'unico riferimento di appartenenza. `proposed_by`/`decided_by` non si backfillano: prima
-- del ticket non si sapeva chi avesse deciso (e la decisione era solo dell'autore).
ALTER TABLE `pending_actions` ADD `instance_id` text REFERENCES `instances`(`id`) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `pending_actions` ADD `proposed_by` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `pending_actions` ADD `decided_by` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
UPDATE `pending_actions`
SET `instance_id` = (
  SELECT `instance_id` FROM `chat_sessions` WHERE `chat_sessions`.`id` = `pending_actions`.`chat_id`
)
WHERE `instance_id` IS NULL;--> statement-breakpoint
CREATE INDEX `idx_pending_instance_status` ON `pending_actions` (`instance_id`,`status`);
