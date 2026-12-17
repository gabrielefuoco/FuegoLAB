-- Ticket 171 — lo scope dei dati è l'istanza, non l'utente.
--
-- Libri (1 tabella) e Fitness (13 tabelle) passano da `user_id` a `instance_id`
-- (FK su `instances.id`, ON DELETE cascade). I dati esistenti di ogni utente
-- finiscono nella sua istanza di default (`inst-books-<userId>`, `inst-fitness-<userId>`)
-- creata dalla 0015. Composit FKs di ownership (ticket 136) sono ricreate sulla
-- nuova colonna; i trigger di ownership/FTS sono ricreati dopo il rebuild.
--
-- Perché rename + rebuild manuale e non `drizzle-kit generate` alla lettera: SQLite non
-- sa alterare una FK (da `user` a `instances`) e Drizzle non sa esprimere le FK composite
-- né conosce i trigger. Il rebuild è per fasi (padri → figli) così ogni INSERT di copia
-- trova già il genitore e i suoi indici UNIQUE; `PRAGMA foreign_keys` resta attivo
-- (dentro la transazione del migrator è un no-op) e `PRAGMA defer_foreign_keys = ON`
-- sposta i controlli al COMMIT.

-- ─── 0) Istanze di default: garanzia idempotente per ogni utente ────────────
-- La 0015 le ha già create; qui si ripete con INSERT OR IGNORE per gli utenti nati
-- dopo la 0015 e mai passati da una chat (che altrimenti non avrebbero istanza).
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

-- ─── 1) Le tabelle vecchie diventano `__old`, via indici e trigger ──────────
-- Rename (non DROP) perché i dati servono alla copia. Gli indici vecchi si tolgono
-- subito: alcuni nomi (`idx_foods_name`, `uq_foods_source_ext`, `idx_var_ex`, …)
-- restano identici e riappariranno sulle tabelle nuove.
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
ALTER TABLE `books` RENAME TO `books__old`;--> statement-breakpoint
ALTER TABLE `fitness_profiles` RENAME TO `fitness_profiles__old`;--> statement-breakpoint
ALTER TABLE `body_checkins` RENAME TO `body_checkins__old`;--> statement-breakpoint
ALTER TABLE `exercises` RENAME TO `exercises__old`;--> statement-breakpoint
ALTER TABLE `exercise_variants` RENAME TO `exercise_variants__old`;--> statement-breakpoint
ALTER TABLE `workout_templates` RENAME TO `workout_templates__old`;--> statement-breakpoint
ALTER TABLE `workouts` RENAME TO `workouts__old`;--> statement-breakpoint
ALTER TABLE `workout_exercises` RENAME TO `workout_exercises__old`;--> statement-breakpoint
ALTER TABLE `workout_sets` RENAME TO `workout_sets__old`;--> statement-breakpoint
ALTER TABLE `foods` RENAME TO `foods__old`;--> statement-breakpoint
ALTER TABLE `food_preferences` RENAME TO `food_preferences__old`;--> statement-breakpoint
ALTER TABLE `recipes` RENAME TO `recipes__old`;--> statement-breakpoint
ALTER TABLE `nutrition_plans` RENAME TO `nutrition_plans__old`;--> statement-breakpoint
ALTER TABLE `nutrition_logs` RENAME TO `nutrition_logs__old`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_books_user_rating`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_books_user_read_order`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_books_user_dedupe`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_books_user_external`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_checkins_user_date`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_ex_user_muscle`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_exercises_id_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_var_ex`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_var_user_ex`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_exercise_variants_id_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_wo_templates_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_wo_user_status_date`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_workouts_id_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_wo_ex_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_wo_ex_workout`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_sets_wo_ex`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_foods_name`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_foods_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_foods_source_ext`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_food_pref_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_recipes_user_slot`;--> statement-breakpoint
DROP INDEX IF EXISTS `uq_recipes_id_user`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_nutr_plans_user_active`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_nutr_logs_user_date`;--> statement-breakpoint

