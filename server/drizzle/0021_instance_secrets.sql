CREATE TABLE `instance_secrets` (
	`instance_id` text NOT NULL,
	`key` text NOT NULL,
	`value_ciphertext` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	PRIMARY KEY(`instance_id`, `key`),
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_instance_secrets_instance` ON `instance_secrets` (`instance_id`);
