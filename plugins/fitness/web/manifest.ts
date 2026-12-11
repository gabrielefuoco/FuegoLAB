import { lazy } from "react";
import { Dumbbell } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@personal-os/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";

export const fitnessManifest: FrontendAppManifest = definePlugin({
  id: "fitness",
  name: t("fitness.appName"),
  tagline: t("fitness.appTagline"),
  basePath: "/fitness",
  icon: Dumbbell,
  accent: "green",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  agents: [
    {
      id: "gym-coach",
      workspace: true,
      name: t("fitness.coachName"),
      badgeLabel: t("fitness.coachBadge"),
      description: t("fitness.coachDesc"),
    },
    {
      id: "dietitian",
      name: t("fitness.dietitianName"),
      badgeLabel: t("fitness.dietitianBadge"),
      description: t("fitness.dietitianDesc"),
    },
  ],
  RootComponent: lazy(() => import("./FitnessApp")),
});
