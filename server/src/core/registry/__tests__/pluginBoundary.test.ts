import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { MIGRATIONS_DIR, createTempTestDb } from "../../testing/db";
import {
  PLUGIN_MIGRATIONS_TABLE,
  planPluginMigrations,
  runPluginMigrations,
} from "../../db/pluginMigrations";
import {
  createBackendRegistry,
  defineBackendApp,
  type BackendAppConfig,
} from "../defineBackendApp";

/**
 * Confine del plugin (ticket 133, Q1): una "quarta app" si dichiara e si registra senza
 * che il core conosca il suo id; le violazioni di prefisso sono errori all'avvio; le
 * migration del plugin vivono fuori dal journal del core, con baseline per i DB esistenti.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "blue",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Cartella migration con il file dato (`{ "0000_init.sql": "…" }`). */
function migrationsDir(files: Record<string, string>): string {
  const dir = tempDir("pos-plugin-mig-");
  for (const [name, sql] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), sql, "utf8");
  }
  return dir;
}

const notesEntries = sqliteTable("notes_entries", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
});

/** Configurazione "quarta app": agente, tabella con prefisso proprio e una rotta. */
function notesConfig(overrides: Partial<BackendAppConfig> = {}): BackendAppConfig {
  return {
    id: "notes",
    capabilities: { tablePrefix: "notes_", routePrefix: "/notes" },
    schema: { notesEntries },
    agents: {
      scribe: {
        id: "scribe",
        name: "Scriba",
        systemPrompt: "Tieni le note in ordine",
        createTools: () => [],
      },
    },
    hitlHandlers: {},
    mountRoutes: (router) => {
      router.get("/notes", (c) => c.json([]));
    },
    ...overrides,
  };
}

describe("defineBackendApp: una quarta app senza toccare il core", () => {
  test("registrazione, migration e rotta funzionano con un id che il core non conosce", async () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const plugin = defineBackendApp(
      notesConfig({
        migrationsDir: migrationsDir({
          "0000_init_notes.sql": `CREATE TABLE notes_entries (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL
          );`,
        }),
      }),
    );

    expect(plugin.id).toBe("notes");
    expect(plugin.tableNames).toEqual(["notes_entries"]);

    // Migration del plugin: applicata, poi idempotente.
    const first = runPluginMigrations(tdb.sqlite, [plugin]);
    expect(first.applied).toEqual([{ pluginId: "notes", file: "0000_init_notes.sql" }]);
    expect(first.baselined).toEqual([]);
    const second = runPluginMigrations(tdb.sqlite, [plugin]);
    expect(second).toEqual({ applied: [], baselined: [] });

    // La tabella tracciata è separata da quelle del core.
    const recorded = tdb.sqlite
      .query(`SELECT plugin_id, filename, baseline FROM ${PLUGIN_MIGRATIONS_TABLE}`)
      .all() as Array<{ plugin_id: string; filename: string; baseline: number }>;
    expect(recorded).toEqual([
      { plugin_id: "notes", filename: "0000_init_notes.sql", baseline: 0 },
    ]);

    // La rotta del plugin è montata dal core senza che il core la conosca.
    const api = new Hono<AppEnv>();
    api.use("*", async (c, next) => {
      c.set("user", makeUser("user-a"));
      await next();
    });
    plugin.mountRoutes(api);

    const res = await api.request("/notes");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  test("il core non conosce l'id del plugin: nessun riferimento nei sorgenti scritti a mano", () => {
    const coreRoots = [
      path.resolve(import.meta.dir, "..", ".."),
      path.resolve(import.meta.dir, "..", "..", "..", "..", "..", "web", "src", "core"),
    ];

    for (const root of coreRoots) {
      for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(ts|tsx)$/.test(entry.name)) continue;
        const absolute = path.join(entry.parentPath ?? root, entry.name);
        // `generated.ts` è il frutto della generazione: è l'unico file che *deve* citare i plugin.
        // Fuori dal confronto: i test (che devono poter parlare di un plugin finto) e
        // `generated.ts`, che è il frutto della generazione.
        if (entry.name === "generated.ts") continue;
        if (absolute.includes("__tests__")) continue;
        const contents = fs.readFileSync(absolute, "utf8");
        expect(contents).not.toContain("plugin-notes");
        expect(contents).not.toContain("notes_");
      }
    }
  });
});

