import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { instances } from "@core/db/schema";

// Tutte le colonne temporali usano mode: "timestamp_ms" (coerenza G-01).
//
// OWNERSHIP STRUTTURALE (ticket 136, Q14). L'isolamento multi-utente non è più
// affidato solo ai service: il DB lo impone con
//   1. `UNIQUE INDEX (id, instance_id)` sui padri (workouts, exercises, exercise_variants,
//      recipes): prerequisito SQLite per una FK composita;
//   2. `workout_exercises.instance_id` denormalizzato dal padre + FK composite
//      `(workout_id, instance_id)`, `(exercise_id, instance_id)`, `(variant_id, instance_id)`;
//   3. `nutrition_logs` con FK composita `(recipe_id, instance_id)` + trigger
//      `trg_recipes_before_delete_nullify_logs` (SET NULL sulla sola `recipe_id`:
//      `ON DELETE SET NULL` su FK composita azzererebbe anche `instance_id`, NOT NULL);
//   4. `foods` (instance_id NULL = catalogo globale) con trigger di coerenza
//      `source`/`instance_id` e trigger di ownership su `food_preferences`.
//
// ATTENZIONE: Drizzle **non** sa esprimere una FK composita in sqlite-core. Le FK
// composite 1-3 vivono solo nel DDL della migration (`server/drizzle/0009_*`). Un
// `drizzle-kit generate` futuro che ricostruisse queste tabelle le cancellerebbe in
// silenzio: la migration `0009` e `fkOwnership.test.ts` verificano la loro presenza
// nello schema reale, quindi la regressione fa fallire i test invece di passare
// inosservata. Le `.references()` qui sotto restano le FK a colonna singola che il
// DB aveva prima: sono documentazione della relazione, non il vincolo effettivo.
// Resta invariato: `workout_sets` non ha instance_id, eredita l'isolamento dalla riga
// padre (`workout_exercises` -> `workouts`).

// ============================================================================
// A. SHARED (Profilo metabolico/atletico e storico peso/BF)
// ============================================================================

