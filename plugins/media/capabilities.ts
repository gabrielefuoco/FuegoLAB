import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Media (ticket 196).
 *
 * Il motore unico di musica e video: catalogo per `videoId`, raccolte che possono
 * mescolare brani e video, canali seguiti. Tutte le tabelle hanno il prefisso `media_`,
 * tutte le rotte stanno sotto `/media`.
 */
export const mediaCapabilities: PluginCapabilities = {
  tablePrefix: "media_",
  routePrefix: "/media",
  // Nessuna superficie generata in v1: niente widget, niente skill workspace.
  ui: false,
};
