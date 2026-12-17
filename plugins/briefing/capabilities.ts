import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Briefing (ticket 184): le fonti e gli item sono dell'app
 * Briefing, ogni istanza ha i suoi (l'istanza è il contenitore dei dati).
 */
export const briefingCapabilities: PluginCapabilities = {
  tablePrefix: "briefing_",
  routePrefix: "/briefing",
};
