import { createBackendRegistry, type RegisteredBackendApp } from "./defineBackendApp";
import { backendPlugins as generatedBackendPlugins } from "./generated";
import type { BackendAppDefinition } from "./types";

/**
 * Registry lato server dei plugin installati.
 *
 * L'elenco **non** si scrive qui: viene da `generated.ts`, prodotto da
 * `scripts/gen-plugin-registry.ts` leggendo `plugins/*` (ticket 133). Aggiungere un'app
 * significa creare `plugins/<id>/`, `bun run plugins:gen`, niente modifiche al core.
 */
export const backendPlugins: readonly RegisteredBackendApp[] = generatedBackendPlugins;

/** Alias storico: il core monta e interroga i plugin come `BackendAppDefinition`. */
export const backendApps: BackendAppDefinition[] = [...backendPlugins];

/** Registro validato: id unici, tabelle e prefissi di rotta non sovrapposti. */
export const backendRegistry = createBackendRegistry(backendPlugins);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return backendRegistry.get(appId);
}
