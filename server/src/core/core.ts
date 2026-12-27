import fs from "node:fs";
import path from "node:path";
import { Hono, type Context } from "hono";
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
import { closeRunningTurnsForShutdown, recoverOrphanedTurns } from "./chat/turns";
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
import { createInboxRoutes } from "./inbox/routes";
import { createNotificationRoutes } from "./notifications/routes";
import { createPinRoutes } from "./pins/routes";
import { getPresenceCheck, setPresenceCheck } from "./notifications/notify";
import { PresenceStore, createPresenceRoutes } from "./presence";
import {
  createPushRoutes,
  createPushService,
  getPushHub,
  setPushHub,
} from "./push";
import { createInstanceRoutes } from "./instances/routes";
import { registerPluginDefaultInstances } from "./instances/defaults";
import { SecretsService, createSecretRoutes } from "./secrets";
import { errorHandler, jsonError, notFoundHandler } from "./http/errors";
import { createClientVersionGuard } from "./http/clientVersion";
import { requestLogger } from "./http/logger";
import {
  createAuthThrottle,
  createPasswordPolicy,
} from "./http/authThrottle";
import { securityHeaders } from "./http/securityHeaders";
import { MetricsRegistry } from "./observability/metrics";
import { createMetricsRoutes } from "./observability/routes";
import { createRoutineRoutes, createWebhookRoutes } from "./routines/routes";
import { startRoutineScheduler } from "./routines/scheduler";
import { startPluginTicks } from "./ticks/pluginTicks";
import { raiseAgentEvent } from "./events/agentEvent";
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
import { createLinkPreviewRoutes } from "./linkPreview/routes";
import { createPlacePhotosService } from "./places/photos";
import { createPlacePhotoRoutes } from "./places/routes";
import { findStoredPlaceByPlaceId } from "./places/store";
import type { BackendAppDefinition } from "./registry/types";
import {
  createBackendRegistry,
  isRegisteredBackendApp,
  type BackendPluginSource,
} from "./registry/defineBackendApp";
import { createScopedApp } from "./registry/scope";
import { readSandboxConfig, type SandboxConfig } from "./sandbox/exec";
import { GROUP_KILL_GRACE_MS } from "@fuegolab/shared/process";
import { EMPTY_TURN_PROCESSES_REPORT, type TurnProcessesReport } from "./process/turnProcesses";
import { withWaitTools } from "./waits/tools";
import { SlaveService } from "./slaves/service";
import { withSlaveTools } from "./slaves/tools";
import { createSkillRoutes } from "./workspace/skillRoutes";
import { seedArtefattiSkill } from "./workspace/artefattiSkill";
import { seedModuliSkill } from "./workspace/moduliSkill";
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
  /** Presenza in memoria del processo (ticket 190): battito del client, TTL corto. */
  presence: PresenceStore;
  getApp: (appId: string) => BackendAppDefinition | undefined;
  /** Chiude turni, sessioni, gruppi di processi e SQLite. Idempotente. */
  shutdown: () => Promise<ShutdownReport>;
}

/** Cosa è successo spegnendosi: il chiamante (`main()`) lo mette nel log con il tempo. */
export interface ShutdownReport {
  /** Turni attivi chiusi `PROCESS_RESTART` (vedi `closeRunningTurnsForShutdown`). */
  interruptedTurns: number;
  /** Gruppi di processi chiusi: `closed` senza KILL, `killed` con, `remaining` ancora vivi. */
  processes: TurnProcessesReport;
  /** Durata di `core.shutdown()`, in millisecondi. */
  ms: number;
}

/**
 * Il budget dello spegnimento (ticket `156`): il DB si chiude **entro 5 s**, e la parte
 * che può allungarsi è solo la grazia dei gruppi di processi (2 s) più il margine per
 * leggere l'esito. Non è una speranza: è il numero che `main()` fa rispettare con una
 * scadenza dura, se qualcosa si incastra.
 */
export const SHUTDOWN_DEADLINE_MS = 5_000;
export const SHUTDOWN_PROCESS_BUDGET_MS = GROUP_KILL_GRACE_MS + 500;

function resolvePublicDir(config: CoreConfig): string {
  const configured = config.publicDir?.trim() || config.env.publicDir?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(import.meta.dir, "..", "..", "..", "public");
}

