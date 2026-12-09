import type {
  BodyCheckinDto,
  CalculateRecipeRequest,
  CalculateRecipeResponse,
  CheatConfigDto,
  CreateCheckinRequest,
  CreateCustomFoodRequest,
  CreateFoodPreferenceRequest,
  CreateNutritionLogRequest,
  DietPlanPatchPayload,
  DietRecipePayload,
  FitnessProfileDto,
  FoodDto,
  FoodPreferenceDto,
  MacroTargetsDto,
  MealSlot,
  NutritionLogDto,
  NutritionPlanDto,
  NutritionStateDto,
  RecipeDto,
  RecipeIngredientDto,
  UpsertFitnessProfileRequest,
  WeeklyTemplateSlot,
} from "@personal-os/shared/fitness";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db as defaultDb } from "../../core/db/client";
import { AppError } from "../../core/http/errors";
import {
  calculateRecipe,
  calculateRecipeMacros,
  estimateTDEE,
  type FoodNutrition,
} from "./dietEngine";
import {
  createFoodSourcesService,
  type FetchLike,
  type FoodRow,
} from "./foodSources";
import {
  bodyCheckins,
  fitnessProfiles,
  foodPreferences,
  foods,
  nutritionLogs,
  nutritionPlans,
  recipes,
  workouts,
} from "./schema";
import type { FitnessDatabase } from "./gymService";

export interface DietServiceDeps {
  db?: FitnessDatabase;
  now?: () => Date;
  fetchImpl?: FetchLike;
}

