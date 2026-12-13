import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import { createArtifactRoutes } from "./artifacts/routes";
import { createAttachmentRoutes } from "./attachments/routes";
import { createAutomationGuard } from "./automation/guard";
import { createAutomationRoutes } from "./automation/routes";
import {
  createAuth,
  createRequireAuth,
  type AuthInstance,
} from "./auth/createAuth";
import { createTokenRoutes } from "./auth/tokenRoutes";
import type { AppEnv } from "./auth/types";
import { createChatRoutes } from "./chat/routes";
import { recoverOrphanedTurns } from "./chat/turns";
import { recoverQueueOnBoot } from "./chat/queueDrain";
import {
  openCoreDatabase,
  setDefaultDb,
  type CoreDatabase,
  type CoreDb,
} from "./db/client";
import { applyGuardedMigrations } from "./db/migrationGuard";
import { applyGuardedMigrationsWithPlugins } from "./db/pluginMigrations";
import * as coreSchema from "./db/schema";
import { setEnv, type Env } from "./env";
import { createHitlRoutes } from "./hitl/routes";
import { errorHandler, jsonError, notFoundHandler } from "./http/errors";
import { createClientVersionGuard } from "./http/clientVersion";
import { requestLogger } from "./http/logger";
import { MetricsRegistry } from "./observability/metrics";
import { createMetricsRoutes } from "./observability/routes";
import { createRoutineRoutes, createWebhookRoutes } from "./routines/routes";
import { startRoutineScheduler } from "./routines/scheduler";
import {
  createMessageLengthCap,
  createUserTokenBucketLimiter,
} from "./http/rateLimit";
import {
  type SessionFactory,
} from "./providers/pi/adapter";
import { setDefaultProviderHost } from "./providers/defaultHost";
import { resolveProvider } from "./providers/registry";
import type { ProviderHost } from "./providers/types";
import type { ProviderDescriptor } from "@fuegolab/shared/provider";
import { createCapabilitiesRoutes } from "./pi/capabilitiesRoutes";
import type { BackendAppDefinition } from "./registry/types";
import {
  createBackendRegistry,
  isRegisteredBackendApp,
  type BackendPluginSource,
} from "./registry/defineBackendApp";
import { createScopedApp } from "./registry/scope";
import { readSandboxConfig, type SandboxConfig } from "./sandbox/exec";
import { createSkillRoutes } from "./workspace/skillRoutes";
import { createWorkspaceRoutes } from "./workspace/routes";

/** Cartella delle migration Drizzle (`server/drizzle`). */
export const DEFAULT_MIGRATIONS_FOLDER = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "drizzle",
);

export interface CoreConfig {
  /** Configurazione già validata (`loadEnv()` in `main()`, `parseEnv()` nei test). */
  env: Env;
  /** Plugin lato server montati sul router protetto (dichiarazione + factory). Default: nessuno. */
  plugins?: readonly BackendPluginSource[];
  /** Se `true` (default) il core diventa il DB/session host "di default" per gli export legacy. */
  installAsDefault?: boolean;
  /** Applica le migration core all'apertura. Default: `true`. */
  runMigrations?: boolean;
  /** Override della cartella migration (test). */
  migrationsFolder?: string;
  /**
   * Config sandbox. `undefined` = leggila dall'ambiente come prima;
   * `null` = nessuna sandbox (gli agenti non hanno `bash`).
   */
  sandboxConfig?: SandboxConfig | null;
  /** Iniettabile nei test per non creare sessioni vere. */
  sessionFactory?: SessionFactory;
  /** Rate limit sui messaggi. Default: `true` (comportamento del server). */
  enableRateLimit?: boolean;
  /** Cartella dei file statici/SPA. `undefined` = `env.publicDir` o `<repo>/public`. */
  publicDir?: string;
  now?: () => Date;
}

export interface Core {
  app: Hono<AppEnv>;
  db: CoreDb;
  sqlite: CoreDatabase["sqlite"];
  env: Env;
  auth: AuthInstance;
  /** Il provider degli agenti, risolto una volta sola all'avvio (`providers/registry.ts`). */
  provider: ProviderDescriptor;
  sessionHost: ProviderHost;
  database: CoreDatabase;
  /** Metriche in memoria del processo (ticket 138): `GET /api/metrics` ne è lo snapshot. */
  metrics: MetricsRegistry;
  getApp: (appId: string) => BackendAppDefinition | undefined;
  /** Chiude sessioni e SQLite. Idempotente. */
  shutdown: () => Promise<void>;
}

