/**
 * Ticket 136 / Q14 — ownership strutturale nelle FK (`0009_ownership_composite_fks`).
 *
 * La migration più rischiosa del piano: rebuild di `workout_exercises` e `nutrition_logs`
 * in transazione (il migrator Drizzle usa `BEGIN ... COMMIT`), dove `PRAGMA foreign_keys
 * = OFF` è un no-op. Questo test la esegue su un DB file-backed che contiene **dati
 * realistici** di due utenti e verifica, nell'ordine:
 *
 * 1. i conteggi riga per tabella sono **identici** prima e dopo (nessuna riga persa: il
 *    rebuild non deve mangiarsi le serie di allenamento, vittime designate del `DROP
 *    TABLE` con FK attive);
 * 2. `PRAGMA foreign_key_check` vuoto e `PRAGMA integrity_check` = ok;
 * 3. le FK composite esistono **nello schema reale** (non solo nel DDL del file: un
 *    `drizzle-kit generate` che ricostruisse queste tabelle le cancellerebbe, perché
 *    Drizzle non sa esprimere una FK composita);
 * 4. l'utente B non riesce a referenziare un esercizio / una variante / una ricetta / un
 *    custom food di A nemmeno con SQL diretto, mentre i globali restano referenziabili;
 * 5. `ON DELETE` conserva la semantica: cancellare la ricetta azzera la sola `recipe_id`;
 * 6. il runner è idempotente (seconda passata: niente pending, niente backup).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { applyGuardedMigrations } from "../migrationGuard";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const TARGET_TAG = "0009_ownership_composite_fks";
const PREVIOUS_TAG = "0008_absent_the_watchers";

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

interface Harness {
  migrationsFolder: string;
  dbPath: string;
  sqlite: Database;
  db: BunSQLiteDatabase;
  /** Rimette in scena la 0009 (tolta dal journal per simulare un server fermo alla 0008). */
  restoreTarget: () => void;
}

function createHarness(): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fk-ownership-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  const targetIndex = journal.entries.findIndex(
    (entry) => entry.tag === TARGET_TAG,
  );
  const removed = journal.entries.splice(targetIndex);
  const removedSql = removed.map((entry) => {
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
      // handle già chiuso
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // WAL ancora aperto su Windows: la directory temporanea resta al sistema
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
    migrationsFolder,
    dbPath,
    sqlite,
    db: drizzle(sqlite),
    restoreTarget,
  };
}

