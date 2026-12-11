/**
 * Migration `0007_shallow_phalanx` (ticket 128) attraverso la guardia di 121/132.
 *
 * Cosa deve garantire:
 * - `pending_actions.dedupe_key` nasce **nullable**: le righe storiche restano valide e
 *   senza chiave (nessuna deduplica retroattiva, nessun backfill);
 * - l'indice unico è **parziale** (`WHERE status = 'pending' AND dedupe_key IS NOT NULL`):
 *   le righe risolte e quelle senza chiave non collidono;
 * - la migration viene vista come pendente (il `when` del journal è successivo a 0006),
 *   con backup pre-migration, e una seconda esecuzione non fa nulla.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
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

const TARGET_TAG = "0007_shallow_phalanx";
const PREVIOUS_TAG = "0006_foods_fts";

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

interface RemovedMigration {
  entry: JournalEntry;
  sql: string;
}

interface Harness {
  migrationsFolder: string;
  dbPath: string;
  sqlite: Database;
  db: ReturnType<typeof drizzle>;
  removed: RemovedMigration[];
}

/** Cartella migration temporanea riportata a `lastTag` (come un server non ancora aggiornato). */
function createHarness(lastTag = PREVIOUS_TAG): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-key-migration-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };

  const keepUntil = journal.entries.findIndex((entry) => entry.tag === lastTag);
  const removed = journal.entries.splice(keepUntil + 1).map((entry) => {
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

  return { migrationsFolder, dbPath, sqlite, db: drizzle(sqlite), removed };
}

function restoreMigrations(harness: Harness): void {
  const journalPath = path.join(harness.migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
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

function columns(sqlite: Database, table: string): string[] {
  return (
    sqlite.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  ).map((row) => row.name);
}

function indexSql(sqlite: Database, name: string): string | null {
  const row = sqlite
    .query("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
    .get(name) as { sql?: string | null } | null;
  return row?.sql ?? null;
}

/** Righe storiche: una chat con 3 proposte pending (una per turno) e una già confermata. */
function seedPendingActions(sqlite: Database): void {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
    VALUES ('user-a', 'Alice', 'alice@example.com', 1, 1, 1);
    INSERT INTO chat_sessions
      (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at)
    VALUES ('chat-a', 'user-a', 'books', 'librarian', 'Chat A', 'sessions/a.jsonl', 0, 1, 1);
    INSERT INTO pending_actions
      (id, user_id, app_id, chat_id, turn_id, action_type, payload_json, status, created_at)
    VALUES
      ('p-1', 'user-a', 'books', 'chat-a', 'turn-1', 'book.upsert', '{"title":"Uno"}', 'pending', 1),
      ('p-2', 'user-a', 'books', 'chat-a', 'turn-2', 'book.upsert', '{"title":"Due"}', 'pending', 2),
      ('p-3', 'user-a', 'books', 'chat-a', 'turn-3', 'book.upsert', '{"title":"Tre"}', 'confirmed', 3);
  `);
}

describe("migration 0007 dedupe_key + applyGuardedMigrations", () => {
  test("il journal reale elenca 0007 come ultima voce, con `when` successivo a 0006", () => {
    const entries = readJournalEntries(MIGRATIONS_DIR);
    const last = entries[entries.length - 1]!;
    const previous = entries[entries.length - 2]!;

    expect(last.tag).toBe(TARGET_TAG);
    expect(previous.tag).toBe(PREVIOUS_TAG);
    expect(fs.existsSync(path.join(MIGRATIONS_DIR, `${TARGET_TAG}.sql`))).toBe(
      true,
    );
    expect(last.idx).toBe(previous.idx + 1);
    // Il migrator Drizzle (e la guardia) considerano pendente una migration solo se
    // `when > last_applied`: un `when` più vecchio della 0006 non verrebbe mai applicata.
    expect(last.when).toBeGreaterThan(previous.when);
  });

  test("la guardia applica 0007 su un DB con righe storiche: colonna nullable + indice parziale", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    // 1. DB fermo alla 0006, con dati reali: nessuna traccia di dedupe_key.
    applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(columns(harness.sqlite, "pending_actions")).not.toContain(
      "dedupe_key",
    );
    seedPendingActions(harness.sqlite);

    // 2. Arriva la 0007: pendente, backup pre-migration (il DB ha dati), applicata.
    restoreMigrations(harness);
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-12T09:00:00.000Z") },
    );
    expect(applied.pending.map((entry) => entry.tag)).toEqual([TARGET_TAG]);
    expect(applied.backup).not.toBeNull();
    expect(fs.existsSync(applied.backup!.path)).toBe(true);

    // 3. Colonna presente, nullable, righe storiche intatte e senza chiave.
    expect(columns(harness.sqlite, "pending_actions")).toContain("dedupe_key");
    const historical = harness.sqlite
      .query("SELECT id, dedupe_key FROM pending_actions ORDER BY id")
      .all() as Array<{ id: string; dedupe_key: string | null }>;
    expect(historical.map((row) => row.id)).toEqual(["p-1", "p-2", "p-3"]);
    expect(historical.every((row) => row.dedupe_key === null)).toBe(true);

    // 4. Indice unico parziale con la clausola WHERE richiesta.
    const sql = indexSql(harness.sqlite, "uq_pending_active_dedupe");
    expect(sql).not.toBeNull();
    // Normalizza i qualifier (`"pending_actions".`) emessi da Drizzle per confrontare la clausola.
    const normalizedSql = sql!.replace(/[`"]/g, "").replace(/\s+/g, " ");
    expect(normalizedSql.toLowerCase()).toContain("unique index");
    expect(normalizedSql).toContain(
      "(chat_id,turn_id,action_type,dedupe_key)",
    );
    expect(normalizedSql).toContain(
      "WHERE pending_actions.status = 'pending' AND pending_actions.dedupe_key IS NOT NULL",
    );
  });

  test("l'indice parziale blocca solo i doppioni pending con la stessa chiave", () => {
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
    seedPendingActions(harness.sqlite);

    const insert = harness.sqlite.prepare(
      `INSERT INTO pending_actions
        (id, user_id, app_id, chat_id, turn_id, action_type, payload_json, status, created_at, dedupe_key)
       VALUES (?, 'user-a', 'books', 'chat-a', ?, 'book.upsert', '{}', ?, ?, ?)`,
    );

    // Chiave NULL: nessun conflitto, anche con altra riga NULL nello stesso turno.
    insert.run("n-1", "turn-9", "pending", 10, null);
    insert.run("n-2", "turn-9", "pending", 11, null);

    // Prima riga con chiave: ok. Seconda identica nello stesso turno: violazione.
    insert.run("k-1", "turn-4", "pending", 12, "book-id:book-42");
    expect(() =>
      insert.run("k-2", "turn-4", "pending", 13, "book-id:book-42"),
    ).toThrow();

    // Turno diverso: nessun conflitto (la deduplica è per turno).
    insert.run("k-3", "turn-5", "pending", 14, "book-id:book-42");

    // Riga risolta con la stessa chiave: fuori dall'indice, la nuova proposta passa.
    harness.sqlite
      .query("UPDATE pending_actions SET status = 'confirmed' WHERE id = 'k-1'")
      .run();
    insert.run("k-4", "turn-4", "pending", 15, "book-id:book-42");

    const pendingWithKey = harness.sqlite
      .query(
        "SELECT COUNT(*) AS n FROM pending_actions WHERE dedupe_key = 'book-id:book-42' AND status = 'pending'",
      )
      .get() as { n: number };
    expect(pendingWithKey.n).toBe(2);
  });

  test("una seconda esecuzione non ha migration pendenti e non crea backup", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    restoreMigrations(harness);

    const first = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(first.pending.map((entry) => entry.tag)).toEqual([TARGET_TAG]);
    expect(first.backup).not.toBeNull();

    const second = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(second.pending).toEqual([]);
    expect(second.backup).toBeNull();
  });
});
