// Motore deterministico Dieta: TypeScript puro, zero I/O e zero dipendenze esterne.

export type WorkActivity = "sedentary" | "light" | "moderate" | "heavy";
export type GoalType = "cut" | "recomp" | "maintain" | "bulk";

export interface TdeeInput {
  sex: "m" | "f";
  ageYears: number;
  heightCm: number;
  weightKg: number;
  estimatedBfPct?: number | null;
  avgDailySteps: number;
  workActivity: WorkActivity;
  weeklyWorkouts: number;
  avgWorkoutMinutes: number;
}

export interface TdeeBreakdown {
  formula: "katch_mcardle" | "mifflin_st_jeor";
  lbmKg: number | null;
  bmrKcal: number;
  workNeatKcal: number;
  stepsNeatKcal: number;
  workoutAvgDailyKcal: number;
  tefKcal: number;
  tdeeKcal: number;
}

export interface MacroTargets {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface NutritionPlanInput {
  tdeeKcal: number;
  weightKg: number;
  estimatedBfPct?: number | null;
  goalType: GoalType;
  weeklyWorkouts: number;
  deficitOrSurplusPct?: number; // override opzionale es. -0.18
  carbCyclingDeltaKcal?: number; // default 200 kcal extra nei giorni WO
  cheatConfig: {
    mealsPerWeek: number; // 0..4
    bufferKcalPerMeal: number; // es. 600 kcal extra rispetto a un pasto standard
  };
}

export interface NutritionPlanTargets {
  weeklyBudgetKcal: number;
  effectiveDailyAvgKcal: number;
  cheatWeeklyBufferKcal: number;
  trainingDaysPerWeek: number;
  restDaysPerWeek: number;
  trainingDay: MacroTargets;
  restDay: MacroTargets;
  projectedWeeklyActualKcal: number;
}

export interface FoodNutrition {
  id: string;
  name: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g?: number;
}

export interface RecipeIngredient {
  foodId: string;
  grams: number;
  scalable: boolean;
}

export interface RecipeMacros {
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export interface CalculateRecipeInput {
  ingredients: RecipeIngredient[];
  foodsById: Record<string, FoodNutrition>;
  targetKcal?: number;
  gramStep?: number;
}

export interface CalculateRecipeResult {
  ingredients: RecipeIngredient[];
  macros: RecipeMacros;
  scaled: boolean;
}

// NEAT occupazionale/posturale non legato ai passi (kcal/giorno)
const WORK_NEAT_KCAL: Record<WorkActivity, number> = {
  sedentary: 150,
  light: 300,
  moderate: 500,
  heavy: 750,
};

// Costo netto della camminata per passo e per kg di peso corporeo (G-18):
// ~0.60 kcal/(kg*km) con passo medio ~0.75 m => 0.00045 kcal / (kg * passo),
// equivalente a 0.045 kcal / (kg * 100 passi).
// Esempio 90 kg, 8000 passi: 8000 * 0.00045 * 90 = 324 kcal/giorno.
export const STEPS_NEAT_KCAL_PER_KG_STEP = 0.00045;

function roundTo(value: number, step: number): number {
  const safeStep = step > 0 ? step : 1;
  return Math.round(value / safeStep) * safeStep;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Stima il TDEE combinando:
 * - BMR: Katch-McArdle (370 + 21.6 * LBM) se estimatedBfPct è nota in [3, 60], altrimenti Mifflin-St Jeor;
 * - NEAT esplicito (G-18): WORK_NEAT_KCAL[workActivity] + avgDailySteps * 0.00045 * weightKg;
 * - Spesa allenamenti settimanali mediata su 7 giorni: (weeklyWorkouts * avgWorkoutMinutes * 5.5 * weightKg/80) / 7;
 * - Effetto termico del cibo (TEF): +10% del subtotale.
 */
export function estimateTDEE(input: TdeeInput): TdeeBreakdown {
  const weightKg = Math.max(0, input.weightKg);
  const hasValidBf =
    typeof input.estimatedBfPct === "number" &&
    input.estimatedBfPct >= 3 &&
    input.estimatedBfPct <= 60;

  let bmrKcal: number;
  let lbmKg: number | null = null;
  let formula: "katch_mcardle" | "mifflin_st_jeor";

  if (hasValidBf) {
    formula = "katch_mcardle";
    lbmKg = Number((weightKg * (1 - input.estimatedBfPct! / 100)).toFixed(2));
    bmrKcal = 370 + 21.6 * lbmKg;
  } else {
    formula = "mifflin_st_jeor";
    const sexOffset = input.sex === "m" ? 5 : -161;
    bmrKcal =
      10 * weightKg + 6.25 * input.heightCm - 5 * input.ageYears + sexOffset;
  }

  const workNeatKcal = WORK_NEAT_KCAL[input.workActivity];
  const stepsNeatKcal =
    Math.max(0, input.avgDailySteps) * STEPS_NEAT_KCAL_PER_KG_STEP * weightKg;
  const weeklyWorkoutKcal =
    Math.max(0, input.weeklyWorkouts) *
    Math.max(0, input.avgWorkoutMinutes) *
    5.5 *
    (weightKg / 80);
  const workoutAvgDailyKcal = weeklyWorkoutKcal / 7;

  const subtotal =
    bmrKcal + workNeatKcal + stepsNeatKcal + workoutAvgDailyKcal;
  const tefKcal = subtotal * 0.1;
  const tdeeKcal = Math.round(subtotal + tefKcal);

  return {
    formula,
    lbmKg,
    bmrKcal: Math.round(bmrKcal),
    workNeatKcal,
    stepsNeatKcal: Math.round(stepsNeatKcal),
    workoutAvgDailyKcal: Math.round(workoutAvgDailyKcal),
    tefKcal: Math.round(tefKcal),
    tdeeKcal,
  };
}

function buildMacrosForKcal(
  targetKcal: number,
  proteinG: number,
  fatG: number,
): MacroTargets {
  const fixedKcal = proteinG * 4 + fatG * 9;
  const rawCarbs = Math.max(60, (targetKcal - fixedKcal) / 4);
  const carbsG = roundTo(rawCarbs, 5);
  const exactKcal = Math.round(proteinG * 4 + carbsG * 4 + fatG * 9);
  return { kcal: exactKcal, proteinG, carbsG, fatG };
}

/**
 * Calcola target macro per giorni Training e Rest compensando i pasti di sgarro
 * sul budget calorico settimanale (invariante: totale piano + buffer sgarri ~= budget settimanale).
 */
export function buildNutritionTargets(
  input: NutritionPlanInput,
): NutritionPlanTargets {
  const defaultGoalPct: Record<GoalType, number> = {
    cut: -0.18,
    recomp: -0.08,
    maintain: 0,
    bulk: 0.1,
  };

  const pct = input.deficitOrSurplusPct ?? defaultGoalPct[input.goalType];
  let dailyDelta = Math.round(input.tdeeKcal * pct);
  if (input.goalType === "cut" && input.deficitOrSurplusPct === undefined) {
    dailyDelta = clamp(dailyDelta, -650, -300);
  }

  const effectiveDailyAvgKcal = Math.max(1400, input.tdeeKcal + dailyDelta);
  const weeklyBudgetKcal = effectiveDailyAvgKcal * 7;

  const cheatMeals = clamp(Math.round(input.cheatConfig.mealsPerWeek), 0, 4);
  const cheatBufferPerMeal = Math.max(0, input.cheatConfig.bufferKcalPerMeal);
  const cheatWeeklyBufferKcal = cheatMeals * cheatBufferPerMeal;

  const hasBf =
    typeof input.estimatedBfPct === "number" &&
    input.estimatedBfPct >= 3 &&
    input.estimatedBfPct <= 60;
  const lbmKg = hasBf
    ? input.weightKg * (1 - input.estimatedBfPct! / 100)
    : null;
  const rawProtein = lbmKg ? lbmKg * 2.3 : input.weightKg * 2.0;
  const proteinG = roundTo(rawProtein, 5);

  const fatFactor = input.goalType === "cut" ? 0.75 : 0.85;
  const fatG = Math.max(50, roundTo(input.weightKg * fatFactor, 5));

  const baseWeeklyPlanKcal = Math.max(
    1400 * 7,
    weeklyBudgetKcal - cheatWeeklyBufferKcal,
  );
  const baseDailyKcal = baseWeeklyPlanKcal / 7;

  const trainingDays = clamp(Math.round(input.weeklyWorkouts), 0, 7);
  const restDays = 7 - trainingDays;
  const cycleDelta = input.carbCyclingDeltaKcal ?? 200;

  let trainingKcal = baseDailyKcal;
  let restKcal = baseDailyKcal;

  if (trainingDays > 0 && restDays > 0 && cycleDelta > 0) {
    trainingKcal = baseDailyKcal + (cycleDelta * restDays) / 7;
    restKcal = baseDailyKcal - (cycleDelta * trainingDays) / 7;
  }

  const trainingDay = buildMacrosForKcal(trainingKcal, proteinG, fatG);
  const restDay = buildMacrosForKcal(restKcal, proteinG, fatG);

  const projectedWeeklyActualKcal =
    trainingDay.kcal * trainingDays +
    restDay.kcal * restDays +
    cheatWeeklyBufferKcal;

  return {
    weeklyBudgetKcal,
    effectiveDailyAvgKcal,
    cheatWeeklyBufferKcal,
    trainingDaysPerWeek: trainingDays,
    restDaysPerWeek: restDays,
    trainingDay,
    restDay,
    projectedWeeklyActualKcal,
  };
}

/** Calcola macro esatti di una ricetta a partire dagli alimenti nel DB (CREA / OpenFoodFacts / custom). */
export function calculateRecipeMacros(
  ingredients: RecipeIngredient[],
  foodsById: Record<string, FoodNutrition>,
): RecipeMacros {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;

  for (const ing of ingredients) {
    const food = foodsById[ing.foodId];
    if (!food) {
      throw new Error(`Alimento non trovato nel catalogo: ${ing.foodId}`);
    }
    const factor = Math.max(0, ing.grams) / 100;
    kcal += food.kcalPer100g * factor;
    protein += food.proteinPer100g * factor;
    carbs += food.carbsPer100g * factor;
    fat += food.fatPer100g * factor;
    fiber += (food.fiberPer100g ?? 0) * factor;
  }

  return {
    totalKcal: Math.round(kcal),
    proteinG: Number(protein.toFixed(1)),
    carbsG: Number(carbs.toFixed(1)),
    fatG: Number(fat.toFixed(1)),
    fiberG: Number(fiber.toFixed(1)),
  };
}

/**
 * Riscala gli ingredienti marcati `scalable: true` per centrare un target calorico di pasto
 * (arrotondando le grammature a multipli pratici di 5g/10g) senza alterare gli ingredienti fissi.
 */
export function scaleRecipeToKcal(
  ingredients: RecipeIngredient[],
  foodsById: Record<string, FoodNutrition>,
  targetKcal: number,
  gramStep = 5,
): { ingredients: RecipeIngredient[]; macros: RecipeMacros } {
  const step = gramStep > 0 ? gramStep : 5;
  const fixedItems = ingredients.filter((i) => !i.scalable);
  const scalableItems = ingredients.filter((i) => i.scalable);

  const fixedMacros = calculateRecipeMacros(fixedItems, foodsById);
  const scalableMacros = calculateRecipeMacros(scalableItems, foodsById);

  if (scalableItems.length === 0 || scalableMacros.totalKcal <= 0) {
    return {
      ingredients: ingredients.map((i) => ({ ...i })),
      macros: calculateRecipeMacros(ingredients, foodsById),
    };
  }

  const remainingTargetKcal = Math.max(50, targetKcal - fixedMacros.totalKcal);
  const ratio = clamp(remainingTargetKcal / scalableMacros.totalKcal, 0.35, 3.0);

  const scaled = ingredients.map((ing) => {
    if (!ing.scalable) return { ...ing };
    if (ing.grams <= 0) return { ...ing, grams: 0 };
    const newGrams = Math.max(step, roundTo(ing.grams * ratio, step));
    return { ...ing, grams: newGrams };
  });

  return {
    ingredients: scaled,
    macros: calculateRecipeMacros(scaled, foodsById),
  };
}

/** Entry point unificato: calcola i macro della ricetta ed esegue lo scaling se è fornito `targetKcal`. */
export function calculateRecipe(
  input: CalculateRecipeInput,
): CalculateRecipeResult {
  if (typeof input.targetKcal === "number" && input.targetKcal > 0) {
    const res = scaleRecipeToKcal(
      input.ingredients,
      input.foodsById,
      input.targetKcal,
      input.gramStep ?? 5,
    );
    return { ...res, scaled: true };
  }

  return {
    ingredients: input.ingredients.map((i) => ({ ...i })),
    macros: calculateRecipeMacros(input.ingredients, input.foodsById),
    scaled: false,
  };
}
