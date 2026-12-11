import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Libri (ticket 133).
 *
 * Il prefisso è quello **storico**: la tabella `books` nasce nella migration 0000 del core
 * e non viene rinominata. Il prefisso dichiara il presente, non impone il passato.
 */
export const booksCapabilities: PluginCapabilities = {
  tablePrefix: "books",
  routePrefix: "/books",
};