function resolvePublicDir(config: CoreConfig): string {
  const configured = config.publicDir?.trim() || config.env.publicDir?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(import.meta.dir, "..", "..", "..", "public");
}

/** Monta i file statici della SPA senza mai intercettare `/api/*`. */
function mountStatic(app: Hono<AppEnv>, publicDir: string): void {
  let isDirectory = false;
  try {
    isDirectory = fs.statSync(publicDir).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) return;

  app.use(
    "/*",
    serveStatic({
      root: publicDir,
      join: (...paths) => path.join(...paths),
      isDir: (targetPath) => {
        try {
          return fs.statSync(targetPath).isDirectory();
        } catch {
          return false;
        }
      },
      getContent: async (targetPath) => {
        const resolved = path.resolve(targetPath);
        if (
          resolved !== publicDir &&
          !resolved.startsWith(publicDir + path.sep)
        ) {
          return null;
        }
        try {
          if (!fs.statSync(resolved).isFile()) return null;
        } catch {
          return null;
        }
        return Bun.file(resolved);
      },
    }),
  );

  const indexHtmlPath = path.join(publicDir, "index.html");
  app.get("*", async (c, next) => {
    if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
      return next();
    }
    if (!fs.existsSync(indexHtmlPath)) {
      return next();
    }
    const html = await Bun.file(indexHtmlPath).text();
    return c.html(html);
  });
}

/**
 * Composition root: **l'unico** punto che costruisce DB, auth, session host, registry e
 * router. Nessun framework DI: solo dipendenze esplicite passate alle factory.
 *
 * Non ha effetti collaterali all'import; ogni core è indipendente, quindi due istanze
 * possono convivere nello stesso processo (con `installAsDefault: false`).
 */
