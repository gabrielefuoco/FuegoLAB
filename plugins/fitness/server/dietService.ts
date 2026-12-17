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
} from "@fuegolab/shared/fitness";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import {
  calculateRecipe,
  calculateRecipeMacros,
  type FoodNutrition,
} from "./dietEngine";
import {
  createFitnessService,
  estimateProfileTdee,
  toProfileDto,
} from "./fitnessService";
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
  let db = deps.db ?? defaultDb;

  /**
   * Esegue `fn` con tutte le query del service (e dei servizi che incapsula) indirizzate
   * sulla transazione HITL `tx`. `HitlTransaction` non espone `$client`/`transaction`, ma i
   * metodi di query Drizzle sono identici: basta un cast. `fn` è rigorosamente sincrona,
   * quindi nessun `await` può intrecciarsi con altre richieste e il `finally` ripristina il db.
   */
  function withTx<T>(tx: HitlTransaction, fn: () => T): T {
    return fitnessSvc.withTx(tx, () =>
      foodSources.withTx(tx, () => {
        const previous = db;
        db = tx as unknown as FitnessDatabase;
        try {
          return fn();
        } finally {
          db = previous;
        }
      }),
    );
  }

  const now = deps.now ?? (() => new Date());
  const fitnessSvc = createFitnessService({ db, now });
  const foodSources = createFoodSourcesService({
    db,
    now,
    fetchImpl: deps.fetchImpl,
  });

  // --- Ownership verification helpers (G-37 & G-38) ---

  function requireAccessibleFood(instanceId: string, foodId: string): FoodRow {
    const row = db
      .select()
      .from(foods)
      .where(
        and(
          eq(foods.id, foodId),
          or(isNull(foods.instanceId), eq(foods.instanceId, instanceId)),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Alimento non trovato", 404);
    }
    return row;
  }

  function loadAccessibleFoodsById(
    instanceId: string,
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
          or(isNull(foods.instanceId), eq(foods.instanceId, instanceId)),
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

  function requireOwnedRecipe(instanceId: string, recipeId: string): RecipeRow {
    const row = db
      .select()
      .from(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.instanceId, instanceId)))
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Ricetta non trovata", 404);
    }
    return row;
  }

  function requireOwnedPlan(instanceId: string, planId: string): PlanRow {
    const row = db
      .select()
      .from(nutritionPlans)
      .where(
        and(
          eq(nutritionPlans.id, planId),
          eq(nutritionPlans.instanceId, instanceId),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Piano nutrizionale non trovato", 404);
    }
    return row;
  }

  // --- Profile (delegato a fitnessService.ts) ---

  function getProfile(instanceId: string): FitnessProfileDto | null {
    return fitnessSvc.getProfile(instanceId);
  }

  function upsertProfile(
    instanceId: string,
    input: UpsertFitnessProfileRequest,
  ): FitnessProfileDto {
    return fitnessSvc.upsertProfile(instanceId, input);
  }

  // --- Foods & Preferences ---

  function listFoodPreferences(instanceId: string): FoodPreferenceDto[] {
    return db
      .select()
      .from(foodPreferences)
      .where(eq(foodPreferences.instanceId, instanceId))
      .all()
      .map(toPreferenceDto);
  }

  function setFoodPreference(
    instanceId: string,
    input: CreateFoodPreferenceRequest,
  ): FoodPreferenceDto {
    if (input.foodId) {
      requireAccessibleFood(instanceId, input.foodId);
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
        instanceId,
        foodId: input.foodId ?? null,
        keyword: input.keyword?.trim() || null,
        preference: input.preference,
      })
      .returning()
      .all();

    return toPreferenceDto(inserted);
  }

  function deleteFoodPreference(instanceId: string, prefId: string): boolean {
    const deleted = db
      .delete(foodPreferences)
      .where(
        and(eq(foodPreferences.id, prefId), eq(foodPreferences.instanceId, instanceId)),
      )
      .returning({ id: foodPreferences.id })
      .all();
    if (deleted.length === 0) {
      throw new AppError("NOT_FOUND", "Preferenza non trovata", 404);
    }
    return true;
  }

  /**
   * Ricerca alimenti: **l'unico** punto d'ingresso (rotte e tool passano da qui, nessuno
   * costruisce SQL né rifiltra — ticket 144). Applica le esclusioni dell'utente e delega al
   * service delle fonti, che sceglie `LIKE` o FTS5 in base alla soglia misurata
   * (`docs/spec/09-soglie-sqlite.md` §2.1).
   */
  function searchFoods(
    instanceId: string,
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
            eq(foodPreferences.instanceId, instanceId),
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
      instanceId,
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
    _instanceId: string,
    barcode: string,
  ): Promise<FoodDto | null> {
    const row = await foodSources.getByBarcode(barcode);
    if (!row) return null;
    const month = now().getUTCMonth() + 1;
    return toFoodDto(row, month);
  }

  function getFood(instanceId: string, foodId: string): FoodDto {
    const row = requireAccessibleFood(instanceId, foodId);
    const month = now().getUTCMonth() + 1;
    return toFoodDto(row, month);
  }

  function createCustomFood(
    instanceId: string,
    input: CreateCustomFoodRequest,
  ): FoodDto {
    const foodId = crypto.randomUUID();
    const [inserted] = db
      .insert(foods)
      .values({
        id: foodId,
        instanceId,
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
    instanceId: string,
    opts: { mealSlot?: MealSlot; search?: string } = {},
  ): RecipeDto[] {
    const conditions = [eq(recipes.instanceId, instanceId)];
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

  function getRecipe(instanceId: string, recipeId: string): RecipeDto {
    return toRecipeDto(requireOwnedRecipe(instanceId, recipeId));
  }

  function calculateRecipeForUser(
    instanceId: string,
    input: CalculateRecipeRequest,
  ): CalculateRecipeResponse {
    const foodRowsById = loadAccessibleFoodsById(
      instanceId,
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
    instanceId: string,
    input: DietRecipePayload,
  ): RecipeDto {
    const foodRowsById = loadAccessibleFoodsById(
      instanceId,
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
      requireOwnedRecipe(instanceId, input.recipeId);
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
          and(eq(recipes.id, input.recipeId), eq(recipes.instanceId, instanceId)),
        )
        .returning()
        .all();

      return toRecipeDto(updated);
    }

    const [inserted] = db
      .insert(recipes)
      .values({
        id: crypto.randomUUID(),
        instanceId,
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

  function deleteRecipe(instanceId: string, recipeId: string): boolean {
    requireOwnedRecipe(instanceId, recipeId);
    const deleted = db
      .delete(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.instanceId, instanceId)))
      .returning({ id: recipes.id })
      .all();
    return deleted.length > 0;
  }

  // --- Plans ---

  function getActivePlan(instanceId: string): NutritionPlanDto | null {
    const row = db
      .select()
      .from(nutritionPlans)
      .where(
        and(
          eq(nutritionPlans.instanceId, instanceId),
          eq(nutritionPlans.active, true),
        ),
      )
      .orderBy(desc(nutritionPlans.updatedAt))
      .get();
    return row ? toPlanDto(row) : null;
  }

  function listPlans(instanceId: string): NutritionPlanDto[] {
    return db
      .select()
      .from(nutritionPlans)
      .where(eq(nutritionPlans.instanceId, instanceId))
      .orderBy(desc(nutritionPlans.active), desc(nutritionPlans.updatedAt))
      .all()
      .map(toPlanDto);
  }

  /** Sincrono (sicuro dentro db.transaction HITL). */
  function upsertPlanSync(
    instanceId: string,
    input: DietPlanPatchPayload,
  ): NutritionPlanDto {
    const timestamp = now();

    if (input.mode === "update") {
      const targetId = input.planId ?? getActivePlan(instanceId)?.id;
      if (!targetId) {
        throw new AppError(
          "NOT_FOUND",
          "Piano nutrizionale non trovato",
          404,
        );
      }
      const existing = requireOwnedPlan(instanceId, targetId);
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
            eq(nutritionPlans.instanceId, instanceId),
          ),
        )
        .returning()
        .all();

      return toPlanDto(updated);
    }

    db.update(nutritionPlans)
      .set({ active: false, updatedAt: timestamp })
      .where(eq(nutritionPlans.instanceId, instanceId))
      .run();

    const [inserted] = db
      .insert(nutritionPlans)
      .values({
        id: crypto.randomUUID(),
        instanceId,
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
    instanceId: string,
    opts: { date?: string; fromDate?: string; toDate?: string } = {},
  ): NutritionLogDto[] {
    const rows = db
      .select()
      .from(nutritionLogs)
      .where(
        opts.date
          ? and(
              eq(nutritionLogs.instanceId, instanceId),
              eq(nutritionLogs.date, opts.date),
            )
          : eq(nutritionLogs.instanceId, instanceId),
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
    instanceId: string,
    input: CreateNutritionLogRequest,
  ): NutritionLogDto {
    if (input.recipeId) {
      requireOwnedRecipe(instanceId, input.recipeId);
    }

    const [inserted] = db
      .insert(nutritionLogs)
      .values({
        id: crypto.randomUUID(),
        instanceId,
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

  function deleteLog(instanceId: string, logId: string): boolean {
    const deleted = db
      .delete(nutritionLogs)
      .where(
        and(eq(nutritionLogs.id, logId), eq(nutritionLogs.instanceId, instanceId)),
      )
      .returning({ id: nutritionLogs.id })
      .all();
    if (deleted.length === 0) {
      throw new AppError("NOT_FOUND", "Log pasto non trovato", 404);
    }
    return true;
  }

  function listCheckins(
    instanceId: string,
    opts: { limit?: number } = {},
  ): BodyCheckinDto[] {
    const limit = Math.max(1, Math.min(200, opts.limit ?? 30));
    return db
      .select()
      .from(bodyCheckins)
      .where(eq(bodyCheckins.instanceId, instanceId))
      .orderBy(desc(bodyCheckins.date), desc(bodyCheckins.createdAt))
      .limit(limit)
      .all()
      .map(toCheckinDto);
  }

  /** Sincrono (sicuro dentro db.transaction HITL). */
  function createCheckinSync(
    instanceId: string,
    input: CreateCheckinRequest,
  ): BodyCheckinDto {
    const timestamp = now();
    const date = input.date?.trim() || toIsoDate(timestamp);

    const [inserted] = db
      .insert(bodyCheckins)
      .values({
        id: crypto.randomUUID(),
        instanceId,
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
      .where(eq(fitnessProfiles.instanceId, instanceId))
      .get();
    if (profile) {
      const nextDto = toProfileDto({
        ...profile,
        currentWeightKg: input.weightKg,
        ...(input.bfPct !== undefined && input.bfPct !== null
          ? { estimatedBfPct: input.bfPct }
          : {}),
        updatedAt: timestamp,
      });
      const tdee = estimateProfileTdee(nextDto, timestamp);
      db.update(fitnessProfiles)
        .set({
          currentWeightKg: input.weightKg,
          ...(input.bfPct !== undefined && input.bfPct !== null
            ? { estimatedBfPct: input.bfPct }
            : {}),
          estimatedTdeeKcal: tdee.ok
            ? tdee.tdeeKcal
            : profile.estimatedTdeeKcal,
          updatedAt: timestamp,
        })
        .where(eq(fitnessProfiles.instanceId, instanceId))
        .run();
    }

    return toCheckinDto(inserted);
  }

  // --- Aggregated State (read-only cross-space) ---

  function getNutritionState(
    instanceId: string,
    dateIso = toIsoDate(now()),
  ): NutritionStateDto {
    const activePlan = getActivePlan(instanceId);
    const todayLogs = listLogs(instanceId, { date: dateIso });

    const userWorkouts = db
      .select()
      .from(workouts)
      .where(eq(workouts.instanceId, instanceId))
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

    const recentCheckins = listCheckins(instanceId, { limit: 30 });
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
    const recentLogs7d = listLogs(instanceId, {
      fromDate: cutoff7d,
      toDate: dateIso,
    });
    const recentCheats7d = recentLogs7d.filter(
      (l) => l.mealSlot === "cheat" || l.adherence === "cheat",
    ).length;

    const profile = getProfile(instanceId);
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
    withTx,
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
