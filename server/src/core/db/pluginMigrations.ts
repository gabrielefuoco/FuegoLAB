import fs from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import {
  pendingMigrations,
  prepareMigrationBackup,
  type GuardedMigrationInput,
  type PreMigrateBackup,
} from "./migrationGuard";
import { migrateLegacyArtifacts } from "./artifactsLegacy";
import { migrateCoversToInstances } from "./instanceCovers";
import { migrateWorkspacesToInstances } from "./instanceWorkspaces";

/**
 * Migration **per plugin** (ticket 133).
 *
 * Il core continua ad avere la sua cartella (`server/drizzle`, 0000–0007) e la sua tabella
 * `__drizzle_migrations`. Ogni plugin ha la propria cartella (`plugins/<id>/server/drizzle`)
 * e le proprie righe in `__pos_plugin_migrations`: così un plugin nuovo porta il suo schema
 * senza toccare il journal del core, e il core non applica SQL che non conosce.
 *
 * ## Baseline
 *
 * I plugin storici (books, fitness) hanno le loro tabelle dentro le migration del core.
 * Su un DB esistente quelle tabelle ci sono già: applicare di nuovo il loro SQL fallirebbe.
 * Regola (calcolata guardando `sqlite_master`, non un flag scritto a mano):
 *
 * - nessuna riga registrata **e** tutte le tabelle dichiarate dal plugin esistono già →
 *   le migration del plugin si registrano come *baseline* (applicate senza eseguirle);
 * - nessuna tabella esiste → si applicano da zero (DB nuovo o plugin appena aggiunto);
 * - alcune sì e alcune no → il DB è in uno stato ambiguo: errore esplicito, niente SQL.
 */

export const PLUGIN_MIGRATIONS_TABLE = "__pos_plugin_migrations";

/** Ciò che serve al runner per un plugin: id, tabelle dichiarate e cartella SQL. */
export interface PluginMigrationSource {
  readonly id: string;
  readonly tableNames: readonly string[];
  readonly migrationsDir?: string;
}

export interface PluginMigrationEntry {
  pluginId: string;
  file: string;
}

export interface PluginMigrationPlan {
  pluginId: string;
  migrationsDir: string;
  /** File da eseguire, in ordine. */
  apply: string[];
  /** File già presenti nel DB: si registrano senza eseguirli. */
  baseline: string[];
}

export interface PluginMigrationReport {
  applied: PluginMigrationEntry[];
  baselined: PluginMigrationEntry[];
}

export interface PluginMigrationOptions {
  log?: (message: string) => void;
}

function tableExists(sqlite: Database, name: string): boolean {
  const row = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { name?: string } | null;
  return Boolean(row?.name);
}

function hasPluginMigrationsTable(sqlite: Database): boolean {
  return tableExists(sqlite, PLUGIN_MIGRATIONS_TABLE);
}

/** File `.sql` della cartella, in ordine lessicografico (= ordine di applicazione). */
export function readPluginMigrationFiles(migrationsDir: string): string[] {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));
}

/** File già registrati per un plugin (`[]` se la tabella non esiste ancora). */
export function readAppliedPluginMigrations(
  sqlite: Database,
  pluginId: string,
): string[] {
  if (!hasPluginMigrationsTable(sqlite)) return [];
  const rows = sqlite
    .query(
      `SELECT filename FROM ${PLUGIN_MIGRATIONS_TABLE} WHERE plugin_id = ? ORDER BY filename`,
    )
    .all(pluginId) as Array<{ filename: string }>;
  return rows.map((row) => row.filename);
}

/**
 * Cosa farebbe il runner, senza toccare niente: file da applicare e file da baselinare.
 * Serve alla guardia (per sapere se c'è lavoro e se serve il backup) e ai test.
 */
export function planPluginMigrations(
  sqlite: Database,
  plugins: readonly PluginMigrationSource[],
): PluginMigrationPlan[] {
  const plans: PluginMigrationPlan[] = [];

  for (const plugin of plugins) {
    if (!plugin.migrationsDir) continue;
    const files = readPluginMigrationFiles(plugin.migrationsDir);
    if (files.length === 0) continue;

    const applied = new Set(readAppliedPluginMigrations(sqlite, plugin.id));
    const pending = files.filter((file) => !applied.has(file));
    if (pending.length === 0) continue;

    const existing = plugin.tableNames.filter((name) => tableExists(sqlite, name));
    const allTablesExist =
      plugin.tableNames.length > 0 && existing.length === plugin.tableNames.length;
    const noTableExists = existing.length === 0;

    if (applied.size === 0 && allTablesExist) {
      plans.push({
        pluginId: plugin.id,
        migrationsDir: plugin.migrationsDir,
        apply: [],
        baseline: pending,
      });
      continue;
    }

    if (applied.size === 0 && !noTableExists) {
      const missing = plugin.tableNames.filter((name) => !tableExists(sqlite, name));
      throw new Error(
        `Plugin "${plugin.id}": DB in stato ambiguo, alcune tabelle esistono e altre no ` +
          `(esistenti: ${existing.join(", ")}; mancanti: ${missing.join(", ")}). ` +
          `Migration NON applicate: ripristina il DB o allinea lo schema del plugin.`,
      );
    }

    plans.push({
      pluginId: plugin.id,
      migrationsDir: plugin.migrationsDir,
      apply: pending,
      baseline: [],
    });
  }

  return plans;
}

