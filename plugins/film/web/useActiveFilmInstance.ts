import { t } from "@/core/i18n/strings.it";
import { useActiveInstance } from "@/core/instances";

/** Quale istanza YACA (`film`) si sta guardando: stessa regola condivisa del guscio. */
export function useActiveFilmInstance() {
  return useActiveInstance("film", "/film", [t("film.panelLabel")]);
}
