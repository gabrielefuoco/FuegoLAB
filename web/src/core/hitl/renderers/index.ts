import { FORM_ACTION_TYPE } from "@fuegolab/shared/forms";
import type { HitlRendererEntry } from "@/core/hitl/types";
import { formModuleRenderer } from "./FormModuleCard";

/**
 * I renderer HITL **del core**: i moduli (mappa 12, ticket 228), l'azione `core.form`
 * valida per ogni app. Gli altri sono quelli che dichiara ogni plugin.
 *
 * La fusione avviene in `AppWorkspace` e nel launcher: `{...core, ...plugin}` — la mappa
 * resta qui perché il launcher la importa senza sapere quali plugin esistono.
 */
export const coreHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  [FORM_ACTION_TYPE]: formModuleRenderer,
};
