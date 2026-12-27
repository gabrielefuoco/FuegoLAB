export type FitnessSex = "m" | "f";
export type WorkActivity = "sedentary" | "light" | "moderate" | "heavy";
export type GoalType = "cut" | "recomp" | "maintain" | "bulk";

export const FITNESS_MUSCLE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "quads",
  "hamstrings",
  "glutes",
  "calves",
] as const;

export type FitnessMuscleGroup = (typeof FITNESS_MUSCLE_GROUPS)[number];

// ============================================================================
// VBT (Velocity Based Training con AirPods, ticket 253)
// ============================================================================

/** I sei profili di movimento supportati da `airpods-vbt/vbt/profiles.py`. */
export const VBT_PROFILE_KEYS = [
  "chest_press",
  "curl",
  "lateral_raise",
  "overhead_press",
  "pushdown",
  "row",
] as const;

export type VbtProfile = (typeof VBT_PROFILE_KEYS)[number];

export const VBT_CAPTURE_PHASES = [
  "connecting",
  "ready",
  "live",
  "closing",
  "analyzing",
  "result",
  "error",
  "cancelled",
] as const;

export type VbtCapturePhase = (typeof VBT_CAPTURE_PHASES)[number];

export type VbtAnalysisSource = "capture" | "reanalyze";

export type VbtRomMode = "auto" | "displacement" | "projection" | "gyro";

export interface VbtAnalysisParamsDto {
  exercise: VbtProfile | null;
  heightCm: number | null;
  loadKg: number | null;
  romMode: VbtRomMode;
  smoothHz: number;
}

export interface VbtRepDto {
  i: number;
  t0: number;
  t1: number;
  durS: number;
  eccS: number;
  conS: number;
  romCm: number | null;
  romPct: number | null;
  vPeakMs: number;
  mcvMs: number;
  romDeg: number | null;
  mcvDegS: number | null;
  romDegPct: number | null;
  meanPowerW: number | null;
  peakPowerW: number | null;
  partial?: boolean;
  truncated?: string | null;
  cut?: "start" | "end" | null;
  anomalous?: boolean;
  conSEstimated?: boolean;
  vPeakEstimated?: boolean;
  gapMs?: number | null;
  outOfEar?: boolean;
  rearm?: boolean;
  confidence?: number | null;
  anomalyReason?: string | null;
  velClosureErrMs?: number | null;
  shortStretchCm?: number | null;
  shortShorteningCm?: number | null;
}

export interface VbtQualityDto {
  mode?: "pause" | "continuous" | null;
  romSource: string | null;
  romReliable: boolean;
  romFallback: string | null;
  leverCm?: number | null;
  rotationalGesture?: boolean | null;
  gyroAxisExplained?: number | null;
  gyroRomDeg?: number | null;
  fsHz?: number | null;
  durationS?: number | null;
  movingS?: number | null;
  samples?: number | null;
  gapsGt50ms?: number | null;
  maxGapMs?: number | null;
  repsWithGap?: number | null;
  gravityCoherence?: number | null;
  axisExplained?: number | null;
  saturationGyro?: boolean | null;
  saturationAccel?: boolean | null;
  setDetected?: boolean | null;
  setReason?: string | null;
  setConfidence?: number | null;
  positionEstimator?: string | null;
  slowBranch?: boolean | null;
  edgeBranch?: boolean | null;
  sensorSlip?: boolean | null;
  timedOut?: boolean | null;
  [key: string]: unknown;
}

export interface VbtAnalysisNoteDto {
  code: string;
  message: string;
  severity?: "info" | "warning";
}

export interface VbtAnalysisDto {
  analysisId: string;
  captureId: string;
  source: VbtAnalysisSource;
  params: VbtAnalysisParamsDto;
  systemReps: number;
  rpeBase: number | null;
  rpePersonal: number | null;
  /** `null` quando `romReliable` è `false` o non ci sono rep valide. */
  romAvgCm: number | null;
  romReliable: boolean;
  romFallback: string | null;
  romSource: string | null;
  mcvAvgMs: number | null;
  vlPct: number | null;
  reps: VbtRepDto[];
  notes: VbtAnalysisNoteDto[];
  quality: VbtQualityDto;
  createdAt: string;
}

