ALTER TABLE `pending_actions` ADD `request_id` text;--> statement-breakpoint
ALTER TABLE `pending_actions` ADD `payload_hash` text;--> statement-breakpoint
CREATE INDEX `idx_pending_user_request` ON `pending_actions` (`user_id`,`request_id`);