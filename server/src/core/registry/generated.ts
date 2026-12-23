// FILE GENERATO da scripts/gen-plugin-registry.ts — NON MODIFICARE A MANO.
// Rigenera con `bun run plugins:gen`.
// Il test scripts/__tests__/genPluginRegistry.test.ts fallisce se questo file è
// disallineato rispetto a plugins/*.

import { booksBackendApp, createBooksBackendApp } from "@fuegolab/plugin-books/server";
import { briefingBackendApp, createBriefingBackendApp } from "@fuegolab/plugin-briefing/server";
import { filesBackendApp, createFilesBackendApp } from "@fuegolab/plugin-files/server";
import { filmBackendApp, createFilmBackendApp } from "@fuegolab/plugin-film/server";
import { fitnessBackendApp, createFitnessBackendApp } from "@fuegolab/plugin-fitness/server";
import { mediaBackendApp, createMediaBackendApp } from "@fuegolab/plugin-media/server";
import { studioBackendApp, createStudioBackendApp } from "@fuegolab/plugin-studio/server";
import { tripsBackendApp, createTripsBackendApp } from "@fuegolab/plugin-trips/server";

import type { BackendPluginSource } from "./defineBackendApp";

/** Plugin lato server, nell'ordine delle cartelle in `plugins/`: dichiarazione + factory. */
export const backendPluginSources: readonly BackendPluginSource[] = [
  { declaration: booksBackendApp, create: createBooksBackendApp },
  { declaration: briefingBackendApp, create: createBriefingBackendApp },
  { declaration: filesBackendApp, create: createFilesBackendApp },
  { declaration: filmBackendApp, create: createFilmBackendApp },
  { declaration: fitnessBackendApp, create: createFitnessBackendApp },
  { declaration: mediaBackendApp, create: createMediaBackendApp },
  { declaration: studioBackendApp, create: createStudioBackendApp },
  { declaration: tripsBackendApp, create: createTripsBackendApp },
];
