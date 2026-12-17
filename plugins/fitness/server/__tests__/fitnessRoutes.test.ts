import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { createHitlRoutes, type HitlDatabase } from "@core/hitl";
import { errorHandler, jsonError } from "@core/http/errors";
import { createFitnessBackendApp, type FitnessDatabase } from "../index";
import * as fitnessSchema from "../schema";
import { seedBaseFoods } from "../seed/seedBase";

/**
 * Rotte fitness migrate a `defineRoute` (ticket 135): una con path param,
 * una con body e una con query. Verificano che il wiring post-split risponda
 * con gli stessi status e che la validazione automatica produca
 * `400 VALIDATION` con `details`.
 */
const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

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

function createApp() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });
  cleanups.push(() => sqlite.close());

  const now = new Date();
  (db as any)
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
  db.insert(coreSchema.instances)
    .values({ id: "user-a", appId: "fitness", name: "Palestra", createdAt: now })
    .run();
  seedBaseFoods(db);

  const fitnessApp = createFitnessBackendApp({
    db,
    resolveInstance: ({ userId }) => userId,
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const instanceId = c.req.header("x-test-user");
    if (!instanceId) {
      return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    }
    c.set("user", makeFakeUser(instanceId));
    return next();
  });
  api.route(
    "/",
    createHitlRoutes({
      database: db as unknown as HitlDatabase,
      getApp: (appId) => (appId === "fitness" ? fitnessApp : undefined),
    }),
  );
  fitnessApp.mountRoutes(api);
  app.route("/api", api);

  return { app, db };
}

const AUTH = { "x-test-user": "user-a" };
const JSON_HEADERS = { ...AUTH, "Content-Type": "application/json" };

interface ErrorBody {
  code: string;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

describe("fitness routes migrate a defineRoute (ticket 135)", () => {
  test("PATCH /exercises/:id — path param + body", async () => {
    const { app } = createApp();

    const created = await app.request("/api/fitness/exercises", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name: "Panca", primaryMuscle: "chest" }),
    });
    expect(created.status).toBe(201);
    const exercise = (await created.json()) as { id: string };

    const ok = await app.request(`/api/fitness/exercises/${exercise.id}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ defaultRepTarget: 8 }),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { defaultRepTarget: number }).defaultRepTarget).toBe(8);

    // body fuori range -> 400 VALIDATION con details sul campo
    const badBody = await app.request(`/api/fitness/exercises/${exercise.id}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ defaultRepTarget: 99 }),
    });
    expect(badBody.status).toBe(400);
    const badBodyJson = (await badBody.json()) as ErrorBody;
    expect(badBodyJson.code).toBe("VALIDATION");
    expect(badBodyJson.details?.[0]?.path).toBe("/defaultRepTarget");

    // JSON malformato -> 400 con il messaggio storico
    const broken = await app.request(`/api/fitness/exercises/${exercise.id}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: "{ nope",
    });
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as ErrorBody).message).toBe(
      "Corpo JSON non valido",
    );

    // id inesistente non è un errore di validazione: resta il 404 del servizio
    const missing = await app.request("/api/fitness/exercises/nope", {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name: "X" }),
    });
    expect(missing.status).toBe(404);
  });

  test("POST /workouts — body validato e campo extra rifiutato", async () => {
    const { app } = createApp();

    const ok = await app.request("/api/fitness/workouts", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ title: "Lower Body", status: "active" }),
    });
    expect(ok.status).toBe(201);

    const extra = await app.request("/api/fitness/workouts", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ title: "Lower Body", instanceId: "user-b" }),
    });
    expect(extra.status).toBe(400);
    const extraJson = (await extra.json()) as ErrorBody;
    expect(extraJson.code).toBe("VALIDATION");
    expect(extraJson.details?.length).toBeGreaterThan(0);

    const badStatus = await app.request("/api/fitness/workouts", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ status: "done" }),
    });
    expect(badStatus.status).toBe(400);
  });

  test("GET /foods — query convertita e validata", async () => {
    const { app } = createApp();

    const ok = await app.request("/api/fitness/foods?q=pollo&limit=5", {
      headers: AUTH,
    });
    expect(ok.status).toBe(200);
    expect(Array.isArray(await ok.json())).toBe(true);

    const badLimit = await app.request("/api/fitness/foods?limit=999", {
      headers: AUTH,
    });
    expect(badLimit.status).toBe(400);
    const badLimitJson = (await badLimit.json()) as ErrorBody;
    expect(badLimitJson.code).toBe("VALIDATION");
    expect(badLimitJson.details?.[0]?.path).toBe("/limit");

    const badPrepState = await app.request(
      "/api/fitness/foods?prepState=boiled",
      { headers: AUTH },
    );
    expect(badPrepState.status).toBe(400);
    const badPrepJson = (await badPrepState.json()) as ErrorBody;
    expect(badPrepJson.details?.[0]?.path).toBe("/prepState");

    // barcode non valido: mappato da mapError, non dalla validazione generica
    const badBarcode = await app.request("/api/fitness/foods?barcode=abc", {
      headers: AUTH,
    });
    expect([400, 429, 502]).toContain(badBarcode.status);
    expect(((await badBarcode.json()) as ErrorBody).code).not.toBeUndefined();
  });

  test("senza auth resta 401 (il middleware precede defineRoute)", async () => {
    const { app } = createApp();
    const res = await app.request("/api/fitness/foods?q=pollo");
    expect(res.status).toBe(401);
  });
});
