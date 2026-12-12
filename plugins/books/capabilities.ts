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
  /**
   * Superficie generata: il bibliotecario può mostrare i dati come widget in chat.
   * La grammatica non sta nel prompt: è una skill seminata nel suo workspace
   * (`skills/openui/`) e lui la legge quando deve disegnare. Vedi DESIGN.md.
   */
  ui: { library: "chat" },
};
