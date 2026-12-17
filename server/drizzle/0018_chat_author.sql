-- Ticket 173 — la chat è dell'istanza: ogni bolla utente ha un autore.
--
-- `chat_messages.author_id` (nullable: l'assistente non ce l'ha) punta a `user` con
-- `ON DELETE SET NULL`: togliere un membro dall'istanza — o cancellare l'utente — non
-- porta via i messaggi, che restano nella chat col nome di chi li ha scritti.
--
-- Backfill: le chat nate prima di questo ticket erano di un utente solo (l'autore della
-- chat), quindi i messaggi `user` che non hanno un autore prendono `chat_sessions.user_id`.
-- È l'approssimazione migliore possibile per lo storico: da qui in poi l'autore lo scrive
-- la rotta, non si deduce più.
ALTER TABLE `chat_messages` ADD `author_id` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
UPDATE `chat_messages`
SET `author_id` = (
  SELECT `user_id` FROM `chat_sessions` WHERE `chat_sessions`.`id` = `chat_messages`.`chat_id`
)
WHERE `role` = 'user' AND `author_id` IS NULL;