/** `true` se c'è almeno una migration di plugin da applicare o da baselinare. */
export function hasPendingPluginMigrations(
  sqlite: Database,
  plugins: readonly PluginMigrationSource[],
): boolean {
  return planPluginMigrations(sqlite, plugins).length > 0;
}

function ensurePluginMigrationsTable(sqlite: Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS ${PLUGIN_MIGRATIONS_TABLE} (
      plugin_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      baseline INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (plugin_id, filename)
    );
  `);
}

/** Divide il file SQL come fa il migrator Drizzle (`--> statement-breakpoint`). */
export function splitStatements(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
    // Un file che finisce con un commento non deve produrre uno statement vuoto.
    .filter((statement) => !/^(--[^\n]*\n?)+$/.test(statement));
}

function record(
  sqlite: Database,
  pluginId: string,
  file: string,
  now: number,
  baseline: boolean,
): void {
  sqlite
    .query(
      `INSERT INTO ${PLUGIN_MIGRATIONS_TABLE} (plugin_id, filename, applied_at, baseline) VALUES (?, ?, ?, ?)`,
    )
    .run(pluginId, file, now, baseline ? 1 : 0);
}

/**
 * Applica le migration dei plugin in ordine (plugin e file), registrandole a parte.
 * Idempotente: una seconda esecuzione non fa nulla.
 */
export function runPluginMigrations(
  sqlite: Database,
  plugins: readonly PluginMigrationSource[],
  options: PluginMigrationOptions = {},
): PluginMigrationReport {
  const log = options.log ?? (() => {});
  const report: PluginMigrationReport = { applied: [], baselined: [] };
  const plans = planPluginMigrations(sqlite, plugins);
  if (plans.length === 0) return report;

  ensurePluginMigrationsTable(sqlite);
  const now = Date.now();

  for (const plan of plans) {
    for (const file of plan.baseline) {
      record(sqlite, plan.pluginId, file, now, true);
      report.baselined.push({ pluginId: plan.pluginId, file });
      log(
        `[plugin:${plan.pluginId}] baseline ${file}: tabelle già presenti, non rieseguo l'SQL.`,
      );
    }

    for (const file of plan.apply) {
      const sqlText = fs.readFileSync(path.join(plan.migrationsDir, file), "utf8");
      const statements = splitStatements(sqlText);
      sqlite.transaction(() => {
        for (const statement of statements) {
          sqlite.exec(statement);
        }
        record(sqlite, plan.pluginId, file, now, false);
      })();
      report.applied.push({ pluginId: plan.pluginId, file });
      log(`[plugin:${plan.pluginId}] applicata ${file} (${statements.length} statement).`);
    }
  }

  return report;
}

export interface GuardedPluginMigrationOptions {
  dbPath: string;
  /** Cartella del core: le sue migration passano per prime. */
  migrationsFolder: string;
  plugins: readonly PluginMigrationSource[];
  log?: (message: string) => void;
  now?: Date;
  /** Cartella dati (default: quella del DB): dove vivono i workspace da spostare. */
  dataDir?: string;
}

export interface GuardedPluginMigrationResult {
  corePending: number;
  pluginPlans: PluginMigrationPlan[];
  backup: PreMigrateBackup | null;
  report: PluginMigrationReport;
}

/**
 * Ordine completo: core, poi plugin, con **un solo** backup pre-migration — che copre
 * entrambi — deciso prima di toccare lo schema. Se il backup fallisce non si applica
 * niente (né core né plugin).
 */
export function applyGuardedMigrationsWithPlugins(
  input: GuardedMigrationInput,
  options: GuardedPluginMigrationOptions,
): GuardedPluginMigrationResult {
  const { sqlite, db } = input;
  const log = options.log ?? (() => {});

  const corePending = pendingMigrations(sqlite, options.migrationsFolder);
  const pluginPlans = planPluginMigrations(sqlite, options.plugins);
  const hasPluginWork = pluginPlans.some(
    (plan) => plan.apply.length > 0 || plan.baseline.length > 0,
  );

  const backup = prepareMigrationBackup(sqlite, {
    dbPath: options.dbPath,
    pending: corePending.length > 0 || hasPluginWork,
    log,
    ...(options.now ? { now: options.now } : {}),
  });

  log(`Applico migration da ${options.migrationsFolder} su ${options.dbPath}...`);
  migrate(db, { migrationsFolder: options.migrationsFolder });
  if (options.dbPath !== ":memory:") {
    migrateWorkspacesToInstances(
      sqlite,
      options.dataDir ?? path.dirname(options.dbPath),
      log,
    );
    migrateCoversToInstances(
      sqlite,
      options.dataDir ?? path.dirname(options.dbPath),
      log,
    );
    // Gli artefatti di prima del 182 (spec di widget) diventano documenti del workspace.
    migrateLegacyArtifacts(
      sqlite,
      options.dataDir ?? path.dirname(options.dbPath),
      log,
    );
  }
  log("Core completato.");

  const report = runPluginMigrations(sqlite, options.plugins, { log });

  return { corePending: corePending.length, pluginPlans, backup, report };
}