describe("defineBackendApp: validazione all'avvio", () => {
  test("una tabella fuori dal prefisso dichiarato è un errore", () => {
    expect(() =>
      defineBackendApp(
        notesConfig({ schema: { rogue: sqliteTable("books", { id: text("id") }) } }),
      ),
    ).toThrow(/non rispetta i prefissi dichiarati/);
  });

  test("una rotta fuori dal prefisso dichiarato è un errore (al mount, quando esiste davvero)", () => {
    const plugin = defineBackendApp(
      notesConfig({
        mountRoutes: (router) => {
          router.get("/books", (c) => c.json([]));
        },
      }),
    );

    expect(() => plugin.mountRoutes(new Hono<AppEnv>())).toThrow(
      /fuori dai prefissi dichiarati/,
    );
  });

  test("agenti: almeno uno, chiave = id, campi pieni, createTools presente", () => {
    expect(() => defineBackendApp(notesConfig({ agents: {} }))).toThrow(/almeno un agente/);
    expect(() =>
      defineBackendApp(
        notesConfig({
          agents: {
            scribe: {
              id: "altro",
              name: "Scriba",
              systemPrompt: "x",
              createTools: () => [],
            },
          },
        }),
      ),
    ).toThrow(/non coincide con agent.id/);
    expect(() =>
      defineBackendApp(
        notesConfig({
          agents: {
            scribe: {
              id: "scribe",
              name: "Scriba",
              systemPrompt: "  ",
              createTools: () => [],
            },
          },
        }),
      ),
    ).toThrow(/systemPrompt mancante/);
  });

  test("il `model` dichiarato dall'agente viene validato all'avvio", () => {
    expect(() =>
      defineBackendApp(
        notesConfig({
          agents: {
            scribe: {
              id: "scribe",
              name: "Scriba",
              systemPrompt: "x",
              model: "  ",
              createTools: () => [],
            },
          },
        }),
      ),
    ).toThrow(/model non valido/);
    expect(() =>
      defineBackendApp(
        notesConfig({
          agents: {
            scribe: {
              id: "scribe",
              name: "Scriba",
              systemPrompt: "x",
              model: "qwen3.8-flash",
              createTools: () => [],
            },
          },
        }),
      ),
    ).not.toThrow();
  });

  test("gli handler HITL devono avere la forma `<dominio>.<azione>`", () => {
    expect(() =>
      defineBackendApp(
        notesConfig({
          hitlHandlers: { "note-create": { payloadSchema: {} as never, commit: () => undefined } },
        }),
      ),
    ).toThrow(/forma "<dominio>\.<azione>"/);
  });

  test("il prefisso di rotta principale deve coincidere con l'id", () => {
    expect(() =>
      defineBackendApp(
        notesConfig({
          capabilities: { tablePrefix: "notes_", routePrefix: "/appunti" },
        }),
      ),
    ).toThrow(/deve essere "\/notes"/);
  });

  test("registro: id, tabelle e prefissi di rotta non possono collidere", () => {
    const notes = defineBackendApp(notesConfig());
    const clone = defineBackendApp(notesConfig());
    expect(() => createBackendRegistry([notes, clone])).toThrow(/id duplicato/);

    // Stessa rotta secondaria, id diverso: "/notes" non può appartenere a due plugin.
    const sameRoute = defineBackendApp(
      notesConfig({
        id: "memo",
        capabilities: { tablePrefix: "memo_", routePrefix: ["/memo", "/notes"] },
        schema: { memo: sqliteTable("memo_items", { id: text("id") }) },
      }),
    );
    expect(() => createBackendRegistry([notes, sameRoute])).toThrow(/routePrefix "\/notes"/);

    // Stessa tabella SQL, id diverso: due plugin non possono possedere la stessa tabella.
    const sameTable = defineBackendApp(
      notesConfig({
        id: "memo",
        capabilities: { tablePrefix: ["memo_", "notes_"], routePrefix: "/memo" },
      }),
    );
    expect(() => createBackendRegistry([notes, sameTable])).toThrow(/tabella "notes_entries"/);

    const dangling = defineBackendApp(
      notesConfig({
        capabilities: {
          tablePrefix: "notes_",
          routePrefix: "/notes",
          crossReadDeps: ["ghost"],
        },
      }),
    );
    expect(() => createBackendRegistry([dangling])).toThrow(/ghost/);
  });
});