export interface VbtLiveStatusDto {
  phase: VbtCapturePhase;
  reps: number;
  hz: number;
  rows: number;
  bridgeConnected?: boolean;
  elapsedS?: number | null;
  updatedAt: string | null;
}

export interface VbtCaptureDto {
  id: string;
  workoutId: string;
  workoutExerciseId: string;
  exerciseId: string;
  exerciseName?: string | null;
  variantId: string | null;
  vbtProfile: VbtProfile;
  heightCm: number | null;
  loadKg: number | null;
  bridgeSessionId: string | null;
  phase: VbtCapturePhase;
  csvPath: string | null;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  timedOut?: boolean;
  createdAt: string;
  latestAnalysis?: VbtAnalysisDto | null;
}

export type VbtStatusReason =
  | "missing_profile"
  | "missing_height"
  | "bridge_offline"
  | "capture_active"
  | "bad_workout_exercise";

export interface VbtStatusResponseDto {
  available: boolean;
  reason?: VbtStatusReason;
  message?: string;
  bridge: {
    deviceConnected: boolean;
  };
  exercise: {
    vbtProfile: VbtProfile | null;
    exerciseId: string;
    variantId: string;
    exerciseName?: string;
  } | null;
  heightCm: number | null;
  activeCapture?: {
    id: string;
    phase: VbtCapturePhase;
  } | null;
}

export interface VbtCaptureLiveDto {
  reps: number;
  hz: number;
  rows: number;
  updatedAt: string | null;
}

export interface VbtCaptureDetailResponseDto {
  capture: VbtCaptureDto;
  live: VbtCaptureLiveDto;
  codaRemainingS?: number;
}

export interface CreateVbtCaptureRequest {
  workoutExerciseId: string;
  loadKg?: number | null;
}

export interface ReanalyzeVbtCaptureRequest {
  exercise?: VbtProfile | null;
  heightCm?: number | null;
  loadKg?: number | null;
  romMode?: VbtRomMode;
  smoothHz?: number;
}

export interface ReanalyzeVbtCaptureResponse {
  analysisId: string;
  analysis: VbtAnalysisDto;
}

export interface VbtSetSummaryDto {
  captureId: string;
  analysisId: string;
  vbtProfile: VbtProfile;
  systemReps: number;
  rpeBase: number | null;
  rpePersonal: number | null;
  romAvgCm: number | null;
  romReliable: boolean;
  romSource: string | null;
  mcvAvgMs: number | null;
  vlPct: number | null;
}

export type ProfileRequiredField =
  | "sex"
  | "birthYear"
  | "heightCm"
  | "currentWeightKg"
  | "goalType"
  | "workActivity"
  | "avgDailySteps"
  | "weeklyWorkouts"
  | "avgWorkoutMinutes";

export type ProfileRecommendedField =
  | "estimatedBfPct"
  | "targetWeightKg"
  | "targetBfPct";

export interface ProfileCompletenessDto {
  hasProfile: boolean;
  complete: boolean;
  missingRequired: ProfileRequiredField[];
  missingRecommended: ProfileRecommendedField[];
  nextFieldToAsk: ProfileRequiredField | null;
  canEstimateTdee: boolean;
  tdeeFormulaAvailable: "katch_mcardle" | "mifflin_st_jeor" | null;
  summary: string;
}

export type ProfileTdeeEstimateResult =
  | {
      ok: true;
      formula: "katch_mcardle" | "mifflin_st_jeor";
      lbmKg: number | null;
      bmrKcal: number;
      workNeatKcal: number;
      stepsNeatKcal: number;
      workoutAvgDailyKcal: number;
      tefKcal: number;
      tdeeKcal: number;
    }
  | {
      ok: false;
      reason: "missing_profile" | "insufficient_data";
      missingFields: ProfileRequiredField[];
      message: string;
    };

