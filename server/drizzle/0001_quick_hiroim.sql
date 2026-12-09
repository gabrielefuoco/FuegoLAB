CREATE TABLE `body_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`weight_kg` real NOT NULL,
	`bf_pct` real,
	`waist_cm` real,
	`energy_level` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_checkins_user_date` ON `body_checkins` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `exercise_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_var_ex` ON `exercise_variants` (`exercise_id`);--> statement-breakpoint
CREATE INDEX `idx_var_user_ex` ON `exercise_variants` (`user_id`,`exercise_id`);--> statement-breakpoint
CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_ex_user_muscle` ON `exercises` (`user_id`,`primary_muscle`);--> statement-breakpoint
CREATE TABLE `fitness_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `food_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`food_id` text,
	`keyword` text,
	`preference` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_food_pref_user` ON `food_preferences` (`user_id`,`preference`);--> statement-breakpoint
CREATE TABLE `foods` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_foods_name` ON `foods` (`name`);--> statement-breakpoint
CREATE INDEX `idx_foods_user` ON `foods` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_foods_source_ext` ON `foods` (`source`,`external_code`);--> statement-breakpoint
CREATE TABLE `nutrition_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_nutr_logs_user_date` ON `nutrition_logs` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `nutrition_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`training_day_targets_json` text NOT NULL,
	`rest_day_targets_json` text NOT NULL,
	`cheat_config_json` text NOT NULL,
	`weekly_template_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_nutr_plans_user_active` ON `nutrition_plans` (`user_id`,`active`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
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
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_recipes_user_slot` ON `recipes` (`user_id`,`meal_slot`);--> statement-breakpoint
CREATE TABLE `workout_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`rep_min` integer NOT NULL,
	`rep_max` integer NOT NULL,
	`rep_target` integer NOT NULL,
	`target_rpe` real NOT NULL,
	`pre_exercise_fatigue` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`) REFERENCES `exercise_variants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_wo_ex_workout` ON `workout_exercises` (`workout_id`,`order_index`);--> statement-breakpoint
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
);
--> statement-breakpoint
CREATE INDEX `idx_sets_wo_ex` ON `workout_sets` (`workout_exercise_id`,`set_number`);--> statement-breakpoint
CREATE TABLE `workout_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`items_json` text NOT NULL,
	`notes` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_wo_templates_user` ON `workout_templates` (`user_id`);--> statement-breakpoint
CREATE TABLE `workouts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`template_id` text,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`scheduled_for` text,
	`started_at` integer,
	`ended_at` integer,
	`session_rpe` real,
	`notes` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `workout_templates`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_wo_user_status_date` ON `workouts` (`user_id`,`status`,`started_at`);