CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`app_id` text NOT NULL,
	`chat_id` text,
	`message_id` text,
	`scope` text DEFAULT 'user' NOT NULL,
	`library` text DEFAULT 'chat' NOT NULL,
	`title` text NOT NULL,
	`spec` text NOT NULL,
	`data_bindings_json` text,
	`pinned_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_artifacts_user_app` ON `artifacts` (`user_id`,`app_id`,`pinned_at`);--> statement-breakpoint
CREATE INDEX `idx_artifacts_chat` ON `artifacts` (`chat_id`);