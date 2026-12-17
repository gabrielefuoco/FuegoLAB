import { getTableName, type Table } from "drizzle-orm";
import { Hono } from "hono";
import {
  matchesPrefix,
  resolveUi,
  toPrefixList,
  withDefaultUi,
  type PluginCapabilities,
} from "@fuegolab/shared/plugin";
import { validateCapabilities, isValidModelId } from "@fuegolab/shared/plugin-validation";
import { PIN_PAGE_ACTION_TYPE } from "@fuegolab/shared/artifacts";
import { pinPageHitlHandler } from "../artifacts/pinPage";
import type { AppEnv } from "../auth/types";
import type { InstanceResolver } from "../instances/request";
import type { CoreDb } from "../db/client";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
  HitlHandler,
} from "./types";

/**
 * Tabelle Drizzle di proprietà del plugin. Il core non le tocca: le usa solo per
 * verificare il prefisso dichiarato e per la baseline delle migration.
 */
export type PluginSchemaMap = Record<string, Table>;

const SLUG = /^[a-z][a-z0-9-]{1,23}$/;
/** Chiave di un handler HITL: `<dominio>.<azione>` (`book.upsert`, `diet.daily_log`). */
const HITL_KEY = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_-]*$/;

/**
 * Dichiarazione di un plugin lato server.
 *
 * È **statica**: niente discovery a runtime. Il plugin esporta il risultato di
 * `defineBackendApp(...)` e `scripts/gen-plugin-registry.ts` cuce i default export in
 * `server/src/core/registry/generated.ts`. Aggiungere un'app = creare `plugins/<id>/`,
 * rigenerare, `bun install`.
 *
 * `defineBackendApp` valida ciò che è verificabile **subito** (id, prefissi, tabelle,
 * agenti, handler); le rotte vengono verificate quando il core monta il plugin, perché
 * è lì che esistono davvero.
 */
/**
 * Una vista **generale**: uno spec che il plugin spedisce nel suo pacchetto, uguale per
 * tutti e versionato in git. È il terzo livello degli artefatti (DESIGN.md): non è una
 * riga per utente, quindi non si crea dalla chat — si scrive qui e si rivede come codice.
 */
export interface PluginGlobalView {
  id: string;
  title: string;
  library: "chat" | "canvas" | "dashboard";
  /** Programma OpenUI Lang, lo stesso formato che scrive il modello. */
  spec: string;
}

export interface BackendAppConfig {
  /** Id del plugin: slug, deve coincidere con `/<id>` nel prefisso di rotta principale. */
  id: string;
  /** Tabelle e rotte di proprietà esclusiva del plugin. */
  capabilities: PluginCapabilities;
  /** Agenti esposti dal plugin (almeno uno). */
  agents: Record<string, BackendAgentDefinition>;
  /** Handler HITL del plugin, per chiave `<dominio>.<azione>`. */
  hitlHandlers?: Record<string, HitlHandler>;
  /** Rotte aggiuntive, montate sotto `/api`. Devono stare nei `routePrefix` dichiarati. */
  mountRoutes?: (router: Hono<AppEnv>) => void;
  /** Schema Drizzle del plugin: serve per il prefisso e per le migration. */
  schema?: PluginSchemaMap;
  /** Cartella delle migration SQL del solo plugin (`plugins/<id>/server/drizzle`). */
  migrationsDir?: string;
  /** Viste generali spedite col plugin: appaiono a tutti, in sola lettura. */
  views?: PluginGlobalView[];
}

/** Plugin lato server già validato, con il suo confine dichiarato. */
export interface RegisteredBackendApp extends BackendAppDefinition {
  readonly capabilities: PluginCapabilities;
  /** Nomi SQL delle tabelle del plugin (`[]` se il plugin non ha schema). */
  readonly tableNames: readonly string[];
  /** Cartella delle migration del plugin, se dichiarata. */
  readonly migrationsDir?: string;
  /** Viste generali spedite col plugin (terzo livello degli artefatti). */
  readonly views?: readonly PluginGlobalView[];
}

/**
 * Costruisce l'app del plugin a partire dal `db` che le passa il core.
 *
 * È la firma delle `createXBackendApp(options)` dei plugin: il core le chiama con lo
 * **scoped db** del plugin (ticket 134), così i service, i tool e gli hitlHandlers del
 * plugin non usano mai il `db` globale. Senza core (test, CLI) la factory crea un'app i cui
 * service usano il `db` di default lazily, come prima.
 */
