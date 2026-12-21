import { lazy } from "react";
import { BookOpen } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { journalCapabilities } from "../capabilities";

/**
 * Manifest web del plugin di prova del gate `instance` (ticket 180): dichiara la **sua**
 * istanza di default (`defaultInstanceName`), come farà ogni app nuova.
 */
export const journalManifest: FrontendAppManifest = definePlugin({
  id: "journal",
  name: "Diario",
  tagline: "Le voci del diario, condivise",
  basePath: "/journal",
  icon: BookOpen,
  category: "vita",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  defaultInstanceName: "Il mio diario",
  capabilities: journalCapabilities,
  agents: [
    {
      id: "writer",
      name: "Scrittore",
      description: "Tiene in ordine il diario dell'istanza",
    },
  ],
  RootComponent: lazy(() => import("./JournalApp")),
});

export default journalManifest;
