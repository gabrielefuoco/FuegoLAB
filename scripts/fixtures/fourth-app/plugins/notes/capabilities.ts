import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/** Confine del plugin di prova (gate "quarta app", ticket 133). */
export const notesCapabilities: PluginCapabilities = {
  tablePrefix: "notes_",
  routePrefix: "/notes",
};
