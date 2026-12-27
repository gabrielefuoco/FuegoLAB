import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { VBT_PROFILE_KEYS, type VbtProfile } from "@fuegolab/shared/fitness";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import { applyGuardedMigrations } from "@core/db/migrationGuard";
import * as coreSchema from "@core/db/schema";
import { errorHandler, jsonError } from "@core/http/errors";
import {
  CATALOG_VBT_PROFILES,
  FITNESS_EXERCISES_CATALOG,
  backfillCatalogVbtProfiles,
  createFitnessBackendApp,
  createGymService,
  resolveEffectiveVbtProfile,
  seedExercisesForInstance,
  vbtProfileForCatalogSlug,
  type FitnessDatabase,
} from "../index";
import * as fitnessSchema from "../schema";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);
const TARGET_TAG = "0031_fitness_vbt";

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function createMigratedHarness(stopBeforeTarget = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vbt-schema-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  let removed: Array<{ entry: JournalEntry; sql: string }> = [];
  if (stopBeforeTarget) {
    const idx = journal.entries.findIndex((e) => e.tag === TARGET_TAG);
    const tail = journal.entries.splice(idx);
    removed = tail.map((entry) => {
      const file = path.join(migrationsFolder, `${entry.tag}.sql`);
      const sql = fs.readFileSync(file, "utf8");
      fs.rmSync(file);
      return { entry, sql };
    });
    fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  }

  const dbPath = path.join(dir, "app.db");
  const sqlite = new Database(dbPath, { create: true });
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;

  cleanups.push(() => {
    try {
      sqlite.close(false);
    } catch {
      // già chiuso
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // WAL ancora bloccato su Windows
    }
  });

  applyGuardedMigrations(
    { sqlite, db: db as any },
    { dbPath, migrationsFolder },
  );

  const restoreTarget = () => {
    const current = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: JournalEntry[];
    };
    for (const item of removed) {
      fs.writeFileSync(
        path.join(migrationsFolder, `${item.entry.tag}.sql`),
        item.sql,
      );
      current.entries.push(item.entry);
    }
    fs.writeFileSync(journalPath, JSON.stringify(current, null, 2));
    return applyGuardedMigrations(
      { sqlite, db: db as any },
      { dbPath, migrationsFolder },
    );
  };

  return { sqlite, db, restoreTarget };
}

