import type {
  AddWorkoutExerciseRequest,
  CalculateRecipeRequest,
  CompleteWorkoutRequest,
  CreateCheckinRequest,
  CreateCustomFoodRequest,
  CreateExerciseRequest,
  CreateFoodPreferenceRequest,
  CreateNutritionLogRequest,
  CreateVariantRequest,
  CreateWorkoutRequest,
  DietRecipePayload,
  LogSetRequest,
  MealSlot,
  UpdateExerciseRequest,
  UpsertFitnessProfileRequest,
  WorkoutStatus,
} from "@personal-os/shared/fitness";
import { Hono, type Context } from "hono";
import { Type, type TSchema } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import type { HitlDatabase } from "@core/hitl/propose";
import { jsonError } from "@core/http/errors";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
} from "@core/registry/types";
import {
  createDietService,
  dietService as defaultDietService,
  type DietService,
} from "./dietService";
import {
  createFitnessService,
  fitnessService as defaultFitnessService,
  type FitnessService,
} from "./fitnessService";
import { OpenFoodFactsError, type FetchLike } from "./foodSources";
import {
  createGymService,
  gymService as defaultGymService,
  type FitnessDatabase,
  type GymService,
} from "./gymService";
import { createFitnessHitlHandlers } from "./hitlHandlers";
import {
  DIETITIAN_SYSTEM_PROMPT,
  GYM_COACH_SYSTEM_PROMPT,
} from "./prompts";
import {
  createDietitianTools,
  createGymCoachTools,
  DIET_TOOL_LABELS,
  GYM_TOOL_LABELS,
} from "./tools";

const UpsertProfileSchema = Type.Object(
  {
    sex: Type.Optional(Type.Union([Type.Literal("m"), Type.Literal("f")])),
    birthYear: Type.Optional(
      Type.Union([Type.Number({ minimum: 1920, maximum: 2020 }), Type.Null()]),
    ),
    heightCm: Type.Optional(
      Type.Union([Type.Number({ minimum: 120, maximum: 230 }), Type.Null()]),
    ),
    currentWeightKg: Type.Optional(
      Type.Union([Type.Number({ minimum: 30, maximum: 300 }), Type.Null()]),
    ),
    estimatedBfPct: Type.Optional(
      Type.Union([Type.Number({ minimum: 3, maximum: 60 }), Type.Null()]),
    ),
    targetBfPct: Type.Optional(
      Type.Union([Type.Number({ minimum: 3, maximum: 60 }), Type.Null()]),
    ),
    targetWeightKg: Type.Optional(
      Type.Union([Type.Number({ minimum: 30, maximum: 300 }), Type.Null()]),
    ),
    avgDailySteps: Type.Optional(Type.Number({ minimum: 0, maximum: 50000 })),
    workActivity: Type.Optional(
      Type.Union([
        Type.Literal("sedentary"),
        Type.Literal("light"),
        Type.Literal("moderate"),
        Type.Literal("heavy"),
      ]),
    ),
    weeklyWorkouts: Type.Optional(Type.Number({ minimum: 0, maximum: 14 })),
    avgWorkoutMinutes: Type.Optional(Type.Number({ minimum: 0, maximum: 360 })),
    goalType: Type.Optional(
      Type.Union([
        Type.Literal("cut"),
        Type.Literal("recomp"),
        Type.Literal("maintain"),
        Type.Literal("bulk"),
      ]),
    ),
  },
  { additionalProperties: false },
);

const CreateExerciseSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    primaryMuscle: Type.String({ minLength: 1 }),
    secondaryMuscles: Type.Optional(Type.Array(Type.String())),
    equipment: Type.Optional(Type.String({ minLength: 1 })),
    defaultRepMin: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultRepMax: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultRepTarget: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultTargetRpe: Type.Optional(Type.Number({ minimum: 5, maximum: 10 })),
    loadIncrementKg: Type.Optional(Type.Number({ minimum: 0.25, maximum: 25 })),
    defaultVariantName: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

const UpdateExerciseSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1 })),
    primaryMuscle: Type.Optional(Type.String({ minLength: 1 })),
    secondaryMuscles: Type.Optional(Type.Array(Type.String())),
    equipment: Type.Optional(Type.String({ minLength: 1 })),
    defaultRepMin: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultRepMax: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultRepTarget: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    defaultTargetRpe: Type.Optional(Type.Number({ minimum: 5, maximum: 10 })),
    loadIncrementKg: Type.Optional(Type.Number({ minimum: 0.25, maximum: 25 })),
    archived: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const CreateVariantSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    isDefault: Type.Optional(Type.Boolean()),
    leverageFactor: Type.Optional(Type.Number({ minimum: 0.2, maximum: 3.0 })),
    repMin: Type.Optional(
      Type.Union([Type.Number({ minimum: 1, maximum: 50 }), Type.Null()]),
    ),
    repMax: Type.Optional(
      Type.Union([Type.Number({ minimum: 1, maximum: 50 }), Type.Null()]),
    ),
    repTarget: Type.Optional(
      Type.Union([Type.Number({ minimum: 1, maximum: 50 }), Type.Null()]),
    ),
    targetLoadKg: Type.Optional(
      Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

const CreateWorkoutSchema = Type.Object(
  {
    templateId: Type.Optional(Type.String({ minLength: 1 })),
    cloneFromWorkoutId: Type.Optional(Type.String({ minLength: 1 })),
    title: Type.Optional(Type.String({ minLength: 1 })),
    status: Type.Optional(
      Type.Union([Type.Literal("planned"), Type.Literal("active")]),
    ),
    scheduledFor: Type.Optional(
      Type.Union([
        Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
        Type.Null(),
      ]),
    ),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const CompleteWorkoutSchema = Type.Object(
  {
    sessionRpe: Type.Optional(
      Type.Union([Type.Number({ minimum: 5, maximum: 10 }), Type.Null()]),
    ),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const AddWorkoutExerciseSchema = Type.Object(
  {
    exerciseId: Type.String({ minLength: 1 }),
    variantId: Type.Optional(Type.String({ minLength: 1 })),
    orderIndex: Type.Optional(Type.Number({ minimum: 0 })),
    repMin: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    repMax: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    repTarget: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
    targetRpe: Type.Optional(Type.Number({ minimum: 5, maximum: 10 })),
  },
  { additionalProperties: false },
);

const LogSetSchema = Type.Object(
  {
    workoutExerciseId: Type.Optional(Type.String({ minLength: 1 })),
    exerciseId: Type.Optional(Type.String({ minLength: 1 })),
    variantId: Type.Optional(Type.String({ minLength: 1 })),
    setType: Type.Optional(
      Type.Union([
        Type.Literal("warmup"),
        Type.Literal("working"),
        Type.Literal("backoff"),
        Type.Literal("amrap"),
      ]),
    ),
    weightKg: Type.Number({ minimum: 0, maximum: 1000 }),
    reps: Type.Number({ minimum: 1, maximum: 200 }),
    rpe: Type.Optional(
      Type.Union([Type.Number({ minimum: 5, maximum: 10 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

const CalculateRecipeSchema = Type.Object(
  {
    ingredients: Type.Array(
      Type.Object({
        foodId: Type.String({ minLength: 1 }),
        grams: Type.Number({ minimum: 0.1, maximum: 5000 }),
        scalable: Type.Boolean(),
      }),
      { minItems: 1 },
    ),
    targetKcal: Type.Optional(Type.Number({ minimum: 50, maximum: 5000 })),
    gramStep: Type.Optional(Type.Number({ minimum: 1, maximum: 25 })),
  },
  { additionalProperties: false },
);

const CreateRecipeSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    mealSlot: Type.Union([
      Type.Literal("breakfast"),
      Type.Literal("snack"),
      Type.Literal("lunch"),
      Type.Literal("dinner"),
    ]),
    ingredients: Type.Array(
      Type.Object({
        foodId: Type.String({ minLength: 1 }),
        name: Type.Optional(Type.String()),
        grams: Type.Number({ minimum: 0.1, maximum: 5000 }),
        scalable: Type.Boolean(),
      }),
      { minItems: 1 },
    ),
    instructions: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    prepMinutes: Type.Optional(Type.Number({ minimum: 0, maximum: 600 })),
    tags: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false },
);

const CreateLogSchema = Type.Object(
  {
    date: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    mealSlot: Type.Union([
      Type.Literal("breakfast"),
      Type.Literal("snack"),
      Type.Literal("lunch"),
      Type.Literal("dinner"),
      Type.Literal("cheat"),
    ]),
    recipeId: Type.Optional(
      Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    ),
    description: Type.String({ minLength: 1 }),
    adherence: Type.Optional(
      Type.Union([
        Type.Literal("on_plan"),
        Type.Literal("modified"),
        Type.Literal("cheat"),
      ]),
    ),
    kcal: Type.Number({ minimum: 0, maximum: 10000 }),
    proteinG: Type.Number({ minimum: 0, maximum: 600 }),
    carbsG: Type.Number({ minimum: 0, maximum: 1500 }),
    fatG: Type.Number({ minimum: 0, maximum: 600 }),
  },
  { additionalProperties: false },
);

const CreateCheckinSchema = Type.Object(
  {
    date: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    weightKg: Type.Number({ minimum: 25, maximum: 350 }),
    bfPct: Type.Optional(
      Type.Union([Type.Number({ minimum: 3, maximum: 65 }), Type.Null()]),
    ),
    waistCm: Type.Optional(
      Type.Union([Type.Number({ minimum: 40, maximum: 200 }), Type.Null()]),
    ),
    energyLevel: Type.Optional(
      Type.Union([Type.Number({ minimum: 1, maximum: 5 }), Type.Null()]),
    ),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const CreateCustomFoodSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    category: Type.String({ minLength: 1 }),
    kcalPer100g: Type.Number({ minimum: 0, maximum: 1200 }),
    proteinPer100g: Type.Number({ minimum: 0, maximum: 100 }),
    carbsPer100g: Type.Number({ minimum: 0, maximum: 100 }),
    fatPer100g: Type.Number({ minimum: 0, maximum: 100 }),
    fiberPer100g: Type.Optional(Type.Number({ minimum: 0, maximum: 100 })),
    defaultPortionG: Type.Optional(Type.Number({ minimum: 1, maximum: 2000 })),
    prepState: Type.Optional(
      Type.Union([Type.Literal("raw"), Type.Literal("cooked"), Type.Null()]),
    ),
    densityGPerMl: Type.Optional(
      Type.Union([Type.Number({ minimum: 0.1, maximum: 5 }), Type.Null()]),
    ),
    displayUnit: Type.Optional(
      Type.Union([Type.Literal("g"), Type.Literal("ml")]),
    ),
  },
  { additionalProperties: false },
);

const CreateFoodPreferenceSchema = Type.Object(
  {
    foodId: Type.Optional(
      Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    ),
    keyword: Type.Optional(
      Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    ),
    preference: Type.Union([Type.Literal("exclude"), Type.Literal("priority")]),
  },
  { additionalProperties: false },
);

const VALID_WORKOUT_STATUSES = new Set(["planned", "active", "completed"]);
const VALID_MEAL_SLOTS = new Set(["breakfast", "snack", "lunch", "dinner"]);
const VALID_PREP_STATES = new Set(["raw", "cooked"]);

async function parseBody<T>(
  c: Context<AppEnv>,
  schema: TSchema,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Corpo JSON non valido", 400),
    };
  }
  if (!Value.Check(schema, raw)) {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Dati richiesta non validi", 400),
    };
  }
  return { ok: true, data: raw as T };
}

export interface CreateFitnessBackendAppOptions {
  db?: FitnessDatabase;
  now?: () => Date;
  fetchImpl?: FetchLike;
}

export function createFitnessBackendApp(
  options: CreateFitnessBackendAppOptions = {},
): BackendAppDefinition {
  const gymSvc: GymService =
    options.db || options.now
      ? createGymService({ db: options.db, now: options.now })
      : defaultGymService;

  const dietSvc: DietService =
    options.db || options.now || options.fetchImpl
      ? createDietService({
          db: options.db,
          now: options.now,
          fetchImpl: options.fetchImpl,
        })
      : defaultDietService;

  const fitnessSvc: FitnessService =
    options.db || options.now
      ? createFitnessService({ db: options.db, now: options.now })
      : defaultFitnessService;

  const database = options.db as unknown as HitlDatabase | undefined;

  const gymCoachAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "gym-coach",
    name: "Coach Palestra",
    systemPrompt: GYM_COACH_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "gym_list_exercises",
      "gym_get_history",
      "gym_get_metrics",
      "gym_propose_template",
      "gym_propose_exercise_tuning",
      "diet_get_nutrition_state",
    ],
    // File sì, comandi no (come il Libraio): note e schede nel workspace, nessuna shell.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    toolLabels: GYM_TOOL_LABELS,
    createTools: (ctx) =>
      createGymCoachTools(ctx, {
        gymService: gymSvc,
        dietService: dietSvc,
        fitnessService: fitnessSvc,
        database,
      }),
  };

  const dietitianAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "dietitian",
    name: "Nutrizionista",
    systemPrompt: DIETITIAN_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "diet_search_foods",
      "diet_get_plan_and_recipes",
      "diet_calculate_recipe",
      "diet_get_nutrition_state",
      "diet_propose_profile_setup",
      "diet_propose_plan_update",
      "diet_propose_recipe",
      "diet_propose_daily_log",
      "gym_get_metrics",
      "gym_get_today_schedule",
    ],
    toolLabels: DIET_TOOL_LABELS,
    createTools: (ctx) =>
      createDietitianTools(ctx, {
        gymService: gymSvc,
        dietService: dietSvc,
        fitnessService: fitnessSvc,
        database,
      }),
  };

  return {
    id: "fitness",
    agents: {
      "gym-coach": gymCoachAgent,
      dietitian: dietitianAgent,
    },
    hitlHandlers: createFitnessHitlHandlers({
      gymService: gymSvc,
      dietService: dietSvc,
      fitnessService: fitnessSvc,
    }),

    mountRoutes(api: Hono<AppEnv>) {
      // --- Profile ---
      api.get("/fitness/profile", (c) => {
        const user = c.get("user");
        return c.json(fitnessSvc.getProfile(user.id));
      });

      api.get("/fitness/profile/completeness", (c) => {
        const user = c.get("user");
        return c.json(fitnessSvc.getProfileWithCompleteness(user.id));
      });

      api.put("/fitness/profile", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<UpsertFitnessProfileRequest>(
          c,
          UpsertProfileSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(fitnessSvc.upsertProfile(user.id, parsed.data));
      });

      // --- Exercises & Variants ---
      api.get("/fitness/exercises", (c) => {
        const user = c.get("user");
        const muscle = c.req.query("muscle");
        const q = c.req.query("q");
        const includeArchived = c.req.query("includeArchived") === "true";
        return c.json(
          gymSvc.listExercises(user.id, {
            muscle: muscle || undefined,
            search: q || undefined,
            includeArchived,
          }),
        );
      });

      api.post("/fitness/exercises", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateExerciseRequest>(
          c,
          CreateExerciseSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(gymSvc.createExercise(user.id, parsed.data), 201);
      });

      api.get("/fitness/exercises/:id", (c) => {
        const user = c.get("user");
        return c.json(gymSvc.getExercise(user.id, c.req.param("id")));
      });

      api.patch("/fitness/exercises/:id", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<UpdateExerciseRequest>(
          c,
          UpdateExerciseSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(
          gymSvc.updateExercise(user.id, c.req.param("id"), parsed.data),
        );
      });

      api.post("/fitness/exercises/:id/variants", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateVariantRequest>(
          c,
          CreateVariantSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(
          gymSvc.createVariant(user.id, c.req.param("id"), parsed.data),
          201,
        );
      });

      api.get("/fitness/templates", (c) => {
        const user = c.get("user");
        return c.json(gymSvc.listTemplates(user.id));
      });

      // --- Workouts, Live Sets & Metrics ---
      api.get("/fitness/workouts", (c) => {
        const user = c.get("user");
        const rawStatus = c.req.query("status");
        if (rawStatus !== undefined && !VALID_WORKOUT_STATUSES.has(rawStatus)) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro status non valido (planned|active|completed)",
            400,
          );
        }
        const limitRaw = c.req.query("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        return c.json(
          gymSvc.listWorkouts(user.id, {
            status: rawStatus as WorkoutStatus | undefined,
            fromDate: c.req.query("from") || undefined,
            toDate: c.req.query("to") || undefined,
            limit: Number.isFinite(limit) ? limit : undefined,
          }),
        );
      });

      api.get("/fitness/workouts/active", (c) => {
        const user = c.get("user");
        return c.json(gymSvc.getActiveWorkout(user.id));
      });

      api.get("/fitness/workouts/today", (c) => {
        const user = c.get("user");
        return c.json(
          gymSvc.getTodaySchedule(user.id, c.req.query("date") || undefined),
        );
      });

      api.get("/fitness/workouts/:id", (c) => {
        const user = c.get("user");
        return c.json(gymSvc.getWorkout(user.id, c.req.param("id")));
      });

      api.post("/fitness/workouts", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateWorkoutRequest>(
          c,
          CreateWorkoutSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(gymSvc.startOrCreateWorkout(user.id, parsed.data), 201);
      });

      api.post("/fitness/workouts/:id/start", (c) => {
        const user = c.get("user");
        return c.json(gymSvc.startPlannedWorkout(user.id, c.req.param("id")));
      });

      api.post("/fitness/workouts/:id/complete", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CompleteWorkoutRequest>(
          c,
          CompleteWorkoutSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(
          gymSvc.completeWorkout(user.id, c.req.param("id"), parsed.data),
        );
      });

      api.delete("/fitness/workouts/:id", (c) => {
        const user = c.get("user");
        gymSvc.cancelOrDeleteWorkout(user.id, c.req.param("id"));
        return c.json({ ok: true });
      });

      api.post("/fitness/workouts/:id/exercises", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<AddWorkoutExerciseRequest>(
          c,
          AddWorkoutExerciseSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(
          gymSvc.addExerciseToWorkout(user.id, c.req.param("id"), parsed.data),
          201,
        );
      });

      api.post("/fitness/workouts/:id/sets", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<LogSetRequest>(c, LogSetSchema);
        if (!parsed.ok) return parsed.response;
        return c.json(
          gymSvc.logSet(user.id, {
            ...parsed.data,
            workoutId: c.req.param("id"),
          }),
          201,
        );
      });

      api.delete("/fitness/sets/:setId", (c) => {
        const user = c.get("user");
        gymSvc.deleteSet(user.id, c.req.param("setId"));
        return c.json({ ok: true });
      });

      api.get("/fitness/suggest-load", (c) => {
        const user = c.get("user");
        const exerciseId = c.req.query("exerciseId");
        if (!exerciseId) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro exerciseId obbligatorio",
            400,
          );
        }
        return c.json(
          gymSvc.getSuggestedLoad(user.id, {
            exerciseId,
            variantId: c.req.query("variantId") || undefined,
            workoutId: c.req.query("workoutId") || undefined,
          }),
        );
      });

      api.get("/fitness/metrics", (c) => {
        const user = c.get("user");
        const windowRaw = c.req.query("windowDays");
        const windowDays = windowRaw ? Number(windowRaw) : undefined;
        return c.json(
          gymSvc.getMetrics(user.id, {
            exerciseId: c.req.query("exerciseId") || undefined,
            muscle: c.req.query("muscle") || undefined,
            windowDays: Number.isFinite(windowDays) ? windowDays : undefined,
          }),
        );
      });

      // --- Diet: Plans, Recipes, Logs, Checkins, Foods ---
      api.get("/fitness/plans", (c) => {
        const user = c.get("user");
        return c.json(dietSvc.listPlans(user.id));
      });

      api.get("/fitness/plans/active", (c) => {
        const user = c.get("user");
        return c.json(dietSvc.getActivePlan(user.id));
      });

      api.get("/fitness/nutrition-state", (c) => {
        const user = c.get("user");
        return c.json(
          dietSvc.getNutritionState(user.id, c.req.query("date") || undefined),
        );
      });

      api.get("/fitness/recipes", (c) => {
        const user = c.get("user");
        const rawSlot = c.req.query("mealSlot");
        if (rawSlot !== undefined && !VALID_MEAL_SLOTS.has(rawSlot)) {
          return jsonError(c, "VALIDATION", "mealSlot non valido", 400);
        }
        return c.json(
          dietSvc.listRecipes(user.id, {
            mealSlot: rawSlot as MealSlot | undefined,
            search: c.req.query("q") || undefined,
          }),
        );
      });

      api.post("/fitness/recipes/calculate", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CalculateRecipeRequest>(
          c,
          CalculateRecipeSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(dietSvc.calculateRecipeForUser(user.id, parsed.data));
      });

      api.post("/fitness/recipes", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<{
          name: string;
          mealSlot: MealSlot;
          ingredients: Array<{
            foodId: string;
            name?: string;
            grams: number;
            scalable: boolean;
          }>;
          instructions?: string | null;
          prepMinutes?: number;
          tags?: string[];
        }>(c, CreateRecipeSchema);
        if (!parsed.ok) return parsed.response;

        const payload: DietRecipePayload = {
          mode: "create",
          name: parsed.data.name,
          mealSlot: parsed.data.mealSlot,
          ingredients: parsed.data.ingredients.map((i) => ({
            foodId: i.foodId,
            name: i.name ?? "",
            grams: i.grams,
            scalable: i.scalable,
          })),
          instructions: parsed.data.instructions ?? null,
          prepMinutes: parsed.data.prepMinutes,
          tags: parsed.data.tags,
        };
        return c.json(dietSvc.upsertRecipeSync(user.id, payload), 201);
      });

      api.get("/fitness/recipes/:id", (c) => {
        const user = c.get("user");
        return c.json(dietSvc.getRecipe(user.id, c.req.param("id")));
      });

      api.delete("/fitness/recipes/:id", (c) => {
        const user = c.get("user");
        dietSvc.deleteRecipe(user.id, c.req.param("id"));
        return c.json({ ok: true });
      });

      api.get("/fitness/logs", (c) => {
        const user = c.get("user");
        return c.json(
          dietSvc.listLogs(user.id, {
            date: c.req.query("date") || undefined,
            fromDate: c.req.query("from") || undefined,
            toDate: c.req.query("to") || undefined,
          }),
        );
      });

      api.post("/fitness/logs", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateNutritionLogRequest>(
          c,
          CreateLogSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(dietSvc.logMealSync(user.id, parsed.data), 201);
      });

      api.delete("/fitness/logs/:id", (c) => {
        const user = c.get("user");
        dietSvc.deleteLog(user.id, c.req.param("id"));
        return c.json({ ok: true });
      });

      api.get("/fitness/checkins", (c) => {
        const user = c.get("user");
        const limitRaw = c.req.query("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        return c.json(
          dietSvc.listCheckins(user.id, {
            limit: Number.isFinite(limit) ? limit : undefined,
          }),
        );
      });

      api.post("/fitness/checkins", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateCheckinRequest>(
          c,
          CreateCheckinSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(dietSvc.createCheckinSync(user.id, parsed.data), 201);
      });

      api.get("/fitness/foods", async (c) => {
        const user = c.get("user");
        const barcode = c.req.query("barcode")?.trim();
        if (barcode) {
          try {
            const found = await dietSvc.lookupBarcode(user.id, barcode);
            return c.json(found ? [found] : []);
          } catch (err) {
            if (err instanceof OpenFoodFactsError) {
              const status =
                err.code === "INVALID_BARCODE"
                  ? 400
                  : err.code === "RATE_LIMITED"
                    ? 429
                    : 502;
              const code =
                err.code === "INVALID_BARCODE"
                  ? "VALIDATION"
                  : err.code === "RATE_LIMITED"
                    ? "RATE_LIMITED"
                    : "INTERNAL";
              return jsonError(c, code, err.message, status);
            }
            throw err;
          }
        }

        const rawPrepState = c.req.query("prepState");
        if (rawPrepState !== undefined && !VALID_PREP_STATES.has(rawPrepState)) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro prepState non valido (raw|cooked)",
            400,
          );
        }
        const limitRaw = c.req.query("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;

        return c.json(
          dietSvc.searchFoods(user.id, {
            query: c.req.query("q") ?? "",
            category: c.req.query("category") || undefined,
            prepState: rawPrepState as "raw" | "cooked" | undefined,
            limit: Number.isFinite(limit) ? limit : undefined,
          }),
        );
      });

      api.get("/fitness/foods/:id", (c) => {
        const user = c.get("user");
        return c.json(dietSvc.getFood(user.id, c.req.param("id")));
      });

      api.post("/fitness/foods", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateCustomFoodRequest>(
          c,
          CreateCustomFoodSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(dietSvc.createCustomFood(user.id, parsed.data), 201);
      });

      api.get("/fitness/food-preferences", (c) => {
        const user = c.get("user");
        return c.json(dietSvc.listFoodPreferences(user.id));
      });

      api.post("/fitness/food-preferences", async (c) => {
        const user = c.get("user");
        const parsed = await parseBody<CreateFoodPreferenceRequest>(
          c,
          CreateFoodPreferenceSchema,
        );
        if (!parsed.ok) return parsed.response;
        return c.json(dietSvc.setFoodPreference(user.id, parsed.data), 201);
      });

      api.delete("/fitness/food-preferences/:id", (c) => {
        const user = c.get("user");
        dietSvc.deleteFoodPreference(user.id, c.req.param("id"));
        return c.json({ ok: true });
      });
    },
  };
}

