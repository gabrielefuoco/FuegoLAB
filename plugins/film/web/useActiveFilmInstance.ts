import { useActiveInstance } from "@/core/instances";
import { FILM_STRINGS } from "./strings";

/** Quale istanza YACA (`film`) si sta guardando: stessa regola condivisa del guscio. */
export function useActiveFilmInstance() {
  return useActiveInstance("film", "/film", [FILM_STRINGS.panelLabel]);
}