function seedTwoInstances(sqlite: Database) {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES
      ('user-a', 'Alice', 'alice@example.com', 1, 1, 1),
      ('user-b', 'Bob', 'bob@example.com', 1, 1, 1);
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('inst-a', 'fitness', 'Palestra A', 1),
      ('inst-b', 'fitness', 'Palestra B', 1);
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('inst-a', 'user-a', 'owner'),
      ('inst-b', 'user-b', 'owner');
  `);
}

function createApiApp(db: FitnessDatabase) {
  const fitnessApp = createFitnessBackendApp({
    db,
    resolveInstance: ({ userId }) => (userId === "user-b" ? "inst-b" : "inst-a"),
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    const now = new Date();
    c.set("user", {
      id: userId,
      name: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      image: null,
      accentColor: "blue",
      createdAt: now,
      updatedAt: now,
    } as SessionUser);
    return next();
  });
  fitnessApp.mountRoutes(api);
  app.route("/api", api);
  return app;
}

describe("Ticket 253 — mappatura seed esercizio → profilo VBT", () => {
  test("copre tutti i 6 profili, solo slug presenti in catalogo, e restituisce null per esercizi fuori mappa", () => {
    const catalogSlugs = new Set(FITNESS_EXERCISES_CATALOG.map((e) => e.slug));
    const coveredProfiles = new Set<VbtProfile>();

    for (const [slug, profile] of Object.entries(CATALOG_VBT_PROFILES)) {
      expect(catalogSlugs.has(slug)).toBe(true);
      expect(VBT_PROFILE_KEYS).toContain(profile);
      expect(vbtProfileForCatalogSlug(slug)).toBe(profile);
      coveredProfiles.add(profile);
    }

    expect(Array.from(coveredProfiles).sort()).toEqual(
      [...VBT_PROFILE_KEYS].sort(),
    );
    expect(Object.keys(CATALOG_VBT_PROFILES)).toHaveLength(20);

    // Esercizi fuori mappa / sconosciuti / chiavi prototipo -> null
    expect(vbtProfileForCatalogSlug("squat-bilanciere")).toBeNull();
    expect(vbtProfileForCatalogSlug("stacco-da-terra-bilanciere")).toBeNull();
    expect(vbtProfileForCatalogSlug("non-esiste")).toBeNull();
    expect(vbtProfileForCatalogSlug("toString")).toBeNull();
  });

  test("la migration 0031_fitness_vbt.sql riflette 1-a-1 CATALOG_VBT_PROFILES", () => {
    const sqlText = fs.readFileSync(
      path.join(MIGRATIONS_DIR, `${TARGET_TAG}.sql`),
      "utf8",
    );
    const regex =
      /WHEN 'cat:' \|\| `instance_id` \|\| ':([^']+)' THEN '([^']+)'/g;
    const fromSql: Record<string, string> = {};
    for (const match of sqlText.matchAll(regex)) {
      fromSql[match[1]!] = match[2]!;
    }
    expect(fromSql).toEqual(CATALOG_VBT_PROFILES);
  });

  test("la migration 0032_fitness_vbt_backfill_slug.sql riflette 1-a-1 CATALOG_VBT_PROFILES", () => {
    const sqlText = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "0032_fitness_vbt_backfill_slug.sql"),
      "utf8",
    );
    const regex = /SELECT '([^']+)' AS slug, '([^']+)' AS profile|UNION ALL SELECT '([^']+)', '([^']+)'/g;
    const fromSql: Record<string, string> = {};
    for (const m of sqlText.matchAll(regex)) {
      const slug = m[1] ?? m[3]!;
      const profile = m[2] ?? m[4]!;
      fromSql[slug] = profile;
    }
    expect(fromSql).toEqual(CATALOG_VBT_PROFILES);
  });

  test("backfillCatalogVbtProfiles sistema anche gli ID storici per slug", () => {
    const h = createMigratedHarness(false);
    seedTwoInstances(h.sqlite);
    h.sqlite.exec(`
      INSERT INTO exercises
        (id, instance_id, name, primary_muscle, secondary_muscles_json, equipment,
         default_rep_min, default_rep_max, default_rep_target, default_target_rpe,
         load_increment_kg, rest_seconds, archived, vbt_profile)
      VALUES
        ('cat:TenantKey9:military-press-bilanciere', 'inst-a', 'Military Press Bilanciere', 'shoulders', '[]', 'barbell', 5, 8, 6, 8, 2.5, 90, 0, NULL),
        ('cat:TenantKey9:squat-bilanciere', 'inst-a', 'Squat Bilanciere', 'quads', '[]', 'barbell', 5, 8, 6, 8, 2.5, 150, 0, NULL),
        ('cat:TenantKey9:pushdown-ai-cavi-corda', 'inst-b', 'Pushdown ai Cavi Corda', 'triceps', '[]', 'cable', 10, 15, 12, 8.5, 1.25, 90, 0, NULL);
    `);
    expect(backfillCatalogVbtProfiles(h.db)).toBe(2);
    const byId = new Map(
      (h.sqlite.query("SELECT id, vbt_profile FROM exercises").all() as Array<{ id: string; vbt_profile: string | null }>)
        .map((r) => [r.id, r.vbt_profile]),
    );
    expect(byId.get("cat:TenantKey9:military-press-bilanciere")).toBe("overhead_press");
    expect(byId.get("cat:TenantKey9:pushdown-ai-cavi-corda")).toBe("pushdown");
    expect(byId.get("cat:TenantKey9:squat-bilanciere")).toBeNull();
    expect(backfillCatalogVbtProfiles(h.db)).toBe(0);
  });

  test("seed di una nuova istanza assegna il profilo ai 20 slug in mappa e lascia null gli altri", () => {
    const h = createMigratedHarness(false);
    seedTwoInstances(h.sqlite);

    seedExercisesForInstance("inst-a", h.db, new Date("2026-12-27T10:00:00Z"));
    const rows = h.db
      .select()
      .from(fitnessSchema.exercises)
      .where(eq(fitnessSchema.exercises.instanceId, "inst-a"))
      .all();

    expect(rows).toHaveLength(FITNESS_EXERCISES_CATALOG.length);
    for (const row of rows) {
      const slug = row.id.replace(/^cat:inst-a:/, "");
      expect(row.vbtProfile).toBe(vbtProfileForCatalogSlug(slug));
    }
    // Verifica esplicita squat null e military press overhead_press
    expect(rows.find((r) => r.id === "cat:inst-a:squat-bilanciere")?.vbtProfile).toBeNull();
    expect(
      rows.find((r) => r.id === "cat:inst-a:military-press-bilanciere")?.vbtProfile,
    ).toBe("overhead_press");
  });
});

describe("Ticket 253 — migration 0031_fitness_vbt, backfill e vincoli DB", () => {
  test("backfill su DB esistente fermo a 0030: idempotente, non tocca custom omonimi né valori già impostati", () => {
    const h = createMigratedHarness(true);
    seedTwoInstances(h.sqlite);

    // Inserisce dati realistici pre-0031:
    // - 3 esercizi di catalogo in inst-a (military press, panca piana, squat)
    // - 1 esercizio custom OMONIMO a "Panca Piana Bilanciere" in inst-a
    // - 1 esercizio di catalogo in inst-b
    h.sqlite.exec(`
      INSERT INTO exercises
        (id, instance_id, name, primary_muscle, secondary_muscles_json, equipment,
         default_rep_min, default_rep_max, default_rep_target, default_target_rpe,
         load_increment_kg, rest_seconds, archived)
      VALUES
        ('cat:inst-a:military-press-bilanciere', 'inst-a', 'Military Press Bilanciere', 'shoulders', '[]', 'barbell', 5, 8, 6, 8, 2.5, 90, 0),
        ('cat:inst-a:panca-piana-bilanciere', 'inst-a', 'Panca Piana Bilanciere', 'chest', '[]', 'barbell', 5, 8, 6, 8, 2.5, 150, 0),
        ('cat:inst-a:squat-bilanciere', 'inst-a', 'Squat Bilanciere', 'quads', '[]', 'barbell', 5, 8, 6, 8, 2.5, 150, 0),
        ('custom-panca-uuid', 'inst-a', 'Panca Piana Bilanciere', 'chest', '[]', 'barbell', 6, 10, 8, 8, 2.5, 150, 0),
        ('cat:inst-b:pushdown-ai-cavi-corda', 'inst-b', 'Pushdown ai Cavi Corda', 'triceps', '[]', 'cable', 10, 15, 12, 8.5, 1.25, 90, 0),
        ('cat:TenantKey9:military-press-bilanciere', 'inst-a', 'Military Press Bilanciere', 'shoulders', '[]', 'barbell', 5, 8, 6, 8, 2.5, 90, 0),
        ('cat:TenantKey9:pushdown-ai-cavi-corda', 'inst-b', 'Pushdown ai Cavi Corda', 'triceps', '[]', 'cable', 10, 15, 12, 8.5, 1.25, 90, 0);
    `);

    const applied = h.restoreTarget();
    expect(applied.pending.map((p) => p.tag)).toEqual([
      TARGET_TAG,
      "0032_fitness_vbt_backfill_slug",
    ]);
    expect(applied.backup).not.toBeNull();

    const byId = new Map(
      (
        h.sqlite
          .query("SELECT id, vbt_profile FROM exercises")
          .all() as Array<{ id: string; vbt_profile: string | null }>
      ).map((r) => [r.id, r.vbt_profile]),
    );

    expect(byId.get("cat:inst-a:military-press-bilanciere")).toBe("overhead_press");
    expect(byId.get("cat:inst-a:panca-piana-bilanciere")).toBe("chest_press");
    expect(byId.get("cat:inst-a:squat-bilanciere")).toBeNull();
    // Custom omonimo NON toccato
    expect(byId.get("custom-panca-uuid")).toBeNull();
    expect(byId.get("cat:inst-b:pushdown-ai-cavi-corda")).toBe("pushdown");
    // ID storici con un segmento diverso dall'instance_id (`cat:<chiave>:<slug>`, migration 0032)
    expect(byId.get("cat:TenantKey9:military-press-bilanciere")).toBe("overhead_press");
    expect(byId.get("cat:TenantKey9:pushdown-ai-cavi-corda")).toBe("pushdown");

    // Backfill TS idempotente e rispetta override esplicito
    h.sqlite.exec(
      "UPDATE exercises SET vbt_profile = 'row' WHERE id = 'cat:inst-a:panca-piana-bilanciere'",
    );
    expect(backfillCatalogVbtProfiles(h.db)).toBe(0);
    expect(
      (
        h.sqlite
          .query(
            "SELECT vbt_profile FROM exercises WHERE id = 'cat:inst-a:panca-piana-bilanciere'",
          )
          .get() as { vbt_profile: string | null }
      ).vbt_profile,
    ).toBe("row");

    // Integrità DB
    expect(
      (h.sqlite.query("PRAGMA integrity_check").get() as { integrity_check: string })
        .integrity_check,
    ).toBe("ok");
    expect(h.sqlite.query("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  test("vincoli DB: ownership FK composite, bridge_session_id univoco, immutabilità vbt_analyses, 1 cattura → 1 serie e ON DELETE SET NULL", () => {
    const h = createMigratedHarness(false);
    seedTwoInstances(h.sqlite);
    const { sqlite } = h;

    // Seed minimo per due istanze
    sqlite.exec(`
      INSERT INTO exercises (id, instance_id, name, primary_muscle, vbt_profile) VALUES
        ('ex-a', 'inst-a', 'Military Press', 'shoulders', 'overhead_press'),
        ('ex-b', 'inst-b', 'Curl', 'biceps', 'curl');
      INSERT INTO exercise_variants (id, instance_id, exercise_id, name, is_default, updated_at) VALUES
        ('var-a', 'inst-a', 'ex-a', 'Standard', 1, 1000),
        ('var-b', 'inst-b', 'ex-b', 'Standard', 1, 1000);
      INSERT INTO workouts (id, instance_id, title, status, started_at) VALUES
        ('wo-a', 'inst-a', 'Push', 'active', 1000),
        ('wo-b', 'inst-b', 'Pull', 'active', 1000);
      INSERT INTO workout_exercises
        (id, instance_id, workout_id, exercise_id, variant_id, order_index, rep_min, rep_max, rep_target, target_rpe)
      VALUES
        ('we-a', 'inst-a', 'wo-a', 'ex-a', 'var-a', 0, 6, 10, 8, 8),
        ('we-b', 'inst-b', 'wo-b', 'ex-b', 'var-b', 0, 8, 12, 10, 8);
    `);

    // 1. Cross-instance su vbt_captures rifiutato dalle FK composite
    expect(() =>
      sqlite.exec(`
        INSERT INTO vbt_captures
          (id, instance_id, workout_id, workout_exercise_id, exercise_id, variant_id, vbt_profile, created_at)
        VALUES ('cap-bad', 'inst-b', 'wo-b', 'we-b', 'ex-a', 'var-a', 'overhead_press', 1000);
      `),
    ).toThrow(/FOREIGN KEY constraint failed/);

    // 2. Catture valide (due con bridge_session_id NULL sono ammesse)
    sqlite.exec(`
      INSERT INTO vbt_captures
        (id, instance_id, workout_id, workout_exercise_id, exercise_id, variant_id, vbt_profile, height_cm, load_kg, bridge_session_id, phase, created_at)
      VALUES
        ('cap-a1', 'inst-a', 'wo-a', 'we-a', 'ex-a', 'var-a', 'overhead_press', 180, 40, 'sess-1', 'result', 1000),
        ('cap-a2', 'inst-a', 'wo-a', 'we-a', 'ex-a', NULL, 'overhead_press', 180, 40, NULL, 'connecting', 1001),
        ('cap-a3', 'inst-a', 'wo-a', 'we-a', 'ex-a', NULL, 'overhead_press', 180, 40, NULL, 'connecting', 1002);
    `);

    // bridge_session_id duplicato rifiutato
    expect(() =>
      sqlite.exec(`
        INSERT INTO vbt_captures
          (id, instance_id, workout_id, workout_exercise_id, exercise_id, vbt_profile, bridge_session_id, created_at)
        VALUES ('cap-dup', 'inst-a', 'wo-a', 'we-a', 'ex-a', 'overhead_press', 'sess-1', 1003);
      `),
    ).toThrow(/UNIQUE constraint failed/);

    // 3. vbt_analyses: ownership composita e immutabilità
    expect(() =>
      sqlite.exec(`
        INSERT INTO vbt_analyses
          (id, capture_id, instance_id, source, params_json, analysis_json, system_reps, created_at)
        VALUES ('an-cross', 'cap-a1', 'inst-b', 'capture', '{}', '{}', 8, 2000);
      `),
    ).toThrow(/FOREIGN KEY constraint failed/);

    sqlite.exec(`
      INSERT INTO vbt_analyses
        (id, capture_id, instance_id, source, params_json, analysis_json, system_reps, rpe_base, rom_avg_cm, mcv_avg_ms, vl_pct, created_at)
      VALUES
        ('an-1', 'cap-a1', 'inst-a', 'capture', '{"rom_mode":"auto"}', '{"quality":{"rom_reliable":true,"rom_source":"displacement_3d_extent"}}', 10, 9.0, 32.7, 0.50, -24.6, 2000),
        ('an-2', 'cap-a1', 'inst-a', 'reanalyze', '{"smooth_hz":3.0}', '{"quality":{"rom_reliable":false,"rom_source":"displacement_3d_extent","rom_fallback":"missing_height_cm"}}', 9, 8.5, NULL, 0.48, -22.0, 3000);
    `);

    expect(() =>
      sqlite.exec("UPDATE vbt_analyses SET system_reps = 11 WHERE id = 'an-1'"),
    ).toThrow(/VBT_ANALYSIS_IMMUTABLE/);

    // 4. workout_sets.vbt_capture_id: cross-instance bloccato, unicità 1:1, ON DELETE SET NULL
    expect(() =>
      sqlite.exec(`
        INSERT INTO workout_sets
          (id, workout_exercise_id, set_number, set_type, weight_kg, reps, vbt_capture_id, created_at)
        VALUES ('set-hack', 'we-b', 1, 'working', 20, 10, 'cap-a1', 4000);
      `),
    ).toThrow(/OWNERSHIP_VIOLATION/);

    sqlite.exec(`
      INSERT INTO workout_sets
        (id, workout_exercise_id, set_number, set_type, weight_kg, reps, rpe, vbt_capture_id, created_at)
      VALUES
        ('set-a1', 'we-a', 1, 'working', 40, 10, 8.0, 'cap-a1', 4000),
        ('set-a2', 'we-a', 2, 'working', 40, 9, 8.5, NULL, 4001),
        ('set-a3', 'we-a', 3, 'working', 40, 8, 9.0, NULL, 4002);
    `);

    expect(() =>
      sqlite.exec(`
        INSERT INTO workout_sets
          (id, workout_exercise_id, set_number, set_type, weight_kg, reps, vbt_capture_id, created_at)
        VALUES ('set-dup', 'we-a', 4, 'working', 40, 8, 'cap-a1', 4003);
      `),
    ).toThrow(/UNIQUE constraint failed/);

    // Eliminando la cattura: le analisi vanno in CASCADE, la serie resta con vbt_capture_id = NULL
    sqlite.exec("DELETE FROM vbt_captures WHERE id = 'cap-a1'");
    expect(
      sqlite.query("SELECT vbt_capture_id FROM workout_sets WHERE id = 'set-a1'").get(),
    ).toEqual({ vbt_capture_id: null });
    expect(
      sqlite.query("SELECT COUNT(*) AS n FROM vbt_analyses WHERE capture_id = 'cap-a1'").get(),
    ).toEqual({ n: 0 });
    expect(sqlite.query("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });
});

describe("Ticket 253 — gymService e rotte HTTP (profilo, override variante, logSet VBT)", () => {
  test("PATCH esercizio / creazione variante validano vbtProfile e hydrateWorkouts risolve profilo effettivo", async () => {
    const h = createMigratedHarness(false);
    seedTwoInstances(h.sqlite);
    const app = createApiApp(h.db);
    const gym = createGymService({ db: h.db });
    const headers = {
      "x-test-user": "user-a",
      "Content-Type": "application/json",
    };

    // Crea esercizio senza profilo
    const createdRes = await app.request("/api/fitness/exercises", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Spinte custom", primaryMuscle: "chest" }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as {
      id: string;
      vbtProfile: VbtProfile | null;
      variants: Array<{ id: string; vbtProfile: VbtProfile | null }>;
    };
    expect(created.vbtProfile).toBeNull();
    expect(created.variants[0]?.vbtProfile).toBeNull();

    // PATCH con profilo non valido -> 400 VALIDATION
    const badPatch = await app.request(`/api/fitness/exercises/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ vbtProfile: "squat" }),
    });
    expect(badPatch.status).toBe(400);

    // PATCH con profilo valido
    const okPatch = await app.request(`/api/fitness/exercises/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ vbtProfile: "chest_press" }),
    });
    expect(okPatch.status).toBe(200);
    expect(((await okPatch.json()) as { vbtProfile: VbtProfile | null }).vbtProfile).toBe(
      "chest_press",
    );

    // Variante con override valido
    const varRes = await app.request(
      `/api/fitness/exercises/${created.id}/variants`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Inclinata alta",
          vbtProfile: "overhead_press",
        }),
      },
    );
    expect(varRes.status).toBe(201);
    const overrideVar = (await varRes.json()) as {
      id: string;
      vbtProfile: VbtProfile | null;
    };
    expect(overrideVar.vbtProfile).toBe("overhead_press");

    // Variante con valore invalido -> 400
    const badVar = await app.request(
      `/api/fitness/exercises/${created.id}/variants`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Bad", vbtProfile: "deadlift" }),
      },
    );
    expect(badVar.status).toBe(400);

    // Profilo effettivo: helper + hydrateWorkouts
    expect(resolveEffectiveVbtProfile("chest_press", null)).toBe("chest_press");
    expect(resolveEffectiveVbtProfile("chest_press", "overhead_press")).toBe(
      "overhead_press",
    );
    expect(resolveEffectiveVbtProfile(null, "row")).toBe("row");

    const workout = gym.startOrCreateWorkout("inst-a", {
      title: "Test VBT",
      status: "active",
    });
    const baseWe = gym.addExerciseToWorkout("inst-a", workout.id, {
      exerciseId: created.id,
      variantId: created.variants[0]!.id,
    });
    const overrideWe = gym.addExerciseToWorkout("inst-a", workout.id, {
      exerciseId: created.id,
      variantId: overrideVar.id,
    });
    expect(baseWe.workoutExercise.vbtProfile).toBe("chest_press");
    expect(overrideWe.workoutExercise.vbtProfile).toBe("overhead_press");

    // PATCH a null rimuove il profilo dall'esercizio
    const clearPatch = await app.request(`/api/fitness/exercises/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ vbtProfile: null }),
    });
    expect(clearPatch.status).toBe(200);
    expect(
      ((await clearPatch.json()) as { vbtProfile: VbtProfile | null }).vbtProfile,
    ).toBeNull();
  });

  test("logSet con vbtCaptureId espone l'ultima snapshot, azzera romAvgCm se non affidabile e blocca duplicati/cross-istanza", () => {
    const h = createMigratedHarness(false);
    seedTwoInstances(h.sqlite);
    const gym = createGymService({ db: h.db, now: () => new Date("2026-12-27T11:00:00Z") });

    const exA = gym.createExercise("inst-a", {
      name: "Military Press",
      primaryMuscle: "shoulders",
      vbtProfile: "overhead_press",
    });
    const exB = gym.createExercise("inst-b", {
      name: "Military Press B",
      primaryMuscle: "shoulders",
      vbtProfile: "overhead_press",
    });
    const woA = gym.startOrCreateWorkout("inst-a", {
      title: "Push A",
      status: "active",
    });
    const woB = gym.startOrCreateWorkout("inst-b", {
      title: "Push B",
      status: "active",
    });
    const weA = gym.addExerciseToWorkout("inst-a", woA.id, {
      exerciseId: exA.id,
    }).workoutExercise;
    const weB = gym.addExerciseToWorkout("inst-b", woB.id, {
      exerciseId: exB.id,
    }).workoutExercise;

    // Inserisce cattura + 2 snapshot immutabili (capture affidabile, poi reanalyze con ROM non affidabile)
    h.db
      .insert(fitnessSchema.vbtCaptures)
      .values({
        id: "cap-1",
        instanceId: "inst-a",
        workoutId: woA.id,
        workoutExerciseId: weA.id,
        exerciseId: exA.id,
        variantId: weA.variantId,
        vbtProfile: "overhead_press",
        heightCm: 180,
        loadKg: 40,
        bridgeSessionId: "bridge-1",
        phase: "result",
        createdAt: new Date("2026-12-27T10:55:00Z"),
      })
      .run();

    h.db
      .insert(fitnessSchema.vbtAnalyses)
      .values([
        {
          id: "an-cap",
          captureId: "cap-1",
          instanceId: "inst-a",
          source: "capture",
          paramsJson: JSON.stringify({ rom_mode: "auto" }),
          analysisJson: JSON.stringify({
            quality: { rom_reliable: true, rom_source: "displacement_3d_extent" },
          }),
          systemReps: 10,
          rpeBase: 9.0,
          rpePersonal: null,
          romAvgCm: 32.7,
          mcvAvgMs: 0.5,
          vlPct: -24.6,
          notesJson: "[]",
          createdAt: new Date("2026-12-27T10:56:00Z"),
        },
        {
          id: "an-re",
          captureId: "cap-1",
          instanceId: "inst-a",
          source: "reanalyze",
          paramsJson: JSON.stringify({ rom_mode: "auto", height_cm: null }),
          analysisJson: JSON.stringify({
            quality: {
              rom_reliable: false,
              rom_source: "displacement_3d_extent",
              rom_fallback: "missing_height_cm",
            },
          }),
          systemReps: 9,
          rpeBase: 8.5,
          rpePersonal: null,
          romAvgCm: 31.0,
          mcvAvgMs: 0.48,
          vlPct: -21.0,
          notesJson: "[]",
          createdAt: new Date("2026-12-27T10:57:00Z"),
        },
      ])
      .run();

    // Cross-istanza -> 404 NOT_FOUND
    expect(() =>
      gym.logSet("inst-b", {
        workoutId: woB.id,
        workoutExerciseId: weB.id,
        weightKg: 40,
        reps: 10,
        rpe: 8,
        vbtCaptureId: "cap-1",
      }),
    ).toThrow(/Cattura VBT non trovata/);

    // Log valido: deve leggere la snapshot `source: "capture"` (`an-cap`), non la rianalisi (`an-re`)
    const logged = gym.logSet("inst-a", {
      workoutId: woA.id,
      workoutExerciseId: weA.id,
      weightKg: 40,
      reps: 10,
      rpe: 8.0,
      vbtCaptureId: "cap-1",
    });
    expect(logged.set.vbt).toEqual({
      captureId: "cap-1",
      analysisId: "an-cap",
      vbtProfile: "overhead_press",
      systemReps: 10,
      rpeBase: 9.0,
      rpePersonal: null,
      romAvgCm: 32.7,
      romReliable: true,
      romSource: "displacement_3d_extent",
      mcvAvgMs: 0.5,
      vlPct: -24.6,
    });

    // Secondo log con la stessa cattura -> rifiutato (409)
    expect(() =>
      gym.logSet("inst-a", {
        workoutId: woA.id,
        workoutExerciseId: weA.id,
        weightKg: 40,
        reps: 9,
        vbtCaptureId: "cap-1",
      }),
    ).toThrow(/già collegata/);

    // Serie normale senza cattura -> vbt null
    const normal = gym.logSet("inst-a", {
      workoutId: woA.id,
      workoutExerciseId: weA.id,
      weightKg: 40,
      reps: 8,
      rpe: 8.5,
    });
    expect(normal.set.vbt).toBeNull();

    // Verifica tramite getWorkout (hydrateWorkouts)
    const hydrated = gym.getWorkout("inst-a", woA.id);
    expect(hydrated.exercises[0]?.sets[0]?.vbt?.analysisId).toBe("an-cap");
    expect(hydrated.exercises[0]?.sets[1]?.vbt).toBeNull();
  });
});