/**
 * Cache-Control del guscio web (ticket 224).
 *
 * Senza header il browser applica la cache euristica a `index.html` e `sw.js`: su mobile la
 * PWA installata rilegge il worker dalla cache HTTP e resta sulla versione vecchia finché non
 * si cancellano i dati. I file del guscio vanno `no-cache` (non `no-store`: ETag e 304
 * restano, quindi la rivalidazione costa una testa di risposta, non il file); `/assets/*` ha
 * nomi content-hash e può stare `immutable` un anno.
 */
const ASSETS_PREFIX = "/assets/";
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const REVALIDATE_CACHE_CONTROL = "no-cache";

/** I file del guscio che cambiano a ogni deploy e vanno sempre rivalidati. */
const SHELL_REVALIDATE_FILES = [
  "/sw.js",
  "/manifest.webmanifest",
  "/push-sw.js",
] as const;

/** Estensioni dei file statici: se il file manca, il fallback SPA non risponde l'HTML. */
const STATIC_FILE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".webmanifest",
  ".map",
  ".html",
  ".txt",
  ".wasm",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
]);

/**
 * Vero per una richiesta che nomina un file statico o un asset con hash: se il file non c'è,
 * il fallback SPA non deve rispondere l'HTML di `index.html` (un `/sw.js` servito come HTML
 * fa fallire la registrazione del service worker). Un deep-link del client resta HTML.
 */
function isStaticFileRequest(pathname: string): boolean {
  if (pathname.startsWith(ASSETS_PREFIX)) return true;
  return STATIC_FILE_EXTENSIONS.has(path.posix.extname(pathname).toLowerCase());
}

/**
 * Un file del guscio da rivalidare sempre: `no-cache` + ETag debole (dimensione e mtime),
 * `304` se il client dichiara già quell'ETag. `null` se il file non c'è.
 */
function serveRevalidatedFile(c: Context<AppEnv>, targetPath: string): Response | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { "Cache-Control": REVALIDATE_CACHE_CONTROL, ETag: etag };
  const ifNoneMatch = c.req.header("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").some((value) => value.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  const file = Bun.file(targetPath);
  return new Response(file, {
    status: 200,
    headers: { ...headers, "Content-Type": file.type || "application/octet-stream" },
  });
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

  const indexHtmlPath = path.join(publicDir, "index.html");

  // `/` e i file del guscio hanno una rotta propria, prima di `serveStatic` e del fallback:
  // così `/sw.js` è sempre il file (o 404), mai `index.html`.
  app.get("/", (c, next) => serveRevalidatedFile(c, indexHtmlPath) ?? next());
  app.get("/index.html", (c, next) => serveRevalidatedFile(c, indexHtmlPath) ?? next());
  for (const route of SHELL_REVALIDATE_FILES) {
    app.get(route, (c, next) =>
      serveRevalidatedFile(c, path.join(publicDir, route.slice(1))) ?? next(),
    );
  }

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
      onFound: (_targetPath, c) => {
        if (c.req.path.startsWith(ASSETS_PREFIX)) {
          c.header("Cache-Control", IMMUTABLE_CACHE_CONTROL);
        }
      },
    }),
  );

  app.get("*", async (c, next) => {
    const pathname = c.req.path;
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return next();
    }
    if (isStaticFileRequest(pathname)) {
      return next();
    }
    // Fallback SPA: stessa `index.html` rivalidata con ETag, mai `no-store`.
    return serveRevalidatedFile(c, indexHtmlPath) ?? next();
  });
}