export type BackendPluginFactory = (options: {
  db: CoreDb;
  /**
   * Risolve l'istanza di una rotta (`?instance=` o istanza di default dell'utente).
   * La fornisce il core con il db **vero**, perché lo scoped db del plugin non legge
   * `instances` (ticket 171). Assente nei test che costruiscono l'app a mano.
   */
  resolveInstance?: InstanceResolver;
}) => RegisteredBackendApp;

/**
 * Sorgente di un plugin per il core: **dichiarazione** + **factory**.
 *
 * La dichiarazione (l'istanza costruita senza `db`) serve a validare id, tabelle, prefissi e
 * a pianificare le migration: non tocca il database. La factory costruisce l'istanza viva con
 * lo scoped db, dopo che il core ha aperto la connessione.
 *
 * Le produce `scripts/gen-plugin-registry.ts` (ticket 134); a mano si scrive solo il plugin.
 */
export interface BackendPluginSource {
  readonly declaration: RegisteredBackendApp;
  readonly create: BackendPluginFactory;
}

/**
 * Valida agenti, handler e prefissi dichiarati, e restituisce il plugin registrabile.
 *
 * Non fa I/O e non apre il DB: gli errori sono **all'avvio**, prima che una richiesta
 * possa arrivare con un confine violato.
 */
export function defineBackendApp(config: BackendAppConfig): RegisteredBackendApp {
  const problems: string[] = [];

  if (!SLUG.test(config.id)) {
    problems.push(`id "${config.id}": deve essere uno slug (a-z, 0-9, -) lungo 2-24 caratteri`);
  }
  problems.push(...validateCapabilities(config.capabilities, `"${config.id}"`, config.id));

  const agentIds = Object.keys(config.agents);
  if (agentIds.length === 0) {
    problems.push(`agents "${config.id}": serve almeno un agente`);
  }
  const seenAgents = new Set<string>();
  for (const [key, agent] of Object.entries(config.agents)) {
    if (!SLUG.test(key)) {
      problems.push(`agents "${config.id}": chiave "${key}" non è uno slug`);
    }
    if (seenAgents.has(key)) {
      problems.push(`agents "${config.id}": agente duplicato "${key}"`);
    }
    seenAgents.add(key);
    if (agent.id !== key) {
      problems.push(
        `agents "${config.id}": la chiave "${key}" non coincide con agent.id "${agent.id}"`,
      );
    }
    if (!agent.name?.trim()) problems.push(`agents "${config.id}": nome mancante per "${key}"`);
    if (!agent.systemPrompt?.trim()) {
      problems.push(`agents "${config.id}": systemPrompt mancante per "${key}"`);
    }
    if (typeof agent.createTools !== "function") {
      problems.push(`agents "${config.id}": createTools mancante per "${key}"`);
    }
    if (agent.model !== undefined && !isValidModelId(agent.model)) {
      problems.push(
        `agents "${config.id}": model non valido per "${key}" (atteso "modello" o "provider/modello", senza spazi)`,
      );
    }
  }

  const tablePrefixes = toPrefixList(config.capabilities.tablePrefix);
  const routePrefixes = toPrefixList(config.capabilities.routePrefix);
  const tableNames: string[] = [];
  for (const [key, table] of Object.entries(config.schema ?? {})) {
    const sqlName = getTableName(table);
    if (!matchesPrefix(sqlName, tablePrefixes)) {
      problems.push(
        `schema "${config.id}": la tabella "${key}" (SQL "${sqlName}") non rispetta i prefissi dichiarati (${tablePrefixes.join(", ")})`,
      );
    }
    if (tableNames.includes(sqlName)) {
      problems.push(`schema "${config.id}": tabella SQL duplicata "${sqlName}"`);
    }
    tableNames.push(sqlName);
  }

  for (const key of Object.keys(config.hitlHandlers ?? {})) {
    if (!HITL_KEY.test(key)) {
      problems.push(
        `hitlHandlers "${config.id}": la chiave "${key}" deve avere la forma "<dominio>.<azione>"`,
      );
    }
  }

  if (problems.length > 0) {
    throw new Error(`Plugin server non conforme:\n- ${problems.join("\n- ")}`);
  }

  const hitlHandlers: Record<string, HitlHandler> = {
    ...(config.hitlHandlers ?? {}),
  };

  // Il terzo livello degli artefatti è **del core**: un'app che dichiara `ui` riceve la
  // proposta di pagina (`pin_page`) senza doverla dichiarare né implementare. Ci mette la
  // superficie generata, il prodotto ci mette il gesto che la rende una pagina fissa —
  // ed è per questo che aggiungerla a un plugin non richiede di toccare il plugin.
  const capabilities = withDefaultUi(config.capabilities);
  const ui = resolveUi(capabilities);
  if (ui) {
    hitlHandlers[PIN_PAGE_ACTION_TYPE] = pinPageHitlHandler;
  }

  const mountRoutes = (api: Hono<AppEnv>): void => {
    if (!config.mountRoutes) return;
    // Il plugin monta su un router "cieco": poi si verifica che tutto stia nel confine
    // dichiarato, e solo dopo lo si aggancia al router protetto del core.
    const sub = new Hono<AppEnv>();
    config.mountRoutes(sub);

    for (const route of sub.routes) {
      if (!matchesPrefix(route.path, routePrefixes)) {
        throw new Error(
          `Plugin "${config.id}": la rotta "${route.path}" (${route.method}) è fuori dai prefissi dichiarati (${routePrefixes.join(", ")})`,
        );
      }
    }

    api.route("/", sub);
  };

  return {
    id: config.id,
    agents: config.agents,
    hitlHandlers,
    mountRoutes,
    // Le capability escono **risolte**: chi legge `app.capabilities.ui` deve vedere il default
    // del prodotto, non un `undefined` che ognuno interpreta a modo suo.
    capabilities,
    tableNames,
    ...(config.migrationsDir ? { migrationsDir: config.migrationsDir } : {}),
    ...(config.views?.length ? { views: config.views } : {}),
  };
}

