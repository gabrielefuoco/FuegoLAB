-- Ticket 136 (Q14) — ownership strutturale nelle FK.
--
-- Il problema: `workout_exercises.exerciseId` e `nutrition_logs.recipeId` puntavano a
-- righe *possedute* da un utente, ma la FK non includeva `user_id`. L'utente B poteva
-- referenziare un esercizio o una ricetta di A: nessun vincolo del DB lo impediva, la
-- difesa era solo il `requireOwned*` dei service (opt-in, dimenticabile).
--
-- Cosa fa questa migration:
--   1. `UNIQUE INDEX (id, user_id)` sui quattro padri: SQLite richiede che le colonne
--      della FK composita corrispondano a un indice UNIQUE del padre.
--   2. rebuild di `workout_exercises` con `user_id` denormalizzato da `workouts` e tre FK
--      composite (workout, exercise, variant): un esercizio di un altro utente non può
--      più entrare nel proprio workout nemmeno con SQL diretto.
--   3. rebuild di `nutrition_logs` con FK composita `(recipe_id, user_id)`.
--   4. `foods`: coerenza `source`/`user_id` (globali NULL, custom obbligatorio) e ownership
--      su `food_preferences`, via trigger.
--
-- PERCHÉ NON SI PUÒ USARE `PRAGMA foreign_keys = OFF`.
-- Il migrator Drizzle avvolge gli statement in `BEGIN ... COMMIT`
-- (`sqlite-core/dialect.js`, `SQLiteSyncDialect.migrate`) e dentro una transazione
-- `PRAGMA foreign_keys` è un no-op: l'enforcement resta attivo. Due conseguenze misurate
-- su SQLite 3.54 (bun:sqlite), non teoriche:
--
--   a) `DROP TABLE workout_exercises` con le FK attive esegue un `DELETE FROM` implicito:
--      l'`ON DELETE CASCADE` di `workout_sets` cancella **tutte le serie registrate**.
--      Nessuno dei due PRAGMA che sembrano salvare la situazione lo fa:
--        - `PRAGMA defer_foreign_keys = ON` rimanda il *controllo* dei vincoli al COMMIT,
--          ma le *azioni* referenziali (CASCADE) restano immediate;
--        - `PRAGMA legacy_alter_table = ON` evita solo la riscrittura dei riferimenti in
--          viste e trigger: con `foreign_keys = ON` l'`ALTER TABLE ... RENAME` riscrive
--          comunque le clausole REFERENCES delle altre tabelle (`lang_altertable`, §2).
--      Rimedio: le righe di `workout_sets` sono salvate in una tabella di appoggio senza
--      vincoli prima del DROP e reinserite subito dopo il rename della tabella nuova. La
--      tabella figlia non viene ricostruita (nessun DDL duplicato da tenere allineato) e
--      la sua FK torna valida appena `workout_exercises` riappare con il nome originale;
--      il `PRAGMA foreign_key_check` implicito al COMMIT verifica il risultato.
--
--   b) l'ordine "crea la nuova, copia, butta la vecchia" fa convivere per qualche statement
--      righe figlie e righe padri non ancora allineate. Per questo `workout_sets` viene
--      ripristinata **dopo** il rename (non prima) e il PRAGMA `defer_foreign_keys = ON`
--      sposta comunque i controlli al COMMIT: il rebuild non dipende dall'ordine degli
--      statement. Lo stesso PRAGMA fa sì che dati incoerenti già presenti (violazioni
--      cross-utente preesistenti, vedi PREFLIGHT) facciano fallire la migration **al
--      COMMIT**, con rollback completo: mai un DB a metà.
--
-- Il PRAGMA `defer_foreign_keys` è per-transazione (SQLite lo azzera al termine), quindi
-- non lascia il DB con le FK disattivate.
--
-- PREFLIGHT: prima di toccare lo schema si verifica che i dati esistenti siano già coerenti.
-- Se una delle condizioni non regge, la migration si ferma con un errore che nomina il
-- problema (constraint `fk136_*`) invece di fallire al COMMIT senza dire dove guardare.

-- 0) PREFLIGHT (tabelle temporanee, create e distrutte subito; `CHECK (ok = 1)` = assert).
CREATE TABLE `__preflight_136` (`ok` integer NOT NULL, CONSTRAINT `fk136_wo_ex_orphan_workout` CHECK (`ok` = 1));--> statement-breakpoint
INSERT INTO `__preflight_136` (`ok`)
SELECT CASE WHEN EXISTS (
		SELECT 1 FROM `workout_exercises` we
		WHERE NOT EXISTS (SELECT 1 FROM `workouts` w WHERE w.`id` = we.`workout_id`)
	) THEN 0 ELSE 1 END;--> statement-breakpoint
