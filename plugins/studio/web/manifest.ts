import { lazy } from "react";
import { GraduationCap } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { studioCapabilities } from "../capabilities";

/**
 * Manifest web del plugin Studio (ticket 205).
 *
 * Un'app minimale: l'agente **Insegnante** e la sua skill. Nessun pannello
 * (`hasPanel: false`), nessuna vista di dominio: le lezioni sono artefatti e si leggono
 * nella superficie del Core; fonti e indice stanno nel workspace dell'istanza.
 * L'istanza di default è «Studio» (il «+» nel rail crea le altre materie).
 */
export const studioManifest: FrontendAppManifest = definePlugin({
  id: "studio",
  name: t("studio.appName"),
  tagline: t("studio.appTagline"),
  basePath: "/studio",
  icon: GraduationCap,
  category: "conoscenza",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  defaultInstanceName: "Studio",
  agents: [
    {
      id: "insegnante",
      icon: GraduationCap,
      workspace: true,
      name: t("studio.insegnanteName"),
      description: t("studio.insegnanteDesc"),
      starters: [
        t("studio.starter1"),
        t("studio.starter2"),
        t("studio.starter3"),
      ],
    },
  ],
  capabilities: studioCapabilities,
  RootComponent: lazy(() => import("./StudioApp")),
});
