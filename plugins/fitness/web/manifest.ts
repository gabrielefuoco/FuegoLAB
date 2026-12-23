import { lazy } from "react";
import { Dumbbell, Leaf } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { fitnessCapabilities } from "../capabilities";
import { fitnessHitlRenderers } from "./hitl/fitnessHitlRenderers";

/** I due pannelli degli agenti Fitness (mappa 12, ticket 230), caricati alla prima apertura. */
const PalestraPanel = lazy(() =>
  import("./PalestraPanel").then((module) => ({
    default: module.PalestraPanel,
  })),
);
const NutrizionePanel = lazy(() =>
  import("./NutrizionePanel").then((module) => ({
    default: module.NutrizionePanel,
  })),
);

export const fitnessManifest: FrontendAppManifest = definePlugin({
  id: "fitness",
  name: t("fitness.appName"),
  tagline: t("fitness.appTagline"),
  basePath: "/fitness",
  icon: Dumbbell,
  category: "vita",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  defaultInstanceName: "Palestra",
  agents: [
    {
      id: "gym-coach",
      workspace: true,
      icon: Dumbbell,
      name: t("fitness.coachName"),
      badgeLabel: t("fitness.coachBadge"),
      description: t("fitness.coachDesc"),
      panel: { label: t("fitness.panelPalestra"), component: PalestraPanel },
      starters: [t("fitness.starterCoach1"), t("fitness.starterCoach2")],
    },
    {
      id: "dietitian",
      workspace: true,
      icon: Leaf,
      name: t("fitness.dietitianName"),
      badgeLabel: t("fitness.dietitianBadge"),
      description: t("fitness.dietitianDesc"),
      panel: {
        label: t("fitness.panelNutrizione"),
        component: NutrizionePanel,
      },
      starters: [t("fitness.starterDiet1"), t("fitness.starterDiet2")],
    },
  ],
  capabilities: fitnessCapabilities,
  // Dichiarati qui (ticket 168) perché servono anche al launcher, non solo alla chat.
  hitlRenderers: fitnessHitlRenderers,
  RootComponent: lazy(() => import("./FitnessApp")),
});