DROP TABLE `__preflight_136`;--> statement-breakpoint
CREATE TABLE `__preflight_136` (`ok` integer NOT NULL, CONSTRAINT `fk136_wo_ex_cross_user_exercise` CHECK (`ok` = 1));--> statement-breakpoint
INSERT INTO `__preflight_136` (`ok`)
SELECT CASE WHEN EXISTS (
		SELECT 1 FROM `workout_exercises` we
		JOIN `workouts` w ON w.`id` = we.`workout_id`
		WHERE NOT EXISTS (
			SELECT 1 FROM `exercises` e WHERE e.`id` = we.`exercise_id` AND e.`user_id` = w.`user_id`
		)
	) THEN 0 ELSE 1 END;--> statement-breakpoint
DROP TABLE `__preflight_136`;--> statement-breakpoint
CREATE TABLE `__preflight_136` (`ok` integer NOT NULL, CONSTRAINT `fk136_wo_ex_cross_user_variant` CHECK (`ok` = 1));--> statement-breakpoint
INSERT INTO `__preflight_136` (`ok`)
SELECT CASE WHEN EXISTS (
		SELECT 1 FROM `workout_exercises` we
		JOIN `workouts` w ON w.`id` = we.`workout_id`
		WHERE NOT EXISTS (
			SELECT 1 FROM `exercise_variants` v WHERE v.`id` = we.`variant_id` AND v.`user_id` = w.`user_id`
		)
	) THEN 0 ELSE 1 END;--> statement-breakpoint
DROP TABLE `__preflight_136`;--> statement-breakpoint
CREATE TABLE `__preflight_136` (`ok` integer NOT NULL, CONSTRAINT `fk136_nutrition_log_cross_user_recipe` CHECK (`ok` = 1));--> statement-breakpoint
INSERT INTO `__preflight_136` (`ok`)
SELECT CASE WHEN EXISTS (
		SELECT 1 FROM `nutrition_logs` nl
		WHERE nl.`recipe_id` IS NOT NULL
			AND NOT EXISTS (
				SELECT 1 FROM `recipes` r WHERE r.`id` = nl.`recipe_id` AND r.`user_id` = nl.`user_id`
			)
	) THEN 0 ELSE 1 END;--> statement-breakpoint
DROP TABLE `__preflight_136`;--> statement-breakpoint

-- 1) Indici UNIQUE dei padri (prerequisito SQLite per le FK composite figlie).
CREATE UNIQUE INDEX `uq_workouts_id_user` ON `workouts` (`id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_exercises_id_user` ON `exercises` (`id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_exercise_variants_id_user` ON `exercise_variants` (`id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recipes_id_user` ON `recipes` (`id`,`user_id`);--> statement-breakpoint

-- 2) Rebuild `workout_exercises`: `user_id` dal padre + tre FK composite.
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
-- 2a) Le serie sopravvivono al DROP per CASCADE: copia in una tabella senza vincoli.
CREATE TABLE `workout_sets__pre136_backup` AS SELECT * FROM `workout_sets`;--> statement-breakpoint
CREATE TABLE `workout_exercises__new` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`workout_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`rep_min` integer NOT NULL,
	`rep_max` integer NOT NULL,
	`rep_target` integer NOT NULL,
	`target_rpe` real NOT NULL,
	`pre_exercise_fatigue` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workout_id`, `user_id`) REFERENCES `workouts`(`id`, `user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`, `user_id`) REFERENCES `exercises`(`id`, `user_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`, `user_id`) REFERENCES `exercise_variants`(`id`, `user_id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
-- Il JOIN è INNER: il PREFLIGHT ha già dimostrato che nessuna riga resta orfana, quindi
-- il conteggio prima/dopo è identico (verificato in `fkOwnership.test.ts`).
INSERT INTO `workout_exercises__new` (
	`id`, `user_id`, `workout_id`, `exercise_id`, `variant_id`,
	`order_index`, `rep_min`, `rep_max`, `rep_target`, `target_rpe`, `pre_exercise_fatigue`
)
SELECT
	we.`id`, w.`user_id`, we.`workout_id`, we.`exercise_id`, we.`variant_id`,
	we.`order_index`, we.`rep_min`, we.`rep_max`, we.`rep_target`, we.`target_rpe`,
	we.`pre_exercise_fatigue`
FROM `workout_exercises` we
INNER JOIN `workouts` w ON w.`id` = we.`workout_id`;--> statement-breakpoint
-- Il DROP qui azzera `workout_sets` (ON DELETE CASCADE): è previsto, le righe sono in
-- `workout_sets__pre136_backup` e vengono reinserite al punto 2c.
DROP TABLE `workout_exercises`;--> statement-breakpoint
ALTER TABLE `workout_exercises__new` RENAME TO `workout_exercises`;--> statement-breakpoint
CREATE INDEX `idx_wo_ex_workout` ON `workout_exercises` (`workout_id`,`order_index`);--> statement-breakpoint
CREATE INDEX `idx_wo_ex_user` ON `workout_exercises` (`user_id`,`workout_id`);--> statement-breakpoint
-- 2c) Ripristino delle serie: stessi `id`, quindi la FK di `workout_sets` è di nuovo
-- soddisfatta (se un id non esistesse più, l'INSERT fallisce e la migration fa rollback).
INSERT INTO `workout_sets` (
	`id`, `workout_exercise_id`, `set_number`, `set_type`, `weight_kg`, `reps`, `rpe`,
	`e1rm_kg`, `created_at`
)
SELECT
	`id`, `workout_exercise_id`, `set_number`, `set_type`, `weight_kg`, `reps`, `rpe`,
	`e1rm_kg`, `created_at`
FROM `workout_sets__pre136_backup`;--> statement-breakpoint
DROP TABLE `workout_sets__pre136_backup`;--> statement-breakpoint

-- 3) Rebuild `nutrition_logs`: FK composita `(recipe_id, user_id) -> recipes(id, user_id)`.
-- `nutrition_logs` non ha figlie, quindi qui il DROP TABLE classico non rischia CASCADE.
-- `ON DELETE NO ACTION` e non `SET NULL`: `SET NULL` su una FK composita azzererebbe anche
-- `user_id` (NOT NULL). La semantica "cancellando la ricetta il log resta" la preserva il
-- trigger in 4, che azzera la sola `recipe_id`.
CREATE TABLE `nutrition_logs__new` (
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
	FOREIGN KEY (`recipe_id`, `user_id`) REFERENCES `recipes`(`id`, `user_id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `nutrition_logs__new` (
	`id`, `user_id`, `date`, `meal_slot`, `recipe_id`, `description`, `adherence`,
	`kcal`, `protein_g`, `carbs_g`, `fat_g`, `created_at`
)
SELECT
	`id`, `user_id`, `date`, `meal_slot`, `recipe_id`, `description`, `adherence`,
	`kcal`, `protein_g`, `carbs_g`, `fat_g`, `created_at`
FROM `nutrition_logs`;--> statement-breakpoint
DROP TABLE `nutrition_logs`;--> statement-breakpoint
ALTER TABLE `nutrition_logs__new` RENAME TO `nutrition_logs`;--> statement-breakpoint
CREATE INDEX `idx_nutr_logs_user_date` ON `nutrition_logs` (`user_id`,`date`);--> statement-breakpoint

-- 4) SET NULL parziale: il DELETE della ricetta azzera `recipe_id`, mai `user_id`.
CREATE TRIGGER `trg_recipes_before_delete_nullify_logs`
BEFORE DELETE ON `recipes`
BEGIN
	UPDATE `nutrition_logs`
	SET `recipe_id` = NULL
	WHERE `recipe_id` = OLD.`id` AND `user_id` = OLD.`user_id`;
