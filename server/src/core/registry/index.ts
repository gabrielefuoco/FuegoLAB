import {
  createBackendRegistry,
  isRegisteredBackendApp,
  type BackendPluginSource,
  type RegisteredBackendApp,
} from "./defineBackendApp";
import { setDefaultHitlAppLookup } from "../hitl/nature";
import { backendPluginSources as generatedSources } from "./generated";
import type { BackendAppDefinition } from "./types";

/**
 * Registry lato server dei plugin installati.
 *
 * L'elenco **non** si scrive qui: viene da `generated.ts`, prodotto da
 * `scripts/gen-plugin-registry.ts` leggendo `plugins/*` (ticket 133). Aggiungere un'app
 * significa creare `plugins/<id>/`, `bun run plugins:gen`, niente modifiche al core.
 *
 * Ogni voce è una coppia **dichiarazione + factory** (ticket 134): la dichiarazione serve a
 * validare il confine e a pianificare le migration, la factory costruisce l'istanza viva con
 * lo scoped db del plugin (`createCore` in `core.ts`).
 */
export const backendPluginSources: readonly BackendPluginSource[] = generatedSources;

/** Dichiarazioni: id, capabilities, tabelle e migration di ogni plugin installato. */
export const backendPlugins: readonly RegisteredBackendApp[] = backendPluginSources.map(
  (source) => source.declaration,
);

/** Alias storico: il core monta e interroga i plugin come `BackendAppDefinition`. */
export const backendApps: BackendAppDefinition[] = [...backendPlugins];

/** Registro validato: id unici, tabelle e prefissi di rotta non sovrapposti. */
export const backendRegistry = createBackendRegistry(
  backendPlugins.filter(isRegisteredBackendApp),
);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return backendRegistry.get(appId);
}

// Il registry è la sorgente della **natura** delle card HITL (`post`/`confirm`): la si
// registra qui una volta sola, così chi risolve la natura senza un `getApp` esplicito
// (es. `proposePendingAction` chiamato da un plugin) non deve importare questo modulo —
// sarebbe un ciclo `propose → registry → plugin → propose`.
setDefaultHitlAppLookup(getBackendApp);

export { createScopedApp, crossReadTables } from "./scope";
export {
  createScopedPluginDb,
  TableBoundaryError,
  TABLE_BOUNDARY_VIOLATION,
  type PluginTableScope,
} from "./scopedDb";
export type { BackendPluginFactory, BackendPluginSource } from "./defineBackendApp";