describe("migration per plugin: baseline sui DB esistenti", () => {
  test("su un DB con 0000–0006 la baseline non riesegue l'SQL del plugin storico", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers();

    // Il plugin "books" ha la tabella creata dalla migration 0000 del core: su un DB
    // esistente il suo SQL non va rieseguito. Il file fallirebbe se eseguito (tabella
    // già presente e colonne diverse) — è la prova che la baseline salta l'esecuzione.
    const booksLike = defineBackendApp({
      id: "books",
      capabilities: { tablePrefix: "books", routePrefix: "/books" },
      schema: { books: sqliteTable("books", { id: text("id") }) },
      agents: {
        librarian: {
          id: "librarian",
          name: "Libraio",
          systemPrompt: "x",
          createTools: () => [],
        },
      },
      migrationsDir: migrationsDir({
        "0000_init_books.sql":
          "CREATE TABLE books (id TEXT PRIMARY KEY NOT NULL);\n--> statement-breakpoint\nINSERT INTO books (id) VALUES ('riga-che-non-deve-esistere');",
      }),
    });

    const plan = planPluginMigrations(tdb.sqlite, [booksLike]);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.apply).toEqual([]);
    expect(plan[0]!.baseline).toEqual(["0000_init_books.sql"]);

    const before = tdb.sqlite.query("SELECT COUNT(*) AS n FROM books").get() as { n: number };
    const report = runPluginMigrations(tdb.sqlite, [booksLike]);
    expect(report.applied).toEqual([]);
    expect(report.baselined).toEqual([{ pluginId: "books", file: "0000_init_books.sql" }]);

    const after = tdb.sqlite.query("SELECT COUNT(*) AS n FROM books").get() as { n: number };
    expect(after.n).toBe(before.n);

    const recorded = tdb.sqlite
      .query(`SELECT baseline FROM ${PLUGIN_MIGRATIONS_TABLE} WHERE plugin_id = 'books'`)
      .get() as { baseline: number };
    expect(recorded.baseline).toBe(1);

    // E la seconda esecuzione non fa nulla.
    expect(runPluginMigrations(tdb.sqlite, [booksLike])).toEqual({
      applied: [],
      baselined: [],
    });
  });

  test("su un DB nuovo le migration del plugin partono da zero", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const notes = defineBackendApp(
      notesConfig({
        migrationsDir: migrationsDir({
          "0000_init_notes.sql":
            "CREATE TABLE notes_entries (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, title TEXT NOT NULL);",
        }),
      }),
    );

    expect(planPluginMigrations(tdb.sqlite, [notes])[0]!.apply).toEqual([
      "0000_init_notes.sql",
    ]);
    const report = runPluginMigrations(tdb.sqlite, [notes]);
    expect(report.applied).toHaveLength(1);
    expect(report.baselined).toEqual([]);
    expect(
      tdb.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notes_entries'")
        .get(),
    ).not.toBeNull();
  });

  test("un DB in stato ambiguo (alcune tabelle sì, altre no) ferma tutto con un errore", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.sqlite.exec("CREATE TABLE notes_entries (id TEXT PRIMARY KEY NOT NULL)");

    const half = defineBackendApp({
      ...notesConfig(),
      schema: {
        notesEntries,
        notesExtra: sqliteTable("notes_extra", { id: text("id") }),
      },
      migrationsDir: migrationsDir({
        "0000_init_notes.sql": "CREATE TABLE notes_extra (id TEXT PRIMARY KEY NOT NULL);",
      }),
    });

    expect(() => planPluginMigrations(tdb.sqlite, [half])).toThrow(/stato ambiguo/);
    expect(() => runPluginMigrations(tdb.sqlite, [half])).toThrow(/stato ambiguo/);
    // Nessun SQL applicato: la tabella mancante non è stata creata.
    expect(
      tdb.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notes_extra'")
        .get(),
    ).toBeNull();
  });

  test("un plugin senza tabella né cartella migration è innocuo", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const bare = defineBackendApp({
      id: "bare",
      capabilities: { tablePrefix: "bare_", routePrefix: "/bare" },
      agents: {
        helper: { id: "helper", name: "Helper", systemPrompt: "x", createTools: () => [] },
      },
    });

    expect(planPluginMigrations(tdb.sqlite, [bare])).toEqual([]);
    expect(runPluginMigrations(tdb.sqlite, [bare])).toEqual({ applied: [], baselined: [] });
  });

  test("la catena del core è quella attesa (0000–0031, istanze, scope per istanza, notifiche, artefatti documenti, segreti, push, proprietà degli artefatti, libri, pin app, aspetto, recupero, sessione dimenticata, luoghi, VBT)", () => {
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    expect(files).toEqual([
      "0000_medical_dragon_lord.sql",
      "0001_quick_hiroim.sql",
      "0002_pale_killmonger.sql",
      "0003_mushy_slayback.sql",
      "0004_misty_lily_hollister.sql",
      "0005_parallel_smiling_tiger.sql",
      "0006_foods_fts.sql",
      "0007_shallow_phalanx.sql",
      "0008_absent_the_watchers.sql",
      "0009_ownership_composite_fks.sql",
      // 0010: `artifacts`. È una tabella del **core** (chat + pannello), non di un
      // plugin: il confine dei plugin resta quello che era, ma la catena storica del
      // core può crescere quando serve uno stato che non appartiene a un dominio.
      "0010_sloppy_jackpot.sql",
      // 0011: `chat_queue` + `chat_sessions.queue_paused`. Coda durevole per chat
      // (ticket 152): stato del core, non di un dominio.
      "0011_coda_chat.sql",
      // 0012: `routines` + `routine_runs` (ticket 153).
      "0012_routine.sql",
      // 0013: `agent_waits` (ticket 154). L'attesa è del core: vive accanto al turno, non
      // dentro, e non appartiene a un dominio.
      "0013_agent_waits.sql",
      // 0014: `chat_messages.hidden` per turni silenziosi (auto-riparazione widget).
      "0014_romantic_gravity.sql",
      // 0015: istanze nel Core (ticket 170): `instances`, `instance_agents`,
      // `instance_members`, `instance_id` su chat/routine/attese e backfill dei dati.
      "0015_clammy_mariko_yashida.sql",
      // 0016: lo scope dei dati è l'istanza (ticket 171): Libri e Fitness passano da
      // `user_id` a `instance_id`, con backfill nella istanza di default dell'utente.
      "0016_instance_scope.sql",
      // 0017: notifiche (ticket 189): `notifications` e `notification_preferences`.
      // Stato del core, non di un dominio: lo scrive `notify()`, lo leggono le rotte
      // `/api/notifications*`.
      "0017_notifications.sql",
      // 0018: `chat_messages.author_id` (ticket 173): ogni bolla utente ha il suo autore,
      // con backfill dall'autore della chat per lo storico.
      "0018_chat_author.sql",
      // 0019: la proposta HITL è dell'istanza (ticket 174): `instance_id`,
      // `proposed_by`, `decided_by` su `pending_actions`, con backfill dell'istanza.
      "0019_pending_instance.sql",
      // 0020: gli artefatti sono documenti (ticket 182): `artifacts` cambia forma
      // (istanza, path unico per istanza, kind, titolo, autore) e le vecchie spec di
      // widget si parcheggiano in `artifacts_legacy`, da convertire in file markdown.
      "0020_artifacts_documents.sql",
      // 0021: segreti delle istanze (ticket 208): `instance_secrets` con il valore
      // **cifrato** (AES-256-GCM con `SECRETS_KEY`). Stato del core: li dichiara il plugin,
      // li custodisce il Core, li scrive solo il titolare.
      "0021_instance_secrets.sql",
      // 0022: abbonamenti Web Push (ticket 193): `push_subscriptions`, un dispositivo per
      // riga. Stato del core: lo scrive il client dalle impostazioni, lo legge `notify()`
      // per mandare la notifica di sistema.
      "0022_push_subscriptions.sql",
      // 0023: le proprietà degli artefatti (ticket 202): `date`, `tags`, `status`,
      // `sort_order`, `frontmatter` su `artifacts` — la copia indicizzata del frontmatter
      // YAML del file, per filtrare e ordinare in SQL.
      "0023_artifacts_frontmatter.sql",
      // 0024: attese HITL asincrone (`hitl_waits`): collega una `pending_action` al turno
      // in attesa così conferma/rifiuto risvegliano la chat.
      "0024_hitl_waits.sql",
      // 0025: Libri (ticket 219): metadati ricchi (`pages`, `publisher`, `language`,
      // `long_description`), `flair_json`, `gallery_json` e voto in mezzi punti nella
      // colonna `rating` (backfill `2n`). Vive nella catena del Core perché `books` è un
      // plugin storico: la baseline di `__pos_plugin_migrations` salterebbe i suoi file.
      "0025_books_metadata.sql",
      // 0026: app fissate in Home (D11 / T09): `app_pins`, un pin per (utente, app). Stato
      // del core: il pin è per utente e lo leggono le rotte `/api/me/pins`.
      "0026_app_pins.sql",
      // 0027: aspetto dell'utente (identità editoriale v2, D9): colonna `appearance` (JSON) su
      // `user`, additiva, con backfill una tantum dall'accento storico.
      "0027_appearance.sql",
      // 0028: recupero tra le serie (ticket 233): `rest_seconds` su esercizio e sessione.
      "0028_fitness_rest_seconds.sql",
      // 0029: sessione dimenticata (ticket 235): `auto_closed` e `session_rpe_estimated`
      // su `workouts`.
      "0029_fitness_session_flags.sql",
      // 0030: catalogo POI dei luoghi (ticket 244): tabella `places` del core, riusabile
      // da qualunque plugin (luoghi pubblici, non per istanza).
      "0030_places.sql",
      // 0031: Fitness VBT con AirPods (ticket 253): `vbt_profile` su esercizi/varianti,
      // `vbt_captures`, `vbt_analyses` (immutabili), `workout_sets.vbt_capture_id` e backfill.
      "0031_fitness_vbt.sql",
      "0032_fitness_vbt_backfill_slug.sql",
    ]);
  });
});

describe("runPluginMigrations: transazioni e file", () => {
  test("un errore in un file non registra la migration e non lascia righe a metà", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);

    const broken = defineBackendApp(
      notesConfig({
        migrationsDir: migrationsDir({
          "0000_broken.sql":
            "CREATE TABLE notes_entries (id TEXT PRIMARY KEY NOT NULL);\n--> statement-breakpoint\nINSERT INTO tabella_che_non_esiste (id) VALUES ('x');",
        }),
      }),
    );

    expect(() => runPluginMigrations(tdb.sqlite, [broken])).toThrow();
    const tables = tdb.sqlite
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notes_entries'")
      .get();
    expect(tables).toBeNull();
    const recorded = tdb.sqlite
      .query(`SELECT * FROM ${PLUGIN_MIGRATIONS_TABLE}`)
      .all();
    expect(recorded).toEqual([]);
  });
});
