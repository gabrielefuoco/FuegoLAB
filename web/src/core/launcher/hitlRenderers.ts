import { frontendApps } from "@/apps/registry";
import { coreHitlRenderers } from "@/core/hitl/renderers";
import type { HitlRendererEntry } from "@/core/hitl/types";

/**
 * I renderer HITL che il launcher può disegnare (ticket 168): quelli del **core**
 * (`pin_page`, che è un gesto del prodotto e non di un plugin) più quelli che ogni plugin
 * dichiara nel proprio manifest web (`hitlRenderers`).
 *
 * Nessun plugin importato a mano: si legge `frontendApps`, lo stesso elenco che disegna le
 * card nel launcher. Una quarta app porta le sue card senza toccare il core; un'app senza
 * proposte HITL non dichiara niente.
 */
export function launcherHitlRenderers(
  apps: readonly { hitlRenderers?: Record<string, HitlRendererEntry<any>> }[] = frontendApps,
): Record<string, HitlRendererEntry<any>> {
  const merged: Record<string, HitlRendererEntry<any>> = { ...coreHitlRenderers };
  for (const app of apps) {
    if (app.hitlRenderers) Object.assign(merged, app.hitlRenderers);
  }
  return merged;
}
