/**
 * Migration `0013_agent_waits` (ticket 154) attraverso la guardia di 121/132.
 *
 * Cosa deve garantire:
 * - il journal reale elenca la `0013` **dopo** la `0012` con `when` maggiore: il migrator
 *   (e la guardia) considerano pendente solo `when > last_applied`, e questo journal è avanti
 *   rispetto all'orologio — un `when` "vero" farebbe saltare la migration in silenzio;
 * - su un DB che ha già la `0012` la tabella nasce con le tre FK giuste: `user` e
 *   `chat_sessions` in `CASCADE`, `routines` in `SET NULL`;
 * - la cancellazione di una chat porta via le sue attese, quella di una routine **libera**
 *   l'attesa (`routine_id` torna `NULL`) invece di cancellarla;
 * - una seconda esecuzione non fa nulla (niente pending, niente backup).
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

const TARGET_TAG = "0013_agent_waits";
const PREVIOUS_TAG = "0012_routine";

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

/** Cartella migration temporanea riportata alla `0012` (come un server non ancora aggiornato). */
function createHarness(): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-waits-migration-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };

  const keepUntil = journal.entries.findIndex(
    (entry) => entry.tag === PREVIOUS_TAG,
  );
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
    if (item.entry.tag !== TARGET_TAG) continue;
    fs.writeFileSync(
      path.join(harness.migrationsFolder, `${item.entry.tag}.sql`),
      item.sql,
    );
    journal.entries.push(item.entry);
  }
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
}

function tableSql(sqlite: Database, table: string): string {
  const row = sqlite
    .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql?: string | null } | null;
  return (row?.sql ?? "").replace(/\s+/g, " ");
}

function indexNames(sqlite: Database, table: string): string[] {
  return (
    sqlite
      .query("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?")
      .all(table) as Array<{ name: string }>
  ).map((row) => row.name);
}

/** Un utente, una chat, una routine: il minimo per far vivere una riga di attesa. */
function seedBase(sqlite: Database): void {
  sqlite.exec(`
    INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at)
    VALUES ('user-a', 'Alice', 'alice@example.com', 1, 1, 1);
    INSERT OR IGNORE INTO chat_sessions
      (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at)
    VALUES ('chat-a', 'user-a', 'fitness', 'dietitian', 'Chat A', 'sessions/a.jsonl', 0, 1, 1);
    INSERT OR IGNORE INTO routines
      (id, user_id, app_id, agent_id, name, instruction, trigger_kind, timezone,
       limit_policy, paused, created_at, updated_at)
    VALUES
      ('r-1', 'user-a', 'fitness', 'dietitian', 'Sync', 'sincronizza', 'webhook',
       'Europe/Rome', 'wait', 0, 1, 1);
  `);
}

function insertWait(sqlite: Database, id: string, routineId: string | null): void {
  sqlite
    .query(
      `INSERT INTO agent_waits
        (id, user_id, app_id, agent_id, chat_id, opened_turn_id, note, routine_id,
         opened_at, closed_at, closed_reason)
       VALUES (?, 'user-a', 'fitness', 'dietitian', 'chat-a', 'turn-1', 'il sync', ?, 1, NULL, NULL)`,
    )
    .run(id, routineId);
}

describe("migration 0013 agent_waits", () => {
  test("il journal reale elenca la 0013 dopo la 0012, con `when` successivo", () => {
    const entries = readJournalEntries(MIGRATIONS_DIR);
    const index = entries.findIndex((entry) => entry.tag === TARGET_TAG);
    expect(index).toBeGreaterThan(0);
    const entry = entries[index]!;
    const previous = entries[index - 1]!;

    expect(previous.tag).toBe(PREVIOUS_TAG);
    expect(fs.existsSync(path.join(MIGRATIONS_DIR, `${TARGET_TAG}.sql`))).toBe(true);
    expect(entry.idx).toBe(previous.idx + 1);
    // Il journal è avanti rispetto all'orologio: la 0013 sta a 0012 + 1 giorno.
    expect(entry.when).toBe(previous.when + 86_400_000);
  });

  test("applicata su una copia con la 0012: tabella, indici e FK con la semantica giusta", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    // 1. DB fermo alla 0012, con dati reali: `agent_waits` non esiste ancora.
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    expect(
      harness.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_waits'")
        .get(),
    ).toBeNull();
    seedBase(harness.sqlite);

    // 2. Arriva la 0013: pendente, backup pre-migration, applicata.
    restoreMigrations(harness);
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-20T09:00:00.000Z") },
    );
    expect(applied.pending.map((entry) => entry.tag)).toEqual([TARGET_TAG]);
    expect(applied.backup).not.toBeNull();

    // 3. La tabella e i tre indici.
    const ddl = tableSql(harness.sqlite, "agent_waits");
    expect(ddl).toContain("FOREIGN KEY (`user_id`) REFERENCES `user`(`id`)");
    expect(ddl).toContain("ON DELETE cascade");
    expect(ddl).toContain("FOREIGN KEY (`routine_id`) REFERENCES `routines`(`id`)");
    expect(ddl).toContain("ON DELETE set null");
    expect(indexNames(harness.sqlite, "agent_waits")).toEqual(
      expect.arrayContaining([
        "idx_agent_waits_open",
        "idx_agent_waits_chat",
        "idx_agent_waits_routine",
      ]),
    );

    // 4. Cancellare la chat porta via l'attesa; cancellare la routine la **libera**.
    insertWait(harness.sqlite, "w-chat", "r-1");
    insertWait(harness.sqlite, "w-routine", "r-1");
    harness.sqlite.query("DELETE FROM chat_sessions WHERE id = 'chat-a'").run();
    expect(
      harness.sqlite.query("SELECT COUNT(*) AS n FROM agent_waits").get(),
    ).toEqual({ n: 0 });

    // Con la chat di nuovo viva, la FK della routine fa `SET NULL`.
    seedBase(harness.sqlite);
    insertWait(harness.sqlite, "w-free", "r-1");
    harness.sqlite.query("DELETE FROM routines WHERE id = 'r-1'").run();
    const freed = harness.sqlite
      .query("SELECT routine_id FROM agent_waits WHERE id = 'w-free'")
      .get() as { routine_id: string | null };
    expect(freed.routine_id).toBeNull();

    // 5. Idempotente: seconda passata senza pending e senza backup.
    const again = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(again.pending).toEqual([]);
    expect(again.backup).toBeNull();
  });
});
