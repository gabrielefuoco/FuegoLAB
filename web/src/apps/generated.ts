// FILE GENERATO da scripts/gen-plugin-registry.ts — NON MODIFICARE A MANO.
// Rigenera con `bun run plugins:gen`.
// Il test scripts/__tests__/genPluginRegistry.test.ts fallisce se questo file è
// disallineato rispetto a plugins/*.

import BooksManifest from "@fuegolab/plugin-books/web";
import BriefingManifest from "@fuegolab/plugin-briefing/web";
import FilesManifest from "@fuegolab/plugin-files/web";
import FilmManifest from "@fuegolab/plugin-film/web";
import FitnessManifest from "@fuegolab/plugin-fitness/web";
import MediaManifest from "@fuegolab/plugin-media/web";
import StudioManifest from "@fuegolab/plugin-studio/web";
import TripsManifest from "@fuegolab/plugin-trips/web";

import type { FrontendAppManifest } from "@/core/registry/types";

/** Manifest web, nell'ordine delle cartelle in `plugins/`. */
export const discoveredFrontendApps: readonly FrontendAppManifest[] = [
  BooksManifest,
  BriefingManifest,
  FilesManifest,
  FilmManifest,
  FitnessManifest,
  MediaManifest,
  StudioManifest,
  TripsManifest,
];