export interface FitnessProfileDto {
  userId: string;
  sex: FitnessSex;
  birthYear: number | null;
  heightCm: number | null;
  currentWeightKg: number | null;
  estimatedBfPct: number | null;
  targetBfPct: number | null;
  targetWeightKg: number | null;
  avgDailySteps: number;
  workActivity: WorkActivity;
  weeklyWorkouts: number;
  avgWorkoutMinutes: number;
  estimatedTdeeKcal: number | null;
  goalType: GoalType;
  updatedAt: string;
}

export interface UpsertFitnessProfileRequest {
  sex?: FitnessSex;
  birthYear?: number | null;
  heightCm?: number | null;
  currentWeightKg?: number | null;
  estimatedBfPct?: number | null;
  targetBfPct?: number | null;
  targetWeightKg?: number | null;
  avgDailySteps?: number;
  workActivity?: WorkActivity;
  weeklyWorkouts?: number;
  avgWorkoutMinutes?: number;
  goalType?: GoalType;
}

export interface BodyCheckinDto {
  id: string;
  date: string;
  weightKg: number;
  bfPct: number | null;
  waistCm: number | null;
  energyLevel: number | null;
  notes: string | null;
  createdAt: string;
}

export interface CreateCheckinRequest {
  date?: string;
  weightKg: number;
  bfPct?: number | null;
  waistCm?: number | null;
  energyLevel?: number | null;
  notes?: string | null;
}

// ============================================================================
// GYM DTOs
// ============================================================================

export type SetType = "warmup" | "working" | "backoff" | "amrap";
export type WorkoutStatus = "planned" | "active" | "completed";

export interface ExerciseVariantDto {
  id: string;
  exerciseId: string;
  name: string;
  isDefault: boolean;
  leverageFactor: number;
  repMin: number | null;
  repMax: number | null;
  repTarget: number | null;
  targetLoadKg: number | null;
  rmProfile: Record<number, number> | null;
  /** Override facoltativo del profilo VBT dell'esercizio padre (ticket 253). */
  vbtProfile: VbtProfile | null;
  updatedAt: string;
}

export interface ExerciseDto {
  id: string;
  name: string;
  primaryMuscle: string;
  secondaryMuscles: string[];
  equipment: string;
  defaultRepMin: number;
  defaultRepMax: number;
  defaultRepTarget: number;
  defaultTargetRpe: number;
  loadIncrementKg: number;
  /** Secondi di recupero tra le serie (ticket 233). */
  restSeconds: number;
  /** Profilo movimento VBT esplicito; `null` = non misurabile con AirPods (ticket 253). */
  vbtProfile: VbtProfile | null;
  archived: boolean;
  variants: ExerciseVariantDto[];
}

export interface CreateExerciseRequest {
  name: string;
  primaryMuscle: string;
  secondaryMuscles?: string[];
  equipment?: string;
  defaultRepMin?: number;
  defaultRepMax?: number;
  defaultRepTarget?: number;
  defaultTargetRpe?: number;
  loadIncrementKg?: number;
  restSeconds?: number;
  vbtProfile?: VbtProfile | null;
  defaultVariantName?: string;
}

export interface UpdateExerciseRequest {
  name?: string;
  primaryMuscle?: string;
  secondaryMuscles?: string[];
  equipment?: string;
  defaultRepMin?: number;
  defaultRepMax?: number;
  defaultRepTarget?: number;
  defaultTargetRpe?: number;
  loadIncrementKg?: number;
  restSeconds?: number;
  vbtProfile?: VbtProfile | null;
  archived?: boolean;
}

export interface CreateVariantRequest {
  name: string;
  isDefault?: boolean;
  leverageFactor?: number;
  repMin?: number | null;
  repMax?: number | null;
  repTarget?: number | null;
  targetLoadKg?: number | null;
  vbtProfile?: VbtProfile | null;
}

export interface WorkoutTemplateItem {
  exerciseId: string;
  exerciseName?: string;
  variantId?: string;
  variantName?: string;
  orderIndex?: number;
  repMin: number;
  repMax: number;
  repTarget: number;
  targetRpe: number;
  targetSets?: number;
}

