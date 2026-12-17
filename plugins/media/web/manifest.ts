import { lazy } from "react";
import { ListMusic, Music, Video as VideoIcon } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { mediaCapabilities } from "../capabilities";
import { mediaHitlRenderers } from "./hitl/mediaHitlRenderers";

/** I due pannelli degli agenti Media (ticket 200), caricati alla prima apertura. */
const MusicaPanel = lazy(() =>
  import("./MusicaPanel").then((module) => ({ default: module.MusicaPanel })),
);
const VideoPanel = lazy(() =>
  import("./VideoPanel").then((module) => ({ default: module.VideoPanel })),
);

export const mediaManifest: FrontendAppManifest = definePlugin({
  id: "media",
  name: "Media",
  tagline: "Musica, video, raccolte e canali in un unico posto",
  basePath: "/media",
  icon: Music,
  accent: "purple",
  layout: "focus",
  hasPanel: true,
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
      panel: { label: "Video", component: VideoPanel },
      starters: [
        "Mostrami i canali che seguo",
        "Aggiungi il canale @…",
        "Che video nuovi ci sono?",
        "Trascrivi l'ultimo video e riassumilo",
      ],
    },
    {
      id: "musica",
      icon: ListMusic,
      name: "Musica",
      description:
        "Cerca su YouTube Music, legge libreria e ascolti, propone raccolte e like.",
      panel: { label: "Musica", component: MusicaPanel },
      starters: [
        "Cerca un brano su YouTube Music",
        "Che cosa ho ascoltato di recente?",
        "Crea una raccolta con…",
        "Metti like a…",
      ],
    },
  ],
  capabilities: mediaCapabilities,
  hitlRenderers: mediaHitlRenderers,
  RootComponent: lazy(() => import("./MediaApp")),
});
