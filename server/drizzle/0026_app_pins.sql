CREATE TABLE `app_pins` (
	`user_id` text NOT NULL,
	`app_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_app_pins_user_app` ON `app_pins` (`user_id`,`app_id`);--> statement-breakpoint
CREATE INDEX `idx_app_pins_user` ON `app_pins` (`user_id`,`created_at`);