import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { createBooksService } from "@plugins/books/server/booksService";
import { books, booksSchema } from "@plugins/books/server/schema";
import { nutritionLogs, workouts } from "@plugins/fitness/server/schema";
import { createCore, type Core } from "../../core";
import type { CoreDb } from "../../db/client";
import { chatSessions } from "../../db/schema";
import { and, eq } from "drizzle-orm";
import { parseEnv, type Env } from "../../env";
import { createTempTestDb } from "../../testing/db";
import {
  createBackendRegistry,
  defineBackendApp,
  type BackendPluginSource,
  type RegisteredBackendApp,
} from "../defineBackendApp";
import { createScopedApp } from "../scope";
import {
  createScopedPluginDb,
  TABLE_BOUNDARY_VIOLATION,
  TableBoundaryError,
} from "../scopedDb";

/**
 * Confine delle tabelle (ticket 134, Q13): due strati, entrambi verificabili.
 *
 * 1. **statico** — l'import graph di `plugins/<id>/server/**` non può citare un altro plugin
 *    né le tabelle del core (`Bun.Transpiler.scanImports`, nessuna dipendenza AST esterna);
 * 2. **runtime** — il `db` che il core passa al plugin rifiuta le scritture fuori dalle sue
 *    tabelle (e le letture fuori da sé + `crossReadDeps`).
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..", "..", "..");
const PLUGINS_ROOT = path.join(REPO_ROOT, "plugins");

/**
 * File che possono importare `@core/db/schema`: `schema.ts` (serve solo `user` per la FK) e
 * i seed CLI, che girano fuori dal core (`useLegacyDefaultDb`) e leggono `user` per popolare
 * i dati di tutti gli utenti. Tutto il resto passa dallo scoped db del plugin.
 */
const CORE_SCHEMA_ALLOWED = new Set([
  "plugins/fitness/server/seed/exercisesCatalog.ts",
]);

interface PluginIdentity {
  /** Cartella in `plugins/` e id dell'app. */
  readonly id: string;
  /** Nome del pacchetto npm (`@fuegolab/plugin-books`). */
  readonly pkgName: string;
}

function discoverPluginIdentities(): PluginIdentity[] {
  return fs
    .readdirSync(PLUGINS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const pkgPath = path.join(PLUGINS_ROOT, entry.name, "package.json");
      if (!fs.existsSync(pkgPath)) return null;
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string };
      if (!pkg.name) return null;
      return { id: entry.name, pkgName: pkg.name };
    })
    .filter((identity): identity is PluginIdentity => identity !== null);
}

/** Tutti i file TypeScript del plugin, esclusi test, tipi generati e migration SQL. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "__tests__" || entry.name === "drizzle") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

/**
 * Import **di tipo** (`import type ... from "x"`, `export type ... from "x"`): non
 * trasportano valore, quindi non possono toccare una tabella. Vanno esclusi, altrimenti il
 * gate produce falsi positivi.
 */
function typeOnlyImports(source: string): Set<string> {
  const specifiers = new Set<string>();
  const pattern = /^[ \t]*(?:import|export)\s+type\b[\s\S]*?from\s*["']([^"']+)["']/gm;
  for (const match of source.matchAll(pattern)) {
    if (match[1]) specifiers.add(match[1]);
  }
  return specifiers;
}

/**
 * Regole del gate, pure per poterle testare: dato un file di `plugins/<id>/`, quali import
 * escono dal confine?
 */
function importViolations(
  pluginId: string,
  relFile: string,
  specifiers: readonly string[],
  identities: readonly PluginIdentity[],
): string[] {
  const violations: string[] = [];
  const isSchemaFile = path.basename(relFile) === "schema.ts";

  for (const spec of specifiers) {
    for (const other of identities) {
      if (other.id === pluginId) continue;
      const crossPlugin =
        spec === other.pkgName ||
        spec.startsWith(`${other.pkgName}/`) ||
        spec === `@plugins/${other.id}` ||
        spec.startsWith(`@plugins/${other.id}/`) ||
        spec.includes(`/plugins/${other.id}/`);
      if (crossPlugin) {
        violations.push(`${relFile}: import cross-plugin vietato -> "${spec}"`);
      }
    }

    const coreSchema =
      spec === "@core/db/schema" || spec.endsWith("/core/db/schema");
    if (coreSchema && !isSchemaFile && !CORE_SCHEMA_ALLOWED.has(relFile)) {
      violations.push(
        `${relFile}: import diretto di @core/db/schema vietato fuori da schema.ts -> "${spec}"`,
      );
    }
  }
  return violations;
}

