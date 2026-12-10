import booksBackendApp from "@personal-os/plugin-books/server";
import fitnessBackendApp from "@personal-os/plugin-fitness/server";
import filesBackendApp from "@personal-os/plugin-files/server";
import type { BackendAppDefinition } from "./types";

/** Plugin lato server, allineati a `web/src/apps/registry.ts`. */
export const backendApps: BackendAppDefinition[] = [
  booksBackendApp,
  fitnessBackendApp,
  filesBackendApp,
];

const appMap = new Map<string, BackendAppDefinition>(
  backendApps.map((app) => [app.id, app]),
);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return appMap.get(appId);
}
