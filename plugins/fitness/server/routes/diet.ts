import type {
  CalculateRecipeRequest,
  CreateCheckinRequest,
  CreateCustomFoodRequest,
  CreateFoodPreferenceRequest,
  CreateNutritionLogRequest,
  DietRecipePayload,
  MealSlot,
} from "@fuegolab/shared/fitness";
import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { defineRoute } from "@core/http/defineRoute";
import { jsonError } from "@core/http/errors";
import type { DietService } from "../dietService";
import { OpenFoodFactsError } from "../foodSources";
import { parseBody } from "./parseBody";
import {
  CalculateRecipeSchema,
  CreateCheckinSchema,
  CreateCustomFoodSchema,
  CreateFoodPreferenceSchema,
  CreateLogSchema,
  CreateRecipeSchema,
  FoodsQuerySchema,
} from "./schemas";

export interface DietRouteDeps {
  dietSvc: DietService;
}

const VALID_MEAL_SLOTS = new Set(["breakfast", "snack", "lunch", "dinner"]);

/** Gruppo "dieta": piani, ricette, log, check-in, alimenti, preferenze (19 handler). */
export function mountDietRoutes(api: Hono<AppEnv>, { dietSvc }: DietRouteDeps): void {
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

  defineRoute(api, {
    method: "get",
    path: "/fitness/foods",
    query: FoodsQuerySchema,
    mapError(err, c) {
      if (!(err instanceof OpenFoodFactsError)) return null;
      if (err.code === "INVALID_BARCODE") {
        return jsonError(c, "VALIDATION", err.message, 400);
      }
      if (err.code === "RATE_LIMITED") {
        return jsonError(c, "RATE_LIMITED", err.message, 429);
      }
      return jsonError(c, "INTERNAL", err.message, 502);
    },
    async handler({ user, query }) {
      const barcode = query.barcode?.trim();
      if (barcode) {
        const found = await dietSvc.lookupBarcode(user.id, barcode);
        return found ? [found] : [];
      }
      return dietSvc.searchFoods(user.id, {
        query: query.q ?? "",
        category: query.category || undefined,
        prepState: query.prepState,
        limit: query.limit,
      });
    },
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
}
