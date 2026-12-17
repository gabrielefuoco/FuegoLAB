import { lazy } from "react";
import { Music } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { mediaCapabilities } from "../capabilities";

export const mediaManifest: FrontendAppManifest = definePlugin({
  id: "media",
  name: "Media",
  tagline: "Musica, video, raccolte e canali in un unico posto",
  basePath: "/media",
  icon: Music,
  accent: "purple",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  defaultInstanceName: "I miei media",
  agents: [
    {
      id: "curator",
      icon: Music,
      name: "Curatore",
      description: "Tiene in ordine catalogo, raccolte e canali seguiti.",
      starters: [
        "Che cosa ho in raccolta?",
        "Mostrami i canali che seguo",
        "Cerca nel catalogo",
      ],
    },
  ],
  capabilities: mediaCapabilities,
  RootComponent: lazy(() => import("./MediaApp")),
});
