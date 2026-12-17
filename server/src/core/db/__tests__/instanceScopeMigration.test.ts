/**
 * Ticket 171 — migration `0016_instance_scope`: lo scope dei dati è l'istanza.
 *
 * Verifica su un DB file-backed fermo alla 0015 con dati reali di due utenti:
 *
 * 1. ogni riga di Libri e Fitness finisce nell'istanza di default del proprio utente
 *    (`inst-books-<userId>`, `inst-fitness-<userId>`), `foods` globali restano globali;
 * 2. i conteggi riga per tabella sono identici prima e dopo (nessuna riga persa);
 * 3. le copertine si spostano da `covers/<userId>/` a `covers/<instanceId>/` e
 *    `books.cover_path` punta al nuovo path;
 * 4. le FK composite di ownership (ticket 136) ora sono su `instance_id` e il DB è
 *    integro (`integrity_check`, `foreign_key_check`);
 * 5. il runner è idempotente (seconda passata: niente pending, niente backup).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { applyGuardedMigrations } from "../migrationGuard";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);
const TARGET_TAG = "0016_instance_scope";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

function createHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-scope-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  const targetIndex = journal.entries.findIndex((e) => e.tag === TARGET_TAG);
  expect(targetIndex).toBeGreaterThan(0);
  const removedSql = journal.entries.splice(targetIndex).map((entry) => {
    const file = path.join(migrationsFolder, `${entry.tag}.sql`);
    const sql = fs.readFileSync(file, "utf8");
    fs.rmSync(file);
    return { entry, sql };
  });
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));

  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "app.db");
  const sqlite = new Database(dbPath, { create: true });
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  cleanups.push(() => {
    try {
      sqlite.close(false);
    } catch {
      // già chiuso
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // WAL su Windows
    }
  });

  const restoreTarget = () => {
    const current = JSON.parse(
      fs.readFileSync(journalPath, "utf8"),
    ) as { entries: JournalEntry[] };
    for (const item of removedSql) {
      fs.writeFileSync(
        path.join(migrationsFolder, `${item.entry.tag}.sql`),
        item.sql,
      );
      current.entries.push(item.entry);
    }
    fs.writeFileSync(journalPath, JSON.stringify(current, null, 2));
  };

  return {
    dir,
    dataDir,
    dbPath,
    migrationsFolder,
    sqlite,
    db: drizzle(sqlite),
    restoreTarget,
  };
}

const COUNTED_TABLES = [
  "user",
  "books",
  "fitness_profiles",
  "body_checkins",
  "exercises",
  "exercise_variants",
  "workout_templates",
  "workouts",
  "workout_exercises",
  "workout_sets",
  "foods",
  "food_preferences",
  "recipes",
  "nutrition_plans",
  "nutrition_logs",
] as const;

function rowCounts(sqlite: Database): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of COUNTED_TABLES) {
    const row = sqlite
      .query(`SELECT COUNT(*) AS n FROM \`${table}\``)
      .get() as { n: number };
    counts[table] = row.n;
  }
  return counts;
}

/** Dati con lo schema della 0015 (`user_id`), due utenti con dati distinti. */
function seedDataAt0015(sqlite: Database): void {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES
      ('user-a', 'Alice', 'alice@example.com', 1, 1, 1),
      ('user-b', 'Bob', 'bob@example.com', 1, 1, 1);

    INSERT INTO books
      (id, user_id, title, authors_json, categories_json, cover_path, dedupe_key, status, created_at, updated_at)
    VALUES
      ('b-a', 'user-a', 'Solaris', '["Lem"]', '[]', 'user-a/b-a.jpg', 'solaris|lem', 'read', 1000, 1000),
      ('b-b', 'user-b', 'Dune', '["Herbert"]', '[]', NULL, 'dune|herbert', 'to_read', 1000, 1000);

    INSERT INTO fitness_profiles (user_id, sex, updated_at) VALUES
      ('user-a', 'm', 1000);

    INSERT INTO body_checkins (id, user_id, date, weight_kg, created_at) VALUES
      ('chk-a', 'user-a', '2026-12-01', 80, 1000);

    INSERT INTO exercises
      (id, user_id, name, primary_muscle, secondary_muscles_json, equipment,
       default_rep_min, default_rep_max, default_rep_target, default_target_rpe,
       load_increment_kg, archived)
    VALUES
      ('ex-a', 'user-a', 'Panca', 'chest', '[]', 'barbell', 6, 10, 8, 8, 2.5, 0),
      ('ex-b', 'user-b', 'Squat', 'legs', '[]', 'barbell', 6, 10, 8, 8, 2.5, 0);

    INSERT INTO exercise_variants
      (id, user_id, exercise_id, name, is_default, leverage_factor, updated_at)
    VALUES
      ('var-a', 'user-a', 'ex-a', 'Standard', 1, 1.0, 1000),
      ('var-b', 'user-b', 'ex-b', 'Standard', 1, 1.0, 1000);

    INSERT INTO workout_templates (id, user_id, name, items_json, updated_at) VALUES
      ('tpl-a', 'user-a', 'Push', '[]', 1000);

    INSERT INTO workouts (id, user_id, template_id, title, status, started_at) VALUES
      ('wo-a', 'user-a', 'tpl-a', 'Push A', 'completed', 1000),
      ('wo-b', 'user-b', NULL, 'Legs B', 'completed', 2000);

    INSERT INTO workout_exercises
      (id, user_id, workout_id, exercise_id, variant_id, order_index, rep_min,
       rep_max, rep_target, target_rpe, pre_exercise_fatigue)
    VALUES
      ('we-a', 'user-a', 'wo-a', 'ex-a', 'var-a', 0, 6, 10, 8, 8, 0),
      ('we-b', 'user-b', 'wo-b', 'ex-b', 'var-b', 0, 6, 10, 8, 8, 0);

    INSERT INTO workout_sets
      (id, workout_exercise_id, set_number, set_type, weight_kg, reps, created_at)
    VALUES
      ('ws-a', 'we-a', 1, 'working', 80, 8, 1100);

    INSERT INTO foods
      (id, user_id, source, external_code, name, category, kcal_per_100g,
       protein_per_100g, carbs_per_100g, fat_per_100g)
    VALUES
      ('f-global', NULL, 'crea', 'CREA-1', 'Riso bianco', 'Cereali', 350, 7, 80, 0.5),
      ('f-custom-a', 'user-a', 'custom', NULL, 'Barretta Alice', 'Custom', 220, 20, 20, 6);

    INSERT INTO food_preferences (id, user_id, food_id, preference) VALUES
      ('pref-a', 'user-a', 'f-global', 'priority');

    INSERT INTO recipes
      (id, user_id, name, meal_slot, ingredients_json, total_kcal, protein_g,
       carbs_g, fat_g, updated_at)
    VALUES
      ('rec-a', 'user-a', 'Pasta Alice', 'lunch', '[]', 600, 30, 80, 15, 1000);

    INSERT INTO nutrition_plans
      (id, user_id, name, active, training_day_targets_json, rest_day_targets_json,
       cheat_config_json, weekly_template_json, created_at, updated_at)
    VALUES
      ('plan-a', 'user-a', 'Cut', 1, '{}', '{}', '{}', '{}', 1000, 1000);

    INSERT INTO nutrition_logs
      (id, user_id, date, meal_slot, recipe_id, description, adherence, kcal,
       protein_g, carbs_g, fat_g, created_at)
    VALUES
      ('log-a', 'user-a', '2026-12-01', 'lunch', 'rec-a', 'Pasta Alice', 'on_plan',
       600, 30, 80, 15, 1000);
  `);
}

function instanceCounts(sqlite: Database, table: string): Array<{ instance_id: string | null; n: number }> {
  return sqlite
    .query(`SELECT instance_id, COUNT(*) AS n FROM \`${table}\` GROUP BY instance_id ORDER BY instance_id`)
    .all() as Array<{ instance_id: string | null; n: number }>;
}

