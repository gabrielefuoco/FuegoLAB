import { VBT_PROFILE_KEYS } from "@fuegolab/shared/fitness";
import { Type } from "typebox";

/**
 * Schemi TypeBox delle rotte fitness (ticket 135: estratti dal monolite `server/index.ts`).
 * Sono condivisi fra i gruppi `profile`, `gym` e `diet`.
 */

const VbtProfileSchema = Type.Union([
  ...VBT_PROFILE_KEYS.map((key) => Type.Literal(key)),
  Type.Null(),
]);

export const UpsertProfileSchema = Type.Object(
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

export const CreateExerciseSchema = Type.Object(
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
    vbtProfile: Type.Optional(VbtProfileSchema),
    defaultVariantName: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

export const UpdateExerciseSchema = Type.Object(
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
    vbtProfile: Type.Optional(VbtProfileSchema),
    archived: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

export const CreateVariantSchema = Type.Object(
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
    vbtProfile: Type.Optional(VbtProfileSchema),
  },
  { additionalProperties: false },
);

export const CreateWorkoutSchema = Type.Object(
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

export const CompleteWorkoutSchema = Type.Object(
  {
    // Ticket 234: RPE di sessione a passi di 0,5 (1–10).
    sessionRpe: Type.Optional(
      Type.Union([
        Type.Number({ minimum: 1, maximum: 10, multipleOf: 0.5 }),
        Type.Null(),
      ]),
    ),
    notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

export const AddWorkoutExerciseSchema = Type.Object(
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

export const LogSetSchema = Type.Object(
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
    vbtCaptureId: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

export const CalculateRecipeSchema = Type.Object(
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

export const CreateRecipeSchema = Type.Object(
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

export const CreateLogSchema = Type.Object(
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

export const CreateCheckinSchema = Type.Object(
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

export const CreateCustomFoodSchema = Type.Object(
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

export const CreateFoodPreferenceSchema = Type.Object(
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


/**
 * Query di `GET /fitness/foods` (ticket 135): i param arrivano come stringhe e
 * `defineRoute` li converte nei tipi dichiarati prima della validazione.
 */
export const FoodsQuerySchema = Type.Object({
  q: Type.Optional(Type.String()),
  barcode: Type.Optional(Type.String()),
  category: Type.Optional(Type.String()),
  prepState: Type.Optional(
    Type.Union([Type.Literal("raw"), Type.Literal("cooked")]),
  ),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200 })),
});

const VbtRomModeSchema = Type.Union([
  Type.Literal("auto"),
  Type.Literal("displacement"),
  Type.Literal("projection"),
  Type.Literal("gyro"),
]);

export const CreateVbtCaptureSchema = Type.Object(
  {
    workoutExerciseId: Type.String({ minLength: 1 }),
    loadKg: Type.Optional(
      Type.Union([Type.Number({ minimum: 0, maximum: 1000 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

export const ReanalyzeVbtCaptureSchema = Type.Object(
  {
    exercise: Type.Optional(VbtProfileSchema),
    heightCm: Type.Optional(
      Type.Union([Type.Number({ minimum: 120, maximum: 230 }), Type.Null()]),
    ),
    loadKg: Type.Optional(
      Type.Union([Type.Number({ minimum: 0, maximum: 1000 }), Type.Null()]),
    ),
    romMode: Type.Optional(VbtRomModeSchema),
    smoothHz: Type.Optional(Type.Number({ minimum: 0.5, maximum: 10 })),
  },
  { additionalProperties: false },
);
