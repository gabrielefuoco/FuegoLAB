import { lazy } from "react";
import { MapPin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { tripsCapabilities } from "../capabilities";
import { tripsHitlRenderers } from "./hitl/tripsHitlRenderers";

/**
 * Manifest web del plugin Viaggi (ticket 177).
 *
 * Niente `defaultInstanceName`: un viaggio non esiste finché l'utente non lo crea col «+»
 * nel rail (l'istanza *è* il viaggio, il suo nome è il titolo). Accento `purple`: è
 * l'unico colore libero fra quelli dichiarati (Libri giallo, Fitness verde, File blu).
 *
 * La vista Viaggio (ticket 179) è il **pannello** (`hasPanel: true`): la timeline di giorni
 * e tappe del viaggio dell'istanza attiva, con lo spazio della mappa (214), i documenti per
 * tappa e l'import CSV. Resta `layout: "focus"`: chat e pannello affiancati dal core.
 */
export const tripsManifest: FrontendAppManifest = definePlugin({
  id: "trips",
  name: t("trips.appName"),
  tagline: t("trips.appTagline"),
  basePath: "/trips",
  icon: MapPin,
  category: "vita",
  layout: "focus",
  hasPanel: true,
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
  hitlRenderers: tripsHitlRenderers,
  RootComponent: lazy(() => import("./TripsApp")),
});
