import type { BackendAppDefinition } from "./types";

// Registry vuoto in M0: le app backend (es. booksBackendApp dal ticket 021) verranno aggiunte qui.
export const backendApps: BackendAppDefinition[] = [];

const appMap = new Map<string, BackendAppDefinition>(
  backendApps.map((app) => [app.id, app]),
);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return appMap.get(appId);
}
