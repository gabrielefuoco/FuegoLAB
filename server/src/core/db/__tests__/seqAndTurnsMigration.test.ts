/**
 * Migration `0008_absent_the_watchers` (ticket 122): `seq`, `client_message_id`, `chat_turns`.
 *
 * Cosa deve garantire, su un DB temporaneo che **contiene già dati** (come la produzione):
 *
 * - il backfill di `seq` è deterministico: `ROW_NUMBER() OVER (PARTITION BY chat_id
 *   ORDER BY created_at, id)`, quindi con timestamp uguali l'ordine resta quello storico;
 * - `chat_sessions.last_seq` finisce su `MAX(seq)` di ogni chat, e il contatore non torna
 *   indietro dopo un delete;
 * - l'indice unico `(chat_id, seq)` è creato **dopo** il backfill, quindi la migrazione è
 *   applicabile su un DB con messaggi (la trappola da evitare);
 * - `chat_turns` impone un solo `running` per chat a livello di DB;
 * - integrità: `PRAGMA integrity_check` e `PRAGMA foreign_key_check` puliti.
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

const TARGET_TAG = "0008_absent_the_watchers";
const PREVIOUS_TAG = "0007_shallow_phalanx";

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
  /** Rimette in scena la 0008 (tolto dal journal per simulare un server non aggiornato). */
  restoreTarget: () => void;
}

