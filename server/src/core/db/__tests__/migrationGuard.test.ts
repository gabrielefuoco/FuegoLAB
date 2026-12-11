import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  hasPendingMigrations,
  isEmptyDatabase,
  pendingMigrations,
  preMigrateBackup,
  readAppliedMigrations,
  readJournalEntries,
} from "../migrationGuard";

interface Harness {
  dir: string;
  migrationsFolder: string;
  dbPath: string;
  sqlite: Database;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

/** Journal sintetico con N voci + DB temporaneo con M migration applicate. */
function createHarness(options: {
  journalEntries: number;
  applied?: number;
  withAppliedTable?: boolean;
}): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migration-guard-"));
  const migrationsFolder = path.join(dir, "drizzle");
  const dbPath = path.join(dir, "data", "app.db");

  fs.mkdirSync(path.join(migrationsFolder, "meta"), { recursive: true });
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const entries = Array.from({ length: options.journalEntries }, (_, idx) => ({
    idx,
    version: "6",
    when: 1_800_000_000_000 + idx * 1_000,
    tag: `000${idx}_synthetic`,
    breakpoints: true,
  }));
  fs.writeFileSync(
    path.join(migrationsFolder, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "sqlite", entries }, null, 2),
  );

  const sqlite = new Database(dbPath, { create: true });
  if (options.withAppliedTable !== false) {
    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS `__drizzle_migrations` (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
    );
    for (let i = 0; i < (options.applied ?? 0); i += 1) {
      sqlite.query(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
      ).run(`hash-${i}`, entries[i].when);
    }
  }

  const cleanup = () => {
    try {
      sqlite.close(false);
    } catch {
      // handle gia' chiuso
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // WAL handle su Windows
    }
  };
  cleanups.push(cleanup);

  return { dir, migrationsFolder, dbPath, sqlite, cleanup };
}

describe("migrationGuard / migration pendenti", () => {
  test("journal con 2 voci e __drizzle_migrations con 1 -> 1 pendente", () => {
    const { sqlite, migrationsFolder } = createHarness({
      journalEntries: 2,
      applied: 1,
    });

    const pending = pendingMigrations(sqlite, migrationsFolder);

    expect(pending).toHaveLength(1);
    expect(pending[0]?.idx).toBe(1);
    expect(hasPendingMigrations(sqlite, migrationsFolder)).toBe(true);
  });

  test("journal con 2 voci e __drizzle_migrations con 2 -> nessuna pendente", () => {
    const { sqlite, migrationsFolder } = createHarness({
      journalEntries: 2,
      applied: 2,
    });

    expect(pendingMigrations(sqlite, migrationsFolder)).toHaveLength(0);
    expect(hasPendingMigrations(sqlite, migrationsFolder)).toBe(false);
  });

  test("tabella __drizzle_migrations assente -> tutte le voci sono pendenti", () => {
    const { sqlite, migrationsFolder } = createHarness({
      journalEntries: 2,
      withAppliedTable: false,
    });

    expect(hasPendingMigrations(sqlite, migrationsFolder)).toBe(true);
    expect(readAppliedMigrations(sqlite)).toEqual({
      count: 0,
      lastAppliedWhen: null,
    });
  });

  test("journal vuoto -> nessuna migration pendente", () => {
    const { sqlite, migrationsFolder } = createHarness({
      journalEntries: 0,
      applied: 0,
    });

    expect(hasPendingMigrations(sqlite, migrationsFolder)).toBe(false);
  });

  test("readJournalEntries ordina per `when`", () => {
    const { migrationsFolder } = createHarness({ journalEntries: 3 });

    const entries = readJournalEntries(migrationsFolder);

    expect(entries.map((entry) => entry.idx)).toEqual([0, 1, 2]);
  });
});

describe("migrationGuard / isEmptyDatabase", () => {
  test("DB appena creato (solo __drizzle_migrations) e' vuoto", () => {
    const { sqlite } = createHarness({ journalEntries: 1, applied: 0 });

    expect(isEmptyDatabase(sqlite)).toBe(true);
  });

  test("DB con una tabella applicativa non e' vuoto", () => {
    const { sqlite } = createHarness({ journalEntries: 1, applied: 0 });
    sqlite.exec("CREATE TABLE app_data (id text primary key)");

    expect(isEmptyDatabase(sqlite)).toBe(false);
  });
});

describe("migrationGuard / preMigrateBackup", () => {
  test("crea pre-migrate-<timestamp>.db accanto al DB e non tocca l'originale", () => {
    const { sqlite, dbPath } = createHarness({
      journalEntries: 1,
      applied: 1,
    });
    sqlite.exec("CREATE TABLE app_data (id text primary key)");
    sqlite.exec("INSERT INTO app_data (id) VALUES ('riga-1')");

    const backup = preMigrateBackup(
      sqlite,
      dbPath,
      new Date("2026-12-11T14:03:05.123Z"),
    );

    expect(path.dirname(backup.path)).toBe(path.dirname(dbPath));
    expect(path.basename(backup.path)).toBe(
      "pre-migrate-2026-12-11T14-03-05-123Z.db",
    );
    expect(backup.bytes).toBeGreaterThan(0);
    expect(fs.existsSync(backup.path)).toBe(true);

    const copy = new Database(backup.path, { readonly: true });
    try {
      const row = copy.query("SELECT id FROM app_data").get() as { id: string };
      expect(row.id).toBe("riga-1");
    } finally {
      copy.close();
    }
  });

  test("se il target non e' scrivibile lancia un errore esplicito", () => {
    const { sqlite, dir } = createHarness({ journalEntries: 1, applied: 1 });
    // Directory inesistente: VACUUM INTO non puo' scrivere il file.
    const bogus = path.join(dir, "non-esiste", "app.db");

    expect(() => preMigrateBackup(sqlite, bogus)).toThrow(
      /Backup pre-migration fallito/,
    );
  });
});
