import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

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

try {
  console.log(`[migrate] Applico migration da ${migrationsFolder} su ${dbPath}...`);
  migrate(db, { migrationsFolder });
  console.log("[migrate] Completato.");
} finally {
  sqlite.close();
}
