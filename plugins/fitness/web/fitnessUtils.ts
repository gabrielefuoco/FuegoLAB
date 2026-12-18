import {
  FITNESS_MUSCLE_GROUPS,
  type AdherenceStatus,
  type DietDailyLogResult,
  type DietPlanPatchResult,
  type DietRecipeResult,
  type ExerciseDto,
  type ExerciseMetricsDto,
  type FitnessMuscleGroup,
  type FitnessProfileUpsertResult,
  type GoalType,
  type GymExerciseTuningResult,
  type GymTemplateResult,
  type LogMealSlot,
  type MealSlot,
  type MuscleAcwrDto,
  type ProfileCompletenessDto,
  type ProfileRecommendedField,
  type ProfileRequiredField,
  type SetType,
  type WorkActivity,
  type WorkoutExerciseDto,
  type WorkoutSetDto,
} from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";

export interface MuscleGroupMeta {
  id: FitnessMuscleGroup;
  label: string;
  shortLabel: string;
}

export const MUSCLE_GROUP_META: readonly MuscleGroupMeta[] = [
  { id: "chest", label: t("fitness.muscleChest"), shortLabel: t("fitness.muscleChest") },
  { id: "back", label: t("fitness.muscleBack"), shortLabel: t("fitness.muscleBack") },
  { id: "shoulders", label: t("fitness.muscleShoulders"), shortLabel: t("fitness.muscleShoulders") },
  { id: "biceps", label: t("fitness.muscleBiceps"), shortLabel: t("fitness.muscleBiceps") },
  { id: "triceps", label: t("fitness.muscleTriceps"), shortLabel: t("fitness.muscleTriceps") },
  { id: "quads", label: t("fitness.muscleQuads"), shortLabel: t("fitness.muscleQuadsShort") },
  { id: "hamstrings", label: t("fitness.muscleHamstrings"), shortLabel: t("fitness.muscleHamstrings") },
  { id: "glutes", label: t("fitness.muscleGlutes"), shortLabel: t("fitness.muscleGlutes") },
  { id: "calves", label: t("fitness.muscleCalves"), shortLabel: t("fitness.muscleCalves") },
];

const MUSCLE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  MUSCLE_GROUP_META.map((m) => [m.id, m.label]),
);

export function getMuscleLabel(muscle: string): string {
  return MUSCLE_LABEL_MAP[muscle.toLowerCase()] ?? muscle;
}

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  cut: t("fitness.goalCut"),
  recomp: t("fitness.goalRecomp"),
  maintain: t("fitness.goalMaintain"),
  bulk: t("fitness.goalBulk"),
};

export const WORK_ACTIVITY_LABELS: Record<WorkActivity, string> = {
  sedentary: t("fitness.workSedentary"),
  light: t("fitness.workLight"),
  moderate: t("fitness.workModerate"),
  heavy: t("fitness.workHeavy"),
};

export const MEAL_SLOT_LABELS: Record<LogMealSlot, string> = {
  breakfast: t("fitness.mealBreakfast"),
  snack: t("fitness.mealSnack"),
  lunch: t("fitness.mealLunch"),
  dinner: t("fitness.mealDinner"),
  cheat: t("fitness.mealCheat"),
};

export const PLAN_MEAL_SLOTS: readonly MealSlot[] = [
  "breakfast",
  "snack",
  "lunch",
  "dinner",
];

export const ADHERENCE_LABELS: Record<AdherenceStatus, string> = {
  on_plan: t("fitness.adherenceOnPlan"),
  modified: t("fitness.adherenceModified"),
  cheat: t("fitness.adherenceCheat"),
};

export const SET_TYPE_LABELS: Record<SetType, string> = {
  warmup: t("fitness.setWarmup"),
  working: t("fitness.setWorking"),
  backoff: t("fitness.setBackoff"),
  amrap: t("fitness.setAmrap"),
};

export const PROFILE_REQUIRED_FIELD_LABELS: Record<
  ProfileRequiredField,
  string
> = {
  sex: t("fitness.fieldSex"),
  birthYear: t("fitness.fieldBirthYear"),
  heightCm: t("fitness.fieldHeight"),
  currentWeightKg: t("fitness.fieldCurrentWeight"),
  goalType: t("fitness.fieldGoalType"),
  workActivity: t("fitness.fieldWorkActivity"),
  avgDailySteps: t("fitness.fieldAvgSteps"),
  weeklyWorkouts: t("fitness.fieldWeeklyWorkouts"),
  avgWorkoutMinutes: t("fitness.fieldAvgDuration"),
};

export const PROFILE_RECOMMENDED_FIELD_LABELS: Record<
  ProfileRecommendedField,
  string
