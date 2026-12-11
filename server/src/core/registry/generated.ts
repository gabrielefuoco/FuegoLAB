// FILE GENERATO da scripts/gen-plugin-registry.ts — NON MODIFICARE A MANO.
// Rigenera con `bun run plugins:gen`.
// Il test scripts/__tests__/genPluginRegistry.test.ts fallisce se questo file è
// disallineato rispetto a plugins/*.

import BooksBackendApp from "@fuegolab/plugin-books/server";
import FilesBackendApp from "@fuegolab/plugin-files/server";
import FitnessBackendApp from "@fuegolab/plugin-fitness/server";

import type { RegisteredBackendApp } from "./defineBackendApp";

/** Plugin lato server, nell'ordine delle cartelle in `plugins/`. */
export const backendPlugins: readonly RegisteredBackendApp[] = [
  BooksBackendApp,
  FilesBackendApp,
  FitnessBackendApp,
];
