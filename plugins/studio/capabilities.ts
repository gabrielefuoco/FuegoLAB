import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Studio (ticket 205): un plugin **minimale** — un agente (l'Insegnante)
 * e la sua skill, zero tabelle, zero rotte, zero pannello. I prefissi restano dichiarati e
 * riservati: una tabella futura si chiamerà `studio_*` e le rotte staranno sotto
 * `/api/studio`, senza toccare il core.
 */
export const studioCapabilities: PluginCapabilities = {
  tablePrefix: "studio_",
  routePrefix: "/studio",
};
