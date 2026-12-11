import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

export type CoreDb = ReturnType<typeof drizzle<typeof schema>>;

/** Handle posseduto dal composition root (`createCore`): DB, connessione e chiusura. */
export interface CoreDatabase {
  readonly db: CoreDb;
  readonly sqlite: Database;
  readonly path: string;
  /** Idempotente: chiude la connessione, ignorando un secondo `close()`. */
  readonly close: () => void;
}

export interface OpenCoreDatabaseOptions {
  /** Percorso del file SQLite (oppure `":memory:"`). Nessun default implicito. */
  dbPath: string;
}

/**
 * Apre (e configura) una connessione SQLite + Drizzle. **Nessun effetto collaterale
 * all'import**: il file viene creato solo quando questa funzione viene chiamata.
 */
export function openCoreDatabase(
  options: OpenCoreDatabaseOptions,
): CoreDatabase {
  const dbPath = options.dbPath;
  const inMemory = dbPath === ":memory:";

  if (!inMemory) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath, { create: true });
  if (!inMemory) {
    sqlite.exec("PRAGMA journal_mode = WAL;");
  }
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema });

  let closed = false;
  return {
    db,
    sqlite,
    path: dbPath,
    close: () => {
      if (closed) return;
      closed = true;
      // `close(true)` finalizza anche gli statement in cache di Drizzle, così il file
      // (WAL) viene davvero rilasciato; se restano statement pendenti si ripiega su
      // `close(false)` invece di lasciare la connessione appesa.
      try {
        sqlite.close(true);
      } catch {
        try {
          sqlite.close(false);
        } catch {
          // già chiuso
        }
      }
    },
  };
}

/**
 * Percorso "storico" del DB ricavato dall'ambiente (`DB_PATH` / `DATA_DIR`, altrimenti
 * `<repo>/data/app.db`). Serve solo a script/CLI legacy, non al server.
 */
export function legacyDbPath(
  source: Record<string, string | undefined> = process.env,
): string {
  const dbPath = source.DB_PATH?.trim();
  if (dbPath) return path.resolve(dbPath);
  const dataDir = source.DATA_DIR?.trim();
  if (dataDir) return path.join(path.resolve(dataDir), "app.db");
  return path.resolve(import.meta.dir, "..", "..", "..", "..", "data", "app.db");
}

/**
 * Comodità per script/CLI legacy (seed): apre il DB "storico" da `DB_PATH`/`DATA_DIR` e lo
 * installa come default, così i comandi possono usare `db` senza un core completo.
 */
export function useLegacyDefaultDb(): CoreDatabase {
  const handle = openCoreDatabase({ dbPath: legacyDbPath() });
  setDefaultDb(handle);
  return handle;
}

const MISSING_DB_MESSAGE =
  "[core/db/client] Database di default non inizializzato. " +
  "Crea il server con createCore(config) (che installa l'istanza) oppure passa `db` " +
  "esplicitamente alle dipendenze: nessun database viene più aperto all'import.";

let defaultDatabase: CoreDatabase | null = null;

/**
 * Registra l'istanza usata dagli export legacy `db`/`sqlite`. La chiama `createCore`
 * (salvo `installAsDefault: false`); passare `null` per rimuoverla (shutdown).
 */
export function setDefaultDb(handle: CoreDatabase | null): void {
  defaultDatabase = handle;
}

export function getDefaultDatabase(): CoreDatabase {
  if (!defaultDatabase) {
    throw new Error(MISSING_DB_MESSAGE);
  }
  return defaultDatabase;
}

export function getDefaultDb(): CoreDb {
  return getDefaultDatabase().db;
}

export function getDefaultSqlite(): Database {
  return getDefaultDatabase().sqlite;
}

/**
 * Legge una proprietà risolvendo l'istanza solo al momento dell'uso reale (non
 * dell'import) e legando i metodi al vero `db`: `this` non passa mai dal Proxy.
 */
function resolveMember(target: object, prop: string | symbol): unknown {
  const value = Reflect.get(target, prop);
  return typeof value === "function" ? value.bind(target) : value;
}

/**
 * @deprecated Export storico, ora **lazy**: non apre nulla all'import e lancia un errore
 * chiaro se usato prima di `setDefaultDb(...)`. Preferisci passare `db` dalle deps o
 * usare `core.db` restituito da `createCore`.
 */
export const db: CoreDb = new Proxy({} as CoreDb, {
  get: (_target, prop) => resolveMember(getDefaultDb(), prop),
  has: (_target, prop) => prop in getDefaultDb(),
});

/** @deprecated Come `db`: accesso lazy alla connessione di default. */
export const sqlite: Database = new Proxy({} as Database, {
  get: (_target, prop) => resolveMember(getDefaultSqlite(), prop),
  has: (_target, prop) => prop in getDefaultSqlite(),
});
