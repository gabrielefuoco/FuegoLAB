import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin di prova del gate `instance` (ticket 180): un'app nuova che dichiara
 * la **sua** istanza di default e usa `instanceId` per lo scope dei dati.
 */
export const journalCapabilities: PluginCapabilities = {
  tablePrefix: "journal_",
  routePrefix: "/journal",
};
