import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  DietDailyLogPayload,
  DietPlanPatchPayload,
  DietRecipePayload,
  GymExerciseTuningPayload,
  GymTemplatePayload,
} from "@fuegolab/shared/fitness";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { confirmAction, createHitlRoutes, type HitlDatabase } from "@core/hitl";
import { AppError, errorHandler, jsonError } from "@core/http/errors";
import { backendApps, getBackendApp } from "@core/registry";
import type { ToolContext } from "@core/registry/types";
import {
  DIETITIAN_SYSTEM_PROMPT,
  GYM_COACH_SYSTEM_PROMPT,
  createDietService,
  createDietitianTools,
  createFitnessBackendApp,
  createGymCoachTools,
  createGymService,
  type FitnessDatabase,
} from "../index";
import * as fitnessSchema from "../schema";
import { seedBaseFoods } from "../seed/seedBase";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "blue",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

interface Harness {
  sqlite: Database;
  db: FitnessDatabase;
  hitlDb: HitlDatabase;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function createHarness(): Harness {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  (db as any)
    .insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  (db as any)
    .insert(coreSchema.instances)
    .values([
      { id: "user-a", appId: "fitness", name: "Palestra", createdAt: now },
      { id: "user-b", appId: "fitness", name: "Palestra", createdAt: now },
    ])
    .run();

  // La proposta HITL è dell'istanza (ticket 174): chi conferma deve esserne membro.
  (db as any)
    .insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "user-a", userId: "user-a", role: "owner" },
      { instanceId: "user-b", userId: "user-b", role: "owner" },
    ])
    .run();

  (db as any)
    .insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-a",
      instanceId: "user-a",
      appId: "fitness",
      agentId: "gym-coach",
      title: "Fitness Chat",
      piSessionPath: "/tmp/chat-1.jsonl",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const cleanup = () => {
    sqlite.close();
  };
  cleanups.push(cleanup);

  return {
    sqlite,
    db,
    hitlDb: db as unknown as HitlDatabase,
    cleanup,
  };
}

function makeToolContext(
  instanceId: string,
  agentId: "gym-coach" | "dietitian",
  emitted: PendingAction[],
): ToolContext {
  return {
    userId: instanceId,
    instanceId,
    appId: "fitness",
    agentId,
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: (action) => emitted.push(action),
  };
}

async function execTool(
  tool: { execute: (...args: any[]) => Promise<any> },
  toolCallId: string,
  params: Record<string, unknown>,
) {
  return tool.execute(toolCallId, params, undefined, undefined, undefined);
}

function parseToolJson(res: { content: Array<{ type: string; text?: string }> }) {
  const first = res.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") {
    throw new Error("Expected text tool result");
  }
  return JSON.parse(first.text);
}

function createAuthedTestApp(
  db: FitnessDatabase,
  activeUserRef: { instanceId: string | null },
) {
  const fitnessApp = createFitnessBackendApp({ db });
  const hitlDb = db as unknown as HitlDatabase;

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    if (!activeUserRef.instanceId) {
      return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    }
    c.set("user", makeFakeUser(activeUserRef.instanceId));
    return next();
  });

  api.route(
    "/",
    createHitlRoutes({
      database: hitlDb,
      getApp: (appId) => (appId === "fitness" ? fitnessApp : undefined),
    }),
  );
  fitnessApp.mountRoutes(api);
  app.route("/api", api);

  return { app, fitnessApp };
}

