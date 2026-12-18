import type {
  DietDailyLogPayload,
  DietDailyLogResult,
  DietPlanPatchPayload,
  DietPlanPatchResult,
  DietRecipePayload,
  DietRecipeResult,
  FitnessProfileUpsertPayload,
  FitnessProfileUpsertResult,
  GymExerciseTuningPayload,
  GymExerciseTuningResult,
  GymTemplatePayload,
  GymTemplateResult,
  UpsertFitnessProfileRequest,
} from "@fuegolab/shared/fitness";
import { Type } from "typebox";
import type { HitlHandler } from "@core/registry/types";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import { dietService as defaultDietService, type DietService } from "./dietService";
import {
  dietDailyLogDedupeKey,
  dietRecipeDedupeKey,
  gymDeleteDedupeKey,
  gymExerciseTuningDedupeKey,
  gymTemplateDedupeKey,
} from "./dedupeKeys";
import {
  profileCompleteness,
  type FitnessService,
} from "./fitnessService";
import { gymService as defaultGymService, type GymService } from "./gymService";

export const WorkoutTemplateItemSchema = Type.Object({
  exerciseId: Type.String({ minLength: 1 }),
  exerciseName: Type.Optional(Type.String()),
  variantId: Type.Optional(Type.String({ minLength: 1 })),
  variantName: Type.Optional(Type.String()),
  orderIndex: Type.Optional(Type.Number({ minimum: 0 })),
  repMin: Type.Number({ minimum: 1, maximum: 50 }),
  repMax: Type.Number({ minimum: 1, maximum: 50 }),
  repTarget: Type.Number({ minimum: 1, maximum: 50 }),
  targetRpe: Type.Number({ minimum: 5, maximum: 10 }),
  targetSets: Type.Optional(Type.Number({ minimum: 1, maximum: 20 })),
});

export const GymTemplatePayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  templateId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.String({ minLength: 1 }),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  items: Type.Array(WorkoutTemplateItemSchema, { minItems: 1 }),
  scheduleWorkout: Type.Optional(
    Type.Union([
      Type.Object({
        scheduledFor: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
        title: Type.Optional(Type.String()),
      }),
      Type.Null(),
    ]),
  ),
});

export const GymExerciseTuningPayloadSchema = Type.Object({
  exerciseId: Type.String({ minLength: 1 }),
  exerciseName: Type.Optional(Type.String()),
  variantId: Type.String({ minLength: 1 }),
  variantName: Type.Optional(Type.String()),
  repMin: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  repMax: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  repTarget: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  targetRpe: Type.Optional(Type.Number({ minimum: 5, maximum: 10 })),
  targetLoadKg: Type.Optional(
    Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
  ),
  reason: Type.String({ minLength: 1 }),
});

/**
 * `gym.delete`: eliminazione di un template o di un workout, con l'identità già risolta
 * dal tool (id + etichetta leggibile), così la card dice cosa sparisce senza rileggere il DB.
 */