describe("migration 0016 — scope dei dati per istanza", () => {
  test("backfill su dati reali: ogni riga nella istanza di default, copertine spostate, schema integro", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
      dataDir: harness.dataDir,
    };

    // 1. DB fermo alla 0015 (la 0016 è tolta dal journal): utenti e dati con `user_id`.
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    seedDataAt0015(harness.sqlite);
    const coversRoot = path.join(harness.dataDir, "covers");
    fs.mkdirSync(path.join(coversRoot, "user-a"), { recursive: true });
    fs.writeFileSync(path.join(coversRoot, "user-a", "b-a.jpg"), "COVER");
    const before = rowCounts(harness.sqlite);

    // 2. Arriva la 0016: pendente, backup pre-migration, applicata.
    harness.restoreTarget();
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-21T10:00:00.000Z") },
    );
    expect(applied.pending.map((entry) => entry.tag)).toContain(TARGET_TAG);
    expect(applied.backup).not.toBeNull();

    // 3. Nessuna riga persa.
    expect(rowCounts(harness.sqlite)).toEqual(before);

    // 4. Libri: ogni libro nell'istanza di default del suo utente, cover_path riscritto.
    expect(instanceCounts(harness.sqlite, "books")).toEqual([
      { instance_id: "inst-books-user-a", n: 1 },
      { instance_id: "inst-books-user-b", n: 1 },
    ]);
    expect(
      harness.sqlite.query("SELECT cover_path FROM books WHERE id = 'b-a'").get(),
    ).toEqual({ cover_path: "inst-books-user-a/b-a.jpg" });

    // 5. Fitness: tutte le tabelle dell'utente nella sua istanza; i globali restano globali.
    expect(instanceCounts(harness.sqlite, "fitness_profiles")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "body_checkins")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "exercises")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
      { instance_id: "inst-fitness-user-b", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "exercise_variants")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
      { instance_id: "inst-fitness-user-b", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "workout_templates")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "workouts")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
      { instance_id: "inst-fitness-user-b", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "workout_exercises")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
      { instance_id: "inst-fitness-user-b", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "foods")).toEqual([
      { instance_id: null, n: 1 },
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "food_preferences")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "recipes")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "nutrition_plans")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(instanceCounts(harness.sqlite, "nutrition_logs")).toEqual([
      { instance_id: "inst-fitness-user-a", n: 1 },
    ]);
    expect(
      harness.sqlite.query("SELECT COUNT(*) AS n FROM workout_sets").get(),
    ).toEqual({ n: 1 });

    // 6. Copertine spostate nella cartella dell'istanza.
    expect(fs.existsSync(path.join(coversRoot, "inst-books-user-a", "b-a.jpg"))).toBe(true);
    expect(fs.existsSync(path.join(coversRoot, "user-a"))).toBe(false);

    // 7. Istanze di default create anche per gli utenti nati dopo la 0015.
    const instances = harness.sqlite
      .query("SELECT id, app_id FROM instances ORDER BY id")
      .all() as Array<{ id: string; app_id: string }>;
    expect(instances).toEqual([
      { id: "inst-books-user-a", app_id: "books" },
      { id: "inst-books-user-b", app_id: "books" },
      { id: "inst-fitness-user-a", app_id: "fitness" },
      { id: "inst-fitness-user-b", app_id: "fitness" },
    ]);
    expect(
      harness.sqlite
        .query("SELECT COUNT(*) AS n FROM instance_members WHERE role = 'owner'")
        .get(),
    ).toEqual({ n: 4 });

    // 8. FK composite su instance_id nello schema reale.
    const woExDdl = (
      harness.sqlite
        .query("SELECT sql FROM sqlite_master WHERE type='table' AND name='workout_exercises'")
        .get() as { sql: string }
    ).sql.replace(/[`"]/g, "").replace(/\s+/g, " ");
    expect(woExDdl).toContain(
      "FOREIGN KEY (workout_id, instance_id) REFERENCES workouts(id, instance_id)",
    );
    expect(woExDdl).toContain(
      "FOREIGN KEY (exercise_id, instance_id) REFERENCES exercises(id, instance_id)",
    );
    expect(woExDdl).toContain(
      "FOREIGN KEY (variant_id, instance_id) REFERENCES exercise_variants(id, instance_id)",
    );

    // 9. Integrità.
    expect(
      (harness.sqlite.query("PRAGMA integrity_check").get() as { integrity_check: string })
        .integrity_check,
    ).toBe("ok");
    expect(
      (harness.sqlite.query("PRAGMA foreign_key_check").all() as unknown[]).length,
    ).toBe(0);

    // 10. Idempotenza: seconda passata senza pending né backup.
    const again = applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    expect(again.pending).toEqual([]);
    expect(again.backup).toBeNull();

    // 11. Cancellare l'istanza porta via i suoi dati (FK cascade su instances.id).
    harness.sqlite.prepare("DELETE FROM instances WHERE id = ?").run("inst-books-user-a");
    expect(
      harness.sqlite.query("SELECT COUNT(*) AS n FROM books").get(),
    ).toEqual({ n: 1 });
    harness.sqlite.prepare("DELETE FROM instances WHERE id = ?").run("inst-fitness-user-a");
    expect(
      harness.sqlite.query("SELECT COUNT(*) AS n FROM workouts").get(),
    ).toEqual({ n: 1 });
    expect(
      harness.sqlite.query("SELECT COUNT(*) AS n FROM workout_exercises").get(),
    ).toEqual({ n: 1 });
  });
});
