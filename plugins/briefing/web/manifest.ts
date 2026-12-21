import { lazy } from "react";
import { Newspaper } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { briefingCapabilities } from "../capabilities";

/**
 * Manifest web del plugin Briefing (ticket 184, pannello dal 187).
 *
 * Il pannello **Fonti** è quello condiviso del plugin: lo passa la `RootComponent`
 * (`BriefingApp`) alla cornice. I briefing non hanno una vista loro — sono artefatti e si
 * leggono nella superficie Artefatti del core. L'unico agente è il Curatore.
 */
export const briefingManifest: FrontendAppManifest = definePlugin({
  id: "briefing",
  name: t("briefing.appName"),
  tagline: t("briefing.appTagline"),
  basePath: "/briefing",
  icon: Newspaper,
  category: "quotidiano",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  defaultInstanceName: "Il mio briefing",
  agents: [
    {
      id: "curator",
      name: t("briefing.curatorName"),
      description: t("briefing.curatorDesc"),
      workspace: true,
      starters: [
        t("briefing.starter1"),
        t("briefing.starter2"),
        t("briefing.starter3"),
      ],
    },
  ],
  capabilities: briefingCapabilities,
  RootComponent: lazy(() => import("./BriefingApp")),
});