END;--> statement-breakpoint

-- 5) `foods` (G-38): globali `user_id` NULL, custom obbligatorio.
-- Trigger e non CHECK: un CHECK richiederebbe il rebuild di `foods`, e
-- `food_preferences.food_id` ha `ON DELETE CASCADE` — il DROP del rebuild cancellerebbe le
-- preferenze alimentari di tutti gli utenti. Il vincolo è comunque nel motore: nessun
-- percorso di scrittura (service, seed, script, SQL a mano) può aggirarlo.
CREATE TRIGGER `trg_foods_source_owner_insert`
BEFORE INSERT ON `foods`
BEGIN
	SELECT CASE
		WHEN NEW.`source` = 'custom' AND NEW.`user_id` IS NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: custom food requires user_id')
		WHEN NEW.`source` <> 'custom' AND NEW.`user_id` IS NOT NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: global food must have NULL user_id')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_foods_source_owner_update`
BEFORE UPDATE OF `source`, `user_id` ON `foods`
BEGIN
	SELECT CASE
		WHEN NEW.`source` = 'custom' AND NEW.`user_id` IS NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: custom food requires user_id')
		WHEN NEW.`source` <> 'custom' AND NEW.`user_id` IS NOT NULL
			THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: global food must have NULL user_id')
	END;
END;--> statement-breakpoint

-- 6) `food_preferences`: un alimento globale (user_id NULL) sempre, un custom solo se è tuo.
-- `food_id` resta una FK a colonna singola: la colonna nullable del padre rende impossibile
-- una FK composita (il confronto `'user-a' = NULL` non è mai vero e i globali sparirebbero).
CREATE TRIGGER `trg_food_pref_ownership_insert`
BEFORE INSERT ON `food_preferences`
WHEN NEW.`food_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1 FROM `foods`
			WHERE `id` = NEW.`food_id`
				AND (`user_id` IS NULL OR `user_id` = NEW.`user_id`)
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot reference another user custom food')
	END;
END;--> statement-breakpoint
CREATE TRIGGER `trg_food_pref_ownership_update`
BEFORE UPDATE OF `food_id`, `user_id` ON `food_preferences`
WHEN NEW.`food_id` IS NOT NULL
BEGIN
	SELECT CASE
		WHEN NOT EXISTS (
			SELECT 1 FROM `foods`
			WHERE `id` = NEW.`food_id`
				AND (`user_id` IS NULL OR `user_id` = NEW.`user_id`)
		) THEN RAISE(ABORT, 'OWNERSHIP_VIOLATION: cannot reference another user custom food')
	END;
END;--> statement-breakpoint

-- I controlli di FK tornano immediati (il PRAGMA è comunque per-transazione, questo è
-- esplicito per non lasciare nulla al caso).
PRAGMA defer_foreign_keys = OFF;
