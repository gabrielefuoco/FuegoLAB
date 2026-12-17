import fs from "node:fs";
import type {
  BodyCheckinDto,
  CalculateRecipeRequest,
  CalculateRecipeResponse,
  CreateCheckinRequest,
  FoodDto,
  MealSlot,
  NutritionStateDto,
  RecipeDto,
} from "@fuegolab/shared/fitness";
import { appError, usageError } from "../errors";
import { GROUP_HELP } from "../help";
import { createCliApiClient } from "../api";
import type { FetchLike } from "../http";
import { writeJson, writeLine, type OutputWriters } from "../output";
import {
  assertNoExtraPositionals,
  parseCommandArgs,
  parseIsoDateArg,
  parseNumberArg,
  parseRequiredNumberArg,
} from "../parse";

const VALID_MEAL_SLOTS = new Set<MealSlot>([
  "breakfast",
  "snack",
  "lunch",
  "dinner",
]);

interface RecipeFileInput {
  name?: string;
  mealSlot?: MealSlot;
  ingredients?: Array<{
    foodId: string;
    grams: number;
    scalable: boolean;
  }>;
  targetKcal?: number;
  gramStep?: number;
  instructions?: string | null;
  prepMinutes?: number;
  tags?: string[];
}

function loadRecipeFile(filePath: string): RecipeFileInput {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw appError(`Impossibile leggere il file ricetta '${filePath}': ${msg}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw usageError(`Il file '${filePath}' non contiene JSON valido.`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw usageError(`Il file '${filePath}' deve contenere un oggetto JSON.`);
  }
  const obj = parsed as RecipeFileInput;
  if (!Array.isArray(obj.ingredients) || obj.ingredients.length === 0) {
    throw usageError(
      `Il file '${filePath}' deve includere un array 'ingredients' non vuoto.`,
    );
  }
  for (const [idx, ing] of obj.ingredients.entries()) {
    if (
      !ing ||
      typeof ing !== "object" ||
      typeof ing.foodId !== "string" ||
      !ing.foodId.trim() ||
      typeof ing.grams !== "number" ||
      !Number.isFinite(ing.grams) ||
      ing.grams <= 0 ||
      typeof ing.scalable !== "boolean"
    ) {
      throw usageError(
        `Ingrediente #${idx + 1} non valido in '${filePath}' (attesi foodId, grams > 0, scalable).`,
      );
    }
  }
  return obj;
}

