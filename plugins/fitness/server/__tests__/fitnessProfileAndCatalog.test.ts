import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  FitnessProfileUpsertPayload,
  FitnessProfileUpsertResult,
} from "@fuegolab/shared/fitness";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import {
  confirmAction,
  createHitlRoutes,
  type HitlDatabase,
} from "@core/hitl";
import { AppError, errorHandler, jsonError } from "@core/http/errors";
import type { ToolContext } from "@core/registry/types";
import {
  DIETITIAN_SYSTEM_PROMPT,
  FITNESS_EXERCISES_CATALOG,
  MUSCLE_GROUPS,
  createDietService,
  createDietitianTools,
  createFitnessBackendApp,
  createFitnessService,
  createGymCoachTools,
  createGymService,
  seedExercisesForUser,
  type FitnessDatabase,
} from "../index";
import * as fitnessSchema from "../schema";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function createHarness() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date("2026-12-09T12:00:00Z");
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
      agentId: "dietitian",
      title: "Onboarding",
      piSessionPath: "/tmp/chat-1.jsonl",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  cleanups.push(() => sqlite.close());

  return {
    sqlite,
    db,
    hitlDb: db as unknown as HitlDatabase,
    now: () => now,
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

describe("Ticket 033 — fitnessService: profilo, validazione range, completezza e TDEE", () => {
  test("profilo mancante o incompleto -> estimateProfileTdee non lancia e restituisce esito tipizzato", () => {
    const h = createHarness();
    const fitness = createFitnessService({ db: h.db, now: h.now });

    // Utente senza profilo
    expect(fitness.getProfile("user-a")).toBeNull();
    const emptyComp = fitness.profileCompleteness(null);
    expect(emptyComp.hasProfile).toBe(false);
    expect(emptyComp.complete).toBe(false);
    expect(emptyComp.missingRequired).toContain("currentWeightKg");
    expect(emptyComp.missingRequired).toContain("heightCm");
    expect(emptyComp.missingRequired).toContain("birthYear");
    expect(emptyComp.nextFieldToAsk).toBe("sex");

    const missingTdee = fitness.estimateProfileTdee(null);
    expect(missingTdee.ok).toBe(false);
    if (!missingTdee.ok) {
      expect(missingTdee.reason).toBe("missing_profile");
      expect(missingTdee.message.toLowerCase()).toContain("manca il profilo");
    }

    // Profilo parziale (solo peso, mancano altezza e anno di nascita)
    const partial = fitness.upsertProfile("user-a", { currentWeightKg: 90 });
    expect(partial.estimatedTdeeKcal).toBeNull();

    const partialComp = fitness.profileCompleteness(partial);
    expect(partialComp.hasProfile).toBe(true);
    expect(partialComp.complete).toBe(false);
    expect(partialComp.missingRequired).toEqual(["birthYear", "heightCm"]);
    expect(partialComp.nextFieldToAsk).toBe("birthYear");

    const partialTdee = fitness.estimateProfileTdee(partial);
    expect(partialTdee.ok).toBe(false);
    if (!partialTdee.ok) {
      expect(partialTdee.reason).toBe("insufficient_data");
      expect(partialTdee.missingFields).toEqual(["birthYear", "heightCm"]);
      expect(partialTdee.message.toLowerCase()).toContain("dati insufficienti");
    }
  });

  test("profilo completo sul caso noto (90 kg, 19% BF, 8000 passi, sedentario, 4x75 min) -> 2952 kcal; senza BF -> fallback Mifflin 2887 kcal", () => {
    const h = createHarness();
    const fitness = createFitnessService({ db: h.db, now: h.now });

    const saved = fitness.upsertProfile("user-a", {
      sex: "m",
      birthYear: 1997,
      heightCm: 180,
      currentWeightKg: 90,
      estimatedBfPct: 19,
      avgDailySteps: 8000,
      workActivity: "sedentary",
      weeklyWorkouts: 4,
      avgWorkoutMinutes: 75,
      goalType: "cut",
    });

    expect(saved.estimatedTdeeKcal).toBe(2952);
    const comp = fitness.profileCompleteness(saved);
    expect(comp.complete).toBe(true);
    expect(comp.missingRequired).toEqual([]);
    expect(comp.tdeeFormulaAvailable).toBe("katch_mcardle");

    // Utente dice 'non lo so' per BF -> null -> fallback Mifflin-St Jeor (2887 kcal)
    const noBf = fitness.upsertProfile("user-a", { estimatedBfPct: null });
    expect(noBf.estimatedBfPct).toBeNull();
    expect(noBf.estimatedTdeeKcal).toBe(2887);
    expect(fitness.profileCompleteness(noBf).tdeeFormulaAvailable).toBe(
      "mifflin_st_jeor",
    );
  });

  test("valori fuori range -> AppError VALIDATION che nomina esplicitamente il campo", () => {
    const h = createHarness();
    const fitness = createFitnessService({ db: h.db, now: h.now });

    const invalidCases: Array<{
      patch: Record<string, unknown>;
      expectedField: string;
    }> = [
      { patch: { currentWeightKg: 25 }, expectedField: "currentWeightKg" },
      { patch: { currentWeightKg: 350 }, expectedField: "currentWeightKg" },
      { patch: { heightCm: 110 }, expectedField: "heightCm" },
      { patch: { heightCm: 245 }, expectedField: "heightCm" },
      { patch: { estimatedBfPct: 2 }, expectedField: "estimatedBfPct" },
      { patch: { estimatedBfPct: 65 }, expectedField: "estimatedBfPct" },
      { patch: { avgDailySteps: -10 }, expectedField: "avgDailySteps" },
      { patch: { avgDailySteps: 60000 }, expectedField: "avgDailySteps" },
      { patch: { weeklyWorkouts: 15 }, expectedField: "weeklyWorkouts" },
    ];

    for (const c of invalidCases) {
      let caught: unknown = null;
      try {
        fitness.upsertProfile("user-a", c.patch as any);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe("VALIDATION");
      expect((caught as AppError).status).toBe(400);
      expect((caught as AppError).message).toContain(c.expectedField);
    }
  });
});

describe("Ticket 033 — Catalogo esercizi e seed idempotente", () => {
  test("il catalogo contiene 40-60 esercizi che coprono tutti i 9 gruppi muscolari senza gruppi vuoti e con variante Standard 1.0", () => {
    expect(FITNESS_EXERCISES_CATALOG.length).toBeGreaterThanOrEqual(40);
    expect(FITNESS_EXERCISES_CATALOG.length).toBeLessThanOrEqual(60);
    expect(MUSCLE_GROUPS).toHaveLength(9);

    const countsByGroup = new Map<string, number>();
    for (const g of MUSCLE_GROUPS) {
      countsByGroup.set(g, 0);
    }

    for (const ex of FITNESS_EXERCISES_CATALOG) {
      expect(countsByGroup.has(ex.primaryMuscle)).toBe(true);
      countsByGroup.set(
        ex.primaryMuscle,
        (countsByGroup.get(ex.primaryMuscle) ?? 0) + 1,
      );
      expect(ex.defaultRepMin).toBeLessThanOrEqual(ex.defaultRepTarget);
      expect(ex.defaultRepTarget).toBeLessThanOrEqual(ex.defaultRepMax);
      expect([1.25, 2, 2.5]).toContain(ex.loadIncrementKg);
    }

    for (const [group, count] of countsByGroup.entries()) {
      expect(count).toBeGreaterThan(0);
      expect(group.length).toBeGreaterThan(0);
    }
  });

  test("seed:exercises rilanciato due volte non duplica; esercizi custom coesistono senza duplicazioni; isolamento per utente", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db, now: h.now });

    const first = seedExercisesForUser("user-a", h.db, h.now());
    expect(first.inserted).toBe(FITNESS_EXERCISES_CATALOG.length);
    expect(first.skipped).toBe(0);

    // Recupero di default del catalogo (ticket 233): fondamentali col bilanciere 2:30,
    // isolamento 1:30.
    const seeded = gym.listExercises("user-a");
    expect(seeded.find((e) => e.name === "Panca Piana Bilanciere")?.restSeconds).toBe(
      150,
    );
    expect(seeded.find((e) => e.name === "Curl Bilanciere")?.restSeconds).toBe(90);

    // Aggiunge un esercizio custom dell'utente + uno con lo stesso nome di un esercizio di catalogo
    const custom = gym.createExercise("user-a", {
      name: "Panca Presa Stretta Custom",
      primaryMuscle: "triceps",
      secondaryMuscles: ["chest"],
      equipment: "barbell",
      loadIncrementKg: 2.5,
    });
    expect(custom.variants[0]?.name).toBe("Standard");
    expect(custom.variants[0]?.leverageFactor).toBe(1.0);

    // Rilancio seed: non duplica nulla e preserva il custom
    const second = seedExercisesForUser("user-a", h.db, h.now());
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(FITNESS_EXERCISES_CATALOG.length);

    const listA = gym.listExercises("user-a");
    expect(listA).toHaveLength(FITNESS_EXERCISES_CATALOG.length + 1);
    for (const ex of listA) {
      const defVar = ex.variants.find((v) => v.isDefault && v.name === "Standard");
      expect(defVar).toBeDefined();
      expect(defVar?.leverageFactor).toBe(1.0);
    }

    // Utente B parte da 0, ma al primo accesso (listExercises) riceve il suo catalogo seedato
    const rawBeforeB = (h.db as any)
      .select()
      .from(fitnessSchema.exercises)
      .where(eq(fitnessSchema.exercises.instanceId, "user-b"))
      .all();
    expect(rawBeforeB).toHaveLength(0);

    const listB = gym.listExercises("user-b", { muscle: "chest" });
    expect(listB.length).toBeGreaterThan(0);
    expect(listB.every((e) => e.primaryMuscle === "chest")).toBe(true);

    // Coach può mostrare gli esercizi per ogni gruppo muscolare
    const coachTools = createGymCoachTools(
      makeToolContext("user-b", "gym-coach", []),
      { gymService: gym, database: h.hitlDb },
    );
    const listTool = coachTools.find((t) => t.name === "gym_list_exercises")!;
    expect(listTool).toBeDefined();
  });
});

