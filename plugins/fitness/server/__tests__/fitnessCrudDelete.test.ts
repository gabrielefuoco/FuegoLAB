import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { GymTemplatePayload } from "@fuegolab/shared/fitness";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { confirmAction, createHitlRoutes, type HitlDatabase } from "@core/hitl";
import { AppError, errorHandler, jsonError } from "@core/http/errors";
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
import { todayIsoInRome } from "../tools/shared";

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

  cleanups.push(() => sqlite.close());
  return { sqlite, db, hitlDb: db as unknown as HitlDatabase };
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

/** Crea un esercizio + un template (con workout programmato) per `instanceId`. */
function seedTemplateWithPlannedWorkout(
  gym: ReturnType<typeof createGymService>,
  instanceId: string,
  opts: { name: string; scheduledFor?: string } = { name: "Upper A" },
) {
  const ex = gym.createExercise(instanceId, {
    name: `Panca ${instanceId}`,
    primaryMuscle: "chest",
  });
  const variant = ex.variants[0]!;
  const { template, scheduledWorkout } = gym.upsertTemplateSync(instanceId, {
    mode: "create",
    name: opts.name,
    items: [
      {
        exerciseId: ex.id,
        exerciseName: ex.name,
        variantId: variant.id,
        variantName: variant.name,
        orderIndex: 0,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        targetSets: 3,
      },
    ],
    scheduleWorkout: opts.scheduledFor
      ? { scheduledFor: opts.scheduledFor, title: opts.name }
      : null,
  } satisfies GymTemplatePayload);
  return { ex, template, scheduledWorkout };
}

