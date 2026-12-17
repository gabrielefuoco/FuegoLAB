import fs from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { migrateLegacyArtifacts } from "./artifactsLegacy";
import { migrateCoversToInstances } from "./instanceCovers";
import { migrateWorkspacesToInstances } from "./instanceWorkspaces";

/**
 * Utility pure (senza side effect) usate prima di applicare le
 * migration Drizzle:
 *
 * - `pendingMigrations` / `hasPendingMigrations`: confrontano `meta/_journal.json`
 *   con la tabella `__drizzle_migrations` (stessa semantica del migrator Drizzle:
 *   una migration e' pendente se il suo `when` e' successivo all'ultima applicata);
 * - `preMigrateBackup`: snapshot del DB con `VACUUM INTO` prima di migrare;
 * - `isEmptyDatabase`: DB appena creato, senza tabelle applicative -> niente da salvare;
 * - `applyGuardedMigrations`: la sequenza completa (pending -> backup -> migrate),
 *   usata sia dalla CLI `migrate.ts` sia da `createCore`. Una sola implementazione:
 *   il server e la CLI non possono divergere sul backup pre-migration.
 *
 * Il modulo non apre connessioni: riceve `Database` da fuori, cosi' e' testabile
 * su un DB temporaneo senza toccare `data/app.db`.
 */

export interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
}

export interface AppliedMigrations {
  count: number;
  lastAppliedWhen: number | null;
}

export interface PreMigrateBackup {
  path: string;
  bytes: number;
}

export const JOURNAL_RELATIVE_PATH = path.join("meta", "_journal.json");

/** Legge e ordina le voci di `meta/_journal.json` (lancia se il file manca o e' invalido). */
export function readJournalEntries(migrationsFolder: string): JournalEntry[] {
  const journalPath = path.join(migrationsFolder, JOURNAL_RELATIVE_PATH);
  const raw = fs.readFileSync(journalPath, "utf8");
  const parsed = JSON.parse(raw) as { entries?: unknown };
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];

  return entries
    .filter((entry): entry is JournalEntry => {
      const candidate = entry as Partial<JournalEntry> | null;
      return (
        typeof candidate?.when === "number" && Number.isFinite(candidate.when)
      );
    })
    .map((entry) => ({ ...entry }))
    .sort((a, b) => a.when - b.when);
}

/** Tabella `__drizzle_migrations`: assente su un DB mai migrato. */
export function readAppliedMigrations(sqlite: Database): AppliedMigrations {
  const table = sqlite
    .query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
    )
    .get() as { name?: string } | null;

  if (!table) {
    return { count: 0, lastAppliedWhen: null };
  }

  const row = sqlite
    .query(
      "SELECT COUNT(*) AS count, MAX(created_at) AS last_applied FROM __drizzle_migrations",
    )
    .get() as { count?: number; last_applied?: number | null } | null;

  return {
    count: row?.count ?? 0,
    lastAppliedWhen: typeof row?.last_applied === "number" ? row.last_applied : null,
  };
}

/** Migration del journal non ancora applicate al DB, in ordine cronologico. */
export function pendingMigrations(
  sqlite: Database,
  migrationsFolder: string,
): JournalEntry[] {
  const entries = readJournalEntries(migrationsFolder);
  const { lastAppliedWhen } = readAppliedMigrations(sqlite);

  if (lastAppliedWhen === null) {
    return entries;
  }

  return entries.filter((entry) => entry.when > lastAppliedWhen);
}

export function hasPendingMigrations(
  sqlite: Database,
  migrationsFolder: string,
): boolean {
  return pendingMigrations(sqlite, migrationsFolder).length > 0;
}

/**
 * `true` se il DB non contiene tabelle applicative (primo avvio): non c'e' nulla
 * da perdere, quindi il backup pre-migration sarebbe solo un file vuoto in `data/`.
 */
export function isEmptyDatabase(sqlite: Database): boolean {
  const row = sqlite
    .query(
      `SELECT COUNT(*) AS count FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
          AND name <> '__drizzle_migrations'`,
    )
    .get() as { count?: number } | null;

  return (row?.count ?? 0) === 0;
}

