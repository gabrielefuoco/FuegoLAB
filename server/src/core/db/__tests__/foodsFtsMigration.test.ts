/**
 * Migration `0006_foods_fts` attraverso la guardia di 121/132.
 *
 * FTS5 non è esprimibile in Drizzle: la migration è SQL scritto a mano
 * (`server/drizzle/0006_foods_fts.sql`) con la voce corrispondente in `meta/_journal.json`.
 * Qui si verifica che la guardia la veda come **pendente**, che faccia il backup
 * pre-migration e che dopo l'applicazione:
 *
 * - la tabella virtuale `foods_fts` esista e sia allineata ai dati già presenti (backfill);
 * - i trigger `AFTER INSERT/UPDATE/DELETE` tengano l'indice sincronizzato;
 * - una seconda esecuzione non abbia nulla da fare (idempotenza: nessun backup inutile).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { applyGuardedMigrations, readJournalEntries } from "../migrationGuard";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const TARGET_TAG = "0006_foods_fts";
const PREVIOUS_TAG = "0005_parallel_smiling_tiger";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface RemovedMigration {
  entry: { idx: number; version: string; when: number; tag: string; breakpoints: boolean };
  sql: string;
}

interface Harness {
  migrationsFolder: string;
  dbPath: string;
  sqlite: Database;
  db: ReturnType<typeof drizzle>;
  /** Migration tolte dalla cartella temporanea: `restoreMigrations` le rimette in scena. */
  removed: RemovedMigration[];
}

/**
 * Copia la cartella migration in una directory temporanea e la riporta a `lastTag`:
 * le voci successive spariscono dal journal e dalla cartella, come su un server che ha
 * applicato tutto tranne la migration in prova.
 */
function createHarness(lastTag = PREVIOUS_TAG): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "foods-fts-migration-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: RemovedMigration["entry"][];
  };

  const keepUntil = journal.entries.findIndex((entry) => entry.tag === lastTag);
  const removed = journal.entries.splice(keepUntil + 1).map((entry) => {
    const file = path.join(migrationsFolder, `${entry.tag}.sql`);
    const text = fs.readFileSync(file, "utf8");
    fs.rmSync(file);
    return { entry, sql: text };
  });
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));

  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "app.db");

  const sqlite = new Database(dbPath, { create: true });
  sqlite.exec("PRAGMA foreign_keys = ON;");

  cleanups.push(() => {
    try {
      sqlite.close(true);
    } catch {
      try {
        sqlite.close(false);
      } catch {
        // handle già chiuso
      }
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // handle WAL ancora aperto su Windows: la directory temporanea resta al sistema
    }
  });

  return {
    migrationsFolder,
    dbPath,
    sqlite,
    db: drizzle(sqlite),
    removed,
  };
}

function restoreMigrations(harness: Harness): void {
  const journalPath = path.join(harness.migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: RemovedMigration["entry"][];
  };
  for (const item of harness.removed) {
    fs.writeFileSync(
      path.join(harness.migrationsFolder, `${item.entry.tag}.sql`),
      item.sql,
    );
    journal.entries.push(item.entry);
  }
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
}

function hasFoodsFts(sqlite: Database): boolean {
  return Boolean(
    sqlite
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'foods_fts'",
      )
      .get(),
  );
}

function matchIds(harness: Harness, match: string): string[] {
  return harness.db
    .all<{ id: string }>(
      sql`SELECT foods.id AS id FROM foods_fts
          JOIN foods ON foods.rowid = foods_fts.rowid
          WHERE foods_fts MATCH ${match}`,
    )
    .map((row) => row.id)
    .sort();
}