export function createCore(config: CoreConfig): Core {
  const { env } = config;
  const now = config.now ?? (() => new Date());

  // Il provider degli agenti è un **dato** letto all'avvio (ticket 155): un id sconosciuto
  // ferma il processo qui — prima di aprire il DB — con un messaggio esplicito, invece di
  // far fallire il primo turno dell'utente. Da questa riga in poi il Core conosce solo
  // `ProviderHost`.
  const provider = resolveProvider(env.agentProvider);

  // 1. Database + migration (sincrone, sulla stessa connessione).
  //    Stessa guardia della CLI `migrate.ts`: nessun backup su DB vuoto o senza
  //    migration pendenti, backup pre-migration se c'e' qualcosa da perdere, abort
  //    se il backup fallisce.
  const database = openCoreDatabase({ dbPath: env.dbPath });
  // Sorgenti dei plugin: dichiarazione (per validare e migrare) + factory (per istanziare con
  // lo scoped db). Le dichiarazioni non toccano il DB.
  const pluginSources = config.plugins ?? [];
  const declarations = pluginSources.map((source) => source.declaration);
  const pluginMigrationSources = declarations
    .filter(isRegisteredBackendApp)
    .map((plugin) => ({
      id: plugin.id,
      tableNames: plugin.tableNames,
      ...(plugin.migrationsDir ? { migrationsDir: plugin.migrationsDir } : {}),
    }));

  try {
    if (config.runMigrations !== false) {
      const migrationsFolder =
        config.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
      if (!fs.existsSync(migrationsFolder)) {
        throw new Error(`Cartella migration non trovata: ${migrationsFolder}`);
      }
      const log = (message: string) => console.log(`[migrate] ${message}`);
      if (pluginMigrationSources.length > 0) {
        // Core e plugin nello stesso ordine della CLI: un solo backup pre-migration,
        // deciso prima di toccare lo schema (ticket 133).
        applyGuardedMigrationsWithPlugins(
          { sqlite: database.sqlite, db: database.db },
          { dbPath: database.path, migrationsFolder, plugins: pluginMigrationSources, log },
        );
      } else {
        applyGuardedMigrations(
          { sqlite: database.sqlite, db: database.db },
          { dbPath: database.path, migrationsFolder, log },
        );
      }

      // 1b. Turni durevoli (ticket 123): un `running` rimasto in tabella appartiene a un
      //     processo morto (SIGKILL, deploy, OOM). Va chiuso **prima** di accettare
      //     traffico, altrimenti il mutex nel DB lascia la chat occupata per sempre e il
      //     client crede che la risposta sia ancora in corso.
      const recovered = recoverOrphanedTurns(database.db);
      if (recovered.length > 0) {
        console.log(
          `[turns] ${recovered.length} turni orfani chiusi (PROCESS_RESTART): ` +
            recovered.map((turn) => turn.turnId).join(", "),
        );
      }
    }
  } catch (err) {
    database.close();
    throw err;
  }
  // 2. Registry dei plugin, con controllo di unicità degli id e dei confini dichiarati.
  const appMap = new Map<string, BackendAppDefinition>();
  try {
    // I plugin "registrati" (`defineBackendApp`) passano dal registro forte: id unici,
    // tabelle e prefissi di rotta non sovrapposti, `crossReadDeps` esistenti.
    const registry = createBackendRegistry(declarations.filter(isRegisteredBackendApp));

    // Ogni app nasce **dopo** il DB e riceve lo scoped db del suo plugin: insert/update/delete
    // fuori dalle tabelle dichiarate sono un errore, non una query fortunata (ticket 134).
    for (const source of pluginSources) {
      const app = createScopedApp(database.db, registry, source);
      if (appMap.has(app.id)) {
        throw new Error(`Plugin duplicato: "${app.id}"`);
      }
      appMap.set(app.id, app);
    }
  } catch (err) {
    database.close();
    throw err;
  }
  const getApp = (appId: string) => appMap.get(appId);

  // 3. Auth + session host.
  //    Il registro delle metriche nasce qui e viene passato a chi misura (rotte della chat,
  //    `GET /api/metrics`): nessun singleton all'import, due core non si mescolano.
  const metrics = new MetricsRegistry();
  const auth = createAuth({
    db: database.db,
    schema: coreSchema,
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    trustedOrigins: env.trustedOrigins,
    signupMode: env.signupMode,
    inviteCode: env.inviteCode,
  });

  const sessionHost = provider.createHost({
    dataDir: env.dataDir,
    llmProvider: env.llmProvider,
    llmModel: env.llmModel,
    opencodeApiKey: env.opencodeApiKey,
    ...(env.maxConcurrentTurns !== undefined
      ? { maxConcurrentTurns: env.maxConcurrentTurns }
      : {}),
    sandboxConfig:
      config.sandboxConfig !== undefined
        ? config.sandboxConfig
        : readSandboxConfig(),
    sessionFactory: config.sessionFactory,
  });

  // 4. Router Hono: pubbliche, protette, 404 JSON, statiche.
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  app.use("*", requestLogger);

  app.get("/api/health", (c) => c.json({ ok: true }));
  // Configurazione **pubblica** (prima dell auth): la pagina di registrazione deve sapere
  // se chiedere il codice invito. Senza, mostrava sempre un campo inutile.
  app.get("/api/config", (c) => c.json({ signupMode: env.signupMode }));
  app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

  const api = new Hono<AppEnv>();
  // La porta locale (ticket 151) si difende **prima** del token: `AUTOMATION=off` risponde
  // `404`, `Origin`/`Host` non ammessi `403` senza leggere `Authorization`. Il middleware
  // sta qui, non dentro le rotte, perché l'ordine è parte del contratto — e con `off`
  // risponde `404` anche a chi non ha un token, come se la rotta non esistesse.
  api.use(
    "/v1/*",
    createAutomationGuard({
      enabled: env.automation.enabled,
      port: env.port,
      trustedOrigins: env.trustedOrigins,
    }),
  );
  api.use("*", createClientVersionGuard(metrics));
  api.use("*", createRequireAuth(auth, { db: database.db, now }));
  api.use(
    "/chats/:chatId/messages",
    ...(config.enableRateLimit === false
      ? [createMessageLengthCap()]
      : [createUserTokenBucketLimiter(), createMessageLengthCap()]),
  );

  api.route("/", createTokenRoutes({ db: database.db, now }));
  api.route(
    "/",
    createChatRoutes({
      db: database.db,
      sessionHost,
      getApp,
      dataDir: env.dataDir,
      metrics,
    }),
  );
  api.route("/", createMetricsRoutes({ metrics, sessionHost }));
  api.route("/", createHitlRoutes({ database: database.db, getApp }));
  if (env.automation.enabled) {
    api.route(
      "/",
      createAutomationRoutes({
        db: database.db,
        sessionHost,
        getApp,
        env: env.automation,
        dataDir: env.dataDir,
        now,
      }),
    );
  }
  api.route(
    "/",
    createAttachmentRoutes({
      db: database.db,
      dataDir: env.dataDir,
      getApp,
    }),
  );
  api.route("/", createArtifactRoutes({ db: database.db, getApp }));
  // Routine e trigger (ticket 153): CRUD, «esegui adesso», storico dei run.
  api.route(
    "/",
    createRoutineRoutes({
      db: database.db,
      sessionHost,
      getApp,
      dataDir: env.dataDir,
      now,
    }),
  );
  api.route("/", createWorkspaceRoutes({ dataDir: env.dataDir, getApp }));
  api.route("/", createSkillRoutes({ dataDir: env.dataDir, getApp }));
  api.route("/", createCapabilitiesRoutes({ getApp, sessionHost }));

  for (const appDefinition of appMap.values()) {
    appDefinition.mountRoutes(api);
  }

  // 4b. Coda durevole (ticket 152): un elemento `starting` senza turno è un processo morto
  //     fra il claim e l'apertura del turno — torna in fila, e ogni chat con elementi in
  //     attesa riparte. Si esegue **dopo** il recovery dei turni: chi era `running` è già
  //     stato chiuso `PROCESS_RESTART`, quindi la riconciliazione trova esiti coerenti.
  //     Mai fatale: se la tabella non c'è (DB senza migration in un test) il server parte
  //     lo stesso e la coda resta vuota.
  if (config.runMigrations !== false) {
    try {
      const queueRecovery = recoverQueueOnBoot({
        db: database.db,
        sessionHost,
        getApp,
        dataDir: env.dataDir,
      });
      if (queueRecovery.requeued > 0 || queueRecovery.chats.length > 0) {
        console.log(
          `[queue] ${queueRecovery.requeued} elementi rimessi in fila; ` +
            `${queueRecovery.chats.length} chat da drenare all'avvio.`,
        );
      }
    } catch (err) {
      console.warn(
        `[queue] recovery all'avvio saltato: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Qualsiasi rotta /api/* inesistente risponde 404 JSON (mai fallback SPA HTML).
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  /**
   * Webhook delle routine (ticket 153): **pubblico**, quindi registrato sull'app prima del
   * router protetto — chi consegna un evento non ha una sessione, ha un segreto. Il segreto
   * sta nel path e il logger lo redige; il corpo non si logga mai.
   */
  app.route(
    "/api",
    createWebhookRoutes({
      db: database.db,
      sessionHost,
      getApp,
      dataDir: env.dataDir,
      now,
    }),
  );

  /**
   * Il **tick** delle routine: uno nel processo, ogni 30 s, senza leader election (il server
   * è uno). Parte con un giro immediato: dopo un riavvio le occorrenze perse si recuperano
   * **una** volta (l'avanzamento salta al futuro), non tutte.
   */
  const routineScheduler = startRoutineScheduler({
    db: database.db,
    sessionHost,
    getApp,
    dataDir: env.dataDir,
    now,
  });
  void routineScheduler.tick().catch(() => {
    // Un tick fallito all'avvio non ferma il server: il prossimo riprova.
  });

  mountStatic(app, resolvePublicDir(config));

  // 5. Installazione degli accessi legacy (opt-out per i test multi-core).
  const installAsDefault = config.installAsDefault !== false;
  if (installAsDefault) {
    setDefaultDb(database);
    setDefaultProviderHost(sessionHost);
    setEnv(env);
  }

  let closed = false;
  const shutdown = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    routineScheduler.stop();
    sessionHost.disposeAll();
    database.close();
    if (installAsDefault) {
      // Non lasciare puntatori a risorse chiuse.
      setDefaultDb(null);
      setDefaultProviderHost(null);
      setEnv(null);
    }
  };

  return {
    app,
    db: database.db,
    sqlite: database.sqlite,
    env,
    auth,
    provider: provider.descriptor,
    sessionHost,
    database,
    metrics,
    getApp,
    shutdown,
  };
}
