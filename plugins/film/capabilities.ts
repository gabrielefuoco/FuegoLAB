import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin YACA (`film`): tutte le tabelle future inizieranno con `film_`
 * e tutte le rotte stanno sotto `/api/film`.
 */
export const filmCapabilities: PluginCapabilities = {
  tablePrefix: "film_",
  routePrefix: "/film",
};