describe("Fitness App: Segregazione Agenti, Registry & Prompt", () => {
  test("segregazione tool per agente: gym-coach e dietitian hanno permessi isolati", () => {
    const h = createHarness();
    const emitted: PendingAction[] = [];

    const coachTools = createGymCoachTools(
      makeToolContext("user-a", "gym-coach", emitted),
      {
        gymService: createGymService({ db: h.db }),
        dietService: createDietService({ db: h.db }),
        database: h.hitlDb,
      },
    );

    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", emitted),
      {
        gymService: createGymService({ db: h.db }),
        dietService: createDietService({ db: h.db }),
        database: h.hitlDb,
      },
    );

    const coachNames = coachTools.map((t) => t.name);
    const dietNames = dietTools.map((t) => t.name);

    expect(coachNames).toEqual([
      "gym_list_exercises",
      "gym_get_history",
      "gym_set_session_estimate",
      "gym_get_metrics",
      "gym_propose_template",
      "gym_propose_exercise_tuning",
      "gym_list_templates",
      "gym_list_workouts",
      "gym_propose_delete",
      "gym_vbt_list_captures",
      "gym_vbt_get_analysis",
      "gym_vbt_reanalyze",
      "diet_get_nutrition_state",
    ]);
    expect(coachNames.some((n) => n.startsWith("diet_propose_"))).toBe(false);
    expect(coachNames).not.toContain("diet_search_foods");
    expect(coachNames).not.toContain("diet_calculate_recipe");

    expect(dietNames).toEqual([
      "diet_search_foods",
      "diet_get_plan_and_recipes",
      "diet_calculate_recipe",
      "diet_get_nutrition_state",
      "diet_propose_profile_setup",
      "diet_propose_plan_update",
      "diet_propose_recipe",
      "diet_propose_daily_log",
      "diet_propose_checkin",
      "gym_get_metrics",
      "gym_get_today_schedule",
    ]);
    expect(dietNames.some((n) => n.startsWith("gym_propose_"))).toBe(false);
    expect(dietNames).not.toContain("gym_list_exercises");
    expect(dietNames).not.toContain("gym_get_history");

    // Verifica coerenza con BackendAgentDefinition e label leggibili
    const fitnessApp = createFitnessBackendApp({ db: h.db });
    const coachDef = fitnessApp.agents["gym-coach"] as typeof fitnessApp.agents[string] & {
      toolNames?: string[];
    };
    const dietDef = fitnessApp.agents["dietitian"] as typeof fitnessApp.agents[string] & {
      toolNames?: string[];
    };

    expect(coachDef.toolNames).toEqual(coachNames);
    expect(dietDef.toolNames).toEqual(dietNames);

    for (const tool of [...coachTools, ...dietTools]) {
      expect(typeof (tool as { label?: string }).label).toBe("string");
      expect((tool as { label: string }).label.length).toBeGreaterThan(3);
    }
  });

  test("registry: books e fitness convivono senza collisioni di actionType", () => {
    const books = getBackendApp("books");
    const fitness = getBackendApp("fitness");
    expect(books).toBeDefined();
    expect(fitness).toBeDefined();
    expect(backendApps.map((a) => a.id)).toContain("books");
    expect(backendApps.map((a) => a.id)).toContain("fitness");

    const bookActions = new Set(Object.keys(books!.hitlHandlers));
    const fitnessActions = Object.keys(fitness!.hitlHandlers);
    expect(fitnessActions.sort()).toEqual([
      // l'handler dei moduli del Core (ticket 228) vale per ogni app
      "core.form",
      "diet.daily_log",
      "diet.plan_patch",
      "diet.recipe",
      "fitness.profile_upsert",
      "gym.delete",
      "gym.exercise_tuning",
      "gym.template",
    ]);

    // Gli actionType del plugin restano suoi; `core.form` è l'handler dei moduli del Core
    // (ticket 228), che vale per ogni app e quindi convive per disegno.
    for (const actionType of fitnessActions) {
      if (actionType === "core.form") continue;
      expect(bookActions.has(actionType)).toBe(false);
    }
    expect(bookActions.has("core.form")).toBe(true);

    expect(GYM_COACH_SYSTEM_PROMPT).toContain("diet_get_nutrition_state");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("SOLO LOCALE");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("motore");
  });
});