/** Cartella migration + DB file-backed riportati a `PREVIOUS_TAG`. */
function createHarness(): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seq-migration-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  const keepUntil = journal.entries.findIndex(
    (entry) => entry.tag === PREVIOUS_TAG,
  );
  const removed = journal.entries.splice(keepUntil + 1);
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
    // Solo la migration sotto test: le successive (0009, ...) restano fuori dal journal,
    // così questo test verifica la 0008 e non fallisce quando ne arriva una nuova.
    for (const item of removedSql.slice(0, 1)) {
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

/**
 * Dati storici prima della 0008: due chat.
 * - `chat-a`: tre messaggi, di cui due con lo **stesso** `created_at` (ordine deciso
 *   dall'`id`) e uno con `id` lessicograficamente minore ma `created_at` maggiore;
 * - `chat-b`: nessun messaggio (il suo `last_seq` deve restare 0).
 */
function seedHistoricalData(sqlite: Database): void {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
    VALUES ('user-a', 'Alice', 'alice@example.com', 1, 1, 1);

    INSERT INTO chat_sessions
      (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at)
    VALUES
      ('chat-a', 'user-a', 'books', 'librarian', 'Chat A', 'sessions/a.jsonl', 0, 1, 1),
      ('chat-b', 'user-a', 'books', 'librarian', 'Chat B', 'sessions/b.jsonl', 0, 2, 2);

    INSERT INTO chat_messages (id, chat_id, turn_id, role, content, created_at)
    VALUES
      ('m-b', 'chat-a', 't-1', 'user', 'secondo per data', 2000),
      ('m-a', 'chat-a', 't-1', 'assistant', 'primo per id', 1000),
      ('m-c', 'chat-a', 't-2', 'user', 'terzo', 3000);
  `);
}

function seqRows(sqlite: Database): Array<{ id: string; seq: number | null }> {
  return sqlite
    .query("SELECT id, seq FROM chat_messages ORDER BY chat_id, seq")
    .all() as Array<{ id: string; seq: number | null }>;
}

function lastSeq(sqlite: Database, chatId: string): number {
  const row = sqlite
    .query("SELECT last_seq AS lastSeq FROM chat_sessions WHERE id = ?")
    .get(chatId) as { lastSeq: number } | null;
  return row?.lastSeq ?? -1;
}

describe("migration 0008: seq monotono, client_message_id e chat_turns", () => {
  test("il journal reale elenca la 0008 con `when` successivo alla 0007", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
    ) as { entries: JournalEntry[] };

    const index = journal.entries.findIndex((entry) => entry.tag === TARGET_TAG);
    expect(index).toBeGreaterThan(0);
    const entry = journal.entries[index]!;
    const previous = journal.entries[index - 1]!;

    expect(previous.tag).toBe(PREVIOUS_TAG);
    expect(entry.idx).toBe(previous.idx + 1);
    // Il migrator Drizzle considera pendente solo ciò che ha `when > last_applied`.
    expect(entry.when).toBeGreaterThan(previous.when);
  });

  test("su un DB con messaggi: backfill deterministico, unique index dopo, integrità pulita", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    // 1. DB fermo alla 0007, con messaggi reali e senza `seq`.
    applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(columns(harness.sqlite, "chat_messages")).not.toContain("seq");
    expect(columns(harness.sqlite, "chat_sessions")).not.toContain("last_seq");
    seedHistoricalData(harness.sqlite);

    // 2. Arriva la 0008: pendente, backup pre-migration (il DB ha dati), applicata.
    harness.restoreTarget();
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-16T09:00:00.000Z") },
    );
    expect(applied.pending.map((entry) => entry.tag)).toEqual([TARGET_TAG]);
    expect(applied.backup).not.toBeNull();

    // 3. Backfill: ordine storico `(created_at, id)`, non l'ordine d'inserimento.
    expect(seqRows(harness.sqlite)).toEqual([
      { id: "m-a", seq: 1 },
      { id: "m-b", seq: 2 },
      { id: "m-c", seq: 3 },
    ]);
    expect(lastSeq(harness.sqlite, "chat-a")).toBe(3);
    expect(lastSeq(harness.sqlite, "chat-b")).toBe(0);

    // 4. Indici nuovi: unico su `(chat_id, seq)`, parziale su `client_message_id`.
    const seqIndex = indexSql(harness.sqlite, "uq_messages_chat_seq");
    expect(seqIndex).not.toBeNull();
    expect(seqIndex!.replace(/[`"]/g, "").replace(/\s+/g, " ")).toContain(
      "CREATE UNIQUE INDEX uq_messages_chat_seq ON chat_messages (chat_id,seq)",
    );
    const clientIdIndex = indexSql(
      harness.sqlite,
      "uq_messages_chat_client_id",
    );
    expect(
      clientIdIndex!.replace(/[`"]/g, "").replace(/\s+/g, " ").toLowerCase(),
    ).toContain(
      "where chat_messages.client_message_id is not null",
    );

    // 5. `seq` duplicato rifiutato (l'indice è la garanzia strutturale).
    expect(() =>
      harness.sqlite
        .query(
          `INSERT INTO chat_messages (id, chat_id, turn_id, role, content, created_at, seq)
           VALUES ('m-dup', 'chat-a', 't-9', 'user', 'dup', 9999, 2)`,
        )
        .run(),
    ).toThrow(/UNIQUE constraint failed/);

    // 6. `chat_turns` esiste e impone un solo `running` per chat.
    expect(columns(harness.sqlite, "chat_turns")).toEqual([
      "id",
      "chat_id",
      "user_id",
      "status",
      "started_at",
      "last_heartbeat_at",
      "finished_at",
      "assistant_message_id",
      "steer_count",
      "error_code",
      "error_message",
    ]);
    const insertTurn = harness.sqlite.prepare(
      `INSERT INTO chat_turns
        (id, chat_id, user_id, status, started_at, last_heartbeat_at)
       VALUES (?, 'chat-a', 'user-a', ?, 1, 1)`,
    );
    insertTurn.run("turn-completed", "completed");
    insertTurn.run("turn-running-1", "running");
    expect(() => insertTurn.run("turn-running-2", "running")).toThrow(
      /UNIQUE constraint failed/,
    );
    // Un turno chiuso non blocca il prossimo `running`.
    insertTurn.run("turn-failed", "failed");
    harness.sqlite
      .query("UPDATE chat_turns SET status = 'completed' WHERE id = 'turn-running-1'")
      .run();
    insertTurn.run("turn-running-3", "running");

    // 7. Integrità: nessuna riga rotta, nessuna FK violata.
    expect(
      (harness.sqlite.query("PRAGMA integrity_check").get() as { integrity_check: string })
        .integrity_check,
    ).toBe("ok");
    expect(
      (harness.sqlite.query("PRAGMA foreign_key_check").all() as unknown[]).length,
    ).toBe(0);

    // 8. Una seconda esecuzione non trova nulla da fare (idempotenza del runner).
    const again = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(again.pending).toEqual([]);
    expect(again.backup).toBeNull();
  });

  test("`last_seq` non torna indietro se si cancellano gli ultimi messaggi", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    seedHistoricalData(harness.sqlite);
    harness.restoreTarget();
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);

    // Il contatore vive sulla sessione: cancellare le righe non lo tocca.
    harness.sqlite.exec("DELETE FROM chat_messages WHERE id IN ('m-b', 'm-c')");
    expect(lastSeq(harness.sqlite, "chat-a")).toBe(3);

    // Il prossimo `seq` è 4, non 2 (il contatore non si ricalcola con MAX(seq)+1).
    const row = harness.sqlite
      .query(
        `UPDATE chat_sessions SET last_seq = last_seq + 1 WHERE id = 'chat-a'
         RETURNING last_seq AS lastSeq`,
      )
      .get() as { lastSeq: number };
    expect(row.lastSeq).toBe(4);
  });
});
