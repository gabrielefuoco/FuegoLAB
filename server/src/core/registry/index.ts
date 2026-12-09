import { booksBackendApp } from "../../apps/books";
import type { BackendAppDefinition } from "./types";

export const backendApps: BackendAppDefinition[] = [booksBackendApp];

const appMap = new Map<string, BackendAppDefinition>(
  backendApps.map((app) => [app.id, app]),
);

export function getBackendApp(appId: string): BackendAppDefinition | undefined {
  return appMap.get(appId);
}