describe("Fitness CRUD: eliminazione di schede e workout", () => {
  test("service: deleteTemplate elimina la scheda e LASCIA i workout già programmati (templateId -> null)", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const { template, scheduledWorkout } = seedTemplateWithPlannedWorkout(
      gym,
      "user-a",
      { name: "Upper A", scheduledFor: "2026-12-20" },
    );

    expect(scheduledWorkout?.templateId).toBe(template.id);

    const deleted = gym.deleteTemplate("user-a", template.id);
    expect(deleted.templateId).toBe(template.id);
    expect(deleted.name).toBe("Upper A");
    // Scelta di prodotto: la sessione in calendario resta, perde solo il collegamento.
    expect(deleted.keptPlannedWorkouts).toBe(1);

    expect(gym.listTemplates("user-a")).toHaveLength(0);
    const planned = gym.listWorkouts("user-a", { status: "planned" });
    expect(planned).toHaveLength(1);
    expect(planned[0]!.id).toBe(scheduledWorkout!.id);
    expect(planned[0]!.templateId).toBeNull();
  });

  test("service: deleteTemplate su scheda di un'altra istanza o inesistente -> NOT_FOUND 404", () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const { template } = seedTemplateWithPlannedWorkout(gym, "user-b", {
      name: "Scheda di Bob",
    });

    for (const [instanceId, templateId] of [
      ["user-a", template.id],
      ["user-a", "non-esiste"],
    ] as const) {
      let caught: unknown = null;
      try {
        gym.deleteTemplate(instanceId, templateId);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe("NOT_FOUND");
      expect((caught as AppError).status).toBe(404);
    }

    // La scheda di Bob è ancora lì.
    expect(gym.listTemplates("user-b")).toHaveLength(1);
  });

  test("REST: DELETE /fitness/templates/:id -> 200 {ok:true}, poi 404; scheda altrui -> 404", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const { template } = seedTemplateWithPlannedWorkout(gym, "user-a");
    const { template: bobTemplate } = seedTemplateWithPlannedWorkout(
      gym,
      "user-b",
      { name: "Scheda di Bob" },
    );

    const userRef: { instanceId: string | null } = { instanceId: "user-a" };
    const { app } = createAuthedTestApp(h.db, userRef);

    const crossRes = await app.request(
      `/api/fitness/templates/${bobTemplate.id}?instance=user-a`,
      { method: "DELETE" },
    );
    expect(crossRes.status).toBe(404);
    expect((await crossRes.json()).code).toBe("NOT_FOUND");

    const res = await app.request(
      `/api/fitness/templates/${template.id}?instance=user-a`,
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const again = await app.request(
      `/api/fitness/templates/${template.id}?instance=user-a`,
      { method: "DELETE" },
    );
    expect(again.status).toBe(404);

    // GET /templates non la restituisce più
    const listRes = await app.request("/api/fitness/templates?instance=user-a");
    expect(await listRes.json()).toEqual([]);
  });

  test("REST: DELETE /fitness/workouts/:id elimina anche un workout COMPLETATO", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const userRef: { instanceId: string | null } = { instanceId: "user-a" };
    const { app } = createAuthedTestApp(h.db, userRef);

    const wo = gym.startOrCreateWorkout("user-a", {
      title: "Push completata",
      status: "active",
    });
    gym.completeWorkout("user-a", wo.id, { sessionRpe: 8 });
    expect(gym.listWorkouts("user-a", { status: "completed" })).toHaveLength(1);

    const res = await app.request(
      `/api/fitness/workouts/${wo.id}?instance=user-a`,
      { method: "DELETE" },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(gym.listWorkouts("user-a", { status: "completed" })).toHaveLength(0);
  });

  test("tool: gym_list_templates e gym_list_workouts leggono dal service (stessa istanza)", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const { template, scheduledWorkout } = seedTemplateWithPlannedWorkout(
      gym,
      "user-a",
      { name: "Upper A", scheduledFor: "2026-12-20" },
    );
    seedTemplateWithPlannedWorkout(gym, "user-b", { name: "Scheda di Bob" });
    const completed = gym.startOrCreateWorkout("user-a", {
      title: "Lower completata",
      status: "active",
    });
    gym.completeWorkout("user-a", completed.id, {});

    const tools = createGymCoachTools(
      makeToolContext("user-a", "gym-coach", []),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const find = (name: string) => tools.find((t) => t.name === name)!;

    const tplJson = parseToolJson(
      await execTool(find("gym_list_templates"), "tc-lt", {}),
    );
    expect(tplJson.total).toBe(1);
    expect(tplJson.templates[0].id).toBe(template.id);
    expect(tplJson.templates[0].name).toBe("Upper A");
    expect(tplJson.templates[0].itemCount).toBe(1);
    expect(tplJson.templates[0].items[0].exerciseName).toContain("Panca");
    expect(tplJson.templates[0].items[0].targetSets).toBe(3);

    const filtered = parseToolJson(
      await execTool(find("gym_list_templates"), "tc-lt2", {
        nameContains: "upper",
      }),
    );
    expect(filtered.total).toBe(1);

    const plannedJson = parseToolJson(
      await execTool(find("gym_list_workouts"), "tc-lw", {
        status: "planned",
      }),
    );
    expect(plannedJson.total).toBe(1);
    expect(plannedJson.workouts[0].id).toBe(scheduledWorkout!.id);
    expect(plannedJson.workouts[0].status).toBe("planned");
    expect(plannedJson.workouts[0].scheduledFor).toBe("2026-12-20");

    const completedJson = parseToolJson(
      await execTool(find("gym_list_workouts"), "tc-lw2", {
        status: "completed",
      }),
    );
    expect(completedJson.total).toBe(1);
    expect(completedJson.workouts[0].title).toBe("Lower completata");

    const allJson = parseToolJson(
      await execTool(find("gym_list_workouts"), "tc-lw3", {}),
    );
    expect(allJson.total).toBe(2);
  });

  test("tool gym_propose_delete: risolve per nome, segnala ambiguità e inesistente, non scrive nulla", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const { template } = seedTemplateWithPlannedWorkout(gym, "user-a", {
      name: "Upper A",
    });
    seedTemplateWithPlannedWorkout(gym, "user-a", { name: "Upper B" });

    const emitted: PendingAction[] = [];
    const tools = createGymCoachTools(
      makeToolContext("user-a", "gym-coach", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const find = (name: string) => tools.find((t) => t.name === name)!;

    // Nome ambiguo: nessuna card, elenco candidati
    const ambiguous = parseToolJson(
      await execTool(find("gym_propose_delete"), "tc-d1", {
        kind: "template",
        name: "Upper",
      }),
    );
    expect(ambiguous.status).toBe("ambiguous");
    expect(ambiguous.candidates).toHaveLength(2);
    expect(emitted).toHaveLength(0);

    // Inesistente: errore chiaro con i nomi presenti
    const missing = parseToolJson(
      await execTool(find("gym_propose_delete"), "tc-d2", {
        kind: "template",
        name: "Gambe",
      }),
    );
    expect(missing.status).toBe("error");
    expect(missing.message).toContain("Upper A");

    // Nome univoco -> card pending, template ancora nel DB
    const ok = parseToolJson(
      await execTool(find("gym_propose_delete"), "tc-d3", {
        kind: "template",
        name: "Upper A",
      }),
    );
    expect(ok.status).toBe("pending_user_confirmation");
    expect(ok.actionType).toBe("gym.delete");
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.payload).toMatchObject({
      kind: "template",
      templateId: template.id,
      name: "Upper A",
    });
    expect(gym.listTemplates("user-a")).toHaveLength(2);

    // Per id: workout inesistente -> errore
    const badWorkout = parseToolJson(
      await execTool(find("gym_propose_delete"), "tc-d4", {
        kind: "workout",
        id: "nope",
      }),
    );
    expect(badWorkout.status).toBe("error");
  });

  test("HITL gym.delete: la conferma elimina scheda (workout programmato resta) e workout completato", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const fitnessApp = createFitnessBackendApp({ db: h.db });
    const { template, scheduledWorkout } = seedTemplateWithPlannedWorkout(
      gym,
      "user-a",
      { name: "Upper A", scheduledFor: "2026-12-21" },
    );
    const completed = gym.startOrCreateWorkout("user-a", {
      title: "Lower completata",
      status: "active",
    });
    gym.completeWorkout("user-a", completed.id, {});

    const emitted: PendingAction[] = [];
    const tools = createGymCoachTools(
      makeToolContext("user-a", "gym-coach", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const find = (name: string) => tools.find((t) => t.name === name)!;

    await execTool(find("gym_propose_delete"), "tc-del-1", {
      kind: "template",
      id: template.id,
    });
    await execTool(find("gym_propose_delete"), "tc-del-2", {
      kind: "workout",
      name: "Lower completata",
    });
    expect(emitted).toHaveLength(2);

    const getApp = (appId: string) =>
      appId === "fitness" ? fitnessApp : undefined;

    const c1 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[0]!.id,
        editedPayload: emitted[0]!.payload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(c1.status).toBe("confirmed");
    expect(c1.result).toMatchObject({
      kind: "template",
      templateId: template.id,
      name: "Upper A",
      keptPlannedWorkouts: 1,
    });
    expect(gym.listTemplates("user-a")).toHaveLength(0);
    expect(gym.getWorkout("user-a", scheduledWorkout!.id).templateId).toBeNull();

    const c2 = await confirmAction(
      {
        userId: "user-a",
        actionId: emitted[1]!.id,
        editedPayload: emitted[1]!.payload,
      },
      { database: h.hitlDb, getApp },
    );
    expect(c2.status).toBe("confirmed");
    expect(c2.result).toMatchObject({
      kind: "workout",
      workoutId: completed.id,
      title: "Lower completata",
    });
    expect(gym.listWorkouts("user-a", { status: "completed" })).toHaveLength(0);
  });

  test("prompt: gym-coach dichiara lettura/eliminazione e il divieto di dire «non salvato» senza rileggere", () => {
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_list_templates");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_list_workouts");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_propose_delete");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("non è stato salvato");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("Esiti delle card HITL");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("giorni/settimana");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("senza parametro");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("oggi");
  });
});