-- ─── 2) Tabelle nuove: radici (nessuna FK verso altre tabelle del plugin) ────
CREATE TABLE `books` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`external_id` text,
	`isbn13` text,
	`title` text NOT NULL,
	`authors_json` text NOT NULL,
	`published_year` integer,
	`categories_json` text DEFAULT '[]' NOT NULL,
	`description` text,
	`cover_path` text,
	`dedupe_key` text NOT NULL,
	`status` text NOT NULL,
	`rating` integer,
	`notes` text,
	`read_at` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `books` (
	`id`, `instance_id`, `external_id`, `isbn13`, `title`, `authors_json`,
	`published_year`, `categories_json`, `description`, `cover_path`, `dedupe_key`,
	`status`, `rating`, `notes`, `read_at`, `created_at`, `updated_at`
)
SELECT
	`id`, 'inst-books-' || `user_id`, `external_id`, `isbn13`, `title`, `authors_json`,
	`published_year`, `categories_json`, `description`,
	CASE WHEN `cover_path` IS NULL THEN NULL ELSE 'inst-books-' || `cover_path` END,
	`dedupe_key`, `status`, `rating`, `notes`, `read_at`, `created_at`, `updated_at`
FROM `books__old`;--> statement-breakpoint
CREATE INDEX `idx_books_instance_read_order` ON `books` (`instance_id`,`status`,`read_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_books_instance_rating` ON `books` (`instance_id`,`status`,`rating`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_books_instance_dedupe` ON `books` (`instance_id`,`dedupe_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_books_instance_external` ON `books` (`instance_id`,`external_id`);--> statement-breakpoint

CREATE TABLE `fitness_profiles` (
	`instance_id` text PRIMARY KEY NOT NULL,
	`sex` text DEFAULT 'm' NOT NULL,
	`birth_year` integer,
	`height_cm` real,
	`current_weight_kg` real,
	`estimated_bf_pct` real,
	`target_bf_pct` real,
	`target_weight_kg` real,
	`avg_daily_steps` integer DEFAULT 8000,
	`work_activity` text DEFAULT 'sedentary',
	`weekly_workouts` integer DEFAULT 4,
	`avg_workout_minutes` integer DEFAULT 75,
	`estimated_tdee_kcal` integer,
	`goal_type` text DEFAULT 'cut',
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `fitness_profiles` (
	`instance_id`, `sex`, `birth_year`, `height_cm`, `current_weight_kg`, `estimated_bf_pct`,
	`target_bf_pct`, `target_weight_kg`, `avg_daily_steps`, `work_activity`, `weekly_workouts`,
	`avg_workout_minutes`, `estimated_tdee_kcal`, `goal_type`, `updated_at`
)
SELECT
	'inst-fitness-' || `user_id`, `sex`, `birth_year`, `height_cm`, `current_weight_kg`,
	`estimated_bf_pct`, `target_bf_pct`, `target_weight_kg`, `avg_daily_steps`,
	`work_activity`, `weekly_workouts`, `avg_workout_minutes`, `estimated_tdee_kcal`,
	`goal_type`, `updated_at`
FROM `fitness_profiles__old`;--> statement-breakpoint

CREATE TABLE `body_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`date` text NOT NULL,
	`weight_kg` real NOT NULL,
	`bf_pct` real,
	`waist_cm` real,
	`energy_level` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `body_checkins` (
	`id`, `instance_id`, `date`, `weight_kg`, `bf_pct`, `waist_cm`, `energy_level`,
	`notes`, `created_at`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `date`, `weight_kg`, `bf_pct`, `waist_cm`,
	`energy_level`, `notes`, `created_at`
FROM `body_checkins__old`;--> statement-breakpoint
CREATE INDEX `idx_checkins_instance_date` ON `body_checkins` (`instance_id`,`date`);--> statement-breakpoint

CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`name` text NOT NULL,
	`primary_muscle` text NOT NULL,
	`secondary_muscles_json` text DEFAULT '[]' NOT NULL,
	`equipment` text DEFAULT 'barbell' NOT NULL,
	`default_rep_min` integer DEFAULT 6 NOT NULL,
	`default_rep_max` integer DEFAULT 10 NOT NULL,
	`default_rep_target` integer DEFAULT 8 NOT NULL,
	`default_target_rpe` real DEFAULT 8 NOT NULL,
	`load_increment_kg` real DEFAULT 2.5 NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `exercises` (
	`id`, `instance_id`, `name`, `primary_muscle`, `secondary_muscles_json`, `equipment`,
	`default_rep_min`, `default_rep_max`, `default_rep_target`, `default_target_rpe`,
	`load_increment_kg`, `archived`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `name`, `primary_muscle`, `secondary_muscles_json`,
	`equipment`, `default_rep_min`, `default_rep_max`, `default_rep_target`,
	`default_target_rpe`, `load_increment_kg`, `archived`
FROM `exercises__old`;--> statement-breakpoint
CREATE INDEX `idx_ex_instance_muscle` ON `exercises` (`instance_id`,`primary_muscle`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_exercises_id_instance` ON `exercises` (`id`,`instance_id`);--> statement-breakpoint

CREATE TABLE `workout_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`name` text NOT NULL,
	`items_json` text NOT NULL,
	`notes` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `workout_templates` (`id`, `instance_id`, `name`, `items_json`, `notes`, `updated_at`)
SELECT `id`, 'inst-fitness-' || `user_id`, `name`, `items_json`, `notes`, `updated_at`
FROM `workout_templates__old`;--> statement-breakpoint
CREATE INDEX `idx_wo_templates_instance` ON `workout_templates` (`instance_id`);--> statement-breakpoint

CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`name` text NOT NULL,
	`meal_slot` text NOT NULL,
	`ingredients_json` text NOT NULL,
	`instructions` text,
	`total_kcal` integer NOT NULL,
	`protein_g` real NOT NULL,
	`carbs_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`prep_minutes` integer DEFAULT 15,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `recipes` (
	`id`, `instance_id`, `name`, `meal_slot`, `ingredients_json`, `instructions`,
	`total_kcal`, `protein_g`, `carbs_g`, `fat_g`, `prep_minutes`, `tags_json`, `updated_at`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `name`, `meal_slot`, `ingredients_json`,
	`instructions`, `total_kcal`, `protein_g`, `carbs_g`, `fat_g`, `prep_minutes`,
	`tags_json`, `updated_at`
FROM `recipes__old`;--> statement-breakpoint
CREATE INDEX `idx_recipes_instance_slot` ON `recipes` (`instance_id`,`meal_slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recipes_id_instance` ON `recipes` (`id`,`instance_id`);--> statement-breakpoint

CREATE TABLE `nutrition_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`name` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`training_day_targets_json` text NOT NULL,
	`rest_day_targets_json` text NOT NULL,
	`cheat_config_json` text NOT NULL,
	`weekly_template_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `nutrition_plans` (
	`id`, `instance_id`, `name`, `active`, `training_day_targets_json`,
	`rest_day_targets_json`, `cheat_config_json`, `weekly_template_json`, `created_at`,
	`updated_at`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `name`, `active`, `training_day_targets_json`,
	`rest_day_targets_json`, `cheat_config_json`, `weekly_template_json`, `created_at`,
	`updated_at`
FROM `nutrition_plans__old`;--> statement-breakpoint
CREATE INDEX `idx_nutr_plans_instance_active` ON `nutrition_plans` (`instance_id`,`active`);--> statement-breakpoint

-- `foods`: `instance_id` NULL = catalogo globale (CREA/USDA/OpenFoodFacts), valorizzato =
-- alimento custom dell'istanza. I globali restano globali.
CREATE TABLE `foods` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text,
	`source` text NOT NULL,
	`external_code` text,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`kcal_per_100g` real NOT NULL,
	`protein_per_100g` real NOT NULL,
	`carbs_per_100g` real NOT NULL,
	`fat_per_100g` real NOT NULL,
	`fiber_per_100g` real DEFAULT 0,
	`season_months_json` text,
	`default_portion_g` real DEFAULT 100,
	`prep_state` text,
	`density_g_per_ml` real,
	`display_unit` text DEFAULT 'g' NOT NULL,
	`fetched_at` integer,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `foods` (
	`id`, `instance_id`, `source`, `external_code`, `name`, `category`, `kcal_per_100g`,
	`protein_per_100g`, `carbs_per_100g`, `fat_per_100g`, `fiber_per_100g`,
	`season_months_json`, `default_portion_g`, `prep_state`, `density_g_per_ml`,
	`display_unit`, `fetched_at`
)
SELECT
	`id`,
	CASE WHEN `user_id` IS NULL THEN NULL ELSE 'inst-fitness-' || `user_id` END,
	`source`, `external_code`, `name`, `category`, `kcal_per_100g`, `protein_per_100g`,
	`carbs_per_100g`, `fat_per_100g`, `fiber_per_100g`, `season_months_json`,
	`default_portion_g`, `prep_state`, `density_g_per_ml`, `display_unit`, `fetched_at`
FROM `foods__old`;--> statement-breakpoint
CREATE INDEX `idx_foods_name` ON `foods` (`name`);--> statement-breakpoint
CREATE INDEX `idx_foods_instance` ON `foods` (`instance_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_foods_source_ext` ON `foods` (`source`,`external_code`);--> statement-breakpoint

-- ─── 3) Figli di primo livello ──────────────────────────────────────────────
CREATE TABLE `exercise_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`name` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`leverage_factor` real DEFAULT 1 NOT NULL,
	`rep_min` integer,
	`rep_max` integer,
	`rep_target` integer,
	`target_load_kg` real,
	`rm_profile_json` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `exercise_variants` (
	`id`, `instance_id`, `exercise_id`, `name`, `is_default`, `leverage_factor`,
	`rep_min`, `rep_max`, `rep_target`, `target_load_kg`, `rm_profile_json`, `updated_at`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `exercise_id`, `name`, `is_default`,
	`leverage_factor`, `rep_min`, `rep_max`, `rep_target`, `target_load_kg`,
	`rm_profile_json`, `updated_at`
FROM `exercise_variants__old`;--> statement-breakpoint
CREATE INDEX `idx_var_ex` ON `exercise_variants` (`exercise_id`);--> statement-breakpoint
CREATE INDEX `idx_var_instance_ex` ON `exercise_variants` (`instance_id`,`exercise_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_exercise_variants_id_instance` ON `exercise_variants` (`id`,`instance_id`);--> statement-breakpoint

CREATE TABLE `workouts` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`template_id` text,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`scheduled_for` text,
	`started_at` integer,
	`ended_at` integer,
	`session_rpe` real,
	`notes` text,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `workout_templates`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
INSERT INTO `workouts` (
	`id`, `instance_id`, `template_id`, `title`, `status`, `scheduled_for`,
	`started_at`, `ended_at`, `session_rpe`, `notes`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `template_id`, `title`, `status`, `scheduled_for`,
	`started_at`, `ended_at`, `session_rpe`, `notes`
FROM `workouts__old`;--> statement-breakpoint
CREATE INDEX `idx_wo_instance_status_date` ON `workouts` (`instance_id`,`status`,`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_workouts_id_instance` ON `workouts` (`id`,`instance_id`);--> statement-breakpoint

CREATE TABLE `food_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`food_id` text,
	`keyword` text,
	`preference` text NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `food_preferences` (`id`, `instance_id`, `food_id`, `keyword`, `preference`)
SELECT `id`, 'inst-fitness-' || `user_id`, `food_id`, `keyword`, `preference`
FROM `food_preferences__old`;--> statement-breakpoint
CREATE INDEX `idx_food_pref_instance` ON `food_preferences` (`instance_id`,`preference`);--> statement-breakpoint

CREATE TABLE `nutrition_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`date` text NOT NULL,
	`meal_slot` text NOT NULL,
	`recipe_id` text,
	`description` text NOT NULL,
	`adherence` text DEFAULT 'on_plan' NOT NULL,
	`kcal` integer NOT NULL,
	`protein_g` real NOT NULL,
	`carbs_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipe_id`, `instance_id`) REFERENCES `recipes`(`id`, `instance_id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `nutrition_logs` (
	`id`, `instance_id`, `date`, `meal_slot`, `recipe_id`, `description`, `adherence`,
	`kcal`, `protein_g`, `carbs_g`, `fat_g`, `created_at`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `date`, `meal_slot`, `recipe_id`, `description`,
	`adherence`, `kcal`, `protein_g`, `carbs_g`, `fat_g`, `created_at`
FROM `nutrition_logs__old`;--> statement-breakpoint
CREATE INDEX `idx_nutr_logs_instance_date` ON `nutrition_logs` (`instance_id`,`date`);--> statement-breakpoint

-- ─── 4) Figli di secondo livello (workout_exercises, workout_sets) ──────────
-- `instance_id` denormalizzato dal padre + tre FK composite (ticket 136).
CREATE TABLE "workout_exercises" (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`workout_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`rep_min` integer NOT NULL,
	`rep_max` integer NOT NULL,
	`rep_target` integer NOT NULL,
	`target_rpe` real NOT NULL,
	`pre_exercise_fatigue` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workout_id`, `instance_id`) REFERENCES `workouts`(`id`, `instance_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`, `instance_id`) REFERENCES `exercises`(`id`, `instance_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`, `instance_id`) REFERENCES `exercise_variants`(`id`, `instance_id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `workout_exercises` (
	`id`, `instance_id`, `workout_id`, `exercise_id`, `variant_id`, `order_index`,
	`rep_min`, `rep_max`, `rep_target`, `target_rpe`, `pre_exercise_fatigue`
)
SELECT
	`id`, 'inst-fitness-' || `user_id`, `workout_id`, `exercise_id`, `variant_id`,
	`order_index`, `rep_min`, `rep_max`, `rep_target`, `target_rpe`,
	`pre_exercise_fatigue`
FROM `workout_exercises__old`;--> statement-breakpoint
CREATE INDEX `idx_wo_ex_workout` ON `workout_exercises` (`workout_id`,`order_index`);--> statement-breakpoint
CREATE INDEX `idx_wo_ex_instance` ON `workout_exercises` (`instance_id`,`workout_id`);--> statement-breakpoint

CREATE TABLE `workout_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_exercise_id` text NOT NULL,
	`set_number` integer NOT NULL,
	`set_type` text DEFAULT 'working' NOT NULL,
	`weight_kg` real NOT NULL,
	`reps` integer NOT NULL,
	`rpe` real,
	`e1rm_kg` real,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workout_exercise_id`) REFERENCES `workout_exercises`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
INSERT INTO `workout_sets` (
	`id`, `workout_exercise_id`, `set_number`, `set_type`, `weight_kg`, `reps`, `rpe`,
	`e1rm_kg`, `created_at`
)
SELECT
	`id`, `workout_exercise_id`, `set_number`, `set_type`, `weight_kg`, `reps`, `rpe`,
	`e1rm_kg`, `created_at`
FROM `workout_sets__old`;--> statement-breakpoint
CREATE INDEX `idx_sets_wo_ex` ON `workout_sets` (`workout_exercise_id`,`set_number`);--> statement-breakpoint

-- ─── 5) Via le tabelle vecchie (i dati sono già copiati) ────────────────────
DROP TABLE `workout_sets__old`;--> statement-breakpoint
DROP TABLE `nutrition_logs__old`;--> statement-breakpoint
DROP TABLE `food_preferences__old`;--> statement-breakpoint
DROP TABLE `workout_exercises__old`;--> statement-breakpoint
DROP TABLE `exercise_variants__old`;--> statement-breakpoint
DROP TABLE `workouts__old`;--> statement-breakpoint
DROP TABLE `exercises__old`;--> statement-breakpoint
DROP TABLE `recipes__old`;--> statement-breakpoint
DROP TABLE `foods__old`;--> statement-breakpoint
DROP TABLE `workout_templates__old`;--> statement-breakpoint
DROP TABLE `nutrition_plans__old`;--> statement-breakpoint
DROP TABLE `body_checkins__old`;--> statement-breakpoint
DROP TABLE `fitness_profiles__old`;--> statement-breakpoint
DROP TABLE `books__old`;--> statement-breakpoint

-- ─── 6) Trigger: ownership, SET NULL ricetta, FTS ───────────────────────────
CREATE TRIGGER `trg_recipes_before_delete_nullify_logs`
BEFORE DELETE ON `recipes`
BEGIN
	UPDATE `nutrition_logs`
	SET `recipe_id` = NULL
	WHERE `recipe_id` = OLD.`id` AND `instance_id` = OLD.`instance_id`;
END;--> statement-breakpoint
CREATE TRIGGER `trg_foods_source_owner_insert`
BEFORE INSERT ON `foods`
BEGIN
	SELECT CASE
		WHEN NEW.`source` = 'custom' AND NEW.`instance_id` IS NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: custom food requires instance_id')
		WHEN NEW.`source` <> 'custom' AND NEW.`instance_id` IS NOT NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: global food must have NULL instance_id')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_foods_source_owner_update`
BEFORE UPDATE OF `source`, `instance_id` ON `foods`
BEGIN
	SELECT CASE
		WHEN NEW.`source` = 'custom' AND NEW.`instance_id` IS NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: custom food requires instance_id')
		WHEN NEW.`source` <> 'custom' AND NEW.`instance_id` IS NOT NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: global food must have NULL instance_id')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_food_pref_ownership_insert`
BEFORE INSERT ON `food_preferences`
WHEN NEW.`food_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1 FROM `foods`
			WHERE `id` = NEW.`food_id`
				AND (`instance_id` IS NULL OR `instance_id` = NEW.`instance_id`)
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot reference another instance custom food')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_food_pref_ownership_update`
BEFORE UPDATE OF `food_id`, `instance_id` ON `food_preferences`
WHEN NEW.`food_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1 FROM `foods`
			WHERE `id` = NEW.`food_id`
				AND (`instance_id` IS NULL OR `instance_id` = NEW.`instance_id`)
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot reference another instance custom food')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `foods_fts_ai` AFTER INSERT ON `foods` BEGIN
	INSERT INTO `foods_fts` (`rowid`, `name`, `category`)
	VALUES (new.`rowid`, new.`name`, new.`category`);
END;--> statement-breakpoint
CREATE TRIGGER `foods_fts_ad` AFTER DELETE ON `foods` BEGIN
	INSERT INTO `foods_fts` (`foods_fts`, `rowid`, `name`, `category`)
	VALUES ('delete', old.`rowid`, old.`name`, old.`category`);
END;--> statement-breakpoint
CREATE TRIGGER `foods_fts_au` AFTER UPDATE ON `foods` BEGIN
	INSERT INTO `foods_fts` (`foods_fts`, `rowid`, `name`, `category`)
	VALUES ('delete', old.`rowid`, old.`name`, old.`category`);
	INSERT INTO `foods_fts` (`rowid`, `name`, `category`)
	VALUES (new.`rowid`, new.`name`, new.`category`);
END;--> statement-breakpoint
-- L'indice FTS è esternal-content su `foods`: dopo il rebuild si riallinea ai rowid nuovi.
INSERT INTO `foods_fts` (`foods_fts`) VALUES ('rebuild');--> statement-breakpoint
-- I controlli di FK tornano immediati (il PRAGMA è comunque per-transazione).
PRAGMA defer_foreign_keys = OFF;