function tableSql(sqlite: Database, table: string): string {
  const row = sqlite
    .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql?: string | null } | null;
  return (row?.sql ?? "")
    .replace(/[`"]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n");
}

/** DDL normalizzato: spazi compattati, così le asserzioni non dipendono dall'indentazione. */
function normalizedDdl(sqlite: Database, table: string): string {
  return tableSql(sqlite, table).replace(/\s+/g, " ");
}

function indexNames(sqlite: Database, table: string): string[] {
  return (
    sqlite
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name",
      )
      .all(table) as Array<{ name: string }>
  ).map((row) => row.name);
}

/** Tabelle con dati dell'utente: i conteggi devono sopravvivere intatti al rebuild. */
const COUNTED_TABLES = [
  "user",
  "workouts",
  "workout_templates",
  "workout_exercises",
  "workout_sets",
  "exercises",
  "exercise_variants",
  "recipes",
  "nutrition_logs",
  "foods",
  "food_preferences",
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

/**
 * Dati pre-migration (schema 0008): due utenti, ognuno con il proprio allenamento e i
 * propri esercizi, ricette e log. Le serie (`workout_sets`) sono le righe che un
 * `DROP TABLE workout_exercises` con le FK attive cancellerebbe via `ON DELETE CASCADE`.
 */
function seedHistoricalData(sqlite: Database): void {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES
      ('user-a', 'Alice', 'alice@example.com', 1, 1, 1),
      ('user-b', 'Bob', 'bob@example.com', 1, 1, 1);

    INSERT INTO exercises
      (id, user_id, name, primary_muscle, secondary_muscles_json, equipment,
       default_rep_min, default_rep_max, default_rep_target, default_target_rpe,
       load_increment_kg, archived)
    VALUES
      ('ex-a', 'user-a', 'Panca Alice', 'chest', '[]', 'barbell', 6, 10, 8, 8, 2.5, 0),
      ('ex-b', 'user-b', 'Squat Bob', 'legs', '[]', 'barbell', 6, 10, 8, 8, 2.5, 0);

    INSERT INTO exercise_variants
      (id, user_id, exercise_id, name, is_default, leverage_factor, updated_at)
    VALUES
      ('var-a', 'user-a', 'ex-a', 'Standard', 1, 1.0, 1000),
      ('var-b', 'user-b', 'ex-b', 'Standard', 1, 1.0, 1000);

    INSERT INTO workout_templates (id, user_id, name, items_json, notes, updated_at)
    VALUES ('tpl-a', 'user-a', 'Push A', '[]', NULL, 1000);

    INSERT INTO workouts
      (id, user_id, template_id, title, status, scheduled_for, started_at, ended_at,
       session_rpe, notes)
    VALUES
      ('wo-a', 'user-a', 'tpl-a', 'Push A', 'completed', '2026-12-01', 1000, 2000, 8, NULL),
      ('wo-b', 'user-b', NULL, 'Legs B', 'completed', '2026-12-02', 3000, 4000, 7.5, NULL);

    INSERT INTO workout_exercises
      (id, workout_id, exercise_id, variant_id, order_index, rep_min, rep_max,
       rep_target, target_rpe, pre_exercise_fatigue)
    VALUES
      ('we-a1', 'wo-a', 'ex-a', 'var-a', 0, 6, 10, 8, 8, 0),
      ('we-a2', 'wo-a', 'ex-a', 'var-a', 1, 8, 12, 10, 7.5, 0.25),
      ('we-b1', 'wo-b', 'ex-b', 'var-b', 0, 5, 8, 6, 9, 0);

    INSERT INTO workout_sets
      (id, workout_exercise_id, set_number, set_type, weight_kg, reps, rpe, e1rm_kg, created_at)
    VALUES
      ('s-a1', 'we-a1', 1, 'working', 80, 8, 8, 101.3, 1100),
      ('s-a2', 'we-a1', 2, 'working', 82.5, 7, 9, 104.1, 1200),
      ('s-b1', 'we-b1', 1, 'working', 120, 6, 8, 144, 3100);

    INSERT INTO recipes
      (id, user_id, name, meal_slot, ingredients_json, instructions, total_kcal,
       protein_g, carbs_g, fat_g, prep_minutes, tags_json, updated_at)
    VALUES
      ('rec-a', 'user-a', 'Pasta Alice', 'lunch', '[]', NULL, 600, 30, 80, 15, 15, '[]', 1000);

    INSERT INTO nutrition_logs
      (id, user_id, date, meal_slot, recipe_id, description, adherence, kcal,
       protein_g, carbs_g, fat_g, created_at)
    VALUES
      ('log-a1', 'user-a', '2026-12-01', 'lunch', 'rec-a', 'Pasta Alice', 'on_plan', 600, 30, 80, 15, 1000),
      ('log-a2', 'user-a', '2026-12-02', 'dinner', NULL, 'Fuori casa', 'modified', 700, 35, 70, 25, 2000),
      ('log-b1', 'user-b', '2026-12-02', 'lunch', NULL, 'Insalata', 'on_plan', 300, 20, 20, 15, 3000);

    INSERT INTO foods
      (id, user_id, source, external_code, name, category, kcal_per_100g,
       protein_per_100g, carbs_per_100g, fat_per_100g, fiber_per_100g,
       default_portion_g, display_unit)
    VALUES
      ('f-global', NULL, 'crea', '1234', 'Riso bianco', 'Cereali', 350, 7, 80, 0.5, 1, 100, 'g'),
      ('f-custom-a', 'user-a', 'custom', NULL, 'Barretta Alice', 'Custom', 220, 20, 20, 6, 3, 40, 'g');

    INSERT INTO food_preferences (id, user_id, food_id, keyword, preference)
    VALUES
      ('p-a1', 'user-a', 'f-global', NULL, 'priority'),
      ('p-a2', 'user-a', 'f-custom-a', NULL, 'exclude'),
      ('p-b1', 'user-b', 'f-global', NULL, 'exclude');
  `);
}

