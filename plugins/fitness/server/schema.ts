import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "@core/db/schema";

// Tutte le colonne temporali usano mode: "timestamp_ms" (coerenza G-01).
// Le tabelle di dettaglio (workout_exercises, workout_sets) non hanno user_id e
// ereditano l'isolamento multi-utente dalla riga padre (workouts.user_id, G-37).

// ============================================================================
// A. SHARED (Profilo metabolico/atletico e storico peso/BF)
// ============================================================================

export const fitnessProfiles = sqliteTable("fitness_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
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
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD
    weightKg: real("weight_kg").notNull(),
    bfPct: real("bf_pct"),
    waistCm: real("waist_cm"),
    energyLevel: integer("energy_level"), // 1..5
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_checkins_user_date").on(t.userId, t.date)],
);

// ============================================================================
// B. PALESTRA (Esercizi, Varianti, Template, Workout live, Serie + RPE)
// ============================================================================

export const exercises = sqliteTable(
  "exercises",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    primaryMuscle: text("primary_muscle").notNull(),
    secondaryMusclesJson: text("secondary_muscles_json").notNull().default("[]"),
    equipment: text("equipment").notNull().default("barbell"),
    defaultRepMin: integer("default_rep_min").notNull().default(6),
    defaultRepMax: integer("default_rep_max").notNull().default(10),
    defaultRepTarget: integer("default_rep_target").notNull().default(8),
    defaultTargetRpe: real("default_target_rpe").notNull().default(8.0),
    loadIncrementKg: real("load_increment_kg").notNull().default(2.5),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("idx_ex_user_muscle").on(t.userId, t.primaryMuscle)],
);

export const exerciseVariants = sqliteTable(
  "exercise_variants",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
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
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_var_ex").on(t.exerciseId),
    index("idx_var_user_ex").on(t.userId, t.exerciseId),
  ],
);

export const workoutTemplates = sqliteTable(
  "workout_templates",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    itemsJson: text("items_json").notNull(),
    notes: text("notes"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_wo_templates_user").on(t.userId)],
);

export const workouts = sqliteTable(
  "workouts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("idx_wo_user_status_date").on(t.userId, t.status, t.startedAt),
  ],
);

export const workoutExercises = sqliteTable(
  "workout_exercises",
  {
    id: text("id").primaryKey(),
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
    preExerciseFatigue: real("pre_exercise_fatigue").notNull().default(0),
  },
  (t) => [index("idx_wo_ex_workout").on(t.workoutId, t.orderIndex)],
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
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_sets_wo_ex").on(t.workoutExerciseId, t.setNumber)],
);

// ============================================================================
// C. DIETA (Alimenti CREA+OFF+Custom, Preferenze, Ricette, Piani, Log)
// ============================================================================

export const foods = sqliteTable(
  "foods",
  {
    id: text("id").primaryKey(),
    // G-38: NULL per CREA, USDA e OpenFoodFacts (catalogo condiviso), obbligatorio per source: "custom" (verificato nei service)
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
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
    index("idx_foods_user").on(t.userId),
    uniqueIndex("uq_foods_source_ext").on(t.source, t.externalCode),
  ],
);

export const foodPreferences = sqliteTable(
  "food_preferences",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    foodId: text("food_id").references(() => foods.id, {
      onDelete: "cascade",
    }),
    keyword: text("keyword"),
    preference: text("preference", { enum: ["exclude", "priority"] }).notNull(),
  },
  (t) => [index("idx_food_pref_user").on(t.userId, t.preference)],
);

export const recipes = sqliteTable(
  "recipes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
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
  (t) => [index("idx_recipes_user_slot").on(t.userId, t.mealSlot)],
);

export const nutritionPlans = sqliteTable(
  "nutrition_plans",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    trainingDayTargetsJson: text("training_day_targets_json").notNull(),
    restDayTargetsJson: text("rest_day_targets_json").notNull(),
    cheatConfigJson: text("cheat_config_json").notNull(),
    weeklyTemplateJson: text("weekly_template_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_nutr_plans_user_active").on(t.userId, t.active)],
);

export const nutritionLogs = sqliteTable(
  "nutrition_logs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD
    mealSlot: text("meal_slot", {
      enum: ["breakfast", "snack", "lunch", "dinner", "cheat"],
    }).notNull(),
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
  (t) => [index("idx_nutr_logs_user_date").on(t.userId, t.date)],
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
  foods,
  foodPreferences,
  recipes,
  nutritionPlans,
  nutritionLogs,
};
