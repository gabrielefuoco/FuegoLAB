import booksManifest from "@personal-os/plugin-books/web";
import fitnessManifest from "@personal-os/plugin-fitness/web";
import type { FrontendAppManifest } from "@/core/registry/types";

/**
 * Plugin installati. Aggiungerne uno = `npm/bun install` + una riga qui.
 * Il launcher, le route e il tema si costruiscono da questo elenco.
 */
export const frontendApps: FrontendAppManifest[] = [booksManifest, fitnessManifest];