describe("confine tabelle — import graph (strato statico)", () => {
  test("nessun plugin importa lo schema di un altro plugin né le tabelle del core", () => {
    const identities = discoverPluginIdentities();
    expect(identities.map((identity) => identity.id)).toContain("books");

    const violations: string[] = [];
    let scanned = 0;

    for (const identity of identities) {
      for (const file of sourceFiles(path.join(PLUGINS_ROOT, identity.id, "server"))) {
        scanned += 1;
        const relFile = path.relative(REPO_ROOT, file).replace(/\\/g, "/");
        const source = fs.readFileSync(file, "utf8");
        const loader = file.endsWith(".tsx") ? "tsx" : "ts";
        const imports = new Bun.Transpiler({ loader }).scanImports(source);
        const typeOnly = typeOnlyImports(source);
        const specifiers = imports
          .map((entry) => entry.path)
          .filter((spec) => !typeOnly.has(spec));

        violations.push(
          ...importViolations(identity.id, relFile, specifiers, identities),
        );
      }
    }

    // Il gate deve aver guardato qualcosa: un glob rotto non è un confine verde.
    expect(scanned).toBeGreaterThan(10);
    expect(violations).toEqual([]);
  });

  test("il gate riconosce le violazioni (self-test delle regole)", () => {
    const identities: PluginIdentity[] = [
      { id: "books", pkgName: "@fuegolab/plugin-books" },
      { id: "fitness", pkgName: "@fuegolab/plugin-fitness" },
    ];

    expect(
      importViolations(
        "books",
        "plugins/books/server/booksService.ts",
        ["@plugins/fitness/server/schema"],
        identities,
      ),
    ).toHaveLength(1);

    expect(
      importViolations(
        "books",
        "plugins/books/server/booksService.ts",
        ["@fuegolab/plugin-fitness/server"],
        identities,
      ),
    ).toHaveLength(1);

    expect(
      importViolations(
        "books",
        "plugins/books/server/booksService.ts",
        ["@core/db/schema"],
        identities,
      ),
    ).toHaveLength(1);

    // Il proprio schema, i tipi e i file di `schema.ts` sono leciti.
    expect(
      importViolations(
        "books",
        "plugins/books/server/schema.ts",
        ["@core/db/schema", "@plugins/books/server/schema", "hono"],
        identities,
      ),
    ).toEqual([]);

    // Un `import type` non porta valore: non è una violazione (vedi `typeOnlyImports`).
    expect(
      typeOnlyImports(
        'import type { WorkoutDto } from "@plugins/fitness/server/schema";\nimport { db } from "@core/db/client";\n',
      ),
    ).toEqual(new Set(["@plugins/fitness/server/schema"]));
  });
});

/** Avvia una scrittura su `table`: la guardia scatta sull'argomento, prima di `.values()`. */
function beginWrite(
  db: object,
  method: "insert" | "update" | "delete",
  table: unknown,
): void {
  const write = (db as unknown as Record<string, (target: unknown) => unknown>)[method];
  write.call(db, table);
}