describe("migration 0009: ownership strutturale nelle FK (Q14)", () => {
  test("il journal reale elenca la 0009 dopo la 0008", () => {
    const journal = JSON.parse(
      fs.readFileSync(
        path.join(MIGRATIONS_DIR, "meta", "_journal.json"),
        "utf8",
      ),
    ) as { entries: JournalEntry[] };

    const index = journal.entries.findIndex((entry) => entry.tag === TARGET_TAG);
    expect(index).toBeGreaterThan(0);
    const entry = journal.entries[index]!;
    const previous = journal.entries[index - 1]!;

    expect(previous.tag).toBe(PREVIOUS_TAG);
    expect(entry.idx).toBe(previous.idx + 1);
    expect(entry.when).toBeGreaterThan(previous.when);
  });

  test("rebuild su dati reali: conteggi identici, integrità pulita, FK composite presenti", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    // 1. DB fermo alla 0008, con dati veri.
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    seedHistoricalData(harness.sqlite);
    expect(
      harness.sqlite
        .query("SELECT COUNT(*) AS n FROM workout_sets")
        .get() as { n: number },
    ).toEqual({ n: 3 });
    const before = rowCounts(harness.sqlite);

    // 2. Arriva la 0009: pendente, backup pre-migration (il DB ha dati), applicata.
    harness.restoreTarget();
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-16T10:00:00.000Z") },
    );
    // La 0009 è pendente e viene applicata; altre migration successive possono essere
    // pendenti in questo scenario (il fixture è fermo a prima della 0009) e non sono
    // oggetto del test: si verifica la 0009, non l assenza di tutto il resto.
    expect(applied.pending.map((entry) => entry.tag)).toContain(TARGET_TAG);
    expect(applied.backup).not.toBeNull();
    expect(fs.statSync(applied.backup!.path).size).toBeGreaterThan(0);

    // 3. Nessuna riga persa dal rebuild (in particolare `workout_sets`: è la vittima
    //    designata del DROP TABLE con le FK attive).
    expect(rowCounts(harness.sqlite)).toEqual(before);

    // 4. `user_id` denormalizzato dal padre, non inventato.
    const owners = harness.sqlite
      .query(
        "SELECT id, instance_id, workout_id, exercise_id, variant_id FROM workout_exercises ORDER BY id",
      )
      .all();
    expect(owners).toEqual([
      {
        id: "we-a1",
        instance_id: "inst-fitness-user-a",
        workout_id: "wo-a",
        exercise_id: "ex-a",
        variant_id: "var-a",
      },
      {
        id: "we-a2",
        instance_id: "inst-fitness-user-a",
        workout_id: "wo-a",
        exercise_id: "ex-a",
        variant_id: "var-a",
      },
      {
        id: "we-b1",
        instance_id: "inst-fitness-user-b",
        workout_id: "wo-b",
        exercise_id: "ex-b",
        variant_id: "var-b",
      },
    ]);

    // 5. Le FK composite vivono **nello schema reale**: se un futuro `drizzle-kit
    //    generate` ricostruisse queste tabelle (Drizzle non sa esprimere le FK
    //    composite) le perderebbe in silenzio, e questo test lo intercetta.
    const woExDdl = normalizedDdl(harness.sqlite, "workout_exercises");
    expect(woExDdl).toContain(
      "FOREIGN KEY (workout_id, instance_id) REFERENCES workouts(id, instance_id)",
    );
    expect(woExDdl).toContain(
      "FOREIGN KEY (exercise_id, instance_id) REFERENCES exercises(id, instance_id)",
    );
    expect(woExDdl).toContain(
      "FOREIGN KEY (variant_id, instance_id) REFERENCES exercise_variants(id, instance_id)",
    );
    expect(normalizedDdl(harness.sqlite, "nutrition_logs")).toContain(
      "FOREIGN KEY (recipe_id, instance_id) REFERENCES recipes(id, instance_id)",
    );
    // ... e sono immediati, non NO ACTION-deferred: `ON DELETE no action` è accettabile
    // solo perché l'azione referenziale non deve mai scattare per SET NULL composito.
    expect(normalizedDdl(harness.sqlite, "nutrition_logs")).not.toContain(
      "ON DELETE set null",
    );

    for (const [table, index] of [
      ["workouts", "uq_workouts_id_instance"],
      ["exercises", "uq_exercises_id_instance"],
      ["exercise_variants", "uq_exercise_variants_id_instance"],
      ["recipes", "uq_recipes_id_instance"],
    ] as const) {
      expect(indexNames(harness.sqlite, table)).toContain(index);
    }

    // 6. Integrità: nessuna FK rotta, file sano, FK enforcement attivo in sessione.
    expect(
      (
        harness.sqlite.query("PRAGMA integrity_check").get() as {
          integrity_check: string;
        }
      ).integrity_check,
    ).toBe("ok");
    expect(
      (harness.sqlite.query("PRAGMA foreign_key_check").all() as unknown[])
        .length,
    ).toBe(0);
    expect(
      (
        harness.sqlite.query("PRAGMA foreign_keys").get() as {
          foreign_keys: number;
        }
      ).foreign_keys,
    ).toBe(1);

    // 7. Seconda passata: nessun pending, nessun backup (idempotenza del runner).
    const again = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(again.pending).toEqual([]);
    expect(again.backup).toBeNull();
  });

  test("utente B non può referenziare esercizi, varianti o ricette di A (con SQL diretto)", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    seedHistoricalData(harness.sqlite);
    harness.restoreTarget();
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);

    const { sqlite } = harness;

    // 1. workout_exercises: l'esercizio di Alice nel workout di Bob -> rifiutato dal DB.
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO workout_exercises
             (id, instance_id, workout_id, exercise_id, variant_id, order_index, rep_min,
              rep_max, rep_target, target_rpe, pre_exercise_fatigue)
           VALUES ('we-hack', 'inst-fitness-user-b', 'wo-b', 'ex-a', 'var-a', 1, 6, 10, 8, 8.0, 0)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);

    // 1b. ... e nemmeno dichiarando `user_id` di Alice con il workout di Bob:
    //     la FK su (workout_id, user_id) chiude la scappatoia.
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO workout_exercises
             (id, instance_id, workout_id, exercise_id, variant_id, order_index, rep_min,
              rep_max, rep_target, target_rpe, pre_exercise_fatigue)
           VALUES ('we-hack-2', 'inst-fitness-user-a', 'wo-b', 'ex-a', 'var-a', 1, 6, 10, 8, 8.0, 0)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);

    // 2. nutrition_logs: la ricetta di Alice nel log di Bob -> rifiutato dal DB.
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO nutrition_logs
             (id, instance_id, date, meal_slot, recipe_id, description, adherence, kcal,
              protein_g, carbs_g, fat_g, created_at)
           VALUES ('log-hack', 'inst-fitness-user-b', '2026-12-11', 'lunch', 'rec-a', 'Furto',
                   'on_plan', 500, 40, 50, 15, 5000)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);

    // 2b. `recipe_id = NULL` resta valido (MATCH SIMPLE: NULL non viola la FK composita).
    sqlite
      .prepare(
        `INSERT INTO nutrition_logs
           (id, instance_id, date, meal_slot, recipe_id, description, adherence, kcal,
            protein_g, carbs_g, fat_g, created_at)
         VALUES ('log-b2', 'inst-fitness-user-b', '2026-12-11', 'lunch', NULL, 'Pranzo libero',
                 'modified', 500, 40, 50, 15, 5000)`,
      )
      .run();
    // ... e la ricetta di Bob è ovviamente referenziabile da Bob.
    sqlite.exec(`
      INSERT INTO recipes
        (id, instance_id, name, meal_slot, ingredients_json, total_kcal, protein_g,
         carbs_g, fat_g, updated_at)
      VALUES ('rec-b', 'inst-fitness-user-b', 'Riso Bob', 'lunch', '[]', 500, 20, 70, 10, 1000);
    `);
    sqlite
      .prepare(
        `INSERT INTO nutrition_logs
           (id, instance_id, date, meal_slot, recipe_id, description, adherence, kcal,
            protein_g, carbs_g, fat_g, created_at)
         VALUES ('log-b3', 'inst-fitness-user-b', '2026-12-11', 'dinner', 'rec-b', 'Riso Bob',
                 'on_plan', 500, 20, 70, 10, 5000)`,
      )
      .run();

    // 3. Cancellare la ricetta azzera la **sola** `recipe_id` (trigger BEFORE DELETE):
    //    `ON DELETE SET NULL` su FK composita avrebbe azzerato anche `user_id`.
    sqlite.prepare("DELETE FROM recipes WHERE id = 'rec-a'").run();
    expect(
      sqlite
        .query(
          "SELECT recipe_id, instance_id FROM nutrition_logs WHERE id = 'log-a1'",
        )
        .get(),
    ).toEqual({ recipe_id: null, instance_id: "inst-fitness-user-a" });
    // Il log di Bob con la sua ricetta non viene toccato dal trigger.
    expect(
      sqlite
        .query(
          "SELECT recipe_id, instance_id FROM nutrition_logs WHERE id = 'log-b3'",
        )
        .get(),
    ).toEqual({ recipe_id: "rec-b", instance_id: "inst-fitness-user-b" });

    // 4. Cancellare un workout porta via esercizi e serie (CASCADE composita invariata).
    sqlite.prepare("DELETE FROM workouts WHERE id = 'wo-a'").run();
    expect(
      sqlite
        .query(
          "SELECT COUNT(*) AS n FROM workout_exercises WHERE workout_id = 'wo-a'",
        )
        .get(),
    ).toEqual({ n: 0 });
    expect(
      sqlite
        .query("SELECT COUNT(*) AS n FROM workout_sets WHERE id IN ('s-a1','s-a2')")
        .get(),
    ).toEqual({ n: 0 });
    // Le righe di Bob restano.
    expect(
      sqlite
        .query("SELECT COUNT(*) AS n FROM workout_exercises WHERE instance_id = 'inst-fitness-user-b'")
        .get(),
    ).toEqual({ n: 1 });

    expect(
      (sqlite.query("PRAGMA foreign_key_check").all() as unknown[]).length,
    ).toBe(0);
  });

  test("foods: globali con user_id NULL, custom obbligatorio, preferenze solo su alimenti propri o globali", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    seedHistoricalData(harness.sqlite);
    harness.restoreTarget();
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);

    const { sqlite } = harness;
    const insertFood = (id: string, instanceId: string | null, source: string) =>
      sqlite
        .prepare(
          `INSERT INTO foods
             (id, instance_id, source, external_code, name, category, kcal_per_100g,
              protein_per_100g, carbs_per_100g, fat_per_100g)
           VALUES (?, ?, ?, NULL, 'Test', 'Test', 100, 10, 10, 2)`,
        )
        .run(id, instanceId, source);

    // Custom senza proprietario: rifiutato.
    expect(() => insertFood("f-bad-custom", null, "custom")).toThrow(
      /OWNERSHIP_VIOLATION: custom food requires instance_id/,
    );
    // Globale con proprietario: rifiutato.
    expect(() => insertFood("f-bad-global", "inst-fitness-user-a", "crea")).toThrow(
      /OWNERSHIP_VIOLATION: global food must have NULL instance_id/,
    );
    // I due casi legittimi passano.
    insertFood("f-global-2", null, "usda");
    insertFood("f-custom-b", "inst-fitness-user-b", "custom");

    // Anche un UPDATE incoerente è rifiutato (trigger BEFORE UPDATE OF source, user_id).
    expect(() =>
      sqlite
        .prepare("UPDATE foods SET instance_id = NULL WHERE id = 'f-custom-b'")
        .run(),
    ).toThrow(/OWNERSHIP_VIOLATION: custom food requires instance_id/);
    expect(() =>
      sqlite
        .prepare("UPDATE foods SET instance_id = 'inst-fitness-user-b' WHERE id = 'f-global-2'")
        .run(),
    ).toThrow(/OWNERSHIP_VIOLATION: global food must have NULL instance_id/);

    // Preferenze: Bob può puntare un alimento globale, non il custom di Alice.
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO food_preferences (id, instance_id, food_id, keyword, preference) VALUES (?, ?, ?, NULL, 'priority')",
        )
        .run("p-b-ok", "inst-fitness-user-b", "f-global"),
    ).not.toThrow();
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO food_preferences (id, instance_id, food_id, keyword, preference) VALUES (?, ?, ?, NULL, 'exclude')",
        )
        .run("p-b-hack", "inst-fitness-user-b", "f-custom-a"),
    ).toThrow(/OWNERSHIP_VIOLATION: cannot reference another instance custom food/);
    // ... e non può dirottare una preferenza già sua sul custom altrui.
    expect(() =>
      sqlite
        .prepare("UPDATE food_preferences SET food_id = 'f-custom-a' WHERE id = 'p-b-ok'")
        .run(),
    ).toThrow(/OWNERSHIP_VIOLATION: cannot reference another instance custom food/);

    expect(
      (sqlite.query("PRAGMA foreign_key_check").all() as unknown[]).length,
    ).toBe(0);
  });
});