describe("Fitness G-37 & G-38: Isolamento Multi-Utente (NOT_FOUND)", () => {
  test("logSet con exerciseId di utente B -> NOT_FOUND (mai FORBIDDEN)", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });

    const exB = gym.createExercise("user-b", {
      name: "Panca Piana B",
      primaryMuscle: "chest",
    });
    const woA = gym.startOrCreateWorkout("user-a", {
      title: "Push A",
      status: "active",
    });

    let caught: unknown = null;
    try {
      gym.logSet("user-a", {
        workoutId: woA.id,
        exerciseId: exB.id,
        weightKg: 80,
        reps: 8,
        rpe: 8,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe("NOT_FOUND");
    expect((caught as AppError).status).toBe(404);
  });

  test("isolamento completo su workoutExerciseId, recipeId, foodId custom e REST endpoints", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });

    const exB = gym.createExercise("user-b", {
      name: "Squat B",
      primaryMuscle: "quads",
    });
    const woB = gym.startOrCreateWorkout("user-b", {
      title: "Legs B",
      status: "active",
    });
    const woExB = gym.addExerciseToWorkout("user-b", woB.id, {
      exerciseId: exB.id,
    });

    // user-a prova a loggare su workoutExerciseId di user-b
    let woExErr: unknown = null;
    try {
      gym.logSet("user-a", {
        workoutExerciseId: woExB.workoutExercise.id,
        weightKg: 100,
        reps: 5,
      });
    } catch (e) {
      woExErr = e;
    }
    expect(woExErr).toBeInstanceOf(AppError);
    expect((woExErr as AppError).code).toBe("NOT_FOUND");

    const customFoodB = diet.createCustomFood("user-b", {
      name: "Barretta Segreta B",
      category: "snack",
      kcalPer100g: 400,
      proteinPer100g: 30,
      carbsPer100g: 40,
      fatPer100g: 12,
    });
    const recipeB = diet.upsertRecipeSync("user-b", {
      mode: "create",
      name: "Ricetta B",
      mealSlot: "snack",
      ingredients: [
        { foodId: customFoodB.id, name: customFoodB.name, grams: 50, scalable: false },
      ],
    });

    // user-a non vede cibo custom né ricetta di user-b
    let foodErr: unknown = null;
    try {
      diet.getFood("user-a", customFoodB.id);
    } catch (e) {
      foodErr = e;
    }
    expect((foodErr as AppError).code).toBe("NOT_FOUND");

    let logErr: unknown = null;
    try {
      diet.logMealSync("user-a", {
        date: "2026-12-09",
        mealSlot: "snack",
        recipeId: recipeB.id,
        description: "Furto ricetta",
        kcal: 200,
        proteinG: 15,
        carbsG: 20,
        fatG: 6,
      });
    } catch (e) {
      logErr = e;
    }
    expect((logErr as AppError).code).toBe("NOT_FOUND");

    // Verifica HTTP 401 senza auth e 404 per risorse altrui
    const userRef: { instanceId: string | null } = { instanceId: null };
    const { app } = createAuthedTestApp(h.db, userRef);

    const unauthRes = await app.request("/api/fitness/exercises");
    expect(unauthRes.status).toBe(401);

    userRef.instanceId = "user-a";
    const crossWorkoutRes = await app.request(`/api/fitness/workouts/${woB.id}`);
    expect(crossWorkoutRes.status).toBe(404);
    expect((await crossWorkoutRes.json()).code).toBe("NOT_FOUND");

    const crossFoodRes = await app.request(`/api/fitness/foods/${customFoodB.id}`);
    expect(crossFoodRes.status).toBe(404);
  });
});

describe("Fitness fine sessione (ticket 234)", () => {
  test("sessionRpe a passi di 0,5 fra 1 e 10 e nota; fuori passo rifiutato", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });

    const ex = gym.createExercise("user-a", {
      name: "Squat fine sessione",
      primaryMuscle: "quads",
    });
    const { template } = gym.upsertTemplateSync("user-a", {
      mode: "create",
      name: "Scheda fine sessione",
      items: [
        {
          exerciseId: ex.id,
          variantId: ex.variants[0]!.id,
          repMin: 5,
          repMax: 8,
          repTarget: 6,
          targetRpe: 8,
        },
      ],
    });

    const w = gym.startOrCreateWorkout("user-a", {
      templateId: template.id,
      status: "active",
    });
    const done = gym.completeWorkout("user-a", w.id, {
      sessionRpe: 8.5,
      notes: "Squat pesante",
    });
    expect(done.status).toBe("completed");
    expect(done.sessionRpe).toBe(8.5);
    expect(done.notes).toBe("Squat pesante");
    expect(done.endedAt).not.toBeNull();

    // Fuori dai passi di 0,5 o fuori scala: VALIDATION (e la sessione resta attiva).
    const w2 = gym.startOrCreateWorkout("user-a", {
      templateId: template.id,
      status: "active",
    });
    expect(() =>
      gym.completeWorkout("user-a", w2.id, { sessionRpe: 8.3 }),
    ).toThrow(/0,5/);
    expect(() =>
      gym.completeWorkout("user-a", w2.id, { sessionRpe: 11 }),
    ).toThrow();
    expect(gym.getWorkout("user-a", w2.id).status).toBe("active");
  });
});

