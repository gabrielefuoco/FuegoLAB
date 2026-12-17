import fs from "node:fs";
import path from "node:path";
import { createTempTestDb, type TempTestDb } from "@core/testing/db";
import * as coreSchema from "@core/db/schema";
import { createScopedPluginDb } from "@core/registry/scopedDb";
import { NOW } from "./fixtures";

export const BRIEFING_MIGRATION_SQL = path.resolve(
  import.meta.dir,
  "../drizzle/0000_init_briefing.sql",
);

/** Le migration del plugin, in ordine lessicografico (= ordine di applicazione). */
export const BRIEFING_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");

export interface BriefingHarness {
  tdb: TempTestDb;
  db: TempTestDb["db"];
  scopedDb: TempTestDb["db"];
  instA: string;
  instB: string;
}

/**
 * DB temporaneo con le migration del core + quella del plugin Briefing, due utenti e
 * due istanze dell'app (inst-a con user-a titolare e user-b membro, inst-b di user-a).
 */
export function createBriefingHarness(): BriefingHarness {
  const tdb = createTempTestDb();
  // Tutte le migration del plugin, come fa il core all'avvio (0000, 0001, …).
  for (const file of fs
    .readdirSync(BRIEFING_MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const statement of fs
      .readFileSync(path.join(BRIEFING_MIGRATIONS_DIR, file), "utf8")
      .split("--> statement-breakpoint")) {
      const sql = statement.trim();
      if (sql) tdb.sqlite.exec(sql);
    }
  }
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);

  tdb.db
    .insert(coreSchema.instances)
    .values([
      {
        id: "inst-a",
        appId: "briefing",
        name: "Il mio briefing",
        createdAt: NOW,
      },
      {
        id: "inst-b",
        appId: "briefing",
        name: "Altro briefing",
        createdAt: NOW,
      },
    ])
    .onConflictDoNothing()
    .run();

  tdb.db
    .insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "inst-a", userId: "user-a", role: "owner" },
      { instanceId: "inst-a", userId: "user-b", role: "member" },
      { instanceId: "inst-b", userId: "user-a", role: "owner" },
    ])
    .onConflictDoNothing()
    .run();

  const scopedDb = createScopedPluginDb(tdb.db, "briefing", {
    tables: ["briefing_sources", "briefing_items"],
  });

  return { tdb, db: tdb.db, scopedDb, instA: "inst-a", instB: "inst-b" };
}
