import { PIN_PAGE_ACTION_TYPE } from "@fuegolab/shared/artifacts";
import type { HitlRendererEntry } from "@/core/hitl/types";
import { pinPageRenderer } from "./pinPage";

/**
 * I renderer HITL **del core**: quelli che esistono per un'app che dichiara
 * `capabilities.ui`, senza che il plugin li registri.
 *
 * Oggi uno solo: `pin_page`, la proposta di fissare un widget come pagina. Il plugin
 * dichiara la superficie e i suoi renderer di dominio; il gesto «questa cosa merita di
 * restare» è del prodotto, quindi il suo renderer sta qui.
 *
 * La fusione avviene in `AppWorkspace`: `{...core, ...plugin}` — il plugin può sempre
 * sovrascrivere una chiave del core, mai il contrario.
 */
export const coreHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  [PIN_PAGE_ACTION_TYPE]: pinPageRenderer as HitlRendererEntry<any>,
};
