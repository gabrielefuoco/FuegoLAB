import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin File (ticket 133).
 *
 * Oggi non ha tabelle né rotte: il file editor vive solo nel workspace su disco. Il
 * prefisso è riservato, così quando servirà una tabella si chiamerà `files_*` senza
 * toccare il core.
 */
export const filesCapabilities: PluginCapabilities = {
  tablePrefix: "files",
  routePrefix: "/files",
};