export const fitnessBackendApp: BackendAppDefinition = createFitnessBackendApp();

export {
  createDietService,
  dietService,
  type DietService,
  type DietServiceDeps,
} from "./dietService";
export {
  createFitnessService,
  estimateProfileTdee,
  fitnessService,
  PROFILE_RANGES,
  profileCompleteness,
  validateProfilePatch,
  type FitnessService,
  type FitnessServiceDeps,
} from "./fitnessService";
export {
  ensureExercisesSeeded,
  FITNESS_EXERCISES_CATALOG,
  MUSCLE_GROUPS,
  seedExercisesForAllUsers,
  seedExercisesForUser,
  type CatalogExerciseSeed,
  type ExerciseSeedSummary,
} from "./seed/exercisesCatalog";
export {
  createGymService,
  gymService,
  type FitnessDatabase,
  type GymService,
  type GymServiceDeps,
} from "./gymService";
export {
  createFitnessHitlHandlers,
  fitnessHitlHandlers,
} from "./hitlHandlers";
export {
  DIETITIAN_SYSTEM_PROMPT,
  GYM_COACH_SYSTEM_PROMPT,
} from "./prompts";
export {
  createDietitianTools,
  createGymCoachTools,
  DIET_TOOL_LABELS,
  GYM_TOOL_LABELS,
} from "./tools";

export default fitnessBackendApp;
