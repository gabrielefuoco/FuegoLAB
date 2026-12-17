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
import type { InstanceResolver } from "@core/instances";
import { requestInstanceId } from "@core/instances";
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
  resolveInstance: InstanceResolver;
}

const VALID_MEAL_SLOTS = new Set(["breakfast", "snack", "lunch", "dinner"]);

/** Gruppo "dieta": piani, ricette, log, check-in, alimenti, preferenze (19 handler). */
export function mountDietRoutes(
  api: Hono<AppEnv>,
  { dietSvc, resolveInstance }: DietRouteDeps,
): void {
  // --- Diet: Plans, Recipes, Logs, Checkins, Foods ---
  api.get("/fitness/plans", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(dietSvc.listPlans(instanceId));
  });

  api.get("/fitness/plans/active", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(dietSvc.getActivePlan(instanceId));
  });

  api.get("/fitness/nutrition-state", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(
      dietSvc.getNutritionState(instanceId, c.req.query("date") || undefined),
    );
  });

  api.get("/fitness/recipes", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const rawSlot = c.req.query("mealSlot");
    if (rawSlot !== undefined && !VALID_MEAL_SLOTS.has(rawSlot)) {
      return jsonError(c, "VALIDATION", "mealSlot non valido", 400);
    }
    return c.json(
      dietSvc.listRecipes(instanceId, {
        mealSlot: rawSlot as MealSlot | undefined,
        search: c.req.query("q") || undefined,
      }),
    );
  });

  api.post("/fitness/recipes/calculate", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CalculateRecipeRequest>(
      c,
      CalculateRecipeSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(dietSvc.calculateRecipeForUser(instanceId, parsed.data));
  });

  api.post("/fitness/recipes", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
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
    return c.json(dietSvc.upsertRecipeSync(instanceId, payload), 201);
  });

  api.get("/fitness/recipes/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(dietSvc.getRecipe(instanceId, c.req.param("id")));
  });

  api.delete("/fitness/recipes/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    dietSvc.deleteRecipe(instanceId, c.req.param("id"));
    return c.json({ ok: true });
  });

  api.get("/fitness/logs", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(
      dietSvc.listLogs(instanceId, {
        date: c.req.query("date") || undefined,
        fromDate: c.req.query("from") || undefined,
        toDate: c.req.query("to") || undefined,
      }),
    );
  });

  api.post("/fitness/logs", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateNutritionLogRequest>(
      c,
      CreateLogSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(dietSvc.logMealSync(instanceId, parsed.data), 201);
  });

  api.delete("/fitness/logs/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    dietSvc.deleteLog(instanceId, c.req.param("id"));
    return c.json({ ok: true });
  });

  api.get("/fitness/checkins", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const limitRaw = c.req.query("limit");
    const limit = limitRaw ? Number(limitRaw) : undefined;
    return c.json(
      dietSvc.listCheckins(instanceId, {
        limit: Number.isFinite(limit) ? limit : undefined,
      }),
    );
  });

  api.post("/fitness/checkins", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateCheckinRequest>(
      c,
      CreateCheckinSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(dietSvc.createCheckinSync(instanceId, parsed.data), 201);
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
    async handler({ c, query }) {
      const instanceId = requestInstanceId(
        c,
        c.get("user"),
        "fitness",
        resolveInstance,
      );
      const barcode = query.barcode?.trim();
      if (barcode) {
        const found = await dietSvc.lookupBarcode(instanceId, barcode);
        return found ? [found] : [];
      }
      return dietSvc.searchFoods(instanceId, {
        query: query.q ?? "",
        category: query.category || undefined,
        prepState: query.prepState,
        limit: query.limit,
      });
    },
  });

  api.get("/fitness/foods/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(dietSvc.getFood(instanceId, c.req.param("id")));
  });

  api.post("/fitness/foods", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateCustomFoodRequest>(
      c,
      CreateCustomFoodSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(dietSvc.createCustomFood(instanceId, parsed.data), 201);
  });

  api.get("/fitness/food-preferences", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(dietSvc.listFoodPreferences(instanceId));
  });

  api.post("/fitness/food-preferences", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateFoodPreferenceRequest>(
      c,
      CreateFoodPreferenceSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(dietSvc.setFoodPreference(instanceId, parsed.data), 201);
  });

  api.delete("/fitness/food-preferences/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    dietSvc.deleteFoodPreference(instanceId, c.req.param("id"));
    return c.json({ ok: true });
  });
}
