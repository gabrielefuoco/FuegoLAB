import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Fitness (ticket 133).
 *
 * È il caso "storico" plurale: le tabelle di M2 sono nate dentro le migration del core
 * (`workouts`, `foods`, `nutrition_logs`, …) e non si rinominano. Si dichiara l'insieme
 * dei prefissi realmente in uso; un plugin nuovo usa **un** prefisso (`notes_`).
 *
 * Le rotte sono tre gruppi già montati: `/fitness` (profilo), `/gym`, `/diet`. Il primo è
 * il principale e coincide con l'id, come richiede `PluginCapabilities`.
 */
export const fitnessCapabilities: PluginCapabilities = {
  tablePrefix: [
    "fitness_",
    "body_",
    "exercise",
    "workout",
    "vbt_",
    "food",
    "recipe",
    "nutrition_",
  ],
  routePrefix: ["/fitness", "/gym", "/diet"],
};