describe("Nutrizionista: diet_get_nutrition_state senza data = oggi", () => {
  test("senza parametro date restituisce i log di oggi (data ISO di Roma)", async () => {
    const h = createHarness();
    const gym = createGymService({ db: h.db });
    const diet = createDietService({ db: h.db });
    const today = todayIsoInRome();

    diet.logMealSync("user-a", {
      date: today,
      mealSlot: "lunch",
      description: "Pranzo di oggi",
      adherence: "on_plan",
      kcal: 600,
      proteinG: 45,
      carbsG: 60,
      fatG: 18,
    });
    // Un pasto di un altro giorno: non deve entrare in «oggi».
    diet.logMealSync("user-a", {
      date: "2026-12-11",
      mealSlot: "dinner",
      description: "Cena vecchia",
      adherence: "on_plan",
      kcal: 500,
      proteinG: 30,
      carbsG: 40,
      fatG: 15,
    });

    const emitted: PendingAction[] = [];
    const dietTools = createDietitianTools(
      makeToolContext("user-a", "dietitian", emitted),
      { gymService: gym, dietService: diet, database: h.hitlDb },
    );
    const tool = dietTools.find((t) => t.name === "diet_get_nutrition_state")!;

    const state = parseToolJson(await execTool(tool, "tc-state", {}));
    expect(state.todayLogs).toHaveLength(1);
    expect(state.todayLogs[0].description).toBe("Pranzo di oggi");
    expect(state.todayConsumed.kcal).toBe(600);
  });
});
