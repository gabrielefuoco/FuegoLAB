import { t } from "@/core/i18n/strings.it";
import { useActiveInstance } from "@/core/instances";

/** Quale istanza Media si sta guardando: delega alla regola condivisa del guscio. */
export function useActiveMediaInstance() {
  return useActiveInstance("media", "/media", [
    t("media.panelMusica"),
    t("media.panelVideo"),
  ]);
}