export const fitnessProfiles = sqliteTable("fitness_profiles", {
  instanceId: text("instance_id")
    .primaryKey()
    .references(() => instances.id, { onDelete: "cascade" }),
  sex: text("sex", { enum: ["m", "f"] }).notNull().default("m"),
  birthYear: integer("birth_year"),
  heightCm: real("height_cm"),
  currentWeightKg: real("current_weight_kg"),
  estimatedBfPct: real("estimated_bf_pct"),
  targetBfPct: real("target_bf_pct"),
  targetWeightKg: real("target_weight_kg"),
  // Questionario TDEE (passi, lavoro, allenamenti)
  avgDailySteps: integer("avg_daily_steps").default(8000),
  workActivity: text("work_activity", {
    enum: ["sedentary", "light", "moderate", "heavy"],
  }).default("sedentary"),
  weeklyWorkouts: integer("weekly_workouts").default(4),
  avgWorkoutMinutes: integer("avg_workout_minutes").default(75),
  estimatedTdeeKcal: integer("estimated_tdee_kcal"),
  goalType: text("goal_type", {
    enum: ["cut", "recomp", "maintain", "bulk"],
  }).default("cut"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const bodyCheckins = sqliteTable(
  "body_checkins",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD
    weightKg: real("weight_kg").notNull(),
    bfPct: real("bf_pct"),
    waistCm: real("waist_cm"),
    energyLevel: integer("energy_level"), // 1..5
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_checkins_instance_date").on(t.instanceId, t.date)],
);

// ============================================================================
// B. PALESTRA (Esercizi, Varianti, Template, Workout live, Serie + RPE)
// ============================================================================

export const exercises = sqliteTable(
  "exercises",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    primaryMuscle: text("primary_muscle").notNull(),
    secondaryMusclesJson: text("secondary_muscles_json").notNull().default("[]"),
    equipment: text("equipment").notNull().default("barbell"),
    defaultRepMin: integer("default_rep_min").notNull().default(6),
    defaultRepMax: integer("default_rep_max").notNull().default(10),
    defaultRepTarget: integer("default_rep_target").notNull().default(8),
    defaultTargetRpe: real("default_target_rpe").notNull().default(8.0),
    loadIncrementKg: real("load_increment_kg").notNull().default(2.5),
    /** Secondi di recupero tra le serie (ticket 233): default 90, copiato nella sessione. */
    restSeconds: integer("rest_seconds").notNull().default(90),
    /** Profilo movimento VBT esplicito (ticket 253); NULL = non misurabile. */
    vbtProfile: text("vbt_profile"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    index("idx_ex_instance_muscle").on(t.instanceId, t.primaryMuscle),
    // Q14: chiave del padre per le FK composite delle figlie.
    uniqueIndex("uq_exercises_id_instance").on(t.id, t.instanceId),
  ],
);

export const exerciseVariants = sqliteTable(
  "exercise_variants",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: integer("is_default", { mode: "boolean" })
      .notNull()
      .default(false),
    // Fattore di leva relativo alla variante base (1.0 = base, <1 più dura, >1 più vantaggiosa)
    leverageFactor: real("leverage_factor").notNull().default(1.0),
    repMin: integer("rep_min"),
    repMax: integer("rep_max"),
    repTarget: integer("rep_target"),
    targetLoadKg: real("target_load_kg"),
    rmProfileJson: text("rm_profile_json"),
    /** Override facoltativo del profilo VBT dell'esercizio padre (ticket 253). */
    vbtProfile: text("vbt_profile"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_var_ex").on(t.exerciseId),
    index("idx_var_instance_ex").on(t.instanceId, t.exerciseId),
    // Q14: chiave del padre per le FK composite delle figlie.
    uniqueIndex("uq_exercise_variants_id_instance").on(t.id, t.instanceId),
  ],
);

export const workoutTemplates = sqliteTable(
  "workout_templates",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    itemsJson: text("items_json").notNull(),
    notes: text("notes"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_wo_templates_instance").on(t.instanceId)],
);

export const workouts = sqliteTable(
  "workouts",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    templateId: text("template_id").references(() => workoutTemplates.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    status: text("status", {
      enum: ["planned", "active", "completed"],
    }).notNull(),
    scheduledFor: text("scheduled_for"), // YYYY-MM-DD se programmato
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    sessionRpe: real("session_rpe"),
    notes: text("notes"),
    /** Chiusa in automatico dopo 4 ore (ticket 235): lo dice lo storico. */
    autoClosed: integer("auto_closed", { mode: "boolean" }).notNull().default(false),
    /** L'RPE di sessione è una stima dell'agente (ticket 235). */
    sessionRpeEstimated: integer("session_rpe_estimated", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (t) => [
    index("idx_wo_instance_status_date").on(t.instanceId, t.status, t.startedAt),
    // Q14: chiave del padre per le FK composite delle figlie.
    uniqueIndex("uq_workouts_id_instance").on(t.id, t.instanceId),
  ],
);

export const workoutExercises = sqliteTable(
  "workout_exercises",
  {
    id: text("id").primaryKey(),
    // Q14/ticket 136: denormalizzato da `workouts.instance_id`. Il valore effettivo lo
    // impone la FK composita `(workout_id, instance_id) -> workouts(id, instance_id)`:
    // qui la colonna esiste per poterla includere nelle FK composite.
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    workoutId: text("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id),
    variantId: text("variant_id")
      .notNull()
      .references(() => exerciseVariants.id),
    orderIndex: integer("order_index").notNull(),
    repMin: integer("rep_min").notNull(),
    repMax: integer("rep_max").notNull(),
    repTarget: integer("rep_target").notNull(),
    targetRpe: real("target_rpe").notNull(),
    /** Recupero dell'esercizio al momento della sessione (ticket 233): copiato dal catalogo. */
    restSeconds: integer("rest_seconds").notNull().default(90),
    preExerciseFatigue: real("pre_exercise_fatigue").notNull().default(0),
  },
  (t) => [
    index("idx_wo_ex_workout").on(t.workoutId, t.orderIndex),
    index("idx_wo_ex_instance").on(t.instanceId, t.workoutId),
    // Ticket 253: chiave del padre per la FK composita di `vbt_captures`.
    uniqueIndex("uq_workout_exercises_id_instance").on(t.id, t.instanceId),
  ],
);

export const vbtCaptures = sqliteTable(
  "vbt_captures",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    // FK composite `(id, instance_id)` definite nel DDL della migration 0031:
    // Drizzle non sa esprimere FK composite in sqlite-core.
    workoutId: text("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    workoutExerciseId: text("workout_exercise_id")
      .notNull()
      .references(() => workoutExercises.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id),
    variantId: text("variant_id").references(() => exerciseVariants.id),
    vbtProfile: text("vbt_profile").notNull(),
    heightCm: real("height_cm"),
    loadKg: real("load_kg"),
    bridgeSessionId: text("bridge_session_id"),
    phase: text("phase", {
      enum: [
        "connecting",
        "ready",
        "live",
        "closing",
        "analyzing",
        "result",
        "error",
        "cancelled",
      ],
    })
      .notNull()
      .default("connecting"),
    csvPath: text("csv_path"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_vbt_captures_id_instance").on(t.id, t.instanceId),
    uniqueIndex("uq_vbt_captures_bridge_session_id")
      .on(t.bridgeSessionId)
      .where(sql`${t.bridgeSessionId} IS NOT NULL`),
    index("idx_vbt_captures_instance_workout").on(
      t.instanceId,
      t.workoutId,
      t.createdAt,
    ),
    index("idx_vbt_captures_workout_ex").on(t.workoutExerciseId),
  ],
);

export const vbtAnalyses = sqliteTable(
  "vbt_analyses",
  {
    id: text("id").primaryKey(),
    // FK composita `(capture_id, instance_id) -> vbt_captures(id, instance_id)` + trigger
    // `trg_vbt_analyses_immutable` vivono nel DDL della migration 0031.
    captureId: text("capture_id")
      .notNull()
      .references(() => vbtCaptures.id, { onDelete: "cascade" }),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["capture", "reanalyze"] }).notNull(),
    paramsJson: text("params_json").notNull(),
    analysisJson: text("analysis_json").notNull(),
    systemReps: integer("system_reps").notNull(),
    rpeBase: real("rpe_base"),
    rpePersonal: real("rpe_personal"),
    romAvgCm: real("rom_avg_cm"),
    mcvAvgMs: real("mcv_avg_ms"),
    vlPct: real("vl_pct"),
    notesJson: text("notes_json").notNull().default("[]"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_vbt_analyses_capture_created").on(t.captureId, t.createdAt),
    index("idx_vbt_analyses_instance").on(t.instanceId),
  ],
);

export const workoutSets = sqliteTable(
  "workout_sets",
  {
    id: text("id").primaryKey(),
    workoutExerciseId: text("workout_exercise_id")
      .notNull()
      .references(() => workoutExercises.id, { onDelete: "cascade" }),
    setNumber: integer("set_number").notNull(),
    setType: text("set_type", {
      enum: ["warmup", "working", "backoff", "amrap"],
    })
      .notNull()
      .default("working"),
    weightKg: real("weight_kg").notNull(),
    reps: integer("reps").notNull(),
    rpe: real("rpe"),
    e1rmKg: real("e1rm_kg"),
    /** Collegamento opzionale e univoco alla cattura VBT (ticket 253). */
    vbtCaptureId: text("vbt_capture_id").references(() => vbtCaptures.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_sets_wo_ex").on(t.workoutExerciseId, t.setNumber),
    uniqueIndex("uq_workout_sets_vbt_capture")
      .on(t.vbtCaptureId)
      .where(sql`${t.vbtCaptureId} IS NOT NULL`),
  ],
);

// ============================================================================
// C. DIETA (Alimenti CREA+OFF+Custom, Preferenze, Ricette, Piani, Log)
// ============================================================================

export const foods = sqliteTable(
  "foods",
  {
    id: text("id").primaryKey(),
    // G-38 / Q14: NULL per CREA, USDA e OpenFoodFacts (catalogo condiviso),
    // obbligatorio per source: "custom". Non è un CHECK ma due trigger
    // (`trg_foods_source_owner_insert`/`_update`): un CHECK richiederebbe un table
    // rebuild di `foods`, e `food_preferences.food_id` ha ON DELETE CASCADE — il
    // DROP TABLE del rebuild cancellerebbe le preferenze di tutti gli utenti.
    instanceId: text("instance_id").references(() => instances.id, { onDelete: "cascade" }),
    source: text("source", {
      enum: ["crea", "openfoodfacts", "usda", "custom"],
    }).notNull(),
    externalCode: text("external_code"),
    name: text("name").notNull(),
    category: text("category").notNull(),
    kcalPer100g: real("kcal_per_100g").notNull(),
    proteinPer100g: real("protein_per_100g").notNull(),
    carbsPer100g: real("carbs_per_100g").notNull(),
    fatPer100g: real("fat_per_100g").notNull(),
    fiberPer100g: real("fiber_per_100g").default(0),
    seasonMonthsJson: text("season_months_json"),
    defaultPortionG: real("default_portion_g").default(100),
    prepState: text("prep_state", { enum: ["raw", "cooked"] }),
    densityGPerMl: real("density_g_per_ml"),
    displayUnit: text("display_unit", { enum: ["g", "ml"] })
      .notNull()
      .default("g"),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("idx_foods_name").on(t.name),
    index("idx_foods_instance").on(t.instanceId),
    uniqueIndex("uq_foods_source_ext").on(t.source, t.externalCode),
  ],
);

export const foodPreferences = sqliteTable(
  "food_preferences",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    foodId: text("food_id").references(() => foods.id, {
      onDelete: "cascade",
    }),
    keyword: text("keyword"),
    preference: text("preference", { enum: ["exclude", "priority"] }).notNull(),
  },
  (t) => [index("idx_food_pref_instance").on(t.instanceId, t.preference)],
);

export const recipes = sqliteTable(
  "recipes",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mealSlot: text("meal_slot", {
      enum: ["breakfast", "snack", "lunch", "dinner"],
    }).notNull(),
    ingredientsJson: text("ingredients_json").notNull(),
    instructions: text("instructions"),
    totalKcal: integer("total_kcal").notNull(),
    proteinG: real("protein_g").notNull(),
    carbsG: real("carbs_g").notNull(),
    fatG: real("fat_g").notNull(),
    prepMinutes: integer("prep_minutes").default(15),
    tagsJson: text("tags_json").notNull().default("[]"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_recipes_instance_slot").on(t.instanceId, t.mealSlot),
    // Q14: chiave del padre per la FK composita di `nutrition_logs`.
    uniqueIndex("uq_recipes_id_instance").on(t.id, t.instanceId),
  ],
);

export const nutritionPlans = sqliteTable(
  "nutrition_plans",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    trainingDayTargetsJson: text("training_day_targets_json").notNull(),
    restDayTargetsJson: text("rest_day_targets_json").notNull(),
    cheatConfigJson: text("cheat_config_json").notNull(),
    weeklyTemplateJson: text("weekly_template_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_nutr_plans_instance_active").on(t.instanceId, t.active)],
);

export const nutritionLogs = sqliteTable(
  "nutrition_logs",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD
    mealSlot: text("meal_slot", {
      enum: ["breakfast", "snack", "lunch", "dinner", "cheat"],
    }).notNull(),
    // Q14/ticket 136: nel DB la FK è composita, `(recipe_id, instance_id) ->
    // recipes(id, instance_id)` con `ON DELETE NO ACTION` + trigger BEFORE DELETE che
    // azzera la sola `recipe_id`. `recipe_id = NULL` resta ammesso (MATCH SIMPLE).
    recipeId: text("recipe_id").references(() => recipes.id, {
      onDelete: "set null",
    }),
    description: text("description").notNull(),
    adherence: text("adherence", {
      enum: ["on_plan", "modified", "cheat"],
    })
      .notNull()
      .default("on_plan"),
    kcal: integer("kcal").notNull(),
    proteinG: real("protein_g").notNull(),
    carbsG: real("carbs_g").notNull(),
    fatG: real("fat_g").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_nutr_logs_instance_date").on(t.instanceId, t.date)],
);

/**
 * Mappa delle tabelle di proprietà del plugin (ticket 133): serve a `defineBackendApp`
 * per verificare i prefissi dichiarati in `plugins/fitness/capabilities.ts`.
 */
export const fitnessSchema = {
  fitnessProfiles,
  bodyCheckins,
  exercises,
  exerciseVariants,
  workoutTemplates,
  workouts,
  workoutExercises,
  workoutSets,
  vbtCaptures,
  vbtAnalyses,
  foods,
  foodPreferences,
  recipes,
  nutritionPlans,
  nutritionLogs,
};