export async function runDietCommand(
  subArgs: string[],
  writers: OutputWriters,
  fetchImpl?: FetchLike,
): Promise<void> {
  const [subcommand, ...rest] = subArgs;

  if (!subcommand) {
    throw usageError("Sottocomando diet mancante.");
  }
  if (subcommand === "--help" || subcommand === "-h") {
    writeLine(GROUP_HELP.diet!, writers);
    return;
  }

  if (subcommand === "status") {
    const parsed = parseCommandArgs(rest, {
      date: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.diet!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const date = parseIsoDateArg(parsed.values.date, "--date", true);
    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.get<NutritionStateDto>(
      "/api/fitness/nutrition-state",
      { date },
    );

    if (parsed.values.json) {
      writeJson(result, writers);
    } else {
      const targetKcal = result.todayTargets?.kcal ?? "-";
      writeLine(
        `Data: ${result.date} | Consumati: ${result.todayConsumed.kcal} / ${targetKcal} kcal | P:${result.todayConsumed.proteinG}g C:${result.todayConsumed.carbsG}g F:${result.todayConsumed.fatG}g`,
        writers,
      );
    }
    return;
  }

  if (subcommand === "checkin") {
    const parsed = parseCommandArgs(rest, {
      weight: { type: "string" },
      bf: { type: "string" },
      waist: { type: "string" },
      energy: { type: "string" },
      date: { type: "string" },
      notes: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.diet!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const weightKg = parseRequiredNumberArg(parsed.values.weight, "--weight", {
      min: 25,
      max: 350,
    });
    const bfPct = parseNumberArg(parsed.values.bf, "--bf", { min: 3, max: 65 });
    const waistCm = parseNumberArg(parsed.values.waist, "--waist", {
      min: 40,
      max: 200,
    });
    const energyLevel = parseNumberArg(parsed.values.energy, "--energy", {
      integer: true,
      min: 1,
      max: 5,
    });
    const date = parseIsoDateArg(parsed.values.date, "--date", false);

    const body: CreateCheckinRequest = {
      weightKg,
      ...(date ? { date } : {}),
      ...(bfPct !== undefined ? { bfPct } : {}),
      ...(waistCm !== undefined ? { waistCm } : {}),
      ...(energyLevel !== undefined ? { energyLevel } : {}),
      ...(parsed.values.notes !== undefined ? { notes: parsed.values.notes } : {}),
    };

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.post<BodyCheckinDto>("/api/fitness/checkins", body);

    if (parsed.values.json) {
      writeJson(result, writers);
    } else {
      const bfText = result.bfPct !== null ? ` (${result.bfPct}% BF)` : "";
      writeLine(`Check-in ${result.date}: ${result.weightKg} kg${bfText}`, writers);
    }
    return;
  }

  if (subcommand === "search") {
    const parsed = parseCommandArgs(
      rest,
      {
        q: { type: "string" },
        barcode: { type: "string" },
        category: { type: "string" },
        "prep-state": { type: "string" },
        limit: { type: "string" },
      },
      true,
    );
    if (parsed.values.help) {
      writeLine(GROUP_HELP.diet!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals, 1);

    const q = parsed.values.q ?? parsed.positionals[0];
    const prepState = parsed.values["prep-state"]?.trim();
    if (
      prepState !== undefined &&
      prepState !== "raw" &&
      prepState !== "cooked"
    ) {
      throw usageError(
        `Valore non valido per --prep-state: '${prepState}' (raw|cooked).`,
      );
    }
    const limit = parseNumberArg(parsed.values.limit, "--limit", {
      integer: true,
      min: 1,
      max: 200,
    });

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.get<FoodDto[]>("/api/fitness/foods", {
      q,
      barcode: parsed.values.barcode,
      category: parsed.values.category,
      prepState,
      limit,
    });

    if (parsed.values.json) {
      writeJson(result, writers);
    } else if (result.length === 0) {
      writeLine("Nessun alimento trovato.", writers);
    } else {
      for (const food of result) {
        writeLine(
          `${food.id}\t${food.name}\t${food.kcalPer100g} kcal/100g (P:${food.proteinPer100g} C:${food.carbsPer100g} F:${food.fatPer100g})`,
          writers,
        );
      }
    }
    return;
  }

  if (subcommand === "recipe") {
    const [recipeSub, ...recipeRest] = rest;
    if (!recipeSub) {
      throw usageError("Sottocomando recipe mancante (atteso: calc).");
    }
    if (recipeSub === "--help" || recipeSub === "-h") {
      writeLine(GROUP_HELP.diet!, writers);
      return;
    }
    if (recipeSub !== "calc") {
      throw usageError(`Sottocomando recipe sconosciuto: '${recipeSub}'.`);
    }

    const parsed = parseCommandArgs(recipeRest, {
      file: { type: "string" },
      "target-kcal": { type: "string" },
      "gram-step": { type: "string" },
      save: { type: "boolean" },
      name: { type: "string" },
      "meal-slot": { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.diet!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const filePath = parsed.values.file?.trim();
    if (!filePath) {
      throw usageError("Opzione obbligatoria mancante: --file <recipe.json>.");
    }
    const input = loadRecipeFile(filePath);
    const targetKcal =
      parseNumberArg(parsed.values["target-kcal"], "--target-kcal", {
        min: 50,
        max: 5000,
      }) ?? input.targetKcal;
    const gramStep =
      parseNumberArg(parsed.values["gram-step"], "--gram-step", {
        min: 1,
        max: 25,
      }) ?? input.gramStep;

    const shouldSave = Boolean(parsed.values.save);
    let recipeName = parsed.values.name?.trim() || input.name?.trim();
    let mealSlot = (parsed.values["meal-slot"]?.trim() ||
      input.mealSlot) as MealSlot | undefined;

    if (shouldSave) {
      if (!recipeName) {
        throw usageError("--save richiede --name <nome> (o 'name' nel JSON).");
      }
      if (!mealSlot || !VALID_MEAL_SLOTS.has(mealSlot)) {
        throw usageError(
          "--save richiede --meal-slot breakfast|snack|lunch|dinner.",
        );
      }
    }

    const calcPayload: CalculateRecipeRequest = {
      ingredients: input.ingredients!,
      ...(targetKcal !== undefined ? { targetKcal } : {}),
      ...(gramStep !== undefined ? { gramStep } : {}),
    };

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const calculated = await api.post<CalculateRecipeResponse>(
      "/api/fitness/recipes/calculate",
      calcPayload,
    );

    if (shouldSave) {
      const saved = await api.post<RecipeDto>("/api/fitness/recipes", {
        name: recipeName!,
        mealSlot: mealSlot!,
        ingredients: calculated.ingredients,
        ...(input.instructions !== undefined
          ? { instructions: input.instructions }
          : {}),
        ...(input.prepMinutes !== undefined
          ? { prepMinutes: input.prepMinutes }
          : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
      });
      if (parsed.values.json) {
        writeJson({ calculated, saved }, writers);
      } else {
        writeLine(
          `Ricetta salvata (${saved.id}): ${saved.totalKcal} kcal (P:${saved.proteinG}g C:${saved.carbsG}g F:${saved.fatG}g)`,
          writers,
        );
      }
      return;
    }

    if (parsed.values.json) {
      writeJson(calculated, writers);
    } else {
      const m = calculated.macros;
      writeLine(
        `Macro ricetta: ${m.totalKcal} kcal (P:${m.proteinG}g C:${m.carbsG}g F:${m.fatG}g, Fibre:${m.fiberG}g)`,
        writers,
      );
    }
    return;
  }

  throw usageError(`Sottocomando diet sconosciuto: '${subcommand}'.`);
}
