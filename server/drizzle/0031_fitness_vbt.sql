-- Ticket 253 (M20): VBT con AirPods — profilo movimento su esercizi/varianti,
-- catture `vbt_captures`, snapshot di analisi immutabili `vbt_analyses`, legame
-- `workout_sets.vbt_capture_id` e backfill esplicito del catalogo (`cat:<instance>:<slug>`).
--
-- Ownership strutturale per istanza (stesso stile della 0009/0016):
--   - `vbt_captures` ha FK composite verso `workouts`, `workout_exercises`, `exercises` e
--     `exercise_variants` (nullable con MATCH SIMPLE) sulla coppia `(id, instance_id)`;
--   - `vbt_analyses` ha FK composita `(capture_id, instance_id)` verso `vbt_captures`
--     (`ON DELETE CASCADE`) e trigger `BEFORE UPDATE` per garantire l'immutabilità;
--   - `workout_sets` non ha `instance_id`: eredita il vincolo via trigger BEFORE INSERT/UPDATE
--     e `vbt_capture_id` usa `ON DELETE SET NULL` + indice univoco parziale (1 cattura → 1 serie).

-- 1) Profilo VBT esplicito su esercizi e varianti (override facoltativo della variante).
ALTER TABLE `exercises` ADD `vbt_profile` text;--> statement-breakpoint
ALTER TABLE `exercise_variants` ADD `vbt_profile` text;--> statement-breakpoint

-- 2) Prerequisito SQLite per la FK composita `(workout_exercise_id, instance_id)`.
CREATE UNIQUE INDEX `uq_workout_exercises_id_instance` ON `workout_exercises` (`id`,`instance_id`);--> statement-breakpoint