export interface WorkoutTemplateDto {
  id: string;
  name: string;
  items: WorkoutTemplateItem[];
  notes: string | null;
  updatedAt: string;
}

export interface WorkoutSetDto {
  id: string;
  workoutExerciseId: string;
  setNumber: number;
  setType: SetType;
  weightKg: number;
  reps: number;
  rpe: number | null;
  e1rmKg: number | null;
  /** Riepilogo della cattura VBT collegata, se la serie è stata misurata (ticket 253). */
  vbt?: VbtSetSummaryDto | null;
  createdAt: string;
}

export interface WorkoutExerciseDto {
  id: string;
  workoutId: string;
  exerciseId: string;
  exerciseName: string;
  primaryMuscle: string;
  secondaryMuscles: string[];
  loadIncrementKg: number;
  variantId: string;
  variantName: string;
  leverageFactor: number;
  /** Profilo VBT effettivo (`variant.vbtProfile ?? exercise.vbtProfile`, ticket 253). */
  vbtProfile?: VbtProfile | null;
  orderIndex: number;
  repMin: number;
  repMax: number;
  repTarget: number;
  targetRpe: number;
  /** Recupero di questo esercizio nella sessione (ticket 233). */
  restSeconds: number;
  preExerciseFatigue: number;
  sets: WorkoutSetDto[];
}

export interface WorkoutDto {
  id: string;
  templateId: string | null;
  title: string;
  status: WorkoutStatus;
  scheduledFor: string | null;
  startedAt: string | null;
  endedAt: string | null;
  sessionRpe: number | null;
  notes: string | null;
  /** Chiusa in automatico dopo 4 ore senza conferma (ticket 235). */
  autoClosed: boolean;
  /** L'RPE di sessione l'ha stimato l'agente (ticket 235). */
  sessionRpeEstimated: boolean;
  exercises: WorkoutExerciseDto[];
}

export interface WorkoutSummaryDto {
  id: string;
  templateId: string | null;
  title: string;
  status: WorkoutStatus;
  scheduledFor: string | null;
  startedAt: string | null;
  endedAt: string | null;
  sessionRpe: number | null;
  notes: string | null;
  autoClosed: boolean;
  sessionRpeEstimated: boolean;
  exerciseCount: number;
  totalWorkingSets: number;
  muscles: string[];
}

export interface CreateWorkoutRequest {
  templateId?: string;
  cloneFromWorkoutId?: string;
  title?: string;
  status?: "planned" | "active";
  scheduledFor?: string | null;
  notes?: string | null;
}

export interface CompleteWorkoutRequest {
  sessionRpe?: number | null;
  notes?: string | null;
}

export interface AddWorkoutExerciseRequest {
  exerciseId: string;
  variantId?: string;
  orderIndex?: number;
  repMin?: number;
  repMax?: number;
  repTarget?: number;
  targetRpe?: number;
}

export interface LoadSuggestionDto {
  suggestedWeightKg: number;
  lastWeightKg: number | null;
  deltaKg: number;
  reasons: string[];
}

export interface NextSetSuggestionDto {
  suggestedWeightKg: number;
  deltaKg: number;
  reason: string;
}

export interface LogSetRequest {
  workoutExerciseId?: string;
  exerciseId?: string;
  variantId?: string;
  setType?: SetType;
  weightKg: number;
  reps: number;
  rpe?: number | null;
  vbtCaptureId?: string;
}

export interface LogSetResponse {
  set: WorkoutSetDto;
  workoutExerciseId: string;
  nextSetSuggestion: NextSetSuggestionDto | null;
}

export interface ExerciseMetricsDto {
  exerciseId: string;
  exerciseName: string;
  primaryMuscle: string;
  variantId: string;
  variantName: string;
  latestE1rmKg: number | null;
  progressionPctPer30Days: number;
  stalled: boolean;
  stallSeverity: "none" | "moderate" | "high";
  stallReason: string | null;
  rmTable: Record<number, number> | null;
}

export interface MuscleAcwrDto {
  muscle: string;
  acuteLoad7d: number;
  chronicWeeklyLoad28d: number;
  acwr: number;
  status: "insufficient_data" | "undertrained" | "optimal" | "high_fatigue";
}

