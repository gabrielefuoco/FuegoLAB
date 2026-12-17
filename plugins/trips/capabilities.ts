import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Viaggi (ticket 177).
 *
 * Il viaggio **è l'istanza**: non esiste una tabella `trips`, quindi tutte le tabelle del
 * dominio portano il prefisso `trips_` e hanno `instance_id`. Le rotte stanno sotto
 * `/api/trips`.
 */
export const tripsCapabilities: PluginCapabilities = {
  tablePrefix: "trips_",
  routePrefix: "/trips",
};
