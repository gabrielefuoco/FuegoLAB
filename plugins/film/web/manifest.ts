import { lazy } from "react";
import { Clapperboard } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { filmCapabilities } from "../capabilities";
import { filmHitlRenderers } from "./hitl/filmHitlRenderers";
import { FILM_STRINGS } from "./strings";

/**
 * Manifest web del plugin YACA (`film`).
 *
 * Un solo agente (`yaca`), istanza di default «Cinema», pannello laterale per onboarding
 * Stremio, stato collegamento e profili-persona dell'account.
 */
export const filmManifest: FrontendAppManifest = definePlugin({
  id: "film",
  name: FILM_STRINGS.appName,
  tagline: FILM_STRINGS.appTagline,
  basePath: "/film",
  icon: Clapperboard,
  category: "vita",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  defaultInstanceName: FILM_STRINGS.defaultInstanceName,
  agents: [
    {
      id: "yaca",
      // Necessario per `capabilities.ui`: la skill OpenUI (`skills/widget`) viene
      // seminata nel workspace dal Core e letta dal modello col tool `read`.
      workspace: true,
      icon: Clapperboard,
      name: FILM_STRINGS.agentName,
      description: FILM_STRINGS.agentDescription,
      starters: [
        FILM_STRINGS.starter1,
        FILM_STRINGS.starter2,
        FILM_STRINGS.starter3,
      ],
    },
  ],
  capabilities: filmCapabilities,
  hitlRenderers: filmHitlRenderers,
  RootComponent: lazy(() => import("./FilmApp")),
});
