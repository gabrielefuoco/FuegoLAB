import { t } from "@/core/i18n/strings.it";
import { useActiveInstance, type ActiveInstance } from "@/core/instances";

export type ActiveBriefingInstance = Pick<ActiveInstance, "instanceId" | "name" | "loading">;

/** Quale istanza del Briefing si sta guardando: delega alla regola condivisa del guscio. */
export function useActiveBriefingInstance(): ActiveBriefingInstance {
  return useActiveInstance("briefing", "/briefing", t("briefing.panelLabel"));
}
