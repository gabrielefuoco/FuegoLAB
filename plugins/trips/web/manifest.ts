import { lazy } from "react";
import { MapPin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { tripsCapabilities } from "../capabilities";

/**
 * Manifest web del plugin Viaggi (ticket 177).
 *
 * Niente `defaultInstanceName`: un viaggio non esiste finché l'utente non lo crea col «+»
 * nel rail (l'istanza *è* il viaggio, il suo nome è il titolo). Accento `purple`: è
 * l'unico colore libero fra quelli dichiarati (Libri giallo, Fitness verde, File blu).
 *
 * La vista Viaggio (timeline, mappa, documenti) è il ticket 179: qui c'è la cornice.
 */
export const tripsManifest: FrontendAppManifest = definePlugin({
  id: "trips",
  name: t("trips.appName"),
  tagline: t("trips.appTagline"),
  basePath: "/trips",
  icon: MapPin,
  accent: "purple",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  agents: [
    {
      id: "planner",
      icon: MapPin,
      workspace: true,
      name: t("trips.plannerName"),
      badgeLabel: t("trips.plannerBadge"),
      description: t("trips.plannerDesc"),
      starters: [t("trips.starter1"), t("trips.starter2"), t("trips.starter3")],
    },
  ],
  capabilities: tripsCapabilities,
  RootComponent: lazy(() => import("./TripsApp")),
});
