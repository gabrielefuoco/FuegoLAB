import { booksBackendApp } from "../../apps/books";
import { fitnessBackendApp } from "../../apps/fitness";
import type { BackendAppDefinition } from "./types";

export const backendApps: BackendAppDefinition[] = [
  booksBackendApp,
  fitnessBackendApp,
];

const appMap = new Map<string, BackendAppDefinition>(
  backendApps.map((app) => [app.id, app]),
);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return appMap.get(appId);
}
