import type { HitlRendererEntry } from "@/core/hitl/types";

/**
 * I renderer HITL **del core**: oggi nessuno.
 *
 * La proposta di fissare un widget come pagina (`pin_page`, ticket 165) è stata sostituita
 * dagli artefatti documento (ticket 182): l'agente scrive il file nel workspace e lo
 * registra con `save_artifact`. I renderer HITL sono quelli che dichiara ogni plugin.
 *
 * La fusione avviene in `AppWorkspace`/launcher: `{...core, ...plugin}` — la mappa resta
 * qui vuota perché il launcher la importa senza sapere quali plugin esistono.
 */
export const coreHitlRenderers: Record<string, HitlRendererEntry<any>> = {};