describe("migration 0006_foods_fts + applyGuardedMigrations", () => {
  test("il journal reale elenca 0006_foods_fts con `when` crescente rispetto alla voce precedente", () => {
    const entries = readJournalEntries(MIGRATIONS_DIR);
    const index = entries.findIndex((entry) => entry.tag === TARGET_TAG);
    expect(index).toBeGreaterThan(0);
    const entry = entries[index]!;
    const previous = entries[index - 1]!;

    expect(fs.existsSync(path.join(MIGRATIONS_DIR, `${TARGET_TAG}.sql`))).toBe(
      true,
    );
    expect(entry.idx).toBe(previous.idx + 1);
    expect(entry.when).toBeGreaterThan(previous.when);
  });

  test("la guardia vede 0006 come pendente, fa il backup, applica tabella + backfill", () => {
    const harness = createHarness();

    // 1. DB appena creato, cartella migration ferma a 0005: nessuna traccia di FTS5.
    //    (DB vuoto -> la guardia non crea un backup inutile.)
    const first = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { dbPath: harness.dbPath, migrationsFolder: harness.migrationsFolder },
    );
    expect(first.pending.map((entry) => entry.tag)).not.toContain(TARGET_TAG);
    expect(first.backup).toBeNull();
    expect(hasFoodsFts(harness.sqlite)).toBe(false);

    // Dati già presenti (CREA): il backfill della 0006 deve indicizzarli.
    harness.sqlite.exec(
      `INSERT INTO foods (id, source, name, category, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g)
       VALUES ('crea-caffe', 'crea', 'Caffè espresso', 'Bevande', 2, 0.1, 0, 0)`,
    );

    // 2. Arriva la migration: pendente, backup pre-migration (il DB ora ha dati), applicata.
    restoreMigrations(harness);

    const second = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      {
        dbPath: harness.dbPath,
        migrationsFolder: harness.migrationsFolder,
        now: new Date("2026-12-12T08:00:00.000Z"),
      },
    );

    expect(second.pending[0]!.tag).toBe(TARGET_TAG);
    expect(second.backup).not.toBeNull();
    expect(fs.existsSync(second.backup!.path)).toBe(true);
    expect(second.backup!.bytes).toBeGreaterThan(0);

    // 3. Effetti: tabella virtuale presente, riga pre-esistente indicizzata (anche senza accento).
    expect(hasFoodsFts(harness.sqlite)).toBe(true);
    expect(matchIds(harness, '"caffe"*')).toEqual(["crea-caffe"]);
    expect(matchIds(harness, '"caffè"*')).toEqual(["crea-caffe"]);
  });

  test("i trigger AFTER INSERT/UPDATE/DELETE tengono foods_fts allineato", () => {
    const harness = createHarness();
    applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { dbPath: harness.dbPath, migrationsFolder: harness.migrationsFolder },
    );
    restoreMigrations(harness);
    applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { dbPath: harness.dbPath, migrationsFolder: harness.migrationsFolder },
    );
    expect(hasFoodsFts(harness.sqlite)).toBe(true);

    const insert = harness.sqlite.prepare(
      // `source: 'crea'` (globale, `user_id` NULL): la 0009 rifiuta un `custom` senza
      // proprietario, e qui interessa solo l'allineamento dell'indice FTS.
      `INSERT INTO foods (id, source, name, category, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g)
       VALUES (?, 'crea', ?, 'Varie', 1, 1, 1, 1)`,
    );

    insert.run("f-1", "Finocchi gratinati");
    expect(matchIds(harness, '"finocchi"*')).toEqual(["f-1"]);

    harness.sqlite.exec(
      "UPDATE foods SET name = 'Sedano gratinato' WHERE id = 'f-1'",
    );
    expect(matchIds(harness, '"finocchi"*')).toEqual([]);
    expect(matchIds(harness, '"sedano"*')).toEqual(["f-1"]);

    harness.sqlite.exec("DELETE FROM foods WHERE id = 'f-1'");
    expect(matchIds(harness, '"sedano"*')).toEqual([]);
  });

  test("una seconda esecuzione non trova migration pendenti e non crea backup", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    harness.sqlite.exec(
      `INSERT INTO foods (id, source, name, category, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g)
       VALUES ('crea-riso', 'crea', 'Riso bianco', 'Cereali', 332, 7, 79, 0.3)`,
    );
    restoreMigrations(harness);

    const first = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(first.pending[0]!.tag).toBe(TARGET_TAG);
    expect(first.backup).not.toBeNull();

    const second = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(second.pending).toEqual([]);
    expect(second.backup).toBeNull();

    const backups = fs
      .readdirSync(path.dirname(harness.dbPath))
      .filter((name) => name.startsWith("pre-migrate-"));
    expect(backups).toHaveLength(1);
  });
});
