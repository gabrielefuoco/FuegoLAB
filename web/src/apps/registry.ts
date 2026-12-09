import { booksManifest } from "@/apps/books/manifest";
import { fitnessManifest } from "@/apps/fitness/manifest";
import type { FrontendAppManifest } from "@/core/registry/types";

export const frontendApps: FrontendAppManifest[] = [
  booksManifest,
  fitnessManifest,
];
