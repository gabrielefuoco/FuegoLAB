/**
 * Migration `0015_clammy_mariko_yashida` (ticket 170): istanze nel Core, backfill e
 * spostamento dei workspace.
 *
 * Cosa deve garantire, su un DB con utenti e dati già esistenti:
 * - il journal reale elenca la 0015 dopo la 0014 con `when` successivo (il journal è
 *   avanti rispetto all'orologio: un `when` "vero" la farebbe saltare in silenzio);
 * - per ogni utente esistente nascono le istanze di default di Libri e Fitness
 *   (titolare = utente, tutti gli agenti del manifest dentro), con id deterministici;
 * - `chat_sessions`, `routines` e `agent_waits` vengono backfillati all'istanza di
 *   default dell'app (e restano NULL per le app senza istanza di default);
 * - i workspace su disco passano da `<userId>/<agentId>` a `<instanceId>`, fondendo i
 *   workspace degli agenti della stessa istanza senza perdere né sovrascrivere file;
 * - una seconda passata non fa nulla (idempotente);
 * - cancellare l'istanza porta via con `CASCADE` chat, routine, attese, agenti e membri.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { applyGuardedMigrations } from "../migrationGuard";
import { readJournalEntries } from "../migrationGuard";
import { migrateWorkspacesToInstances } from "../instanceWorkspaces";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const TARGET_TAG = "0015_clammy_mariko_yashida";
const PREVIOUS_TAG = "0014_romantic_gravity";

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
  dir: string;
  dataDir: string;
  migrationsFolder: string;
  dbPath: string;
  sqlite: Database;
  db: ReturnType<typeof drizzle>;
  restoreTarget: () => void;
}

function createHarness(): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "instances-migration-"));
  const migrationsFolder = path.join(dir, "drizzle");
  fs.cpSync(MIGRATIONS_DIR, migrationsFolder, { recursive: true });

  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  const targetIndex = journal.entries.findIndex((e) => e.tag === TARGET_TAG);
  const removed = journal.entries.splice(targetIndex).map((entry) => {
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
      // WAL ancora aperto su Windows
    }
  });

  const restoreTarget = () => {
    const current = JSON.parse(
      fs.readFileSync(journalPath, "utf8"),
    ) as { entries: JournalEntry[] };
    for (const item of removed) {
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
    migrationsFolder,
    dbPath,
    sqlite,
    db: drizzle(sqlite),
    restoreTarget,
  };
}

function writeWorkspace(dataDir: string, relative: string, content: string): void {
  const target = path.join(dataDir, "workspaces", relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function seedExistingData(sqlite: Database): void {
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
    VALUES
      ('user-a', 'Alice', 'alice@example.com', 1, 1, 1),
      ('user-b', 'Bob', 'bob@example.com', 1, 1, 1);

    INSERT INTO chat_sessions
      (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at)
    VALUES
      ('chat-books-a', 'user-a', 'books', 'librarian', 'Libri A', 'sessions/a', 0, 1, 1),
      ('chat-fit-a', 'user-a', 'fitness', 'dietitian', 'Fitness A', 'sessions/b', 0, 1, 1),
      ('chat-other-a', 'user-a', 'viaggi', 'planner', 'Viaggio A', 'sessions/c', 0, 1, 1),
      ('chat-books-b', 'user-b', 'books', 'librarian', 'Libri B', 'sessions/d', 0, 1, 1);

    INSERT INTO routines
      (id, user_id, app_id, agent_id, name, instruction, trigger_kind, timezone,
       limit_policy, paused, created_at, updated_at)
    VALUES
      ('r-a', 'user-a', 'fitness', 'dietitian', 'Sync', 'sincronizza', 'webhook',
       'Europe/Rome', 'wait', 0, 1, 1),
      ('r-other', 'user-a', 'viaggi', 'planner', 'Viaggio', 'pianifica', 'webhook',
       'Europe/Rome', 'wait', 0, 1, 1);

    INSERT INTO agent_waits
      (id, user_id, app_id, agent_id, chat_id, opened_turn_id, note, routine_id,
       opened_at, closed_at, closed_reason)
    VALUES
      ('w-a', 'user-a', 'fitness', 'dietitian', 'chat-fit-a', 'turn-1', 'il sync', 'r-a', 1, NULL, NULL),
      ('w-other', 'user-a', 'viaggi', 'planner', 'chat-other-a', 'turn-2', 'il viaggio', 'r-other', 1, NULL, NULL);
  `);
}

function rows<T>(sqlite: Database, sql: string, ...params: unknown[]): T[] {
  return sqlite.query(sql).all(...(params as never[])) as T[];
}

describe("migration 0015 istanze nel Core", () => {
  test("il journal reale la elenca dopo la 0014 con when successivo", () => {
    const entries = readJournalEntries(MIGRATIONS_DIR);
    const index = entries.findIndex((entry) => entry.tag === TARGET_TAG);
    expect(index).toBeGreaterThan(0);
    const entry = entries[index]!;
    const previous = entries[index - 1]!;

    expect(previous.tag).toBe(PREVIOUS_TAG);
    expect(fs.existsSync(path.join(MIGRATIONS_DIR, `${TARGET_TAG}.sql`))).toBe(true);
    expect(entry.idx).toBe(previous.idx + 1);
    expect(entry.when).toBe(previous.when + 86_400_000);
  });

  test("applicata su dati esistenti: istanze, backfill, workspace spostati, idempotenza", () => {
    const harness = createHarness();
    const options = {
      dbPath: harness.dbPath,
      migrationsFolder: harness.migrationsFolder,
    };

    // DB fermo alla 0014, con utenti/dati/workspace nella vecchia forma.
    applyGuardedMigrations({ sqlite: harness.sqlite, db: harness.db }, options);
    expect(
      harness.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'instances'")
        .get(),
    ).toBeNull();
    seedExistingData(harness.sqlite);
    writeWorkspace(harness.dataDir, "user-a/librarian/notes/libro.md", "libro di Alice");
    writeWorkspace(harness.dataDir, "user-a/gym-coach/notes/scheda.md", "scheda gym");
    writeWorkspace(harness.dataDir, "user-a/dietitian/notes/scheda.md", "scheda dieta");
    writeWorkspace(harness.dataDir, "user-a/dietitian/out/dieta.md", "dieta");
    writeWorkspace(harness.dataDir, "user-b/librarian/notes/libro-b.md", "libro di Bob");

    // Arriva la 0015.
    harness.restoreTarget();
    const applied = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      { ...options, now: new Date("2026-12-21T09:00:00.000Z") },
    );
    expect(applied.pending.map((entry) => entry.tag)).toContain(TARGET_TAG);
    expect(applied.backup).not.toBeNull();

    // Istanze di default: due utenti × due app.
    const instances = rows<{ id: string; app_id: string; name: string }>(
      harness.sqlite,
      "SELECT id, app_id, name FROM instances ORDER BY id",
    );
    expect(instances).toEqual([
      { id: "inst-books-user-a", app_id: "books", name: "La mia libreria" },
      { id: "inst-books-user-b", app_id: "books", name: "La mia libreria" },
      { id: "inst-fitness-user-a", app_id: "fitness", name: "Palestra" },
      { id: "inst-fitness-user-b", app_id: "fitness", name: "Palestra" },
    ]);

    // Agenti del manifest dentro l'istanza.
    const fitnessAgents = rows<{ agent_id: string; sort: number }>(
      harness.sqlite,
      "SELECT agent_id, sort FROM instance_agents WHERE instance_id = 'inst-fitness-user-a' ORDER BY sort",
    );
    expect(fitnessAgents).toEqual([
      { agent_id: "gym-coach", sort: 0 },
      { agent_id: "dietitian", sort: 1 },
    ]);
    expect(
      rows(harness.sqlite, "SELECT agent_id FROM instance_agents WHERE instance_id = 'inst-books-user-a'"),
    ).toEqual([{ agent_id: "librarian" }]);

    // Titolare = utente esistente.
    const members = rows<{ instance_id: string; user_id: string; role: string }>(
      harness.sqlite,
      "SELECT instance_id, user_id, role FROM instance_members ORDER BY instance_id",
    );
    expect(members).toHaveLength(4);
    expect(members.every((m) => m.role === "owner")).toBe(true);
    expect(members.find((m) => m.instance_id === "inst-books-user-a")).toMatchObject({
      user_id: "user-a",
    });

    // Backfill chat: solo le app con istanza di default.
    const chats = rows<{ id: string; instance_id: string | null }>(
      harness.sqlite,
      "SELECT id, instance_id FROM chat_sessions ORDER BY id",
    );
    expect(Object.fromEntries(chats.map((c) => [c.id, c.instance_id]))).toEqual({
      "chat-books-a": "inst-books-user-a",
      "chat-books-b": "inst-books-user-b",
      "chat-fit-a": "inst-fitness-user-a",
      "chat-other-a": null,
    });

    // Backfill routine e attese.
    expect(
      rows<{ id: string; instance_id: string | null }>(
        harness.sqlite,
        "SELECT id, instance_id FROM routines ORDER BY id",
      ),
    ).toEqual([
      { id: "r-a", instance_id: "inst-fitness-user-a" },
      { id: "r-other", instance_id: null },
    ]);
    expect(
      rows<{ id: string; instance_id: string | null }>(
        harness.sqlite,
        "SELECT id, instance_id FROM agent_waits ORDER BY id",
      ),
    ).toEqual([
      { id: "w-a", instance_id: "inst-fitness-user-a" },
      { id: "w-other", instance_id: null },
    ]);

    // Workspace spostati: le vecchie cartelle non ci sono più.
    const workspaces = path.join(harness.dataDir, "workspaces");
    expect(fs.existsSync(path.join(workspaces, "user-a"))).toBe(false);
    expect(fs.existsSync(path.join(workspaces, "user-b"))).toBe(false);

    // Libri: il workspace del Bibliotecario è sotto l'istanza.
    expect(
      fs.readFileSync(path.join(workspaces, "inst-books-user-a", "notes", "libro.md"), "utf8"),
    ).toBe("libro di Alice");
    expect(
      fs.readFileSync(path.join(workspaces, "inst-books-user-b", "notes", "libro-b.md"), "utf8"),
    ).toBe("libro di Bob");

    // Fitness: i due workspace degli agenti sono fusi in quello dell'istanza, e il
    // conflitto di nome non ha sovrascritto nulla.
    const fitnessNotes = fs.readdirSync(path.join(workspaces, "inst-fitness-user-a", "notes")).sort();
    expect(fitnessNotes).toEqual(["scheda.from-dietitian.md", "scheda.md"]);
    const contents = fitnessNotes.map((name) =>
      fs.readFileSync(path.join(workspaces, "inst-fitness-user-a", "notes", name), "utf8"),
    );
    expect(contents.sort()).toEqual(["scheda dieta", "scheda gym"]);
    expect(
      fs.readFileSync(path.join(workspaces, "inst-fitness-user-a", "out", "dieta.md"), "utf8"),
    ).toBe("dieta");

    // Seconda passata: nessuna migration pendente, nessun backup, file intatti.
    const again = applyGuardedMigrations(
      { sqlite: harness.sqlite, db: harness.db },
      options,
    );
    expect(again.pending).toEqual([]);
    expect(again.backup).toBeNull();
    expect(rows(harness.sqlite, "SELECT COUNT(*) AS n FROM instances")).toEqual([{ n: 4 }]);
    const moverAgain = migrateWorkspacesToInstances(harness.sqlite, harness.dataDir);
    expect(moverAgain.moved).toBe(0);
    expect(
      fs.readdirSync(path.join(workspaces, "inst-fitness-user-a", "notes")).sort(),
    ).toEqual(["scheda.from-dietitian.md", "scheda.md"]);

    // Cancellare l'istanza porta via chat, routine, attese, agenti e membri (CASCADE).
    harness.sqlite.query("DELETE FROM instances WHERE id = 'inst-books-user-a'").run();
    expect(
      rows(harness.sqlite, "SELECT id FROM chat_sessions WHERE id = 'chat-books-a'"),
    ).toEqual([]);
    expect(
      rows(harness.sqlite, "SELECT instance_id FROM instance_agents WHERE instance_id = 'inst-books-user-a'"),
    ).toEqual([]);
    expect(
      rows(harness.sqlite, "SELECT user_id FROM instance_members WHERE instance_id = 'inst-books-user-a'"),
    ).toEqual([]);

    harness.sqlite.query("DELETE FROM instances WHERE id = 'inst-fitness-user-a'").run();
    expect(rows(harness.sqlite, "SELECT id FROM routines WHERE id = 'r-a'")).toEqual([]);
    expect(rows(harness.sqlite, "SELECT id FROM agent_waits WHERE id = 'w-a'")).toEqual([]);
  });
});