export interface GymMetricsSummaryDto {
  windowDays: number;
  exercises: ExerciseMetricsDto[];
  muscleGroups: MuscleAcwrDto[];
}

export interface TodayScheduleDto {
  date: string;
  isTrainingDay: boolean;
  workouts: WorkoutSummaryDto[];
  muscleGroups: string[];
}

// ============================================================================
// DIET DTOs
// ============================================================================

export type FoodSource = "crea" | "openfoodfacts" | "usda" | "custom";
export type MealSlot = "breakfast" | "snack" | "lunch" | "dinner";
export type LogMealSlot = MealSlot | "cheat";
export type AdherenceStatus = "on_plan" | "modified" | "cheat";

export interface FoodDto {
  id: string;
  source: FoodSource;
  externalCode: string | null;
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
  seasonMonths: number[] | null;
  inSeasonNow: boolean;
  defaultPortionG: number;
  prepState: "raw" | "cooked" | null;
  densityGPerMl: number | null;
  displayUnit: "g" | "ml";
}

export interface CreateCustomFoodRequest {
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g?: number;
  defaultPortionG?: number;
  prepState?: "raw" | "cooked" | null;
  densityGPerMl?: number | null;
  displayUnit?: "g" | "ml";
}

export interface FoodPreferenceDto {
  id: string;
  foodId: string | null;
  keyword: string | null;
  preference: "exclude" | "priority";
}

export interface CreateFoodPreferenceRequest {
  foodId?: string | null;
  keyword?: string | null;
  preference: "exclude" | "priority";
}

export interface RecipeIngredientDto {
  foodId: string;
  name: string;
  grams: number;
  scalable: boolean;
}

export interface RecipeMacrosDto {
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG?: number;
}

export interface RecipeDto {
  id: string;
  name: string;
  mealSlot: MealSlot;
  ingredients: RecipeIngredientDto[];
  instructions: string | null;
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  prepMinutes: number;
  tags: string[];
  updatedAt: string;
}

export interface CalculateRecipeRequest {
  ingredients: Array<{
    foodId: string;
    grams: number;
    scalable: boolean;
  }>;
  targetKcal?: number;
  gramStep?: number;
}

export interface CalculateRecipeResponse {
  ingredients: RecipeIngredientDto[];
  macros: Required<RecipeMacrosDto>;
  scaled: boolean;
}

