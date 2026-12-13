CREATE TABLE `chat_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`user_id` text NOT NULL,
	`text` text NOT NULL,
	`client_message_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`hold_reason` text,
	`position` integer DEFAULT 0 NOT NULL,
	`turn_id` text,
	`error_code` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_chat_queue_client_id` ON `chat_queue` (`chat_id`,`client_message_id`);--> statement-breakpoint
CREATE INDEX `idx_chat_queue_chat_status` ON `chat_queue` (`chat_id`,`status`,`position`);--> statement-breakpoint
ALTER TABLE `chat_sessions` ADD `queue_paused` integer DEFAULT false NOT NULL;