> = {
  estimatedBfPct: t("fitness.fieldEstimatedBf"),
  targetWeightKg: t("fitness.fieldTargetWeight"),
  targetBfPct: t("fitness.fieldTargetBf"),
};

export function formatMissingProfileFields(
  completeness: Pick<
    ProfileCompletenessDto,
    "missingRequired" | "missingRecommended"
  >,
): { requiredLabels: string[]; recommendedLabels: string[] } {
  return {
    requiredLabels: completeness.missingRequired.map(
      (f) => PROFILE_REQUIRED_FIELD_LABELS[f],
    ),
    recommendedLabels: completeness.missingRecommended.map(
      (f) => PROFILE_RECOMMENDED_FIELD_LABELS[f],
    ),
  };
}

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const datePart = iso.slice(0, 10);
  const match = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return iso;
  }
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(d);
}

export function roundStep(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function formatWeightKg(weightKg: number | null | undefined): string {
  if (weightKg === null || weightKg === undefined || !Number.isFinite(weightKg)) {
    return "--";
  }
  const clean = roundStep(weightKg, 2);
  return `${clean} kg`;
}

export function formatLoadDeltaKg(deltaKg: number): string {
  if (!Number.isFinite(deltaKg) || deltaKg === 0) return "0 kg";
  const clean = roundStep(deltaKg, 2);
  return clean > 0 ? `+${clean} kg` : `${clean} kg`;
}

export function filterExercisesByMuscleAndSearch(
  exercises: readonly ExerciseDto[],
  muscle: FitnessMuscleGroup | null,
  search = "",
): ExerciseDto[] {
  const q = search.trim().toLowerCase();
  return exercises.filter((ex) => {
    if (ex.archived) return false;
    if (muscle && ex.primaryMuscle.toLowerCase() !== muscle) return false;
    if (q) {
      const haystack =
        `${ex.name} ${ex.equipment} ${getMuscleLabel(ex.primaryMuscle)}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function countExercisesByMuscle(
  exercises: readonly ExerciseDto[],
): Record<FitnessMuscleGroup, number> {
  const counts: Record<FitnessMuscleGroup, number> = {
    chest: 0,
    back: 0,
    shoulders: 0,
    biceps: 0,
    triceps: 0,
    quads: 0,
    hamstrings: 0,
    glutes: 0,
    calves: 0,
  };
  for (const ex of exercises) {
    if (ex.archived) continue;
    const key = ex.primaryMuscle.toLowerCase() as FitnessMuscleGroup;
    if (FITNESS_MUSCLE_GROUPS.includes(key)) {
      counts[key] += 1;
    }
  }
  return counts;
}

export interface ExerciseSetSummary {
  workoutExerciseId: string;
  exerciseId: string;
  exerciseName: string;
  variantName: string;
  primaryMuscle: string;
  workingSets: WorkoutSetDto[];
  warmupSets: WorkoutSetDto[];
  totalVolumeKg: number;
  bestE1rmKg: number | null;
}

export function groupSetsByExercise(
  workoutExercises: readonly WorkoutExerciseDto[],
): ExerciseSetSummary[] {
  const sorted = [...workoutExercises].sort(
    (a, b) => a.orderIndex - b.orderIndex,
  );
  return sorted.map((we) => {
    const workingSets: WorkoutSetDto[] = [];
    const warmupSets: WorkoutSetDto[] = [];
    let totalVolumeKg = 0;
    let bestE1rmKg: number | null = null;

    for (const s of we.sets) {
      if (s.setType === "warmup") {
        warmupSets.push(s);
        continue;
      }
      workingSets.push(s);
      totalVolumeKg += s.weightKg * s.reps;
      if (s.e1rmKg !== null && (bestE1rmKg === null || s.e1rmKg > bestE1rmKg)) {
        bestE1rmKg = s.e1rmKg;
      }
    }

    return {
      workoutExerciseId: we.id,
      exerciseId: we.exerciseId,
      exerciseName: we.exerciseName,
      variantName: we.variantName,
      primaryMuscle: we.primaryMuscle,
      workingSets,
      warmupSets,
      totalVolumeKg: roundStep(totalVolumeKg, 1),
      bestE1rmKg: bestE1rmKg !== null ? roundStep(bestE1rmKg, 1) : null,
    };
  });
}

export function formatAcwrStatus(
  status: MuscleAcwrDto["status"],
): { label: string; code: MuscleAcwrDto["status"]; tone: "neutral" | "accent" | "danger" } {
  switch (status) {
    case "insufficient_data":
      return {
        label: t("fitness.acwrInsufficient"),
        code: "insufficient_data",
        tone: "neutral",
      };
    case "undertrained":
      return {
        label: t("fitness.acwrUndertrained"),
        code: "undertrained",
        tone: "neutral",
      };
    case "optimal":
      return {
        label: t("fitness.acwrOptimal"),
        code: "optimal",
        tone: "accent",
      };
    case "high_fatigue":
      return {
        label: t("fitness.acwrHighFatigue"),
        code: "high_fatigue",
        tone: "danger",
      };
  }
}

export function formatStallBadge(
  stalled: boolean,
  severity: ExerciseMetricsDto["stallSeverity"],
): { label: string; tone: "neutral" | "danger" } | null {
  if (!stalled || severity === "none") return null;
  if (severity === "high") {
    return { label: t("fitness.stallHigh"), tone: "danger" };
  }
  return { label: t("fitness.stallModerate"), tone: "neutral" };
}

export interface MuscleMetricsGroupSummary {
  muscle: string;
  acwr: MuscleAcwrDto;
  stalledExercises: number;
  maxStallSeverity: ExerciseMetricsDto["stallSeverity"];
  exercises: ExerciseMetricsDto[];
}

export function groupMetricsByMuscle(
  exercises: readonly ExerciseMetricsDto[],
  muscleGroups: readonly MuscleAcwrDto[],
): MuscleMetricsGroupSummary[] {
  const byMuscle = new Map<string, ExerciseMetricsDto[]>();
  for (const ex of exercises) {
    const key = ex.primaryMuscle.toLowerCase();
    const list = byMuscle.get(key) ?? [];
    list.push(ex);
    byMuscle.set(key, list);
  }

  const acwrByMuscle = new Map(
    muscleGroups.map((m) => [m.muscle.toLowerCase(), m]),
  );

  const allKeys = new Set<string>([
    ...acwrByMuscle.keys(),
    ...byMuscle.keys(),
  ]);

  return Array.from(allKeys).map((muscle) => {
    const acwr: MuscleAcwrDto = acwrByMuscle.get(muscle) ?? {
      muscle,
      acuteLoad7d: 0,
      chronicWeeklyLoad28d: 0,
      acwr: 0,
      status: "insufficient_data",
    };
    const groupExercises = byMuscle.get(muscle) ?? [];
    let stalledExercises = 0;
    let maxStallSeverity: ExerciseMetricsDto["stallSeverity"] = "none";

    for (const ex of groupExercises) {
      if (ex.stalled) {
        stalledExercises += 1;
        if (ex.stallSeverity === "high") {
          maxStallSeverity = "high";
        } else if (
          ex.stallSeverity === "moderate" &&
          maxStallSeverity === "none"
        ) {
          maxStallSeverity = "moderate";
        }
      }
    }

    return {
      muscle,
      acwr,
      stalledExercises,
      maxStallSeverity,
      exercises: groupExercises,
    };
  });
}

// ============================================================================
// Type-safe HITL result parsers (zero `as any`)
// ============================================================================

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

/**
 * `gym.delete` (card HITL di eliminazione scheda/workout): il payload arriva dal tool con
 * l'identità già risolta, il risultato dal commit. I tipi vivono qui (e non in
 * `@fuegolab/shared/fitness`) perché li usano solo questo plugin e i suoi renderer.
 */
export type GymDeletePayload =
  | { kind: "template"; templateId: string; name: string; itemCount: number }
  | {
      kind: "workout";
      workoutId: string;
      title: string;
      status: "planned" | "active" | "completed";
      scheduledFor?: string | null;
    };

export interface GymDeleteResult {
  kind: "template" | "workout";
  name: string;
  keptPlannedWorkouts: number;
}

export function parseGymDeleteResult(result: unknown): GymDeleteResult | null {
  if (!isRecord(result)) return null;
  const kind = result.kind;
  if (kind !== "template" && kind !== "workout") return null;
  const name =
    typeof result.name === "string"
      ? result.name
      : typeof result.title === "string"
        ? result.title
        : null;
  if (!name) return null;
  return {
    kind,
    name,
    keptPlannedWorkouts:
      typeof result.keptPlannedWorkouts === "number"
        ? result.keptPlannedWorkouts
        : 0,
  };
}

export function parseGymTemplateResult(
  result: unknown,
): GymTemplateResult | null {
  if (!isRecord(result)) return null;
  if (
    typeof result.templateId !== "string" ||
    typeof result.name !== "string" ||
    typeof result.itemCount !== "number"
  ) {
    return null;
  }
  return {
    templateId: result.templateId,
    name: result.name,
    itemCount: result.itemCount,
    scheduledWorkoutId:
      typeof result.scheduledWorkoutId === "string"
        ? result.scheduledWorkoutId
        : null,
    scheduledFor:
      typeof result.scheduledFor === "string" ? result.scheduledFor : null,
  };
}

export function parseGymExerciseTuningResult(
  result: unknown,
): GymExerciseTuningResult | null {
  if (!isRecord(result)) return null;
  if (
    typeof result.exerciseId !== "string" ||
    typeof result.variantId !== "string" ||
    typeof result.variantName !== "string" ||
    typeof result.targetRpe !== "number"
  ) {
    return null;
  }
  return {
    exerciseId: result.exerciseId,
    variantId: result.variantId,
    variantName: result.variantName,
    repMin: typeof result.repMin === "number" ? result.repMin : null,
    repMax: typeof result.repMax === "number" ? result.repMax : null,
    repTarget: typeof result.repTarget === "number" ? result.repTarget : null,
    targetLoadKg:
      typeof result.targetLoadKg === "number" ? result.targetLoadKg : null,
    targetRpe: result.targetRpe,
  };
}

export function parseDietPlanPatchResult(
  result: unknown,
): DietPlanPatchResult | null {
  if (!isRecord(result)) return null;
  if (
    typeof result.planId !== "string" ||
    typeof result.name !== "string" ||
    typeof result.active !== "boolean" ||
    typeof result.trainingDayKcal !== "number" ||
    typeof result.restDayKcal !== "number"
  ) {
    return null;
  }
  return {
    planId: result.planId,
    name: result.name,
    active: result.active,
    trainingDayKcal: result.trainingDayKcal,
    restDayKcal: result.restDayKcal,
  };
}

export function parseDietRecipeResult(
  result: unknown,
): DietRecipeResult | null {
  if (!isRecord(result)) return null;
  if (
    typeof result.recipeId !== "string" ||
    typeof result.name !== "string" ||
    (result.mealSlot !== "breakfast" &&
      result.mealSlot !== "snack" &&
      result.mealSlot !== "lunch" &&
      result.mealSlot !== "dinner") ||
    typeof result.totalKcal !== "number" ||
    typeof result.proteinG !== "number" ||
    typeof result.carbsG !== "number" ||
    typeof result.fatG !== "number"
  ) {
    return null;
  }
  return {
    recipeId: result.recipeId,
    name: result.name,
    mealSlot: result.mealSlot,
    totalKcal: result.totalKcal,
    proteinG: result.proteinG,
    carbsG: result.carbsG,
    fatG: result.fatG,
  };
}

export function parseDietDailyLogResult(
  result: unknown,
): DietDailyLogResult | null {
  if (!isRecord(result)) return null;
  if (result.kind === "meal") {
    if (
      typeof result.logId !== "string" ||
      typeof result.date !== "string" ||
      typeof result.mealSlot !== "string" ||
      typeof result.kcal !== "number"
    ) {
      return null;
    }
    const slot = result.mealSlot;
    if (
      slot !== "breakfast" &&
      slot !== "snack" &&
      slot !== "lunch" &&
      slot !== "dinner" &&
      slot !== "cheat"
    ) {
      return null;
    }
    return {
      kind: "meal",
      logId: result.logId,
      date: result.date,
      mealSlot: slot,
      kcal: result.kcal,
    };
  }
  if (result.kind === "checkin") {
    if (
      typeof result.checkinId !== "string" ||
      typeof result.date !== "string" ||
      typeof result.weightKg !== "number"
    ) {
      return null;
    }
    return {
      kind: "checkin",
      checkinId: result.checkinId,
      date: result.date,
      weightKg: result.weightKg,
      bfPct: typeof result.bfPct === "number" ? result.bfPct : null,
    };
  }
  return null;
}

export function parseFitnessProfileUpsertResult(
  result: unknown,
): FitnessProfileUpsertResult | null {
  if (!isRecord(result)) return null;
  if (
    typeof result.userId !== "string" ||
    (result.sex !== "m" && result.sex !== "f") ||
    typeof result.complete !== "boolean" ||
    (result.goalType !== "cut" &&
      result.goalType !== "recomp" &&
      result.goalType !== "maintain" &&
      result.goalType !== "bulk")
  ) {
    return null;
  }
  return {
    userId: result.userId,
    sex: result.sex,
    birthYear: typeof result.birthYear === "number" ? result.birthYear : null,
    heightCm: typeof result.heightCm === "number" ? result.heightCm : null,
    currentWeightKg:
      typeof result.currentWeightKg === "number" ? result.currentWeightKg : null,
    estimatedBfPct:
      typeof result.estimatedBfPct === "number" ? result.estimatedBfPct : null,
    estimatedTdeeKcal:
      typeof result.estimatedTdeeKcal === "number"
        ? result.estimatedTdeeKcal
        : null,
    goalType: result.goalType,
    complete: result.complete,
    missingRequired: Array.isArray(result.missingRequired)
      ? result.missingRequired.filter(
          (x): x is ProfileRequiredField => typeof x === "string",
        )
      : [],
  };
}