export const GymDeletePayloadSchema = Type.Union([
  Type.Object({
    kind: Type.Literal("template"),
    templateId: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    itemCount: Type.Number({ minimum: 0 }),
  }),
  Type.Object({
    kind: Type.Literal("workout"),
    workoutId: Type.String({ minLength: 1 }),
    title: Type.String({ minLength: 1 }),
    status: Type.Union([
      Type.Literal("planned"),
      Type.Literal("active"),
      Type.Literal("completed"),
    ]),
    scheduledFor: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
]);

export type GymDeletePayload =
  | {
      kind: "template";
      templateId: string;
      name: string;
      itemCount: number;
    }
  | {
      kind: "workout";
      workoutId: string;
      title: string;
      status: "planned" | "active" | "completed";
      scheduledFor?: string | null;
    };

export type GymDeleteResult =
  | {
      kind: "template";
      templateId: string;
      name: string;
      keptPlannedWorkouts: number;
    }
  | { kind: "workout"; workoutId: string; title: string };

export const MacroTargetsSchema = Type.Object({
  kcal: Type.Number({ minimum: 800, maximum: 8000 }),
  proteinG: Type.Number({ minimum: 20, maximum: 500 }),
  carbsG: Type.Number({ minimum: 0, maximum: 1000 }),
  fatG: Type.Number({ minimum: 15, maximum: 400 }),
});

export const CheatConfigSchema = Type.Object({
  mealsPerWeek: Type.Number({ minimum: 0, maximum: 7 }),
  days: Type.Optional(Type.Array(Type.String())),
  bufferKcalPerMeal: Type.Number({ minimum: 0, maximum: 3000 }),
});

export const WeeklyTemplateSlotSchema = Type.Object({
  slot: Type.Union([
    Type.Literal("breakfast"),
    Type.Literal("snack"),
    Type.Literal("lunch"),
    Type.Literal("dinner"),
  ]),
  recipeId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  label: Type.String({ minLength: 1 }),
  targetKcal: Type.Optional(Type.Number({ minimum: 0 })),
});

export const DietPlanPatchPayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  planId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.String({ minLength: 1 }),
  goalType: Type.Optional(
    Type.Union([
      Type.Literal("cut"),
      Type.Literal("recomp"),
      Type.Literal("maintain"),
      Type.Literal("bulk"),
    ]),
  ),
  trainingDayTargets: MacroTargetsSchema,
  restDayTargets: MacroTargetsSchema,
  cheatConfig: CheatConfigSchema,
  weeklyTemplate: Type.Optional(
    Type.Record(Type.String(), Type.Array(WeeklyTemplateSlotSchema)),
  ),
});

export const RecipeIngredientPayloadSchema = Type.Object({
  foodId: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  grams: Type.Number({ minimum: 0.1, maximum: 5000 }),
  scalable: Type.Boolean(),
});

export const DietRecipePayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  recipeId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.String({ minLength: 1 }),
  mealSlot: Type.Union([
    Type.Literal("breakfast"),
    Type.Literal("snack"),
    Type.Literal("lunch"),
    Type.Literal("dinner"),
  ]),
  ingredients: Type.Array(RecipeIngredientPayloadSchema, { minItems: 1 }),
  instructions: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  prepMinutes: Type.Optional(Type.Number({ minimum: 0, maximum: 600 })),
  tags: Type.Optional(Type.Array(Type.String())),
  computedMacros: Type.Optional(
    Type.Object({
      totalKcal: Type.Number({ minimum: 0 }),
      proteinG: Type.Number({ minimum: 0 }),
      carbsG: Type.Number({ minimum: 0 }),
      fatG: Type.Number({ minimum: 0 }),
      fiberG: Type.Optional(Type.Number({ minimum: 0 })),
    }),
  ),
});

export const DietDailyMealPayloadSchema = Type.Object({
  kind: Type.Literal("meal"),
  date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  mealSlot: Type.Union([
    Type.Literal("breakfast"),
    Type.Literal("snack"),
    Type.Literal("lunch"),
    Type.Literal("dinner"),
    Type.Literal("cheat"),
  ]),
  recipeId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  description: Type.String({ minLength: 1 }),
  adherence: Type.Union([
    Type.Literal("on_plan"),
    Type.Literal("modified"),
    Type.Literal("cheat"),
  ]),
  kcal: Type.Number({ minimum: 0, maximum: 10000 }),
  proteinG: Type.Number({ minimum: 0, maximum: 600 }),
  carbsG: Type.Number({ minimum: 0, maximum: 1500 }),
  fatG: Type.Number({ minimum: 0, maximum: 600 }),
});

export const DietDailyCheckinPayloadSchema = Type.Object({
  kind: Type.Literal("checkin"),
  date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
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
});

export const DietDailyLogPayloadSchema = Type.Union([
  DietDailyMealPayloadSchema,
  DietDailyCheckinPayloadSchema,
]);

export const FitnessProfileUpsertPayloadSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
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
  bfUnknown: Type.Optional(Type.Boolean()),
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
  computedTdeeKcal: Type.Optional(
    Type.Union([Type.Number({ minimum: 800, maximum: 8000 }), Type.Null()]),
  ),
  tdeeFormula: Type.Optional(
    Type.Union([
      Type.Literal("katch_mcardle"),
      Type.Literal("mifflin_st_jeor"),
      Type.Null(),
    ]),
  ),
});

