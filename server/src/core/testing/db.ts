import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { migrateLegacyArtifacts } from "../db/artifactsLegacy";
import { books } from "@plugins/books/server/schema";
import type { BooksDatabase } from "@plugins/books/server/booksService";
import type { db as DefaultDb } from "../db/client";
import * as coreSchema from "../db/schema";
import type { HitlDatabase } from "../hitl";

export const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "drizzle",
);

export const fullTestSchema = { ...coreSchema, books };

export type TestDrizzleDb = typeof DefaultDb;

export interface TempTestDb {
  tempDir: string;
  dataDir: string;
  coversRoot: string;
  dbPath: string;
  sqlite: Database;
  db: TestDrizzleDb;
  hitlDb: HitlDatabase;
  booksDb: BooksDatabase;
  seedUsers: (
    users?: Array<{ id: string; name: string; email: string }>,
  ) => void;
  /**
   * Istanze di default (Libri e Fitness) per gli utenti indicati, con l'id deterministico
   * della migration 0015 (`inst-<app>-<userId>`). I dati dei plugin vivono in un'istanza
   * (ticket 171): i test che scrivono su `books`/tabelle fitness la chiamano dopo seedUsers.
   */
  seedInstances: (userIds?: string[]) => void;
  cleanup: () => void;
}

export interface CreateTempTestDbOptions {
  fileBacked?: boolean;
  prefix?: string;
}

/**
 * Crea un DB SQLite temporaneo isolato con tutte le migration Drizzle applicate,
 * pragma WAL/FK/busy_timeout attivi e cleanup deterministico.
 */
export function createTempTestDb(
  options: CreateTempTestDbOptions = {},
): TempTestDb {
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), options.prefix ?? "pos-test-"),
  );
  const dataDir = path.join(tempDir, "data");
  const coversRoot = path.join(dataDir, "covers");
  fs.mkdirSync(dataDir, { recursive: true });

  const dbPath = options.fileBacked
    ? path.join(dataDir, "app.db")
    : ":memory:";

  const sqlite = new Database(dbPath, { create: true });
  if (options.fileBacked) {
    sqlite.exec("PRAGMA journal_mode = WAL;");
  }
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const rawDb = drizzle(sqlite, { schema: fullTestSchema });
  migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
  // Stesso passo post-migration del server (ticket 182): drena i vecchi artefatti (spec di
  // widget) in documenti e toglie di mezzo la tabella parcheggiata vuota dei DB nuovi.
  migrateLegacyArtifacts(sqlite, dataDir);

  const seedUsers = (
    users: Array<{ id: string; name: string; email: string }> = [
      { id: "user-a", name: "Alice", email: "alice@example.com" },
      { id: "user-b", name: "Bob", email: "bob@example.com" },
    ],
  ) => {
    const now = new Date();
    rawDb
      .insert(coreSchema.user)
      .values(
        users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .run();
  };

  const seedInstances = (userIds?: string[]) => {
    const now = new Date();
    const ids =
      userIds ??
      (
        rawDb
          .select({ id: coreSchema.user.id })
          .from(coreSchema.user)
          .all() as Array<{ id: string }>
      ).map((row) => row.id);
    if (ids.length === 0) return;
    rawDb
      .insert(coreSchema.instances)
      .values(
        ids.flatMap((id) => [
          { id: `inst-books-${id}`, appId: "books", name: "La mia libreria", createdAt: now },
          { id: `inst-fitness-${id}`, appId: "fitness", name: "Palestra", createdAt: now },
        ]),
      )
      .onConflictDoNothing()
      .run();
  };

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      sqlite.close(false);
    } catch {
      // ignore already-closed handle
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows WAL handle cleanup fallback
    }
  };

  return {
    tempDir,
    dataDir,
    coversRoot,
    dbPath,
    sqlite,
    db: rawDb as unknown as TestDrizzleDb,
    hitlDb: rawDb as unknown as HitlDatabase,
    booksDb: rawDb as unknown as BooksDatabase,
    seedUsers,
    seedInstances,
    cleanup,
  };
}