describe("Fitness recupero tra le serie (ticket 233)", () => {
  test("restSeconds: default 90, override con clamp 15–900, copiato nella sessione", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });

    const plain = gym.createExercise("user-a", {
      name: "Esercizio senza recupero dichiarato",
      primaryMuscle: "chest",
    });
    expect(plain.restSeconds).toBe(90);

    const heavy = gym.createExercise("user-a", {
      name: "Squat pesante",
      primaryMuscle: "quads",
      restSeconds: 180,
    });
    expect(heavy.restSeconds).toBe(180);
    // Fuori scala: si tiene fra 15 s e 15 minuti.
    expect(
      gym.updateExercise("user-a", heavy.id, { restSeconds: 5 }).restSeconds,
    ).toBe(15);
    expect(
      gym.updateExercise("user-a", heavy.id, { restSeconds: 5000 }).restSeconds,
    ).toBe(900);

    const { template } = gym.upsertTemplateSync("user-a", {
      mode: "create",
      name: "Scheda recupero",
      items: [
        {
          exerciseId: heavy.id,
          variantId: heavy.variants[0]!.id,
          repMin: 5,
          repMax: 8,
          repTarget: 6,
          targetRpe: 8,
        },
      ],
    });
    const workout = gym.startOrCreateWorkout("user-a", {
      templateId: template.id,
      status: "active",
    });
    // La sessione porta il recupero dell'esercizio al momento in cui nasce.
    expect(workout.exercises[0]!.restSeconds).toBe(900);
  });
});

