import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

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

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const sqlite = new Database(dbPath, { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec("PRAGMA busy_timeout = 5000;");

export const db = drizzle(sqlite, { schema });
