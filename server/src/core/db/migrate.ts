import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { applyGuardedMigrations } from "./migrationGuard";
import { applyGuardedMigrationsWithPlugins } from "./pluginMigrations";
import { backendPlugins } from "../registry";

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

// Migration dei plugin (ticket 133): cartelle `plugins/<id>/server/drizzle`, tabella
// `__pos_plugin_migrations`, baseline per le tabelle già create dalle migration del core.
const pluginMigrations = backendPlugins.map((plugin) => ({
  id: plugin.id,
  tableNames: plugin.tableNames,
  ...(plugin.migrationsDir ? { migrationsDir: plugin.migrationsDir } : {}),
}));

let failed = false;

try {
  // Backup pre-migration solo se (a) ci sono migration pendenti e (b) il DB
  // contiene gia' qualcosa da perdere. Su un DB nuovo non creiamo file inutili;
  // se il backup fallisce NON migriamo (il container deve morire prima, non a meta').
  // La sequenza vive in `migrationGuard`: core e plugin condividono la stessa policy
  // di backup (ticket 132, 133).
  applyGuardedMigrationsWithPlugins(
    { sqlite, db },
    {
      dbPath,
      migrationsFolder,
      plugins: pluginMigrations,
      ...(process.env.DATA_DIR?.trim()
        ? { dataDir: process.env.DATA_DIR.trim() }
        : {}),
      log: (message) => console.log(`[migrate] ${message}`),
    },
  );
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
