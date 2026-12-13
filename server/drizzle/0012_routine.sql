CREATE TABLE `routine_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_id` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`payload` text,
	`scheduled_for` integer,
	`queue_item_id` text,
	`turn_id` text,
	`wait_id` text,
	`attempt` integer DEFAULT 0 NOT NULL,
	`error_code` text,
	`error_message` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	FOREIGN KEY (`routine_id`) REFERENCES `routines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_routine_runs_occurrence` ON `routine_runs` (`routine_id`,`scheduled_for`) WHERE "routine_runs"."scheduled_for" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_routine_runs_routine` ON `routine_runs` (`routine_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_routine_runs_open` ON `routine_runs` (`status`);--> statement-breakpoint
CREATE TABLE `routines` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`app_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`name` text NOT NULL,
	`instruction` text NOT NULL,
	`trigger_kind` text NOT NULL,
	`cron` text,
	`timezone` text DEFAULT 'Europe/Rome' NOT NULL,
	`webhook_secret_hash` text,
	`limit_policy` text DEFAULT 'wait' NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`next_run_at` integer,
	`last_run_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_routines_due` ON `routines` (`paused`,`trigger_kind`,`next_run_at`);--> statement-breakpoint
CREATE INDEX `idx_routines_user_app` ON `routines` (`user_id`,`app_id`,`agent_id`);