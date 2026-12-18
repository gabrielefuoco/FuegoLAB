CREATE TABLE `hitl_waits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`app_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`opened_turn_id` text NOT NULL,
	`action_id` text NOT NULL,
	`note` text,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`closed_reason` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`action_id`) REFERENCES `pending_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_hitl_waits_action_open` ON `hitl_waits` (`action_id`,`closed_at`);--> statement-breakpoint
CREATE INDEX `idx_hitl_waits_chat_open` ON `hitl_waits` (`chat_id`,`closed_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_hitl_waits_open_action` ON `hitl_waits` (`chat_id`,`action_id`) WHERE "hitl_waits"."closed_at" IS NULL;