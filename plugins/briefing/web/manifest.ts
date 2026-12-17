import { lazy } from "react";
import { Newspaper } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { briefingCapabilities } from "../capabilities";

/**
 * Manifest web del plugin Briefing (ticket 184).
 *
 * Il pannello Fonti e la resa dei briefing nella superficie Artefatti arrivano con il
 * ticket 187: qui c'è quanto basta perché l'app esista, dichiari la sua istanza di
 * default e il suo unico agente (il Curatore, ticket 185).
 */
export const briefingManifest: FrontendAppManifest = definePlugin({
  id: "briefing",
  name: "Briefing",
  tagline: "Il morning briefing, scritto ogni mattina dal Curatore",
  basePath: "/briefing",
  icon: Newspaper,
  accent: "purple",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  defaultInstanceName: "Il mio briefing",
  agents: [
    {
      id: "curator",
      name: "Curatore",
      description:
        "Legge gli item nuovi delle fonti e scrive il briefing del giorno come artefatto",
      workspace: true,
      starters: [
        "Fammi il briefing di oggi",
        "Aggiungi questa fonte: <URL>",
        "Cosa è uscito di importante ieri?",
      ],
    },
  ],
  capabilities: briefingCapabilities,
  RootComponent: lazy(() => import("./BriefingApp")),
});
