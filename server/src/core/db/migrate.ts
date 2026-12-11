import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import {
  isEmptyDatabase,
  pendingMigrations,
  preMigrateBackup,
} from "./migrationGuard";

const defaultDbPath = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "data",
  "app.db",
);

const dbPath =
  process.env.DB_PATH?.trim() ||
  (process.env.DATA_DIR?.trim()
    ? path.join(process.env.DATA_DIR.trim(), "app.db")
    : defaultDbPath);

const migrationsFolder = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "drizzle",
);

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

if (!fs.existsSync(migrationsFolder)) {
  console.error(`[migrate] Cartella migration non trovata: ${migrationsFolder}`);
  console.error('[migrate] Esegui prima "bun run db:generate" per generare i file SQL.');
  process.exit(1);
}

const sqlite = new Database(dbPath, { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec("PRAGMA busy_timeout = 5000;");

const db = drizzle(sqlite);

let failed = false;

try {
  // Backup pre-migration solo se (a) ci sono migration pendenti e (b) il DB
  // contiene gia' qualcosa da perdere. Su un DB nuovo non creiamo file inutili;
  // se il backup fallisce NON migriamo (il container deve morire prima, non a meta').
  const pending = pendingMigrations(sqlite, migrationsFolder);

  if (pending.length > 0) {
    if (isEmptyDatabase(sqlite)) {
      console.log("[migrate] DB nuovo (nessuna tabella): salto il backup pre-migration.");
    } else {
      const backup = preMigrateBackup(sqlite, dbPath);
      console.log(
        `[migrate] Backup pre-migration: ${backup.path} (${backup.bytes} bytes)`,
      );
    }
  } else {
    console.log("[migrate] Nessuna migration pendente: nessun backup pre-migration.");
  }

  console.log(`[migrate] Applico migration da ${migrationsFolder} su ${dbPath}...`);
  migrate(db, { migrationsFolder });
  console.log("[migrate] Completato.");
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[migrate] ERRORE: ${message}`);
  failed = true;
} finally {
  sqlite.close();
}

if (failed) {
  // Migrazione non applicata (o fallita): il container non deve restare vivo a schema incompleto.
  process.exit(1);
}