describe("confine tabelle — scoped db (strato runtime)", () => {
  test("insert/update/delete sulla tabella altrui → TABLE_BOUNDARY_VIOLATION", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();

    const booksDb = createScopedPluginDb(tdb.db, "books", { tables: ["books"] });

    for (const method of ["insert", "update", "delete"] as const) {
      let error: unknown;
      try {
        beginWrite(booksDb, method, workouts);
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(TableBoundaryError);
      expect((error as TableBoundaryError).code).toBe(TABLE_BOUNDARY_VIOLATION);
      // Non è un vincolo SQL: è il confine, e si vede dal messaggio.
      expect((error as Error).message).toContain("workouts");
      expect((error as Error).message).not.toContain("SQLITE_CONSTRAINT");
    }

    // Anche una tabella del core (chat, azioni HITL, utenti) è fuori dal confine.
    expect(() => beginWrite(booksDb, "delete", chatSessions)).toThrow(TableBoundaryError);
  });

  test("la guardia vale anche dentro db.transaction(tx => ...)", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const booksDb = createScopedPluginDb(tdb.db, "books", { tables: ["books"] });

    expect(() =>
      booksDb.transaction((tx) => {
        beginWrite(tx, "delete", chatSessions);
      }),
    ).toThrow(TableBoundaryError);
  });

  test("letture: solo le proprie tabelle e i crossReadDeps dichiarati", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const booksDb = createScopedPluginDb(tdb.db, "books", { tables: ["books"] });
    expect(() => booksDb.select().from(books).all()).not.toThrow();
    expect(() => booksDb.select().from(workouts).all()).toThrow(TableBoundaryError);

    // `crossReadDeps: ["fitness"]` è un bridge di sola lettura: legge, non scrive.
    const withBridge = createScopedPluginDb(tdb.db, "books", {
      tables: ["books"],
      readTables: ["workouts"],
    });
    expect(() => withBridge.select().from(workouts).all()).not.toThrow();
    expect(() => beginWrite(withBridge, "insert", workouts)).toThrow(TableBoundaryError);
  });

  test("un service costruito sullo scoped db scrive solo le sue tabelle", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    tdb.seedInstances();

    const service = createBooksService({
      db: createScopedPluginDb(tdb.db, "books", { tables: ["books"] }),
      coversRoot: tdb.coversRoot,
    });

    // Percorso normale: la tabella è sua, la scrittura passa (con l'istanza).
    const item = await service.upsertFromHitl("inst-books-user-a", {
      mode: "add",
      status: "to_read",
      rating: null,
      readAt: null,
      notes: null,
      metadata: { title: "Solaris", authors: ["Lem"] },
    });
    expect(await service.list("inst-books-user-a")).toHaveLength(1);
    expect(item.title).toBe("Solaris");

    // Un service che sfora il confine riceve l'errore del confine, non un errore SQL.
    function rogueGymService(db: CoreDb) {
      return {
        seedWorkout: () =>
          db
            .insert(workouts)
            .values({
              id: "w1",
              instanceId: "inst-fitness-user-a",
              title: "Hack",
              status: "active",
            })
            .run(),
      };
    }

    const rogue = rogueGymService(
      createScopedPluginDb(tdb.db, "books", { tables: ["books"] }),
    );
    expect(() => rogue.seedWorkout()).toThrow(TableBoundaryError);
    // Il DB è rimasto pulito: nessuna riga scritta prima del rifiuto.
    expect(tdb.sqlite.query("SELECT COUNT(*) AS n FROM workouts").get()).toEqual({ n: 0 });
  });

  test("una scrittura senza istanza viene rifiutata (insert/update/delete)", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    tdb.seedInstances();

    const booksDb = createScopedPluginDb(tdb.db, "books", { tables: ["books"] });
    const now = new Date();

    // insert senza instanceId → confine, non SQLite.
    const insertWithout = (values: Record<string, unknown>) => () =>
      booksDb.insert(books).values(values as never).run();
    const missing = insertWithout({
      id: "b1",
      title: "Senza istanza",
      authorsJson: "[]",
      dedupeKey: "x|y",
      status: "to_read",
      createdAt: now,
      updatedAt: now,
    });
    expect(missing).toThrow(TableBoundaryError);
    expect(missing).toThrow(/senza istanza/);
    expect(() => insertWithout({ ...{} , id: "b2", instanceId: "", title: "Vuota", authorsJson: "[]", dedupeKey: "x|z", status: "to_read", createdAt: now, updatedAt: now })()).toThrow(
      /senza istanza/,
    );

    // update/delete senza filtro sull'istanza → confine.
    expect(() =>
      booksDb.update(books).set({ title: "Hack" }).where(eq(books.id, "b1")).run(),
    ).toThrow(/senza istanza/);
    expect(() => booksDb.delete(books).where(eq(books.id, "b1")).run()).toThrow(
      /senza istanza/,
    );
    expect(() => booksDb.delete(books).run()).toThrow(TableBoundaryError);

    // Con l'istanza nei valori e nel filtro, la scrittura passa.
    booksDb
      .insert(books)
      .values({
        id: "b-ok",
        instanceId: "inst-books-user-a",
        title: "Con istanza",
        authorsJson: "[]",
        dedupeKey: "ok|a",
        status: "to_read",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    booksDb
      .update(books)
      .set({ title: "Aggiornato" })
      .where(and(eq(books.id, "b-ok"), eq(books.instanceId, "inst-books-user-a")))
      .run();
    booksDb
      .delete(books)
      .where(and(eq(books.id, "b-ok"), eq(books.instanceId, "inst-books-user-a")))
      .run();
    expect(tdb.db.select().from(books).all()).toHaveLength(0);
  });

  test("i join passano solo fra tabelle proprie e crossReadDeps", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const withBridge = createScopedPluginDb(tdb.db, "books", {
      tables: ["books"],
      readTables: ["workouts"],
    });
    expect(() =>
      withBridge
        .select()
        .from(books)
        .innerJoin(workouts, eq(workouts.id, books.id))
        .all(),
    ).not.toThrow();
    expect(() =>
      withBridge
        .select()
        .from(books)
        .innerJoin(nutritionLogs, eq(nutritionLogs.id, books.id))
        .all(),
    ).toThrow(TableBoundaryError);
  });
});