describe("Ticket 033 — Tool HITL diet_propose_profile_setup, prompt e guardia profilo mancante", () => {
  test("diet_propose_profile_setup crea pending senza scrivere; conferma crea il profilo e valorizza TDEE (anche con 'non lo so' sulla BF)", async () => {
    const h = createHarness();
    const fitness = createFitnessService({ db: h.db, now: h.now });
    const diet = createDietService({ db: h.db, now: h.now });
    const gym = createGymService({ db: h.db, now: h.now });
    const fitnessApp = createFitnessBackendApp({ db: h.db, now: h.now });

    const emitted: PendingAction[] = [];
    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", emitted),
      {
        gymService: gym,
        dietService: diet,
        fitnessService: fitness,
        database: h.hitlDb,
      },
    );

    const stateTool = dietTools.find((t) => t.name === "diet_get_nutrition_state")!;
    const planTool = dietTools.find((t) => t.name === "diet_propose_plan_update")!;
    const profileTool = dietTools.find(
      (t) => t.name === "diet_propose_profile_setup",
    )!;

    // 1. Senza profilo: diet_get_nutrition_state espone profileCompleteness.hasProfile=false
    const initState = parseToolJson(await execTool(stateTool, "t-1", {}));
    expect(initState.profileCompleteness.hasProfile).toBe(false);
    expect(initState.profileCompleteness.complete).toBe(false);

    // 2. Senza profilo: diet_propose_plan_update risponde con messaggio chiaro invece di dividere per zero
    const planErr = parseToolJson(
      await execTool(planTool, "t-2", {
        mode: "create",
        name: "Cut Test",
        goalType: "cut",
      }),
    );
    expect(planErr.status).toBe("error");
    expect(planErr.message.toLowerCase()).toContain("manca il profilo");
    expect(emitted).toHaveLength(0);

    // 3. Valore fuori range nel tool -> errore che nomina il campo, nessuna pending
    const invalidRes = parseToolJson(
      await execTool(profileTool, "t-3", { currentWeightKg: 450 }),
    );
    expect(invalidRes.status).toBe("error");
    expect(invalidRes.message).toContain("currentWeightKg");
    expect(emitted).toHaveLength(0);

    // 4. Utente dice 'non lo so' sulla BF -> bfUnknown: true -> pending HITL con Mifflin (2887 kcal), 0 righe in DB
    const proposeRes = parseToolJson(
      await execTool(profileTool, "t-4", {
        sex: "m",
        birthYear: 1997,
        heightCm: 180,
        currentWeightKg: 90,
        bfUnknown: true,
        avgDailySteps: 8000,
        workActivity: "sedentary",
        weeklyWorkouts: 4,
        avgWorkoutMinutes: 75,
        goalType: "cut",
      }),
    );
    expect(proposeRes.status).toBe("pending_user_confirmation");
    expect(proposeRes.actionType).toBe("fitness.profile_upsert");
    expect(proposeRes.tdeeEstimate.ok).toBe(true);
    expect(proposeRes.tdeeEstimate.formula).toBe("mifflin_st_jeor");
    expect(proposeRes.tdeeEstimate.tdeeKcal).toBe(2887);
    expect(fitness.getProfile("user-a")).toBeNull();
    expect(emitted).toHaveLength(1);

    // 5. Conferma HITL -> profilo salvato e TDEE valorizzato
    const getApp = (appId: string) =>
      appId === "fitness" ? fitnessApp : undefined;
    const confirmed = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[0]!.id,
        editedPayload: emitted[0]!.payload as FitnessProfileUpsertPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    const result = confirmed.result as FitnessProfileUpsertResult;
    expect(result.estimatedTdeeKcal).toBe(2887);
    expect(result.complete).toBe(true);

    const saved = fitness.getProfile("user-a");
    expect(saved).not.toBeNull();
    expect(saved?.estimatedBfPct).toBeNull();
    expect(saved?.estimatedTdeeKcal).toBe(2887);

    // 6. Aggiornamento con BF 19% -> Katch-McArdle 2952 kcal
    const proposeKm = parseToolJson(
      await execTool(profileTool, "t-5", { estimatedBfPct: 19 }),
    );
    expect(proposeKm.tdeeEstimate.tdeeKcal).toBe(2952);
    expect(proposeKm.tdeeEstimate.formula).toBe("katch_mcardle");
    expect(fitness.getProfile("user-a")?.estimatedTdeeKcal).toBe(2887);

    await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[1]!.id,
        editedPayload: emitted[1]!.payload as FitnessProfileUpsertPayload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(fitness.getProfile("user-a")?.estimatedTdeeKcal).toBe(2952);

    // 7. Prompt Nutrizionista: onboarding con i moduli (ticket 236), card del profilo,
    //    divieto di inventare BF/TDEE.
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("profileCompleteness");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("propose_form");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("moduli");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("diet_propose_profile_setup");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("non inventare");
  });

  test("REST GET /fitness/profile/completeness e PUT /fitness/profile validano i range", async () => {
    const h = createHarness();
    const fitnessApp = createFitnessBackendApp({
      db: h.db,
      now: h.now,
      resolveInstance: () => "user-a",
    });
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);

    const api = new Hono<AppEnv>();
    api.use("*", async (c, next) => {
      c.set("user", {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        image: null,
        accentColor: "blue",
        createdAt: h.now(),
        updatedAt: h.now(),
      } as SessionUser);
      return next();
    });
    api.route(
      "/",
      createHitlRoutes({
        database: h.hitlDb,
        getApp: (appId) => (appId === "fitness" ? fitnessApp : undefined),
      }),
    );
    fitnessApp.mountRoutes(api);
    app.route("/api", api);

    const compBefore = await app.request("/api/fitness/profile/completeness");
    expect(compBefore.status).toBe(200);
    const beforeJson = await compBefore.json();
    expect(beforeJson.completeness.hasProfile).toBe(false);

    const badPut = await app.request("/api/fitness/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentWeightKg: 20 }),
    });
    expect(badPut.status).toBe(400);

    const okPut = await app.request("/api/fitness/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sex: "m",
        birthYear: 1997,
        heightCm: 180,
        currentWeightKg: 90,
        estimatedBfPct: 19,
        avgDailySteps: 8000,
        workActivity: "sedentary",
        weeklyWorkouts: 4,
        avgWorkoutMinutes: 75,
        goalType: "cut",
      }),
    });
    expect(okPut.status).toBe(200);
    const saved = await okPut.json();
    expect(saved.estimatedTdeeKcal).toBe(2952);
  });
});