type ProfileRow = typeof fitnessProfiles.$inferSelect;
type CheckinRow = typeof bodyCheckins.$inferSelect;
type RecipeRow = typeof recipes.$inferSelect;
type PlanRow = typeof nutritionPlans.$inferSelect;
type LogRow = typeof nutritionLogs.$inferSelect;
type PreferenceRow = typeof foodPreferences.$inferSelect;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toProfileDto(row: ProfileRow): FitnessProfileDto {
  return {
    userId: row.userId,
    sex: row.sex,
    birthYear: row.birthYear ?? null,
    heightCm: row.heightCm ?? null,
    currentWeightKg: row.currentWeightKg ?? null,
    estimatedBfPct: row.estimatedBfPct ?? null,
    targetBfPct: row.targetBfPct ?? null,
    targetWeightKg: row.targetWeightKg ?? null,
    avgDailySteps: row.avgDailySteps ?? 8000,
    workActivity: row.workActivity ?? "sedentary",
    weeklyWorkouts: row.weeklyWorkouts ?? 4,
    avgWorkoutMinutes: row.avgWorkoutMinutes ?? 75,
    estimatedTdeeKcal: row.estimatedTdeeKcal ?? null,
    goalType: row.goalType ?? "cut",
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toCheckinDto(row: CheckinRow): BodyCheckinDto {
  return {
    id: row.id,
    date: row.date,
    weightKg: row.weightKg,
    bfPct: row.bfPct ?? null,
    waistCm: row.waistCm ?? null,
    energyLevel: row.energyLevel ?? null,
    notes: row.notes ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toFoodDto(row: FoodRow, currentMonth: number): FoodDto {
  const seasonMonths = parseJson<number[] | null>(row.seasonMonthsJson, null);
  const inSeasonNow =
    !seasonMonths || seasonMonths.length === 0
      ? true
      : seasonMonths.includes(currentMonth);

  return {
    id: row.id,
    source: row.source,
    externalCode: row.externalCode ?? null,
    name: row.name,
    category: row.category,
    kcalPer100g: row.kcalPer100g,
    proteinPer100g: row.proteinPer100g,
    carbsPer100g: row.carbsPer100g,
    fatPer100g: row.fatPer100g,
    fiberPer100g: row.fiberPer100g ?? 0,
    seasonMonths,
    inSeasonNow,
    defaultPortionG: row.defaultPortionG ?? 100,
    prepState: row.prepState ?? null,
    densityGPerMl: row.densityGPerMl ?? null,
    displayUnit: row.displayUnit,
  };
}

function toRecipeDto(row: RecipeRow): RecipeDto {
  return {
    id: row.id,
    name: row.name,
    mealSlot: row.mealSlot,
    ingredients: parseJson<RecipeIngredientDto[]>(row.ingredientsJson, []),
    instructions: row.instructions ?? null,
    totalKcal: row.totalKcal,
    proteinG: row.proteinG,
    carbsG: row.carbsG,
    fatG: row.fatG,
    prepMinutes: row.prepMinutes ?? 15,
    tags: parseJson<string[]>(row.tagsJson, []),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPlanDto(row: PlanRow): NutritionPlanDto {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    trainingDayTargets: parseJson<MacroTargetsDto>(row.trainingDayTargetsJson, {
      kcal: 2000,
      proteinG: 150,
      carbsG: 200,
      fatG: 65,
    }),
    restDayTargets: parseJson<MacroTargetsDto>(row.restDayTargetsJson, {
      kcal: 1800,
      proteinG: 150,
      carbsG: 150,
      fatG: 65,
    }),
    cheatConfig: parseJson<CheatConfigDto>(row.cheatConfigJson, {
      mealsPerWeek: 0,
      bufferKcalPerMeal: 0,
    }),
    weeklyTemplate: parseJson<Record<string, WeeklyTemplateSlot[]>>(
      row.weeklyTemplateJson,
      {},
    ),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toLogDto(row: LogRow): NutritionLogDto {
  return {
    id: row.id,
    date: row.date,
    mealSlot: row.mealSlot,
    recipeId: row.recipeId ?? null,
    description: row.description,
    adherence: row.adherence,
    kcal: row.kcal,
    proteinG: row.proteinG,
    carbsG: row.carbsG,
    fatG: row.fatG,
    createdAt: row.createdAt.toISOString(),
  };
}

function toPreferenceDto(row: PreferenceRow): FoodPreferenceDto {
  return {
    id: row.id,
    foodId: row.foodId ?? null,
    keyword: row.keyword ?? null,
    preference: row.preference,
  };
}

export function createDietService(deps: DietServiceDeps = {}) {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const foodSources = createFoodSourcesService({
    db,
    now,
    fetchImpl: deps.fetchImpl,
  });

  // --- Ownership verification helpers (G-37 & G-38) ---

  function requireAccessibleFood(userId: string, foodId: string): FoodRow {
    const row = db
      .select()
      .from(foods)
      .where(
        and(
          eq(foods.id, foodId),
          or(isNull(foods.userId), eq(foods.userId, userId)),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Alimento non trovato", 404);
    }
    return row;
  }

  function loadAccessibleFoodsById(
    userId: string,
    foodIds: string[],
  ): Record<string, FoodRow> {
    const uniqueIds = Array.from(new Set(foodIds));
    if (uniqueIds.length === 0) return {};

    const rows = db
      .select()
      .from(foods)
      .where(
        and(
          inArray(foods.id, uniqueIds),
          or(isNull(foods.userId), eq(foods.userId, userId)),
        ),
      )
      .all();

    const map: Record<string, FoodRow> = {};
    for (const r of rows) {
      map[r.id] = r;
    }

    for (const id of uniqueIds) {
      if (!map[id]) {
        throw new AppError("NOT_FOUND", `Alimento non trovato: ${id}`, 404);
      }
    }
    return map;
  }

  function requireOwnedRecipe(userId: string, recipeId: string): RecipeRow {
    const row = db
      .select()
      .from(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId)))
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Ricetta non trovata", 404);
    }
    return row;
  }

  function requireOwnedPlan(userId: string, planId: string): PlanRow {
    const row = db
      .select()
      .from(nutritionPlans)
      .where(
        and(
          eq(nutritionPlans.id, planId),
          eq(nutritionPlans.userId, userId),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Piano nutrizionale non trovato", 404);
    }
    return row;
  }

  // --- Profile ---

  function getProfile(userId: string): FitnessProfileDto | null {
    const row = db
      .select()
      .from(fitnessProfiles)
      .where(eq(fitnessProfiles.userId, userId))
      .get();
    return row ? toProfileDto(row) : null;
  }

  function upsertProfile(
    userId: string,
    input: UpsertFitnessProfileRequest,
  ): FitnessProfileDto {
    const existing = db
      .select()
      .from(fitnessProfiles)
      .where(eq(fitnessProfiles.userId, userId))
      .get();

    const timestamp = now();
    const merged = {
      sex: input.sex ?? existing?.sex ?? "m",
      birthYear:
        input.birthYear !== undefined
          ? input.birthYear
          : (existing?.birthYear ?? null),
      heightCm:
        input.heightCm !== undefined
          ? input.heightCm
          : (existing?.heightCm ?? null),
      currentWeightKg:
        input.currentWeightKg !== undefined
          ? input.currentWeightKg
          : (existing?.currentWeightKg ?? null),
      estimatedBfPct:
        input.estimatedBfPct !== undefined
          ? input.estimatedBfPct
          : (existing?.estimatedBfPct ?? null),
      targetBfPct:
        input.targetBfPct !== undefined
          ? input.targetBfPct
          : (existing?.targetBfPct ?? null),
      targetWeightKg:
        input.targetWeightKg !== undefined
          ? input.targetWeightKg
          : (existing?.targetWeightKg ?? null),
      avgDailySteps: input.avgDailySteps ?? existing?.avgDailySteps ?? 8000,
      workActivity: input.workActivity ?? existing?.workActivity ?? "sedentary",
      weeklyWorkouts: input.weeklyWorkouts ?? existing?.weeklyWorkouts ?? 4,
      avgWorkoutMinutes:
        input.avgWorkoutMinutes ?? existing?.avgWorkoutMinutes ?? 75,
      goalType: input.goalType ?? existing?.goalType ?? "cut",
    };

    let estimatedTdeeKcal: number | null = existing?.estimatedTdeeKcal ?? null;
    if (
      merged.currentWeightKg &&
      merged.currentWeightKg > 0 &&
      merged.heightCm &&
      merged.heightCm > 0
    ) {
      const currentYear = timestamp.getUTCFullYear();
      const ageYears = merged.birthYear
        ? Math.max(14, Math.min(95, currentYear - merged.birthYear))
        : 30;
      const tdee = estimateTDEE({
        sex: merged.sex,
        ageYears,
        heightCm: merged.heightCm,
        weightKg: merged.currentWeightKg,
        estimatedBfPct: merged.estimatedBfPct,
        avgDailySteps: merged.avgDailySteps,
        workActivity: merged.workActivity,
        weeklyWorkouts: merged.weeklyWorkouts,
        avgWorkoutMinutes: merged.avgWorkoutMinutes,
      });
      estimatedTdeeKcal = tdee.tdeeKcal;
    }

    if (existing) {
      db.update(fitnessProfiles)
        .set({
          ...merged,
          estimatedTdeeKcal,
          updatedAt: timestamp,
        })
        .where(eq(fitnessProfiles.userId, userId))
        .run();
    } else {
      db.insert(fitnessProfiles)
        .values({
          userId,
          ...merged,
          estimatedTdeeKcal,
          updatedAt: timestamp,
        })
        .run();
    }

    return getProfile(userId)!;
  }

  // --- Foods & Preferences ---

  function listFoodPreferences(userId: string): FoodPreferenceDto[] {
    return db
      .select()
      .from(foodPreferences)
      .where(eq(foodPreferences.userId, userId))
      .all()
      .map(toPreferenceDto);
  }

  function setFoodPreference(
    userId: string,
    input: CreateFoodPreferenceRequest,
  ): FoodPreferenceDto {
    if (input.foodId) {
      requireAccessibleFood(userId, input.foodId);
    }
    if (!input.foodId && !input.keyword?.trim()) {
      throw new AppError(
        "VALIDATION",
        "Specificare foodId oppure keyword",
        400,
      );
    }

    const [inserted] = db
      .insert(foodPreferences)
      .values({
        id: crypto.randomUUID(),
        userId,
        foodId: input.foodId ?? null,
        keyword: input.keyword?.trim() || null,
        preference: input.preference,
      })
      .returning()
      .all();

    return toPreferenceDto(inserted);
  }

  function deleteFoodPreference(userId: string, prefId: string): boolean {
    const deleted = db
      .delete(foodPreferences)
      .where(
        and(eq(foodPreferences.id, prefId), eq(foodPreferences.userId, userId)),
      )
      .returning({ id: foodPreferences.id })
      .all();
    if (deleted.length === 0) {
      throw new AppError("NOT_FOUND", "Preferenza non trovata", 404);
    }
    return true;
  }

  function searchFoods(
    userId: string,
    params: {
      query: string;
      category?: string;
      prepState?: "raw" | "cooked";
      limit?: number;
      respectExclusions?: boolean;
    },
  ): FoodDto[] {
    let excludeFoodIds: string[] = [];
    let excludeKeywords: string[] = [];

    if (params.respectExclusions !== false) {
      const prefs = db
        .select()
        .from(foodPreferences)
        .where(
          and(
            eq(foodPreferences.userId, userId),
            eq(foodPreferences.preference, "exclude"),
          ),
        )
        .all();
      excludeFoodIds = prefs
        .map((p) => p.foodId)
        .filter((id): id is string => Boolean(id));
      excludeKeywords = prefs
        .map((p) => p.keyword)
        .filter((kw): kw is string => Boolean(kw));
    }

    const rows = foodSources.searchFoods({
      query: params.query,
      userId,
      category: params.category,
      prepState: params.prepState,
      limit: params.limit ?? 20,
      excludeFoodIds,
      excludeKeywords,
    });

    const month = now().getUTCMonth() + 1;
    return rows.map((r) => toFoodDto(r, month));
  }

  async function lookupBarcode(
    _userId: string,
    barcode: string,
  ): Promise<FoodDto | null> {
    const row = await foodSources.getByBarcode(barcode);
    if (!row) return null;
    const month = now().getUTCMonth() + 1;
    return toFoodDto(row, month);
  }

  function getFood(userId: string, foodId: string): FoodDto {
    const row = requireAccessibleFood(userId, foodId);
    const month = now().getUTCMonth() + 1;
    return toFoodDto(row, month);
  }

  function createCustomFood(
    userId: string,
    input: CreateCustomFoodRequest,
  ): FoodDto {
    const foodId = crypto.randomUUID();
    const [inserted] = db
      .insert(foods)
      .values({
        id: foodId,
        userId,
        source: "custom",
        externalCode: null,
        name: input.name.trim(),
        category: input.category.trim(),
        kcalPer100g: input.kcalPer100g,
        proteinPer100g: input.proteinPer100g,
        carbsPer100g: input.carbsPer100g,
        fatPer100g: input.fatPer100g,
        fiberPer100g: input.fiberPer100g ?? 0,
        seasonMonthsJson: null,
        defaultPortionG: input.defaultPortionG ?? 100,
        prepState: input.prepState ?? null,
        densityGPerMl: input.densityGPerMl ?? null,
        displayUnit: input.displayUnit ?? "g",
        fetchedAt: null,
      })
      .returning()
      .all();

    const month = now().getUTCMonth() + 1;
    return toFoodDto(inserted, month);
  }

  // --- Recipes ---

  function listRecipes(
    userId: string,
    opts: { mealSlot?: MealSlot; search?: string } = {},
  ): RecipeDto[] {
    const conditions = [eq(recipes.userId, userId)];
    if (opts.mealSlot) {
      conditions.push(eq(recipes.mealSlot, opts.mealSlot));
    }

    let rows = db
      .select()
      .from(recipes)
      .where(and(...conditions))
      .orderBy(desc(recipes.updatedAt))
      .all();

    if (opts.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(q));
    }

    return rows.map(toRecipeDto);
  }

  function getRecipe(userId: string, recipeId: string): RecipeDto {
    return toRecipeDto(requireOwnedRecipe(userId, recipeId));
  }

  function calculateRecipeForUser(
    userId: string,
    input: CalculateRecipeRequest,
  ): CalculateRecipeResponse {
    const foodRowsById = loadAccessibleFoodsById(
      userId,
      input.ingredients.map((i) => i.foodId),
    );

    const foodsById: Record<string, FoodNutrition> = {};
    for (const [id, row] of Object.entries(foodRowsById)) {
      foodsById[id] = {
        id: row.id,
        name: row.name,
        kcalPer100g: row.kcalPer100g,
        proteinPer100g: row.proteinPer100g,
        carbsPer100g: row.carbsPer100g,
        fatPer100g: row.fatPer100g,
        fiberPer100g: row.fiberPer100g ?? 0,
      };
    }

    const res = calculateRecipe({
      ingredients: input.ingredients,
      foodsById,
      targetKcal: input.targetKcal,
      gramStep: input.gramStep,
    });

    return {
      ingredients: res.ingredients.map((ing) => ({
        foodId: ing.foodId,
        name: foodRowsById[ing.foodId]!.name,
        grams: ing.grams,
        scalable: ing.scalable,
      })),
      macros: res.macros,
      scaled: res.scaled,
    };
  }

  /**
   * Sincrono (sicuro dentro db.transaction HITL): verifica proprietà/accesso di tutti gli alimenti
   * e calcola i macro con `dietEngine.calculateRecipeMacros` prima di salvare.
   */
  function upsertRecipeSync(
    userId: string,
    input: DietRecipePayload,
  ): RecipeDto {
    const foodRowsById = loadAccessibleFoodsById(
      userId,
      input.ingredients.map((i) => i.foodId),
    );

    const foodsById: Record<string, FoodNutrition> = {};
    for (const [id, row] of Object.entries(foodRowsById)) {
      foodsById[id] = {
        id: row.id,
        name: row.name,
        kcalPer100g: row.kcalPer100g,
        proteinPer100g: row.proteinPer100g,
        carbsPer100g: row.carbsPer100g,
        fatPer100g: row.fatPer100g,
        fiberPer100g: row.fiberPer100g ?? 0,
      };
    }

    const normalizedIngredients: RecipeIngredientDto[] = input.ingredients.map(
      (ing) => ({
        foodId: ing.foodId,
        name: foodRowsById[ing.foodId]!.name,
        grams: ing.grams,
        scalable: ing.scalable,
      }),
    );

    const computedMacros = calculateRecipeMacros(
      normalizedIngredients,
      foodsById,
    );
    const timestamp = now();

    if (input.mode === "update") {
      if (!input.recipeId) {
        throw new AppError("NOT_FOUND", "Ricetta non trovata", 404);
      }
      requireOwnedRecipe(userId, input.recipeId);
      const [updated] = db
        .update(recipes)
        .set({
          name: input.name.trim(),
          mealSlot: input.mealSlot,
          ingredientsJson: JSON.stringify(normalizedIngredients),
          instructions: input.instructions ?? null,
          totalKcal: computedMacros.totalKcal,
          proteinG: computedMacros.proteinG,
          carbsG: computedMacros.carbsG,
          fatG: computedMacros.fatG,
          prepMinutes: input.prepMinutes ?? 15,
          tagsJson: JSON.stringify(input.tags ?? []),
          updatedAt: timestamp,
        })
        .where(
          and(eq(recipes.id, input.recipeId), eq(recipes.userId, userId)),
        )
        .returning()
        .all();

      return toRecipeDto(updated);
    }

    const [inserted] = db
      .insert(recipes)
      .values({
        id: crypto.randomUUID(),
        userId,
        name: input.name.trim(),
        mealSlot: input.mealSlot,
        ingredientsJson: JSON.stringify(normalizedIngredients),
        instructions: input.instructions ?? null,
        totalKcal: computedMacros.totalKcal,
        proteinG: computedMacros.proteinG,
        carbsG: computedMacros.carbsG,
        fatG: computedMacros.fatG,
        prepMinutes: input.prepMinutes ?? 15,
        tagsJson: JSON.stringify(input.tags ?? []),
        updatedAt: timestamp,
      })
      .returning()
      .all();

    return toRecipeDto(inserted);
  }

  function deleteRecipe(userId: string, recipeId: string): boolean {
    requireOwnedRecipe(userId, recipeId);
    const deleted = db
      .delete(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId)))
      .returning({ id: recipes.id })
      .all();
    return deleted.length > 0;
  }

  // --- Plans ---

  function getActivePlan(userId: string): NutritionPlanDto | null {
    const row = db
      .select()
      .from(nutritionPlans)
      .where(
        and(
          eq(nutritionPlans.userId, userId),
          eq(nutritionPlans.active, true),
        ),
      )
      .orderBy(desc(nutritionPlans.updatedAt))
      .get();
    return row ? toPlanDto(row) : null;
  }

  function listPlans(userId: string): NutritionPlanDto[] {
    return db
      .select()
      .from(nutritionPlans)
      .where(eq(nutritionPlans.userId, userId))
      .orderBy(desc(nutritionPlans.active), desc(nutritionPlans.updatedAt))
      .all()
      .map(toPlanDto);
  }

  /** Sincrono (sicuro dentro db.transaction HITL). */
  function upsertPlanSync(
    userId: string,
    input: DietPlanPatchPayload,
  ): NutritionPlanDto {
    const timestamp = now();

    if (input.mode === "update") {
      const targetId = input.planId ?? getActivePlan(userId)?.id;
      if (!targetId) {
        throw new AppError(
          "NOT_FOUND",
          "Piano nutrizionale non trovato",
          404,
        );
      }
      const existing = requireOwnedPlan(userId, targetId);
      const [updated] = db
        .update(nutritionPlans)
        .set({
          name: input.name.trim(),
          trainingDayTargetsJson: JSON.stringify(input.trainingDayTargets),
          restDayTargetsJson: JSON.stringify(input.restDayTargets),
          cheatConfigJson: JSON.stringify(input.cheatConfig),
          weeklyTemplateJson:
            input.weeklyTemplate !== undefined
              ? JSON.stringify(input.weeklyTemplate)
              : existing.weeklyTemplateJson,
          updatedAt: timestamp,
        })
        .where(
          and(
            eq(nutritionPlans.id, targetId),
            eq(nutritionPlans.userId, userId),
          ),
        )
        .returning()
        .all();

      return toPlanDto(updated);
    }

    db.update(nutritionPlans)
      .set({ active: false, updatedAt: timestamp })
      .where(eq(nutritionPlans.userId, userId))
      .run();

    const [inserted] = db
      .insert(nutritionPlans)
      .values({
        id: crypto.randomUUID(),
        userId,
        name: input.name.trim(),
        active: true,
        trainingDayTargetsJson: JSON.stringify(input.trainingDayTargets),
        restDayTargetsJson: JSON.stringify(input.restDayTargets),
        cheatConfigJson: JSON.stringify(input.cheatConfig),
        weeklyTemplateJson: JSON.stringify(input.weeklyTemplate ?? {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning()
      .all();

    return toPlanDto(inserted);
  }

  // --- Logs & Check-ins ---

  function listLogs(
    userId: string,
    opts: { date?: string; fromDate?: string; toDate?: string } = {},
  ): NutritionLogDto[] {
    const rows = db
      .select()
      .from(nutritionLogs)
      .where(
        opts.date
          ? and(
              eq(nutritionLogs.userId, userId),
              eq(nutritionLogs.date, opts.date),
            )
          : eq(nutritionLogs.userId, userId),
      )
      .orderBy(desc(nutritionLogs.date), asc(nutritionLogs.createdAt))
      .all();

    return rows
      .filter((r) => {
        if (opts.fromDate && r.date < opts.fromDate) return false;
        if (opts.toDate && r.date > opts.toDate) return false;
        return true;
      })
      .map(toLogDto);
  }

  /** Sincrono (sicuro dentro db.transaction HITL): verifica ownership su recipeId (G-37). */
  function logMealSync(
    userId: string,
    input: CreateNutritionLogRequest,
  ): NutritionLogDto {
    if (input.recipeId) {
      requireOwnedRecipe(userId, input.recipeId);
    }

    const [inserted] = db
      .insert(nutritionLogs)
      .values({
        id: crypto.randomUUID(),
        userId,
        date: input.date?.trim() || toIsoDate(now()),
        mealSlot: input.mealSlot,
        recipeId: input.recipeId ?? null,
        description: input.description.trim(),
        adherence: input.adherence ?? "on_plan",
        kcal: Math.round(input.kcal),
        proteinG: Number(input.proteinG.toFixed(1)),
        carbsG: Number(input.carbsG.toFixed(1)),
        fatG: Number(input.fatG.toFixed(1)),
        createdAt: now(),
      })
      .returning()
      .all();

    return toLogDto(inserted);
  }

  function deleteLog(userId: string, logId: string): boolean {
    const deleted = db
      .delete(nutritionLogs)
      .where(
        and(eq(nutritionLogs.id, logId), eq(nutritionLogs.userId, userId)),
      )
      .returning({ id: nutritionLogs.id })
      .all();
    if (deleted.length === 0) {
      throw new AppError("NOT_FOUND", "Log pasto non trovato", 404);
    }
    return true;
  }

  function listCheckins(
    userId: string,
    opts: { limit?: number } = {},
  ): BodyCheckinDto[] {
    const limit = Math.max(1, Math.min(200, opts.limit ?? 30));
    return db
      .select()
      .from(bodyCheckins)
      .where(eq(bodyCheckins.userId, userId))
      .orderBy(desc(bodyCheckins.date), desc(bodyCheckins.createdAt))
      .limit(limit)
      .all()
      .map(toCheckinDto);
  }

  /** Sincrono (sicuro dentro db.transaction HITL). */
  function createCheckinSync(
    userId: string,
    input: CreateCheckinRequest,
  ): BodyCheckinDto {
    const timestamp = now();
    const date = input.date?.trim() || toIsoDate(timestamp);

    const [inserted] = db
      .insert(bodyCheckins)
      .values({
        id: crypto.randomUUID(),
        userId,
        date,
        weightKg: input.weightKg,
        bfPct: input.bfPct ?? null,
        waistCm: input.waistCm ?? null,
        energyLevel: input.energyLevel ?? null,
        notes: input.notes ?? null,
        createdAt: timestamp,
      })
      .returning()
      .all();

    const profile = db
      .select()
      .from(fitnessProfiles)
      .where(eq(fitnessProfiles.userId, userId))
      .get();
    if (profile) {
      db.update(fitnessProfiles)
        .set({
          currentWeightKg: input.weightKg,
          ...(input.bfPct !== undefined && input.bfPct !== null
            ? { estimatedBfPct: input.bfPct }
            : {}),
          updatedAt: timestamp,
        })
        .where(eq(fitnessProfiles.userId, userId))
        .run();
    }

    return toCheckinDto(inserted);
  }

  // --- Aggregated State (read-only cross-space) ---

  function getNutritionState(
    userId: string,
    dateIso = toIsoDate(now()),
  ): NutritionStateDto {
    const activePlan = getActivePlan(userId);
    const todayLogs = listLogs(userId, { date: dateIso });

    const userWorkouts = db
      .select()
      .from(workouts)
      .where(eq(workouts.userId, userId))
      .all();
    const isTrainingDay = userWorkouts.some(
      (w) =>
        w.scheduledFor === dateIso ||
        (w.startedAt != null && toIsoDate(w.startedAt) === dateIso),
    );

    const todayTargets = activePlan
      ? isTrainingDay
        ? activePlan.trainingDayTargets
        : activePlan.restDayTargets
      : null;

    const todayConsumed: MacroTargetsDto = todayLogs.reduce(
      (acc, l) => ({
        kcal: acc.kcal + l.kcal,
        proteinG: Number((acc.proteinG + l.proteinG).toFixed(1)),
        carbsG: Number((acc.carbsG + l.carbsG).toFixed(1)),
        fatG: Number((acc.fatG + l.fatG).toFixed(1)),
      }),
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    );

    const todayRemaining: MacroTargetsDto | null = todayTargets
      ? {
          kcal: Math.round(todayTargets.kcal - todayConsumed.kcal),
          proteinG: Number(
            (todayTargets.proteinG - todayConsumed.proteinG).toFixed(1),
          ),
          carbsG: Number(
            (todayTargets.carbsG - todayConsumed.carbsG).toFixed(1),
          ),
          fatG: Number((todayTargets.fatG - todayConsumed.fatG).toFixed(1)),
        }
      : null;

    const recentCheckins = listCheckins(userId, { limit: 30 });
    const cutoff14d = toIsoDate(
      new Date(Date.parse(`${dateIso}T00:00:00Z`) - 14 * 24 * 60 * 60 * 1000),
    );
    const checkins14d = recentCheckins
      .filter((c) => c.date >= cutoff14d && c.date <= dateIso)
      .sort((a, b) => a.date.localeCompare(b.date));

    const weightTrend14dKg =
      checkins14d.length >= 2
        ? Number(
            (
              checkins14d[checkins14d.length - 1]!.weightKg -
              checkins14d[0]!.weightKg
            ).toFixed(2),
          )
        : null;

    const cutoff7d = toIsoDate(
      new Date(Date.parse(`${dateIso}T00:00:00Z`) - 7 * 24 * 60 * 60 * 1000),
    );
    const recentLogs7d = listLogs(userId, {
      fromDate: cutoff7d,
      toDate: dateIso,
    });
    const recentCheats7d = recentLogs7d.filter(
      (l) => l.mealSlot === "cheat" || l.adherence === "cheat",
    ).length;

    const profile = getProfile(userId);
    let deficitWeeksEstimate: number | null = null;
    if (
      activePlan &&
      profile?.estimatedTdeeKcal &&
      activePlan.restDayTargets.kcal < profile.estimatedTdeeKcal
    ) {
      const daysActive = Math.max(
        0,
        (Date.parse(`${dateIso}T00:00:00Z`) -
          Date.parse(activePlan.createdAt)) /
          (1000 * 60 * 60 * 24),
      );
      deficitWeeksEstimate = Number((daysActive / 7).toFixed(1));
    }

    return {
      date: dateIso,
      activePlan,
      isTrainingDay,
      todayTargets,
      todayConsumed,
      todayRemaining,
      todayLogs,
      recentCheckins,
      weightTrend14dKg,
      latestWeightKg: recentCheckins[0]?.weightKg ?? profile?.currentWeightKg ?? null,
      latestBfPct: recentCheckins[0]?.bfPct ?? profile?.estimatedBfPct ?? null,
      deficitWeeksEstimate,
      recentCheats7d,
    };
  }

  return {
    getProfile,
    upsertProfile,
    listFoodPreferences,
    setFoodPreference,
    deleteFoodPreference,
    searchFoods,
    lookupBarcode,
    getFood,
    createCustomFood,
    listRecipes,
    getRecipe,
    calculateRecipeForUser,
    upsertRecipeSync,
    deleteRecipe,
    getActivePlan,
    listPlans,
    upsertPlanSync,
    listLogs,
    logMealSync,
    deleteLog,
    listCheckins,
    createCheckinSync,
    getNutritionState,
  };
}

export type DietService = ReturnType<typeof createDietService>;
export const dietService = createDietService();