describe("confine tabelle — wiring del core", () => {
  function makeEnv(dataDir: string): Env {
    const parsed = parseEnv({
      PORT: "3000",
      DATA_DIR: dataDir,
      DB_PATH: path.join(dataDir, "app.db"),
      PUBLIC_DIR: path.join(dataDir, "public"),
      PUID: "1000",
      PGID: "1000",
      BETTER_AUTH_URL: "http://127.0.0.1:3000",
      TRUSTED_ORIGINS: "http://127.0.0.1:3000",
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test-key",
      GOOGLE_BOOKS_API_KEY: "test-books-key",
    });
    if (!parsed.ok) {
      throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
    }
    return parsed.value;
  }

  const probeRows = sqliteTable("probe_rows", { id: text("id").primaryKey() });

  /** Plugin "sonda": registra il db che il core gli passa e lo espone al test. */
  function probeSource(captured: { db?: CoreDb }): BackendPluginSource {
    const declaration: RegisteredBackendApp = defineBackendApp({
      id: "probe",
      capabilities: { tablePrefix: "probe_", routePrefix: "/probe" },
      schema: { probeRows },
      agents: {
        scribe: { id: "scribe", name: "Scriba", systemPrompt: "x", createTools: () => [] },
      },
      hitlHandlers: {},
    });

    return {
      declaration,
      create: (options) => {
        captured.db = options.db;
        return declaration;
      },
    };
  }

  test("createCore passa a ogni plugin il suo scoped db, non quello globale", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-tables-core-"));
    const captured: { db?: CoreDb } = {};
    const core: Core = createCore({
      env: makeEnv(dataDir),
      plugins: [probeSource(captured)],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cleanups.push(() => {
      void core.shutdown();
      fs.rmSync(dataDir, { recursive: true, force: true });
    });

    const pluginDb = captured.db;
    expect(pluginDb).toBeDefined();
    expect(pluginDb).not.toBe(core.db);

    // La tabella del plugin è scrivibile (esiste dopo la migration del core nel test).
    core.sqlite.exec("CREATE TABLE probe_rows (id TEXT PRIMARY KEY NOT NULL)");
    expect(() => pluginDb!.insert(probeRows).values({ id: "p1" }).run()).not.toThrow();
    expect(core.sqlite.query("SELECT COUNT(*) AS n FROM probe_rows").get()).toEqual({ n: 1 });

    // Quelle degli altri plugin e del core no.
    expect(() => beginWrite(pluginDb!, "insert", books)).toThrow(TableBoundaryError);
    expect(() => beginWrite(pluginDb!, "delete", chatSessions)).toThrow(TableBoundaryError);
  });

  test("le dichiarazioni generano il registro e risolvono i crossReadDeps in tabelle", () => {
    const declaration = defineBackendApp({
      id: "probe",
      capabilities: {
        tablePrefix: "probe_",
        routePrefix: "/probe",
        crossReadDeps: ["books"],
      },
      schema: { probeRows },
      agents: {
        scribe: { id: "scribe", name: "Scriba", systemPrompt: "x", createTools: () => [] },
      },
      hitlHandlers: {},
    });
    const booksDeclaration = defineBackendApp({
      id: "books",
      capabilities: { tablePrefix: "books", routePrefix: "/books" },
      schema: booksSchema,
      agents: {
        librarian: {
          id: "librarian",
          name: "Libraio",
          systemPrompt: "x",
          createTools: () => [],
        },
      },
      hitlHandlers: {},
    });

    const registry = createBackendRegistry([booksDeclaration, declaration]);
    const captured: { db?: CoreDb } = {};
    const source: BackendPluginSource = {
      declaration,
      create: (options) => {
        captured.db = options.db;
        return declaration;
      },
    };

    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    createScopedApp(tdb.db, registry, source);

    // `crossReadDeps: ["books"]` → la tabella `books` è leggibile (e resta non scrivibile).
    expect(() => captured.db!.select().from(books).all()).not.toThrow();
    expect(() => beginWrite(captured.db!, "insert", books)).toThrow(TableBoundaryError);
    // Lo schema fitness non è un dep dichiarato: resta fuori.
    expect(() => captured.db!.select().from(workouts).all()).toThrow(TableBoundaryError);
  });
});