/** Il log «Web Push spento» si stampa una volta sola per processo (vedi `createCore`). */
let pushDisabledLogged = false;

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
          { dbPath: database.path, migrationsFolder, plugins: pluginMigrationSources, dataDir: env.dataDir, log },
        );
      } else {
        applyGuardedMigrations(
          { sqlite: database.sqlite, db: database.db },
          { dbPath: database.path, migrationsFolder, dataDir: env.dataDir, log },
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
  //    I segreti delle istanze (ticket 208) nascono qui: il servizio li cifra con
  //    `SECRETS_KEY` e li passa ai plugin nel loro contesto (`getSecret`).
  const secretsService = new SecretsService({
    db: database.db,
    ...(env.secretsKey !== undefined ? { secretsKey: env.secretsKey } : {}),
    now,
  });
  const appMap = new Map<string, BackendAppDefinition>();
  try {
    // I plugin "registrati" (`defineBackendApp`) passano dal registro forte: id unici,
    // tabelle e prefissi di rotta non sovrapposti, `crossReadDeps` esistenti.
    const registry = createBackendRegistry(declarations.filter(isRegisteredBackendApp));

    // Istanze di default **dichiarate dai plugin** (ticket 180): il plugin scrive
    // `defaultInstanceName` in `defineBackendApp` e il Core la registra sul proprio db.
    // Da qui in poi `ensureDefaultInstance`/`createInstanceResolver` la conoscono: al primo
    // uso l'istanza nasce da sola, col nome dichiarato e con gli agenti del plugin.
    registerPluginDefaultInstances(database.db, declarations);

    // Ogni app nasce **dopo** il DB e riceve lo scoped db del suo plugin: insert/update/delete
    // fuori dalle tabelle dichiarate sono un errore, non una query fortunata (ticket 134).
    for (const source of pluginSources) {
      const app = createScopedApp(database.db, registry, source, { secrets: secretsService });
      if (appMap.has(app.id)) {
        throw new Error(`Plugin duplicato: "${app.id}"`);
      }
      // Attese (ticket 154): i tre tool vivono nel Core e si montano su ogni agente, come
      // `read` e `deliver_file`. Il plugin resta il solo posto dove un agente dichiara i
      // **suoi** tool.
      appMap.set(app.id, withWaitTools(app, { db: database.db, now }));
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
    db: database.db,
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

  // 3b. Slave in background (ticket 216): servizio del Core, generico. I tool del master si
  //     montano solo sugli agenti che li dichiarano (`policy.slaveTools`), come le attese.
  const slaveService = new SlaveService({
    db: database.db,
    sessionHost,
    getApp: (appId) => appMap.get(appId),
    dataDir: env.dataDir,
    now,
  });
  for (const [appId, appDef] of appMap) {
    appMap.set(appId, withSlaveTools(appDef, { service: slaveService }));
  }

  // 3c. Skill condivise (ticket 204): la convenzione sugli artefatti sta in
  //     `<DATA>/workspaces/_shared/skills/artefatti`, letta da ogni workspace d'istanza
  //     (`skillsDirsFor`). Si semina una volta per server, idempotente: un riavvio
  //     aggiorna la skill e non tocca i file dell'utente.
  {
    const seeded = seedArtefattiSkill(env.dataDir);
    if (seeded.error) {
      console.warn(`[skills] artefatti non seminata: ${seeded.error}`);
    }
    // La skill dei moduli (ticket 228) vive nella stessa cartella condivisa: come
    // `artefatti`, la vedono tutti gli agenti con un workspace.
    const moduli = seedModuliSkill(env.dataDir);
    if (moduli.error) {
      console.warn(`[skills] moduli non seminata: ${moduli.error}`);
    }
  }

  // 4. Router Hono: pubbliche, protette, 404 JSON, statiche.
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  app.use("*", requestLogger);
  // Header di base su tutto (handoff accesso, §3.6): la CSP completa della PWA resta
  // al bordo finché non la si prova in report-only, qui c'è ciò che non rompe nulla.
  app.use("*", securityHeaders);

  // Throttle su login/registrazione (handoff accesso, §3.3) e password policy (§3.4):
  // **prima** del handler di Better Auth, perché è l'unico punto in cui si vede
  // l'IP del bordo (`CF-Connecting-IP`) e il corpo della richiesta.
  const authThrottle = createAuthThrottle({
    enabled: config.enableRateLimit !== false,
  });
  const passwordPolicy = createPasswordPolicy({
    enabled: config.enableRateLimit !== false,
  });
  app.use("/api/auth/*", authThrottle);
  app.use("/api/auth/*", passwordPolicy);

  app.get("/api/health", (c) => c.json({ ok: true }));
  // Configurazione **pubblica** (prima dell auth): la pagina di registrazione deve sapere
  // se chiedere il codice invito. Senza, mostrava sempre un campo inutile.
  app.get("/api/config", (c) => c.json({ signupMode: env.signupMode }));
  app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

  // Presenza (ticket 190): l'ultimo battito per utente, in memoria, con TTL corto.
  // `setPresenceCheck` una volta sola qui: da qui in poi `notify()` zittisce ciò che il
  // destinatario sta già guardando, senza che nessuna sorgente debba saperlo.
  const presence = new PresenceStore({ now });
  setPresenceCheck(presence.isPresent);

  // Web Push (ticket 193): le chiavi VAPID vengono dal `.env`. Senza chiavi il push è
  // **spento** e lo dice (una riga di log, non un errore): l'inbox funziona lo stesso.
  // L'hub vive nel modulo perché `notify()` è una funzione libera: si installa qui e si
  // toglie allo shutdown.
  const push = createPushService({ vapid: env.push, now });
  if (push.enabled) setPushHub(push.hub);
  else if (!pushDisabledLogged) {
    // Una volta sola per processo: nei test `createCore` gira decine di volte.
    pushDisabledLogged = true;
    console.warn(
      "[push] Web Push spento: VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY assenti in .env " +
        "(le notifiche restano nell'inbox).",
    );
  }

  const api = new Hono<AppEnv>();
  // La porta locale (ticket 151) si difende **prima** del token: `AUTOMATION=off` risponde
  // `404`, `Origin`/`Host` non ammessi `403` senza leggere `Authorization`. La guardia sta
  // **solo** sulle rotte dell'automazione (`/v1/agents/*`, `/v1/deliveries/*`,
  // `/v1/pending*`) e su `/v1/routines/*` (stessa promessa, vedi `routines/routes.ts`):
  // le rotte `/v1/instances*` e `/v1/users` (ticket 172) sono rotte browser normali e con
  // `AUTOMATION=off` (default) non devono rispondere 404, né farsi bloccare dall'`Origin`.
  const automationGuard = createAutomationGuard({
    enabled: env.automation.enabled,
    port: env.port,
    trustedOrigins: env.trustedOrigins,
  });
  for (const pattern of [
    "/v1/agents/*",
    "/v1/deliveries/*",
    "/v1/pending",
    "/v1/pending/*",
    "/v1/routines/*",
  ]) {
    api.use(pattern, automationGuard);
  }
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
  api.route(
    "/",
    createHitlRoutes({
      database: database.db,
      getApp,
      wake: { sessionHost, getApp, dataDir: env.dataDir, now },
    }),
  );
  // Inbox del launcher (ticket 168): azioni in attesa di tutte le app + ultimi run di
  // routine, in un giro solo. Conferma e scarto restano le rotte HITL qui sopra.
  api.route("/", createInboxRoutes({ db: database.db, getApp, now }));
  // Notifiche (ticket 189): le proprie di oggi, letto/non letto, preferenze per tipo.
  api.route("/", createNotificationRoutes({ db: database.db, now }));
  // Web Push (ticket 193): chiave pubblica VAPID, abbonamenti per dispositivo.
  api.route("/", createPushRoutes({ db: database.db, now, vapid: env.push }));
  // Presenza (ticket 190): il battito del client aggiorna l'ultimo battito dell'utente.
  api.route("/", createPresenceRoutes({ presence }));
  // Istanze e membri (ticket 172): le rotte browser delle istanze, sotto `/api/v1`.
  api.route("/", createInstanceRoutes({ db: database.db, dataDir: env.dataDir, getApp }));
  // App fissate in Home (D11 / T09): pin per utente, `GET/PUT/DELETE /api/me/pins`.
  api.route("/", createPinRoutes({ db: database.db, getApp, now }));
  // Segreti delle istanze (ticket 208): elenco dichiarati, scrittura, azzeramento — solo
  // il titolare. Il valore non torna mai al client: solo `set` e la data.
  api.route("/", createSecretRoutes({ db: database.db, secrets: secretsService, getApp }));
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
  api.route("/", createArtifactRoutes({ db: database.db, dataDir: env.dataDir }));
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
  api.route("/", createWorkspaceRoutes({ db: database.db, dataDir: env.dataDir, getApp }));
  api.route("/", createSkillRoutes({ db: database.db, dataDir: env.dataDir, getApp }));
  // Anteprime OpenGraph dei link nudi (ticket 181): fetcher lato server, cache e anti-SSRF.
  api.route("/", createLinkPreviewRoutes());
  // Foto dei posti: prima gli URL persistiti nello store dei POI (ticket 251), poi lo
  // scraping Google Maps con fallback silenzioso (lista vuota), proxy bytes e nessuna
  // chiave (ticket 249: il ripiego su Places è stato rimosso).
  const placePhotos = createPlacePhotosService({ findPlace: findStoredPlaceByPlaceId });
  api.route("/", createPlacePhotoRoutes({ service: placePhotos }));
  api.route("/", createCapabilitiesRoutes({ db: database.db, getApp, sessionHost }));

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

  // Il battito dei plugin (ticket 229): un timer unico che chiama il `tick` dichiarato
  // dalle app. Gli errori li assorbe il ticker, il server non cade per un battito.
  const pluginTicks = startPluginTicks({
    apps: () => appMap.values(),
    now,
    raiseAgentEvent: (appId, input) =>
      raiseAgentEvent(
        {
          db: database.db,
          sessionHost,
          getApp,
          dataDir: env.dataDir,
          now,
        },
        { appId, ...input },
      ),
  });
  void pluginTicks.tick().catch(() => {});

  mountStatic(app, resolvePublicDir(config));

  // 5. Installazione degli accessi legacy (opt-out per i test multi-core).
  const installAsDefault = config.installAsDefault !== false;
  if (installAsDefault) {
    setDefaultDb(database);
    setDefaultProviderHost(sessionHost);
    setEnv(env);
  }

  let closed = false;
  /**
   * Spegnimento (ticket `156`). L'ordine è il contratto, non un dettaglio:
   *
   * 1. chi chiama ("main()") ha già smesso di accettare richieste (`server.stop()`);
   * 2. i turni attivi si chiudono `PROCESS_RESTART` **prima** del DB, così la chat non resta
   *    occupata e il riavvio successivo non deve recuperare niente;
   * 3. le sessioni si chiudono: `SIGTERM` ai gruppi di processi dei turni, abort dei comandi
   *    ancora in volo verso l'officina (che chiude il gruppo del comando nel container);
   * 4. il DB si chiude — subito, entro 5 s (`SHUTDOWN_DEADLINE_MS`, fatto rispettare da
   *    `main()`), senza aspettare la grazia;
   * 5. si aspetta la grazia dei gruppi (`SHUTDOWN_PROCESS_BUDGET_MS`): senza questa attesa
   *    il `SIGKILL` non arriverebbe mai e i figli resterebbero orfani.
   */
  const shutdown = async (): Promise<ShutdownReport> => {
    if (closed) {
      return { interruptedTurns: 0, processes: { ...EMPTY_TURN_PROCESSES_REPORT }, ms: 0 };
    }
    closed = true;
    const startedAt = Date.now();
    routineScheduler.stop();
    pluginTicks.stop();

    let interruptedTurns = 0;
    try {
      interruptedTurns = closeRunningTurnsForShutdown(database.db).length;
    } catch (err) {
      // Un turno che non si chiude non impedisce di spegnersi: al prossimo avvio il recovery
      // lo trova `running` e fa lo stesso lavoro.
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "warn",
          event: "shutdown_turns_error",
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    slaveService.disposeAll();
    sessionHost.disposeAll();
    // Il DB si chiude **subito** dopo: da qui in poi nessuno scrive più, e l'unica cosa
    // che aspetta è la grazia dei gruppi di processi (che non tocca il disco). Così
    // «il DB è chiuso» è vero nel momento in cui lo spegnimento comincia, non 2 secondi dopo.
    database.close();
    const processes = await sessionHost.closeTurnProcesses(SHUTDOWN_PROCESS_BUDGET_MS);

    // La presenza è stato di modulo (la legge `notify()`): si spegne con il core che l'ha
    // accesa, se nessun altro core l'ha già sostituita.
    if (getPresenceCheck() === presence.isPresent) setPresenceCheck(null);
    // Stesso discorso per il Web Push: si spegne con il core che l'ha acceso.
    if (getPushHub() === push.hub) setPushHub(null);

    if (installAsDefault) {
      // Non lasciare puntatori a risorse chiuse.
      setDefaultDb(null);
      setDefaultProviderHost(null);
      setEnv(null);
    }
    return { interruptedTurns, processes, ms: Date.now() - startedAt };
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
    presence,
    getApp,
    shutdown,
  };
}
