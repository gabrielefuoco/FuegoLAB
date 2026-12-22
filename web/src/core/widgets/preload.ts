import { resolveUi, type PluginCapabilities } from "@fuegolab/shared/plugin";
import { createPreloader } from "@/core/lib/preload";

/**
 * Quando ha senso scaricare il chunk dei widget (`OpenUIRenderer` + `@openuidev/*`,
 * ~2,1 MB JS + ~357 kB CSS).
 *
 * Il chunk è escluso dal precache della PWA di proposito (ticket 225 / `globIgnores`):
 * scaricarlo all'apertura di un'app senza superficie generata sarebbe ~2,5 MB di traffico
 * mobile per niente. La capability `ui` è l'unica fonte pulita che dice se l'app può
 * disegnare widget (`ui: false` = niente, assente = default acceso, vedi `resolveUi`).
 */
export function shouldPreloadWidgets(
  capabilities: Pick<PluginCapabilities, "ui"> | null | undefined,
): boolean {
  return resolveUi(capabilities) !== undefined;
}

/** Importa il modulo `OpenUIRenderer` una sola volta; le chiamate successive riusano la promise. */
export const preloadWidgets = createPreloader(() => import("./OpenUIRenderer"));

/** Avvia il preload del renderer; l'esito non è un errore dell'app (lo caricherà il `lazy`). */
export function preloadWidgetsQuietly(): void {
  void preloadWidgets().catch(() => {});
}