export interface MacroTargetsDto {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface CheatConfigDto {
  mealsPerWeek: number;
  days?: string[];
  bufferKcalPerMeal: number;
}

export interface WeeklyTemplateSlot {
  slot: MealSlot;
  recipeId?: string | null;
  label: string;
  targetKcal?: number;
}

export interface NutritionPlanDto {
  id: string;
  name: string;
  active: boolean;
  trainingDayTargets: MacroTargetsDto;
  restDayTargets: MacroTargetsDto;
  cheatConfig: CheatConfigDto;
  weeklyTemplate: Record<string, WeeklyTemplateSlot[]>;
  createdAt: string;
  updatedAt: string;
}

export interface NutritionLogDto {
  id: string;
  date: string;
  mealSlot: LogMealSlot;
  recipeId: string | null;
  description: string;
  adherence: AdherenceStatus;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  createdAt: string;
}

export interface CreateNutritionLogRequest {
  date?: string;
  mealSlot: LogMealSlot;
  recipeId?: string | null;
  description: string;
  adherence?: AdherenceStatus;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface NutritionStateDto {
  date: string;
  activePlan: NutritionPlanDto | null;
  isTrainingDay: boolean;
  todayTargets: MacroTargetsDto | null;
  todayConsumed: MacroTargetsDto;
  todayRemaining: MacroTargetsDto | null;
  todayLogs: NutritionLogDto[];
  recentCheckins: BodyCheckinDto[];
  weightTrend14dKg: number | null;
  latestWeightKg: number | null;
  latestBfPct: number | null;
  deficitWeeksEstimate: number | null;
  recentCheats7d: number;
}

// ============================================================================
// HITL PAYLOADS & RESULTS (6 actionTypes)
// ============================================================================

export type FitnessActionType =
  | "gym.template"
  | "gym.exercise_tuning"
  | "diet.plan_patch"
  | "diet.recipe"
  | "diet.daily_log"
  | "fitness.profile_upsert";

export interface FitnessProfileUpsertPayload {
  mode: "create" | "update";
  sex?: FitnessSex;
  birthYear?: number | null;
  heightCm?: number | null;
  currentWeightKg?: number | null;
  estimatedBfPct?: number | null;
  bfUnknown?: boolean;
  targetBfPct?: number | null;
  targetWeightKg?: number | null;
  avgDailySteps?: number;
  workActivity?: WorkActivity;
  weeklyWorkouts?: number;
  avgWorkoutMinutes?: number;
  goalType?: GoalType;
  computedTdeeKcal?: number | null;
  tdeeFormula?: "katch_mcardle" | "mifflin_st_jeor" | null;
}

export interface FitnessProfileUpsertResult {
  userId: string;
  sex: FitnessSex;
  birthYear: number | null;
  heightCm: number | null;
  currentWeightKg: number | null;
  estimatedBfPct: number | null;
  estimatedTdeeKcal: number | null;
  goalType: GoalType;
  complete: boolean;
  missingRequired: ProfileRequiredField[];
}

export interface GymTemplatePayload {
  mode: "create" | "update";
  templateId?: string;
  name: string;
  notes?: string | null;
  items: WorkoutTemplateItem[];
  scheduleWorkout?: {
    scheduledFor: string;
    title?: string;
  } | null;
}

export interface GymTemplateResult {
  templateId: string;
  name: string;
  itemCount: number;
  scheduledWorkoutId: string | null;
  scheduledFor: string | null;
}

export interface GymExerciseTuningPayload {
  exerciseId: string;
  exerciseName?: string;
  variantId: string;
  variantName?: string;
  repMin?: number;
  repMax?: number;
  repTarget?: number;
  targetRpe?: number;
  targetLoadKg?: number | null;
  reason: string;
}

export interface GymExerciseTuningResult {
  exerciseId: string;
  variantId: string;
  variantName: string;
  repMin: number | null;
  repMax: number | null;
  repTarget: number | null;
  targetLoadKg: number | null;
  targetRpe: number;
}

export interface DietPlanPatchPayload {
  mode: "create" | "update";
  planId?: string;
  name: string;
  goalType?: GoalType;
  trainingDayTargets: MacroTargetsDto;
  restDayTargets: MacroTargetsDto;
  cheatConfig: CheatConfigDto;
  weeklyTemplate?: Record<string, WeeklyTemplateSlot[]>;
}

export interface DietPlanPatchResult {
  planId: string;
  name: string;
  active: boolean;
  trainingDayKcal: number;
  restDayKcal: number;
}

export interface DietRecipePayload {
  mode: "create" | "update";
  recipeId?: string;
  name: string;
  mealSlot: MealSlot;
  ingredients: RecipeIngredientDto[];
  instructions?: string | null;
  prepMinutes?: number;
  tags?: string[];
  computedMacros?: RecipeMacrosDto;
}

export interface DietRecipeResult {
  recipeId: string;
  name: string;
  mealSlot: MealSlot;
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export type DietDailyLogPayload =
  | {
      kind: "meal";
      date: string;
      mealSlot: LogMealSlot;
      recipeId?: string | null;
      description: string;
      adherence: AdherenceStatus;
      kcal: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
    }
  | {
      kind: "checkin";
      date: string;
      weightKg: number;
      bfPct?: number | null;
      waistCm?: number | null;
      energyLevel?: number | null;
      notes?: string | null;
    };

export type DietDailyLogResult =
  | {
      kind: "meal";
      logId: string;
      date: string;
      mealSlot: LogMealSlot;
      kcal: number;
    }
  | {
      kind: "checkin";
      checkinId: string;
      date: string;
      weightKg: number;
      bfPct: number | null;
    };
