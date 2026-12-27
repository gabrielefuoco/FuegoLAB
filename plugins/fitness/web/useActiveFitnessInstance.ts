import { useAuthOptional } from "@/core/auth/AuthContext";
import { ANON_USER, useCurrentUserId } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { useActiveInstance, type ActiveInstance } from "@/core/instances";

export type ActiveFitnessInstance = Pick<
  ActiveInstance,
  "instanceId" | "name" | "role" | "loading"
> & {
  /**
   * `true` quando le query del pannello possono partire: sessione risolta (se presente
   * `AuthProvider`) e lista delle istanze arrivata (o fallita, ripiegando sul default
   * «Palestra» del server). Fuori da `AuthProvider` (test isolati) o senza utente resta
   * `true`. Evita chiamate iniziali senza `?instance=` mentre sessione/istanze caricano.
   */
  ready: boolean;
};

/**
 * Quale istanza Fitness si sta guardando: delega alla regola condivisa del guscio
 * (URL `/fitness/i/<id>/…` → ultima usata in `localStorage` → prima istanza).
 */
export function useActiveFitnessInstance(): ActiveFitnessInstance {
  const auth = useAuthOptional();
  const userId = useCurrentUserId();
  const active = useActiveInstance("fitness", "/fitness", [
    t("fitness.panelPalestra"),
    t("fitness.panelNutrizione"),
  ]);
  const sessionLoading = auth?.isLoading ?? false;
  const ready = !sessionLoading && (userId === ANON_USER || !active.loading);
  return {
    instanceId: active.instanceId,
    name: active.name,
    role: active.role,
    loading: sessionLoading || active.loading,
    ready,
  };
}
