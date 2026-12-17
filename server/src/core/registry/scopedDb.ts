import { getTableColumns, getTableName, type Table } from "drizzle-orm";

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

  constructor(pluginId: string, operation: string, tableName: string, reason?: string) {
    super(
      `[${TABLE_BOUNDARY_VIOLATION}] plugin "${pluginId}": ${operation} sulla tabella "${tableName}" ` +
        (reason ?? "fuori dal confine dichiarato"),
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

/**
 * Nome della colonna di scope (ticket 171). Ogni tabella di plugin che ce l'ha
 * non può essere scritta senza dichiarare l'istanza: è il confine di **dati**,
 * oltre a quello delle tabelle.
 */
const INSTANCE_COLUMN = "instance_id";

/** Metodi terminali di un builder Drizzle: lì si controlla che la scrittura porti l'istanza. */
const TERMINAL_METHODS = new Set([
  "run",
  "all",
  "get",
  "execute",
  "then",
  "catch",
  "finally",
]);

/** Metodi Drizzle che leggono una tabella: `select().from(t)`, i join e i `selectDistinct`. */
const READ_METHODS = new Set([
  "from",
  "innerJoin",
  "leftJoin",
  "rightJoin",
  "fullJoin",
  "crossJoin",
]);

/** Chiave di proprietà Drizzle della colonna `instance_id`, se la tabella ce l'ha. */
function instanceKeyOf(table: unknown): string | null {
  if (typeof table !== "object" || table === null) return null;
  try {
    const columns = getTableColumns(table as Table) as Record<string, { name?: string } | undefined>;
    for (const [key, column] of Object.entries(columns)) {
      if (column && typeof column === "object" && column.name === INSTANCE_COLUMN) {
        return key;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * `true` se nella condizione compare la colonna dell'istanza (un `eq(instanceId, …)`,
 * anche dentro `and`/`or`): è ciò che rende una `update`/`delete` limitata all'istanza.
 */
function mentionsInstanceColumn(value: unknown, seen = new Set<unknown>()): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value === INSTANCE_COLUMN;
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) => mentionsInstanceColumn(entry, seen));
  }
  const record = value as Record<string, unknown>;
  // Una Column porta con sé l'intera tabella (`column.table`): fermarsi qui, altrimenti
  // qualunque condizione sulla stessa tabella "citerebbe" la colonna dell'istanza.
  if (
    typeof record.columnType === "string" ||
    typeof record.dataType === "string"
  ) {
    return record.name === INSTANCE_COLUMN;
  }
  for (const [key, entry] of Object.entries(record)) {
    if (key === "table" || key === "decoder" || key === "config") continue;
    if (mentionsInstanceColumn(entry, seen)) return true;
  }
  return false;
}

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

  /**
   * Una scrittura su una tabella con `instance_id` deve portare l'istanza: `insert` nei
   * valori, `update`/`delete` in una condizione (`where`). Altrimenti è un errore del
   * confine, non un `SQLITE_CONSTRAINT` a caso.
   */
  const assertInstanceValue = (operation: string, tableName: string, key: string, rows: unknown): void => {
    const list = Array.isArray(rows) ? rows : [rows];
    if (list.length === 0) {
      throw new TableBoundaryError(pluginId, operation, tableName, "senza istanza");
    }
    for (const row of list) {
      const value =
        typeof row === "object" && row !== null
          ? (row as Record<string, unknown>)[key]
          : undefined;
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new TableBoundaryError(pluginId, operation, tableName, "senza istanza");
      }
    }
  };

  interface WriteState {
    readonly op: string;
    readonly tableName: string;
    readonly instanceKey: string | null;
    /** `where` (o `set`) porta la colonna dell'istanza. */
    filtered: boolean;
    /** `values` è stato chiamato almeno una volta. */
    valuesSeen: boolean;
  }

  const assertWriteState = (state: WriteState): void => {
    if (!state.instanceKey) return;
    if (state.op === "INSERT") {
      if (!state.valuesSeen) {
        throw new TableBoundaryError(pluginId, state.op, state.tableName, "senza istanza");
      }
      return;
    }
    if (!state.filtered) {
      throw new TableBoundaryError(pluginId, state.op, state.tableName, "senza istanza");
    }
  };

  /** Avvolge il builder di `insert`/`update`/`delete` per controllare i valori e il filtro. */
  const wrapWriteBuilder = <T extends object>(builder: T, state: WriteState): T =>
    new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== "function") return value;

        if (prop === "values") {
          return (rows: unknown, ...rest: unknown[]) => {
            if (state.instanceKey) {
              assertInstanceValue(state.op, state.tableName, state.instanceKey, rows);
            }
            state.valuesSeen = true;
            return wrapWriteBuilder(
              (value as (...args: unknown[]) => object).call(target, rows, ...rest),
              state,
            );
          };
        }

        if (prop === "set") {
          return (values: unknown, ...rest: unknown[]) => {
            if (
              state.instanceKey &&
              typeof values === "object" &&
              values !== null &&
              typeof (values as Record<string, unknown>)[state.instanceKey] === "string" &&
              ((values as Record<string, unknown>)[state.instanceKey] as string).trim().length > 0
            ) {
              state.filtered = true;
            }
            return wrapWriteBuilder(
              (value as (...args: unknown[]) => object).call(target, values, ...rest),
              state,
            );
          };
        }

        if (prop === "where") {
          return (condition: unknown, ...rest: unknown[]) => {
            if (mentionsInstanceColumn(condition)) state.filtered = true;
            return wrapWriteBuilder(
              (value as (...args: unknown[]) => object).call(target, condition, ...rest),
              state,
            );
          };
        }

        if (typeof prop === "string" && TERMINAL_METHODS.has(prop)) {
          return (...args: unknown[]) => {
            assertWriteState(state);
            return (value as (...a: unknown[]) => unknown).call(target, ...args);
          };
        }

        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).call(target, ...args);
          return typeof out === "object" && out !== null && !Array.isArray(out)
            ? wrapWriteBuilder(out as object, state)
            : out;
        };
      },
    }) as T;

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
            const operation = prop.toUpperCase();
            guard(operation, table, writable);
            const builder = (value as (...args: unknown[]) => object).call(obj, table, ...rest);
            const state: WriteState = {
              op: operation,
              tableName: sqlTableName(table) ?? "?",
              instanceKey: instanceKeyOf(table),
              filtered: false,
              valuesSeen: false,
            };
            return wrapWriteBuilder(builder, state);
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