describe("Fitness Tool & HITL End-to-End (Propose -> Pending -> Confirm -> Dominio)", () => {

  test("diet_propose_checkin: card HITL 'Check-in corpo' → conferma scrive il check-in e aggiorna il peso del profilo", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const fitnessApp = createFitnessBackendApp({ db: h.db });
    diet.upsertProfile("user-a", {
      sex: "m",
      birthYear: 1997,
      heightCm: 180,
      currentWeightKg: 90,
      estimatedBfPct: 19,
      workActivity: "sedentary",
      avgDailySteps: 8000,
      weeklyWorkouts: 4,
      avgWorkoutMinutes: 75,
      goalType: "cut",
    });

    const emitted: PendingAction[] = [];
    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const tool = dietTools.find((t) => t.name === "diet_propose_checkin")!;
    expect(tool).toBeDefined();

    const res = await execTool(tool, "tc-checkin", {
      date: "2026-12-23",
      weightKg: 89.4,
      bfPct: 18.5,
      energyLevel: 4,
      notes: "Peso a digiuno",
    });
    const json = parseToolJson(res);
    expect(json.status).toBe("pending_user_confirmation");
    expect(json.actionType).toBe("diet.daily_log");

    // La proposta non scrive niente: né check-in né peso nuovo.
    expect(diet.listCheckins("user-a")).toHaveLength(0);
    expect(diet.getProfile("user-a")?.currentWeightKg).toBe(90);
    expect(emitted).toHaveLength(1);
    expect((emitted[0]!.payload as { kind: string }).kind).toBe("checkin");

    const getApp = (appId: string) => (appId === "fitness" ? fitnessApp : undefined);
    const confirmed = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[0]!.id,
        editedPayload: emitted[0]!.payload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect((confirmed.result as { kind: string }).kind).toBe("checkin");

    const checkins = diet.listCheckins("user-a");
    expect(checkins).toHaveLength(1);
    expect(checkins[0]!.weightKg).toBe(89.4);
    expect(checkins[0]!.bfPct).toBe(18.5);
    expect(checkins[0]!.notes).toBe("Peso a digiuno");
    // Il check-in aggiorna il peso del profilo.
    expect(diet.getProfile("user-a")?.currentWeightKg).toBe(89.4);
  });

  test("tutti i 5 tool HITL creano pending senza scrivere nel dominio; confirmAction aggiorna DB e result", async () => {
    const h = createHarness();
    seedBaseFoods(h.db);
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const fitnessApp = createFitnessBackendApp({ db: h.db });

    // Setup profilo, esercizio e 2 alimenti locali reali (USDA base seed)
    diet.upsertProfile("user-a", {
      sex: "m",
      birthYear: 1997,
      heightCm: 180,
      currentWeightKg: 90,
      estimatedBfPct: 19,
      workActivity: "sedentary",
      avgDailySteps: 8000,
      weeklyWorkouts: 4,
      avgWorkoutMinutes: 75,
      goalType: "cut",
    });

    const bench = gym.createExercise("user-a", {
      name: "Panca Inclinata",
      primaryMuscle: "chest",
      secondaryMuscles: ["shoulders", "triceps"],
      defaultRepMin: 6,
      defaultRepMax: 10,
      defaultRepTarget: 8,
      defaultTargetRpe: 8,
      loadIncrementKg: 2.5,
    });
    const defaultVar = bench.variants[0]!;

    const chicken = diet.searchFoods("user-a", { query: "pollo" })[0]!;
    const rice = diet.searchFoods("user-a", { query: "riso" })[0]!;
    expect(chicken).toBeDefined();
    expect(rice).toBeDefined();

    const emitted: PendingAction[] = [];
    const coachTools = createGymCoachTools(
      makeToolContext("user-a", "gym-coach", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );

    const findTool = (tools: typeof coachTools, name: string) =>
      tools.find((t) => t.name === name)!;

    // 1. gym_propose_template -> pending, 0 templates & 0 workouts in DB
    const tplRes = await execTool(
      findTool(coachTools, "gym_propose_template"),
      "tc-1",
      {
        mode: "create",
        name: "Upper A",
        items: [
          {
            exerciseId: bench.id,
            variantId: defaultVar.id,
            repMin: 6,
            repMax: 8,
            repTarget: 8,
            targetRpe: 8,
            targetSets: 4,
          },
        ],
        scheduleForDate: "2026-12-10",
      },
    );
    const tplJson = parseToolJson(tplRes);
    expect(tplJson.status).toBe("pending_user_confirmation");
    expect(gym.listTemplates("user-a")).toHaveLength(0);
    expect(gym.listWorkouts("user-a")).toHaveLength(0);

    // 2. gym_propose_exercise_tuning -> pending, variante invariata
    await execTool(
      findTool(coachTools, "gym_propose_exercise_tuning"),
      "tc-2",
      {
        exerciseId: bench.id,
        variantId: defaultVar.id,
        repMin: 8,
        repMax: 12,
        repTarget: 10,
        targetLoadKg: 71.2, // verra' arrotondato a 72.5 o 70 (71.2 -> 70)
        reason: "Micro-deload dopo 3 settimane di stallo in cut",
      },
    );
    expect(gym.getExercise("user-a", bench.id).variants[0]!.targetLoadKg).toBeNull();

    // 3. diet_propose_plan_update -> pending, 0 piani in DB
    await execTool(findTool(dietTools, "diet_propose_plan_update"), "tc-3", {
      mode: "create",
      name: "Cut Fase 1",
      goalType: "cut",
      cheatMealsPerWeek: 2,
      cheatBufferKcalPerMeal: 600,
    });
    expect(diet.listPlans("user-a")).toHaveLength(0);

    // 4. diet_propose_recipe -> pending, 0 ricette in DB
    await execTool(findTool(dietTools, "diet_propose_recipe"), "tc-4", {
      mode: "create",
      name: "Pollo e Riso",
      mealSlot: "lunch",
      ingredients: [
        { foodId: chicken.id, grams: 150, scalable: true },
        { foodId: rice.id, grams: 100, scalable: true },
      ],
      instructions: "Cuoci in padella.",
    });
    expect(diet.listRecipes("user-a")).toHaveLength(0);

    // 5. diet_propose_daily_log (checkin) -> pending, 0 checkins in DB
    await execTool(findTool(dietTools, "diet_propose_daily_log"), "tc-5", {
      kind: "checkin",
      date: "2026-12-09",
      weightKg: 89.2,
      bfPct: 18.6,
      energyLevel: 4,
    });
    expect(diet.listCheckins("user-a")).toHaveLength(0);
    expect(emitted).toHaveLength(5);

    // Conferma tutte e 5 con il motore HITL reale
    const getApp = (appId: string) =>
      appId === "fitness" ? fitnessApp : undefined;

    const c1 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[0]!.id,
        editedPayload: emitted[0]!.payload as GymTemplatePayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(c1.status).toBe("confirmed");
    expect((c1.result as { scheduledWorkoutId: string }).scheduledWorkoutId).toBeTruthy();
    expect(gym.listTemplates("user-a")).toHaveLength(1);
    expect(gym.listWorkouts("user-a", { status: "planned" })).toHaveLength(1);

    const c2 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[1]!.id,
        editedPayload: emitted[1]!.payload as GymExerciseTuningPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect((c2.result as { targetLoadKg: number }).targetLoadKg).toBe(70);
    expect(gym.getExercise("user-a", bench.id).variants[0]!.repTarget).toBe(10);

    const c3 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[2]!.id,
        editedPayload: emitted[2]!.payload as DietPlanPatchPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect((c3.result as { active: boolean }).active).toBe(true);
    expect(diet.getActivePlan("user-a")?.name).toBe("Cut Fase 1");

    // Modifica la grammatura in fase di conferma per verificare ricalcolo motore
    const editedRecipePayload: DietRecipePayload = {
      ...(emitted[3]!.payload as DietRecipePayload),
      ingredients: [
        { foodId: chicken.id, name: chicken.name, grams: 200, scalable: true },
        { foodId: rice.id, name: rice.name, grams: 80, scalable: true },
      ],
    };
    const expectedKcal = Math.round(
      chicken.kcalPer100g * 2 + rice.kcalPer100g * 0.8,
    );
    const c4 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[3]!.id,
        editedPayload: editedRecipePayload,
      },
      { database: h.hitlDb, getApp },
    );
    const savedRecipes = diet.listRecipes("user-a");
    expect(savedRecipes).toHaveLength(1);
    expect(savedRecipes[0]!.totalKcal).toBe(expectedKcal);
    expect((c4.result as { totalKcal: number }).totalKcal).toBe(expectedKcal);

    const c5 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[4]!.id,
        editedPayload: emitted[4]!.payload as DietDailyLogPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect((c5.result as { kind: string; weightKg: number }).weightKg).toBe(89.2);
    expect(diet.listCheckins("user-a")).toHaveLength(1);

    // Log pasto via diet_propose_daily_log collegato alla ricetta appena creata
    await execTool(findTool(dietTools, "diet_propose_daily_log"), "tc-6", {
      kind: "meal",
      date: "2026-12-09",
      mealSlot: "lunch",
      recipeId: savedRecipes[0]!.id,
      servings: 1,
    });
    expect(emitted).toHaveLength(6);
    const c6 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[5]!.id,
        editedPayload: emitted[5]!.payload as DietDailyLogPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect((c6.result as { kcal: number }).kcal).toBe(expectedKcal);
    expect(diet.listLogs("user-a", { date: "2026-12-09" })).toHaveLength(1);

    // Cross-space read tools: Coach legge stato nutrizionale; Nutrizionista legge schedule di domani
    const coachNutrRes = await execTool(
      findTool(coachTools, "diet_get_nutrition_state"),
      "tc-7",
      { date: "2026-12-09" },
    );
    const coachNutr = parseToolJson(coachNutrRes);
    expect(coachNutr.todayConsumed.kcal).toBe(expectedKcal);

    const dietSchedRes = await execTool(
      findTool(dietTools, "gym_get_today_schedule"),
      "tc-8",
      { date: "2026-12-10" },
    );
    const dietSched = parseToolJson(dietSchedRes);
    expect(dietSched.isTrainingDay).toBe(true);
    expect(dietSched.muscleGroups).toContain("chest");
  });

  test("diet_calculate_recipe calcola e riscala con porzioni tonde coerenti con gli ingredienti", async () => {
    const h = createHarness();
    seedBaseFoods(h.db);
    const diet = createDietService({ db: h.db });
    const gym = createGymService({ db: h.db });

    const chicken = diet.searchFoods("user-a", { query: "pollo" })[0]!;
    const rice = diet.searchFoods("user-a", { query: "riso" })[0]!;

    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", []),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const calcTool = dietTools.find((t) => t.name === "diet_calculate_recipe")!;

    const res = await execTool(calcTool, "tc-calc", {
      ingredients: [
        { foodId: chicken.id, grams: 150, scalable: true },
        { foodId: rice.id, grams: 80, scalable: true },
      ],
      targetKcal: 650,
      gramStep: 5,
    });

    const parsed = parseToolJson(res);
    expect(parsed.scaled).toBe(true);
    for (const ing of parsed.ingredients) {
      expect(ing.grams % 5).toBe(0);
    }

    const expectedKcal = Math.round(
      (chicken.kcalPer100g * parsed.ingredients[0].grams +
        rice.kcalPer100g * parsed.ingredients[1].grams) /
        100,
    );
    expect(parsed.macros.totalKcal).toBe(expectedKcal);
  });

  test("REST /api/fitness/* end-to-end: workout live, suggest-load, nextSetSuggestion, recipes, checkins, foods", async () => {
    const h = createHarness();
    seedBaseFoods(h.db);
    const userRef: { instanceId: string | null } = { instanceId: "user-a" };
    const { app } = createAuthedTestApp(h.db, userRef);

    // 1. Crea esercizio
    const createExRes = await app.request("/api/fitness/exercises", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Squat Bilanciere",
        primaryMuscle: "quads",
        loadIncrementKg: 2.5,
      }),
    });
    expect(createExRes.status).toBe(201);
    const ex = await createExRes.json();

    // 2. Avvia workout e logga serie con RPE alto -> nextSetSuggestion riduce carico
    const woRes = await app.request("/api/fitness/workouts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Lower Body", status: "active" }),
    });
    expect(woRes.status).toBe(201);
    const wo = await woRes.json();

    const addExRes = await app.request(
      `/api/fitness/workouts/${wo.id}/exercises`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exerciseId: ex.id }),
      },
    );
    expect(addExRes.status).toBe(201);
    const added = await addExRes.json();
    expect(added.loadSuggestion.suggestedWeightKg).toBe(0);

    const setRes = await app.request(`/api/fitness/workouts/${wo.id}/sets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workoutExerciseId: added.workoutExercise.id,
        weightKg: 100,
        reps: 8,
        rpe: 9.5,
      }),
    });
    expect(setRes.status).toBe(201);
    const logged = await setRes.json();
    expect(logged.nextSetSuggestion).toBeDefined();
    expect(logged.nextSetSuggestion.suggestedWeightKg).toBeLessThan(100);

    const completeRes = await app.request(
      `/api/fitness/workouts/${wo.id}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionRpe: 9 }),
      },
    );
    expect(completeRes.status).toBe(200);

    // Verifica metrics e schedule cross-space
    const metricsRes = await app.request("/api/fitness/metrics");
    expect(metricsRes.status).toBe(200);
    const metrics = await metricsRes.json();
    expect(metrics.exercises).toHaveLength(1);
    expect(metrics.exercises[0].latestE1rmKg).toBeGreaterThan(100);

    // Foods & checkins
    const foodsRes = await app.request("/api/fitness/foods?q=pollo");
    expect(foodsRes.status).toBe(200);
    expect((await foodsRes.json()).length).toBeGreaterThan(0);

    const checkinRes = await app.request("/api/fitness/checkins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weightKg: 88.6, bfPct: 17.5 }),
    });
    expect(checkinRes.status).toBe(201);
  });
});
