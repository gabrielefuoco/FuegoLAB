import type { CoreDb } from "../db/client";
import { roleOf } from "../instances/membership";
import { createInstanceResolver } from "../instances/request";
import type { SecretsService } from "../secrets/service";
import {
  isRegisteredBackendApp,
  type BackendPluginSource,
  type BackendRegistry,
  type RegisteredBackendApp,
} from "./defineBackendApp";
import { CORE_PLUGIN_TABLES, createScopedPluginDb } from "./scopedDb";
import type { BackendAppDefinition } from "./types";

/**
 * Costruzione delle app con il **confine delle tabelle** (ticket 134).
 *
 * Vive fuori da `registry/index.ts` di proposito: questo modulo non importa il registry
 * generato, quindi `createCore` non si porta dietro i plugin quando li riceve da fuori
 * (test, script).
 */

/**
 * Tabelle di altri plugin che questo plugin può **leggere** (`crossReadDeps`), risolte in
 * nomi SQL tramite la proprietà dichiarata nel registro. Sono bridge di sola lettura: non
 * entrano mai nell'insieme scrivibile.
 */
export function crossReadTables(
  registry: BackendRegistry,
  app: RegisteredBackendApp,
): string[] {
  const deps = app.capabilities.crossReadDeps ?? [];
  if (deps.length === 0) return [];

  const tables: string[] = [];
  for (const dep of deps) {
    for (const [table, owner] of registry.tableOwners) {
      if (owner === dep && !app.tableNames.includes(table)) tables.push(table);
    }
  }
  return tables;
}

/**
 * Istanzia il plugin passandogli il suo scoped db, non quello globale.
 *
 * Un plugin senza confine dichiarato (`defineBackendApp` mai passato) non ha tabelle da
 * proteggere: riceve il `db` del core così com'è, come prima del ticket 134.
 */
export function createScopedApp(
  db: CoreDb,
  registry: BackendRegistry,
  source: BackendPluginSource,
  /** Servizi del Core che il plugin riceve nel suo contesto (oggi: i segreti, ticket 208). */
  options: { secrets?: SecretsService } = {},
): BackendAppDefinition {
  const declaration = source.declaration;
  if (!isRegisteredBackendApp(declaration)) {
    return source.create({ db });
  }

  const app = source.create({
    db: createScopedPluginDb(db, declaration.id, {
      // Le tabelle del plugin + quelle del core che fanno parte del contratto
      // (`pending_actions` per le proposte HITL).
      tables: [...declaration.tableNames, ...CORE_PLUGIN_TABLES],
      readTables: crossReadTables(registry, declaration),
    }),
    // L'istanza e il ruolo si risolvono con il db vero: lo scoped db del plugin non vede
    // `instances` né `instance_members`.
    resolveInstance: createInstanceResolver(db),
    roleOf: (instanceId, userId) => roleOf(db, instanceId, userId),
    // I segreti dell'istanza (ticket 208): lettore e scrittore conoscono solo le chiavi
    // dichiarate da questo plugin. Vivono nel contesto server, non nello scoped db: il
    // plugin non tocca la tabella `instance_secrets` (del Core) e il valore non passa mai
    // dal client.
    ...(options.secrets
      ? {
          getSecret: options.secrets.readerForPlugin(
            declaration.id,
            declaration.secrets,
          ),
          ...options.secrets.writerForPlugin(
            declaration.id,
            declaration.secrets,
          ),
        }
      : {}),
  });

  if (app.id !== declaration.id) {
    throw new Error(
      `Plugin "${declaration.id}": la factory ha costruito l'app "${app.id}" (id diverso dalla dichiarazione)`,
    );
  }
  return app;
}
