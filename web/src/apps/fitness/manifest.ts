import { lazy } from "react";
import { Dumbbell } from "lucide-react";
import type { FrontendAppManifest } from "@/core/registry/types";

export const fitnessManifest: FrontendAppManifest = {
  id: "fitness",
  name: "Fitness",
  tagline: "Allenamenti, carichi e nutrizione",
  basePath: "/fitness",
  icon: Dumbbell,
  defaultAccent: "green",
  agents: [
    {
      id: "gym-coach",
      name: "Coach",
      badgeLabel: "Coach",
      description: "Schede, progressione carichi, fatica e stalli",
    },
    {
      id: "dietitian",
      name: "Nutrizionista",
      badgeLabel: "Dieta",
      description: "Piano alimentare, ricette, pasti e check-in",
    },
  ],
  RootComponent: lazy(() => import("./FitnessApp")),
};