-- 3) Catture VBT (una riga per sessione di misura avviata dall'app).
CREATE TABLE `vbt_captures` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`workout_id` text NOT NULL,
	`workout_exercise_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`variant_id` text,
	`vbt_profile` text NOT NULL,
	`height_cm` real,
	`load_kg` real,
	`bridge_session_id` text,
	`phase` text DEFAULT 'connecting' NOT NULL,
	`csv_path` text,
	`started_at` integer,
	`ended_at` integer,
	`error` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workout_id`, `instance_id`) REFERENCES `workouts`(`id`, `instance_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workout_exercise_id`, `instance_id`) REFERENCES `workout_exercises`(`id`, `instance_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`, `instance_id`) REFERENCES `exercises`(`id`, `instance_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`, `instance_id`) REFERENCES `exercise_variants`(`id`, `instance_id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_vbt_captures_id_instance` ON `vbt_captures` (`id`,`instance_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_vbt_captures_bridge_session_id` ON `vbt_captures` (`bridge_session_id`) WHERE `bridge_session_id` IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_vbt_captures_instance_workout` ON `vbt_captures` (`instance_id`,`workout_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_vbt_captures_workout_ex` ON `vbt_captures` (`workout_exercise_id`);--> statement-breakpoint

-- 4) Snapshot di analisi immutabili (`source`: `capture` | `reanalyze`).
CREATE TABLE `vbt_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`capture_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`source` text NOT NULL,
	`params_json` text NOT NULL,
	`analysis_json` text NOT NULL,
	`system_reps` integer NOT NULL,
	`rpe_base` real,
	`rpe_personal` real,
	`rom_avg_cm` real,
	`mcv_avg_ms` real,
	`vl_pct` real,
	`notes_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`capture_id`, `instance_id`) REFERENCES `vbt_captures`(`id`, `instance_id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `idx_vbt_analyses_capture_created` ON `vbt_analyses` (`capture_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_vbt_analyses_instance` ON `vbt_analyses` (`instance_id`);--> statement-breakpoint
CREATE TRIGGER `trg_vbt_analyses_immutable`
BEFORE UPDATE ON `vbt_analyses`
BEGIN
	SELECT RAISE(ABORT, 'VBT_ANALYSIS_IMMUTABLE: vbt_analyses rows cannot be updated');
END;--> statement-breakpoint

-- 5) Collegamento opzionale e univoco da `workout_sets` a `vbt_captures`.
ALTER TABLE `workout_sets` ADD `vbt_capture_id` text REFERENCES `vbt_captures`(`id`) ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_workout_sets_vbt_capture` ON `workout_sets` (`vbt_capture_id`) WHERE `vbt_capture_id` IS NOT NULL;--> statement-breakpoint
CREATE TRIGGER `trg_workout_sets_vbt_capture_owner_insert`
BEFORE INSERT ON `workout_sets`
WHEN NEW.`vbt_capture_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1
			FROM `vbt_captures` vc
			INNER JOIN `workout_exercises` we ON we.`id` = NEW.`workout_exercise_id`
			WHERE vc.`id` = NEW.`vbt_capture_id`
				AND vc.`instance_id` = we.`instance_id`
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot link vbt_capture from another instance')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_workout_sets_vbt_capture_owner_update`
BEFORE UPDATE OF `vbt_capture_id`, `workout_exercise_id` ON `workout_sets`
WHEN NEW.`vbt_capture_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1
			FROM `vbt_captures` vc
			INNER JOIN `workout_exercises` we ON we.`id` = NEW.`workout_exercise_id`
			WHERE vc.`id` = NEW.`vbt_capture_id`
				AND vc.`instance_id` = we.`instance_id`
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot link vbt_capture from another instance')
	END;
END;--> statement-breakpoint

-- 6) Backfill idempotente del profilo VBT solo per gli ID di catalogo (`cat:<instance_id>:<slug>`).
-- Gli esercizi custom (anche omonimi) e le righe già valorizzate restano invariati.
UPDATE `exercises`
SET `vbt_profile` = CASE `id`
	-- overhead_press
	WHEN 'cat:' || `instance_id` || ':military-press-bilanciere' THEN 'overhead_press'
	WHEN 'cat:' || `instance_id` || ':lento-avanti-manubri' THEN 'overhead_press'
	-- chest_press
	WHEN 'cat:' || `instance_id` || ':chest-press-macchina' THEN 'chest_press'
	WHEN 'cat:' || `instance_id` || ':panca-piana-bilanciere' THEN 'chest_press'
	WHEN 'cat:' || `instance_id` || ':panca-inclinata-bilanciere' THEN 'chest_press'
	WHEN 'cat:' || `instance_id` || ':panca-piana-manubri' THEN 'chest_press'
	WHEN 'cat:' || `instance_id` || ':panca-inclinata-manubri' THEN 'chest_press'
	-- curl
	WHEN 'cat:' || `instance_id` || ':curl-bilanciere' THEN 'curl'
	WHEN 'cat:' || `instance_id` || ':curl-bilanciere-ez' THEN 'curl'
	WHEN 'cat:' || `instance_id` || ':curl-alternato-manubri' THEN 'curl'
	WHEN 'cat:' || `instance_id` || ':hammer-curl-manubri' THEN 'curl'
	WHEN 'cat:' || `instance_id` || ':curl-ai-cavi-bassi' THEN 'curl'
	-- lateral_raise
	WHEN 'cat:' || `instance_id` || ':alzate-laterali-manubri' THEN 'lateral_raise'
	WHEN 'cat:' || `instance_id` || ':alzate-laterali-ai-cavi' THEN 'lateral_raise'
	-- pushdown
	WHEN 'cat:' || `instance_id` || ':pushdown-ai-cavi-corda' THEN 'pushdown'
	WHEN 'cat:' || `instance_id` || ':pushdown-ai-cavi-barra' THEN 'pushdown'
	-- row
	WHEN 'cat:' || `instance_id` || ':rematore-bilanciere' THEN 'row'
	WHEN 'cat:' || `instance_id` || ':rematore-manubrio-singolo' THEN 'row'
	WHEN 'cat:' || `instance_id` || ':pulley-basso' THEN 'row'
	WHEN 'cat:' || `instance_id` || ':t-bar-row' THEN 'row'
END
WHERE `vbt_profile` IS NULL
	AND `id` IN (
		'cat:' || `instance_id` || ':military-press-bilanciere',
		'cat:' || `instance_id` || ':lento-avanti-manubri',
		'cat:' || `instance_id` || ':chest-press-macchina',
		'cat:' || `instance_id` || ':panca-piana-bilanciere',
		'cat:' || `instance_id` || ':panca-inclinata-bilanciere',
		'cat:' || `instance_id` || ':panca-piana-manubri',
		'cat:' || `instance_id` || ':panca-inclinata-manubri',
		'cat:' || `instance_id` || ':curl-bilanciere',
		'cat:' || `instance_id` || ':curl-bilanciere-ez',
		'cat:' || `instance_id` || ':curl-alternato-manubri',
		'cat:' || `instance_id` || ':hammer-curl-manubri',
		'cat:' || `instance_id` || ':curl-ai-cavi-bassi',
		'cat:' || `instance_id` || ':alzate-laterali-manubri',
		'cat:' || `instance_id` || ':alzate-laterali-ai-cavi',
		'cat:' || `instance_id` || ':pushdown-ai-cavi-corda',
		'cat:' || `instance_id` || ':pushdown-ai-cavi-barra',
		'cat:' || `instance_id` || ':rematore-bilanciere',
		'cat:' || `instance_id` || ':rematore-manubrio-singolo',
		'cat:' || `instance_id` || ':pulley-basso',
		'cat:' || `instance_id` || ':t-bar-row'
	);
