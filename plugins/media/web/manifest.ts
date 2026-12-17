import { lazy } from "react";
import { Music, Video as VideoIcon } from "lucide-react";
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
    {
      id: "video",
      icon: VideoIcon,
      name: "Video",
      description:
        "Segue i canali, trascrive i video dai sottotitoli e propone al musica.",
      workspace: true,
      starters: [
        "Mostrami i canali che seguo",
        "Aggiungi il canale @…",
        "Che video nuovi ci sono?",
        "Trascrivi l'ultimo video e riassumilo",
      ],
    },
  ],
  capabilities: mediaCapabilities,
  RootComponent: lazy(() => import("./MediaApp")),
});