export interface FitnessHitlHandlersOptions {
  gymService?: GymService;
  dietService?: DietService;
  fitnessService?: FitnessService;
}

export function createFitnessHitlHandlers(
  options: FitnessHitlHandlersOptions = {},
): Record<string, HitlHandler> {
  const gymSvc = options.gymService ?? defaultGymService;
  const dietSvc = options.dietService ?? defaultDietService;
  const profileSvc = options.fitnessService ?? dietSvc;

  return {
    "gym.template": defineHitlHandler({
      payloadSchema: GymTemplatePayloadSchema,
      computeDedupeKey: gymTemplateDedupeKey,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as GymTemplatePayload;
        const { template, scheduledWorkout } = gymSvc.withTx(tx, () =>
          gymSvc.upsertTemplateSync(instanceId, payload),
        );
        const result: GymTemplateResult = {
          templateId: template.id,
          name: template.name,
          itemCount: template.items.length,
          scheduledWorkoutId: scheduledWorkout?.id ?? null,
          scheduledFor: scheduledWorkout?.scheduledFor ?? null,
        };
        return result;
      },
    }),

    "gym.delete": defineHitlHandler({
      payloadSchema: GymDeletePayloadSchema,
      computeDedupeKey: gymDeleteDedupeKey,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as GymDeletePayload;
        if (payload.kind === "template") {
          const deleted = gymSvc.withTx(tx, () =>
            gymSvc.deleteTemplate(instanceId, payload.templateId),
          );
          const result: GymDeleteResult = {
            kind: "template",
            templateId: deleted.templateId,
            name: deleted.name,
            keptPlannedWorkouts: deleted.keptPlannedWorkouts,
          };
          return result;
        }
        gymSvc.withTx(tx, () =>
          gymSvc.cancelOrDeleteWorkout(instanceId, payload.workoutId),
        );
        const result: GymDeleteResult = {
          kind: "workout",
          workoutId: payload.workoutId,
          title: payload.title,
        };
        return result;
      },
    }),

    "gym.exercise_tuning": defineHitlHandler({
      payloadSchema: GymExerciseTuningPayloadSchema,
      computeDedupeKey: gymExerciseTuningDedupeKey,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as GymExerciseTuningPayload;
        const result: GymExerciseTuningResult = gymSvc.withTx(tx, () => {
          const variant = gymSvc.tuneExerciseSync(instanceId, payload);
          const ex = gymSvc.getExercise(instanceId, payload.exerciseId);
          return {
            exerciseId: ex.id,
            variantId: variant.id,
            variantName: variant.name,
            repMin: variant.repMin,
            repMax: variant.repMax,
            repTarget: variant.repTarget,
            targetLoadKg: variant.targetLoadKg,
            targetRpe: ex.defaultTargetRpe,
          };
        });
        return result;
      },
    }),

    "diet.plan_patch": defineHitlHandler({
      payloadSchema: DietPlanPatchPayloadSchema,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as DietPlanPatchPayload;
        const plan = dietSvc.withTx(tx, () =>
          dietSvc.upsertPlanSync(instanceId, payload),
        );
        const result: DietPlanPatchResult = {
          planId: plan.id,
          name: plan.name,
          active: plan.active,
          trainingDayKcal: plan.trainingDayTargets.kcal,
          restDayKcal: plan.restDayTargets.kcal,
        };
        return result;
      },
    }),

    "diet.recipe": defineHitlHandler({
      payloadSchema: DietRecipePayloadSchema,
      computeDedupeKey: dietRecipeDedupeKey,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as DietRecipePayload;
        const recipe = dietSvc.withTx(tx, () =>
          dietSvc.upsertRecipeSync(instanceId, payload),
        );
        const result: DietRecipeResult = {
          recipeId: recipe.id,
          name: recipe.name,
          mealSlot: recipe.mealSlot,
          totalKcal: recipe.totalKcal,
          proteinG: recipe.proteinG,
          carbsG: recipe.carbsG,
          fatG: recipe.fatG,
        };
        return result;
      },
    }),

    "diet.daily_log": defineHitlHandler({
      payloadSchema: DietDailyLogPayloadSchema,
      computeDedupeKey: dietDailyLogDedupeKey,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as DietDailyLogPayload;
        if (payload.kind === "checkin") {
          const checkin = dietSvc.withTx(tx, () =>
            dietSvc.createCheckinSync(instanceId, {
              date: payload.date,
              weightKg: payload.weightKg,
              bfPct: payload.bfPct ?? null,
              waistCm: payload.waistCm ?? null,
              energyLevel: payload.energyLevel ?? null,
              notes: payload.notes ?? null,
            }),
          );
          const result: DietDailyLogResult = {
            kind: "checkin",
            checkinId: checkin.id,
            date: checkin.date,
            weightKg: checkin.weightKg,
            bfPct: checkin.bfPct,
          };
          return result;
        }

        const log = dietSvc.withTx(tx, () =>
          dietSvc.logMealSync(instanceId, {
            date: payload.date,
            mealSlot: payload.mealSlot,
            recipeId: payload.recipeId ?? null,
            description: payload.description,
            adherence: payload.adherence,
            kcal: payload.kcal,
            proteinG: payload.proteinG,
            carbsG: payload.carbsG,
            fatG: payload.fatG,
          }),
        );
        const result: DietDailyLogResult = {
          kind: "meal",
          logId: log.id,
          date: log.date,
          mealSlot: log.mealSlot,
          kcal: log.kcal,
        };
        return result;
      },
    }),

    "fitness.profile_upsert": defineHitlHandler({
      payloadSchema: FitnessProfileUpsertPayloadSchema,

      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as FitnessProfileUpsertPayload;
        const patch: UpsertFitnessProfileRequest = {
          ...(payload.sex !== undefined ? { sex: payload.sex } : {}),
          ...(payload.birthYear !== undefined
            ? { birthYear: payload.birthYear }
            : {}),
          ...(payload.heightCm !== undefined
            ? { heightCm: payload.heightCm }
            : {}),
          ...(payload.currentWeightKg !== undefined
            ? { currentWeightKg: payload.currentWeightKg }
            : {}),
          ...(payload.bfUnknown
            ? { estimatedBfPct: null }
            : payload.estimatedBfPct !== undefined
              ? { estimatedBfPct: payload.estimatedBfPct }
              : {}),
          ...(payload.targetBfPct !== undefined
            ? { targetBfPct: payload.targetBfPct }
            : {}),
          ...(payload.targetWeightKg !== undefined
            ? { targetWeightKg: payload.targetWeightKg }
            : {}),
          ...(payload.avgDailySteps !== undefined
            ? { avgDailySteps: payload.avgDailySteps }
            : {}),
          ...(payload.workActivity !== undefined
            ? { workActivity: payload.workActivity }
            : {}),
          ...(payload.weeklyWorkouts !== undefined
            ? { weeklyWorkouts: payload.weeklyWorkouts }
            : {}),
          ...(payload.avgWorkoutMinutes !== undefined
            ? { avgWorkoutMinutes: payload.avgWorkoutMinutes }
            : {}),
          ...(payload.goalType !== undefined
            ? { goalType: payload.goalType }
            : {}),
        };

        const saved = profileSvc.withTx(tx, () =>
          profileSvc.upsertProfile(instanceId, patch),
        );
        const completeness = profileCompleteness(saved);
        const result: FitnessProfileUpsertResult = {
          userId: saved.userId,
          sex: saved.sex,
          birthYear: saved.birthYear,
          heightCm: saved.heightCm,
          currentWeightKg: saved.currentWeightKg,
          estimatedBfPct: saved.estimatedBfPct,
          estimatedTdeeKcal: saved.estimatedTdeeKcal,
          goalType: saved.goalType,
          complete: completeness.complete,
          missingRequired: completeness.missingRequired,
        };
        return result;
      },
    }),
  };
}

export const fitnessHitlHandlers = createFitnessHitlHandlers();
