import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { eq, getTableName, type Table } from "drizzle-orm";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { errorHandler } from "@core/http/errors";
import { createFitnessBackendApp } from "@plugins/fitness/server/index";
import { proposePendingAction } from "@core/hitl/propose";
import * as fitnessSchema from "@plugins/fitness/server/schema";
import { seedBaseFoods } from "@plugins/fitness/server/seed/seedBase";
import { createInstanceResolver } from "@core/instances";
import { CORE_PLUGIN_TABLES, createScopedPluginDb } from "../scopedDb";

/**
 * L'app **vera** dietro lo scoped db (ticket 134): il confine non deve cambiare il
 * comportamento dei service. La tabella di verità è `fitnessSchema`: se un service scrive su
 * una tabella che il plugin non dichiara, qui arriva `TABLE_BOUNDARY_VIOLATION` invece di un
 * `SQLITE_CONSTRAINT` a caso in produzione.
 */

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../drizzle");

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function fakeUser(id: string): SessionUser {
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

function createFitnessApi() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  cleanups.push(() => sqlite.close());

  const raw = drizzle(sqlite, { schema });
  migrate(raw, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  raw
    .insert(coreSchema.user)
    .values({
      id: "user-a",
      name: "Alice",
      email: "alice@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  // Istanza di default (id = user-a nei test) + risolutore dal db vero, come fa il core.
  raw
    .insert(coreSchema.instances)
    .values({ id: "user-a", appId: "fitness", name: "Palestra", createdAt: now })
    .run();
  seedBaseFoods(raw);

  // Come fa `createCore`: le tabelle dichiarate in `fitnessSchema`, nient'altro.
  const scoped = createScopedPluginDb(raw, "fitness", {
    // Come `createScopedApp`: tabelle del plugin + le tabelle core del contratto
    // (`pending_actions`, dove finiscono le proposte HITL).
    tables: [
      ...(Object.values(fitnessSchema) as Table[]).map((table) => getTableName(table)),
      ...CORE_PLUGIN_TABLES,
    ],
  });

  const fitnessApp = createFitnessBackendApp({
    db: scoped,
    resolveInstance: createInstanceResolver(raw as unknown as Parameters<typeof createInstanceResolver>[0]),
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    c.set("user", fakeUser("user-a"));
    await next();
  });
  fitnessApp.mountRoutes(api);
  app.route("/api", api);

  return { app, sqlite, raw, scoped };
}

const AUTH = { "x-test-user": "user-a" };
const JSON_HEADERS = { ...AUTH, "Content-Type": "application/json" };

describe("app reale sullo scoped db", () => {
  test("fitness: scritture e letture delle rotte restano dentro il confine dichiarato", async () => {
    const { app, sqlite, raw } = createFitnessApi();

    const createdExercise = await app.request("/api/fitness/exercises", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name: "Panca", primaryMuscle: "chest" }),
    });
    expect(createdExercise.status).toBe(201);
    const exercise = (await createdExercise.json()) as { id: string };

    const createdWorkout = await app.request("/api/fitness/workouts", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ title: "Lower Body", status: "active" }),
    });
    expect(createdWorkout.status).toBe(201);
    const workout = (await createdWorkout.json()) as { id: string };

    const addedExercise = await app.request(
      `/api/fitness/workouts/${workout.id}/exercises`,
      {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ exerciseId: exercise.id }),
      },
    );
    expect(addedExercise.status).toBeLessThan(300);

    // Letture e join (workout → esercizi → serie) passano il confine in sola lettura.
    expect((await app.request("/api/fitness/workouts", { headers: AUTH })).status).toBe(200);
    expect(
      (await app.request("/api/fitness/workouts/" + workout.id, { headers: AUTH })).status,
    ).toBe(200);
    expect(
      (await app.request("/api/fitness/foods?q=pollo&limit=5", { headers: AUTH })).status,
    ).toBe(200);

    // Cancellazione a cascata sulle proprie tabelle.
    const deleted = await app.request(`/api/fitness/workouts/${workout.id}`, {
      method: "DELETE",
      headers: AUTH,
    });
    expect(deleted.status).toBeLessThan(300);
    expect(raw.select().from(fitnessSchema.workouts).where(eq(fitnessSchema.workouts.id, workout.id)).all()).toEqual([]);
    expect(sqlite.query("SELECT COUNT(*) AS n FROM workout_exercises").get()).toEqual({ n: 0 });
  });

  test("un tool puo' proporre una card HITL: `pending_actions` e' nel confine", () => {
    const { raw, scoped } = createFitnessApi();
    const now = new Date();
    raw
      .insert(coreSchema.chatSessions)
      .values({
        id: "chat-a",
        userId: "user-a",
        appId: "fitness",
        agentId: "gym-coach",
        title: "x",
        piSessionPath: "user-a/fitness/gym-coach/chat-a",
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const { action } = proposePendingAction(
      {
        userId: "user-a",
        appId: "fitness",
        chatId: "chat-a",
        turnId: "turn-a",
        actionType: "diet.plan_patch",
        payload: { note: "prova" },
        // La proposta è dell'istanza (ticket 174): il confine pretende `instance_id`,
        // come lo passa il `ToolContext` dei tool veri.
        instanceId: "user-a",
        proposedBy: "user-a",
      },
      { database: scoped },
    );
    expect(action.id).toBeTruthy();
    expect(
      raw
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, action.id))
        .get(),
    ).toBeTruthy();

    // Le altre tabelle del core restano fuori dal confine.
    expect(() => scoped.insert(coreSchema.chatMessages)).toThrow(
      /TABLE_BOUNDARY_VIOLATION/,
    );
  });
});