/** Un plugin è "registrato" (quindi migrabile) se dichiara il suo confine. */
export function isRegisteredBackendApp(
  app: BackendAppDefinition,
): app is RegisteredBackendApp {
  return typeof (app as Partial<RegisteredBackendApp>).capabilities === "object";
}

export interface BackendRegistry {
  apps: readonly RegisteredBackendApp[];
  get: (id: string) => RegisteredBackendApp | undefined;
  /** Tabella SQL -> id del plugin che la possiede. */
  tableOwners: ReadonlyMap<string, string>;
}

/**
 * Registro dei plugin: valida l'insieme (id unici, prefissi non sovrapposti, dipendenze
 * dichiarate esistenti) e restituisce la mappa appId -> plugin.
 *
 * Le collisioni sono errori, non warning: due plugin che scrivono la stessa tabella o
 * montano la stessa rotta non hanno modo di funzionare, e il momento giusto per saperlo
 * è l'avvio.
 */
export function createBackendRegistry(
  apps: readonly RegisteredBackendApp[],
): BackendRegistry {
  const problems: string[] = [];
  const byId = new Map<string, RegisteredBackendApp>();
  const tableOwners = new Map<string, string>();
  const routeOwners = new Map<string, string>();

  for (const app of apps) {
    if (byId.has(app.id)) problems.push(`id duplicato: "${app.id}"`);
    byId.set(app.id, app);

    for (const tableName of app.tableNames) {
      const owner = tableOwners.get(tableName);
      if (owner) {
        problems.push(`tabella "${tableName}" dichiarata da "${owner}" e da "${app.id}"`);
      }
      tableOwners.set(tableName, app.id);
    }

    for (const prefix of toPrefixList(app.capabilities.routePrefix)) {
      const owner = routeOwners.get(prefix);
      if (owner) {
        problems.push(`routePrefix "${prefix}" dichiarato da "${owner}" e da "${app.id}"`);
      }
      routeOwners.set(prefix, app.id);
    }
  }

  for (const app of apps) {
    const deps = app.capabilities.crossReadDeps ?? [];
    for (const dep of deps) {
      if (!byId.has(dep)) {
        problems.push(`"${app.id}": crossReadDeps cita il plugin sconosciuto "${dep}"`);
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(`Registro plugin non conforme:\n- ${problems.join("\n- ")}`);
  }

  return { apps, get: (id) => byId.get(id), tableOwners };
}
