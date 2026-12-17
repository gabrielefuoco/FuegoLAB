CREATE TABLE `instance_agents` (
	`instance_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`name` text,
	`sort` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`instance_id`, `agent_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_instance_agents_instance` ON `instance_agents` (`instance_id`,`sort`);--> statement-breakpoint
CREATE TABLE `instance_members` (
	`instance_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	PRIMARY KEY(`instance_id`, `user_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_instance_members_user` ON `instance_members` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_instance_members_owner` ON `instance_members` (`instance_id`) WHERE "instance_members"."role" = 'owner';--> statement-breakpoint
CREATE TABLE `instances` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_instances_app` ON `instances` (`app_id`);--> statement-breakpoint
CREATE INDEX `idx_instances_created` ON `instances` (`created_at`);--> statement-breakpoint
ALTER TABLE `agent_waits` ADD `instance_id` text REFERENCES instances(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `idx_agent_waits_instance` ON `agent_waits` (`instance_id`,`closed_at`);--> statement-breakpoint
ALTER TABLE `chat_sessions` ADD `instance_id` text REFERENCES instances(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `idx_chats_instance` ON `chat_sessions` (`instance_id`,`archived`,`updated_at`);--> statement-breakpoint
ALTER TABLE `routines` ADD `instance_id` text REFERENCES instances(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `idx_routines_instance` ON `routines` (`instance_id`,`app_id`);--> statement-breakpoint

-- ─── Ticket 170: istanze di default per ogni utente esistente ───────────────
-- Libri → «La mia libreria», Fitness → «Palestra»; gli agenti sono quelli del manifest.
INSERT OR IGNORE INTO `instances` (`id`, `app_id`, `name`, `created_at`)
SELECT 'inst-books-' || `id`, 'books', 'La mia libreria', 1797907600000 FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instances` (`id`, `app_id`, `name`, `created_at`)
SELECT 'inst-fitness-' || `id`, 'fitness', 'Palestra', 1797907600000 FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instance_agents` (`instance_id`, `agent_id`, `name`, `sort`)
SELECT 'inst-books-' || `id`, 'librarian', NULL, 0 FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instance_agents` (`instance_id`, `agent_id`, `name`, `sort`)
SELECT 'inst-fitness-' || `id`, 'gym-coach', NULL, 0 FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instance_agents` (`instance_id`, `agent_id`, `name`, `sort`)
SELECT 'inst-fitness-' || `id`, 'dietitian', NULL, 1 FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instance_members` (`instance_id`, `user_id`, `role`)
SELECT 'inst-books-' || `id`, `id`, 'owner' FROM `user`;
--> statement-breakpoint
INSERT OR IGNORE INTO `instance_members` (`instance_id`, `user_id`, `role`)
SELECT 'inst-fitness-' || `id`, `id`, 'owner' FROM `user`;
--> statement-breakpoint
-- Backfill: ogni chat/routine/attesa esistente va all'istanza di default dell'app
-- (solo dove l'app ne dichiara una; per le altre resta NULL).
UPDATE `chat_sessions`
SET `instance_id` = (
  SELECT i.`id` FROM `instances` i
  JOIN `instance_members` m ON m.`instance_id` = i.`id`
  WHERE i.`app_id` = `chat_sessions`.`app_id`
    AND m.`user_id` = `chat_sessions`.`user_id`
    AND m.`role` = 'owner'
  ORDER BY i.`created_at`, i.`id`
  LIMIT 1
)
WHERE `instance_id` IS NULL
  AND EXISTS (
    SELECT 1 FROM `instances` i
    JOIN `instance_members` m ON m.`instance_id` = i.`id`
    WHERE i.`app_id` = `chat_sessions`.`app_id`
      AND m.`user_id` = `chat_sessions`.`user_id`
      AND m.`role` = 'owner'
  );
--> statement-breakpoint
UPDATE `routines`
SET `instance_id` = (
  SELECT i.`id` FROM `instances` i
  JOIN `instance_members` m ON m.`instance_id` = i.`id`
  WHERE i.`app_id` = `routines`.`app_id`
    AND m.`user_id` = `routines`.`user_id`
    AND m.`role` = 'owner'
  ORDER BY i.`created_at`, i.`id`
  LIMIT 1
)
WHERE `instance_id` IS NULL
  AND EXISTS (
    SELECT 1 FROM `instances` i
    JOIN `instance_members` m ON m.`instance_id` = i.`id`
    WHERE i.`app_id` = `routines`.`app_id`
      AND m.`user_id` = `routines`.`user_id`
      AND m.`role` = 'owner'
  );
--> statement-breakpoint
UPDATE `agent_waits`
SET `instance_id` = (
  SELECT c.`instance_id` FROM `chat_sessions` c
  WHERE c.`id` = `agent_waits`.`chat_id`
)
WHERE `instance_id` IS NULL
  AND EXISTS (
    SELECT 1 FROM `chat_sessions` c
    WHERE c.`id` = `agent_waits`.`chat_id` AND c.`instance_id` IS NOT NULL
  );
--> statement-breakpoint
UPDATE `agent_waits`
SET `instance_id` = (
  SELECT r.`instance_id` FROM `routines` r
  WHERE r.`id` = `agent_waits`.`routine_id`
)
WHERE `instance_id` IS NULL
  AND EXISTS (
    SELECT 1 FROM `routines` r
    WHERE r.`id` = `agent_waits`.`routine_id` AND r.`instance_id` IS NOT NULL
  );
