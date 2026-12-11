import { getTableName, type Table } from "drizzle-orm";

/**
 * Confine delle **tabelle** fra plugin (ticket 134, Q13).
 *
 * "Un'app scrive solo le sue tabelle" era una convenzione: nulla impediva a `booksService`
 * di importare lo schema fitness. Il confine ha due strati:
 *
 * 1. **statico** (`__tests__/tableBoundary.test.ts`): l'import graph di `plugins/<id>/server`
 *    non può citare lo schema di un altro plugin né le tabelle del core → fallisce in `bun test`;
 * 2. **runtime** (questo file): il `db` che il core passa al plugin rifiuta `insert`/`update`/
 *    `delete` su tabelle non dichiarate, e `select(...).from(...)` su tabelle che non siano
 *    sue o in `crossReadDeps`.
 *
 * Il costo è **zero per query**: la guardia si paga una volta, quando il plugin costruisce i
 * suoi service con il `db` ricevuto. Non è un ORM nuovo: è un `Proxy` sull'istanza Drizzle
 * esistente (le query restano Drizzle, e il tipo restituito è lo stesso di quello passato).
 */

/** Codice stabile: cercabile nei log e nei test (`error.code`). */
export const TABLE_BOUNDARY_VIOLATION = "TABLE_BOUNDARY_VIOLATION";

/**
 * Tabelle **del core** che fanno parte del contratto di un plugin e che quindi ogni plugin
 * può leggere e scrivere con lo scoped db. Oggi solo `pending_actions`: proporre una card
 * HITL (`proposePendingAction`) è il modo con cui un tool di dominio scrive, e la tabella è
 * del core, non del plugin.
 */
export const CORE_PLUGIN_TABLES = ["pending_actions"] as const;

export class TableBoundaryError extends Error {
  readonly code = TABLE_BOUNDARY_VIOLATION;

  constructor(pluginId: string, operation: string, tableName: string) {
    super(
      `[${TABLE_BOUNDARY_VIOLATION}] plugin "${pluginId}": ${operation} sulla tabella "${tableName}" fuori dal confine dichiarato`,
    );
    this.name = "TableBoundaryError";
  }
}

/** Tabelle che il core concede a un plugin: le sue (lettura + scrittura) e i bridge in lettura. */
export interface PluginTableScope {
  /** Tabelle SQL possedute dal plugin (`RegisteredBackendApp.tableNames`). */
  readonly tables: readonly string[];
  /**
   * Tabelle di altri plugin leggibili in sola lettura: sono i `crossReadDeps` dichiarati
   * nelle capability, risolti dal core in nomi di tabella. Non sono mai scrivibili.
   */
  readonly readTables?: readonly string[];
}

/** Metodi Drizzle che scrivono: il primo argomento è la tabella target. */
const WRITE_METHODS = new Set(["insert", "update", "delete"]);

/** Metodi Drizzle che leggono una tabella: `select().from(t)`, i join e i `selectDistinct`. */
const READ_METHODS = new Set([
  "from",
  "innerJoin",
  "leftJoin",
  "rightJoin",
  "fullJoin",
  "crossJoin",
]);

/** Nome SQL della tabella, oppure `null` se l'argomento non è una tabella Drizzle. */
function sqlTableName(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const name = getTableName(value as Table);
    return typeof name === "string" && name.length > 0 ? name : null;
  } catch {
    // Sotto-query, `sql` o valori che Drizzle non considera tabelle: fuori dal controllo.
    return null;
  }
}

/**
 * Restituisce **la stessa istanza Drizzle** (nessun nuovo ORM, nessuna connessione in più)
 * dietro un `Proxy` che applica il confine delle tabelle del plugin.
 *
 * - `insert`/`update`/`delete` su una tabella non dichiarata → `TableBoundaryError`
 *   (anche dentro `db.transaction(tx => ...)`, perché la transazione viene ri-avvolta);
 * - `select().from(...)`/join su una tabella che non è né del plugin né in `readTables` →
 *   `TableBoundaryError`;
 * - tutto il resto passa inalterato, legato al `db` vero (niente `this` che attraversa il Proxy).
 *
 * Limiti noti (documentati nel ticket): l'SQL grezzo (`db.run(sql\`...\`)`, `sqlite.exec`) e le
 * transazioni HITL (`withTx(tx)`, possedute dal core) non passano da qui. Restano coperti dal
 * test statico sull'import graph, che vieta di importare tabelle e schemi altrui.
 */
export function createScopedPluginDb<TDb extends object>(
  db: TDb,
  pluginId: string,
  scope: PluginTableScope,
): TDb {
  const writable = new Set(scope.tables);
  const readable = new Set([...scope.tables, ...(scope.readTables ?? [])]);

  const guard = (operation: string, table: unknown, allowed: ReadonlySet<string>): void => {
    const name = sqlTableName(table);
    if (name !== null && !allowed.has(name)) {
      throw new TableBoundaryError(pluginId, operation, name);
    }
  };

  /** Il builder restituito da `select` non è il `db`: si avvolge per controllare `from`/join. */
  const wrapBuilder = <T extends object>(builder: T): T =>
    new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== "function") return value;
        if (typeof prop === "string" && READ_METHODS.has(prop)) {
          return (table: unknown, ...rest: unknown[]) => {
            guard(prop.toUpperCase(), table, readable);
            return wrapBuilder(
              (value as (...args: unknown[]) => object).call(target, table, ...rest),
            );
          };
        }
        return value.bind(target);
      },
    }) as T;

  const wrap = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(obj, prop) {
        const value = Reflect.get(obj, prop);
        if (typeof value !== "function") return value;
        if (typeof prop === "string" && WRITE_METHODS.has(prop)) {
          return (table: unknown, ...rest: unknown[]) => {
            guard(prop.toUpperCase(), table, writable);
            return (value as (...args: unknown[]) => unknown).call(obj, table, ...rest);
          };
        }
        if (prop === "select" || prop === "selectDistinct") {
          return (...args: unknown[]) =>
            wrapBuilder((value as (...a: unknown[]) => object).call(obj, ...args));
        }
        if (prop === "transaction") {
          return (fn: (tx: object) => unknown, config?: unknown) =>
            (value as (...a: unknown[]) => unknown).call(
              obj,
              (tx: object) => fn(wrap(tx)),
              config,
            );
        }
        return value.bind(obj);
      },
    }) as T;

  return wrap(db);
}