/** Timestamp adatto al filesystem: `2026-12-11T14-03-05-123Z`. */
function backupStamp(now: Date): string {
  // 2026-12-11T14:03:05.123Z -> 2026-12-11T14-03-05-123Z (niente ':' per filesystem/Windows)
  return now.toISOString().replace(/[:.]/g, "-");
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "n/d";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function freeSpaceLabel(dir: string): string {
  try {
    const stats = fs.statfsSync(dir);
    return `spazio libero su ${dir}: ${formatBytes(stats.bavail * stats.bsize)}`;
  } catch {
    return `spazio libero su ${dir}: non determinabile`;
  }
}

/**
 * Snapshot consistente (`VACUUM INTO`) accanto al DB, prima di applicare le migration.
 *
 * Se il backup fallisce (disco pieno, DB corrotto, permessi) lancia un errore
 * esplicito: il chiamante deve abortire senza migrare.
 */
export function preMigrateBackup(
  sqlite: Database,
  dbPath: string,
  now: Date = new Date(),
): PreMigrateBackup {
  const dir = path.dirname(dbPath);
  const target = path.join(dir, `pre-migrate-${backupStamp(now)}.db`);
  const escaped = target.replace(/'/g, "''");

  try {
    sqlite.exec(`VACUUM INTO '${escaped}'`);
  } catch (err) {
    // Un VACUUM INTO interrotto puo' lasciare un file parziale: non deve sembrare un backup valido.
    fs.rmSync(target, { force: true });
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Backup pre-migration fallito (${target}): ${reason}. ` +
        `Migration NON eseguite. ${freeSpaceLabel(dir)}`,
    );
  }

  const stats = fs.statSync(target, { throwIfNoEntry: false });
  if (!stats || stats.size === 0) {
    fs.rmSync(target, { force: true });
    throw new Error(
      `Backup pre-migration vuoto o non creato (${target}). ` +
        `Migration NON eseguite. ${freeSpaceLabel(dir)}`,
    );
  }

  return { path: target, bytes: stats.size };
}

/**
 * Cosa serve per migrare: la connessione grezza (per la guardia) e l'istanza Drizzle
 * (per il migrator). In `migrate.ts` sono `sqlite` + `drizzle(sqlite)`; in `createCore`
 * sono le istanze possedute dal core.
 */
export interface GuardedMigrationInput {
  sqlite: Database;
  db: Parameters<typeof migrate>[0];
}

export interface GuardedMigrationOptions {
  /** Percorso file del DB: il backup viene scritto nella stessa cartella. */
  dbPath: string;
  migrationsFolder: string;
  /** Log opzionale (la CLI usa `[migrate] ...`, il core fa lo stesso). */
  log?: (message: string) => void;
  /** Iniettabile nei test per un nome di backup deterministico. */
  now?: Date;
  /** Cartella dati (default: quella del DB): dove vivono i workspace da spostare. */
  dataDir?: string;
}

export interface GuardedMigrationResult {
  pending: JournalEntry[];
  backup: PreMigrateBackup | null;
}

/**
 * Passo 2+3 della guardia: decide se serve un backup e, se serve, lo crea **prima** di
 * toccare lo schema.
 *
 * È esportato perché anche le migration dei plugin (ticket 133) devono passare di qui:
 * un'unica politica di backup per core e plugin, nessun secondo posto dove sbagliarla.
 */
export function prepareMigrationBackup(
  sqlite: Database,
  options: {
    dbPath: string;
    /** C'è almeno una migration (core o plugin) da applicare? */
    pending: boolean;
    log?: (message: string) => void;
    now?: Date;
  },
): PreMigrateBackup | null {
  const log = options.log ?? (() => {});

  if (!options.pending) {
    log("Nessuna migration pendente: nessun backup pre-migration.");
    return null;
  }
  if (isEmptyDatabase(sqlite)) {
    log("DB nuovo (nessuna tabella): salto il backup pre-migration.");
    return null;
  }

  const backup = preMigrateBackup(sqlite, options.dbPath, options.now);
  log(`Backup pre-migration: ${backup.path} (${backup.bytes} bytes)`);
  return backup;
}

/**
 * Applica le migration con la guardia pre-migration, nell'ordine:
 *
 * 1. calcola le migration pendenti;
 * 2. nessun backup su DB vuoto (primo avvio) o senza migration pendenti;
 * 3. backup `VACUUM INTO` se c'e' qualcosa da perdere;
 * 4. applica le migration;
 *
 * Se il backup fallisce l'errore di `preMigrateBackup` risale al chiamante e **nessuna**
 * migration viene applicata (il container deve morire prima, non a schema incompleto).
 */
export function applyGuardedMigrations(
  input: GuardedMigrationInput,
  options: GuardedMigrationOptions,
): GuardedMigrationResult {
  const { sqlite, db } = input;
  const { dbPath, migrationsFolder } = options;
  const log = options.log ?? (() => {});

  const pending = pendingMigrations(sqlite, migrationsFolder);
  const backup = prepareMigrationBackup(sqlite, {
    dbPath,
    pending: pending.length > 0,
    log,
    ...(options.now ? { now: options.now } : {}),
  });

  log(`Applico migration da ${migrationsFolder} su ${dbPath}...`);
  migrate(db, { migrationsFolder });
  if (dbPath !== ":memory:") {
    migrateWorkspacesToInstances(
      sqlite,
      options.dataDir ?? path.dirname(dbPath),
      log,
    );
    migrateCoversToInstances(
      sqlite,
      options.dataDir ?? path.dirname(dbPath),
      log,
    );
    // Gli artefatti di prima del 182 (spec di widget) diventano documenti del workspace.
    migrateLegacyArtifacts(
      sqlite,
      options.dataDir ?? path.dirname(dbPath),
      log,
    );
  }
  log("Completato.");

  return { pending, backup };
}
