import { t } from "@/core/i18n/strings.it";
import { routeInstanceId, useActiveInstance, type ActiveInstance } from "@/core/instances";

/** L'id dell'istanza scritto nell'URL (`/trips/i/<id>/…`), `null` se non c'è. */
export function tripsRouteInstanceId(pathname: string): string | null {
  return routeInstanceId(pathname, "/trips", t("trips.panelLabel"));
}

export type ActiveTripsInstance = Pick<ActiveInstance, "instanceId" | "name" | "loading">;

/** Quale viaggio sta guardando l'utente: delega alla regola condivisa del guscio. */
export function useActiveTripsInstance(): ActiveTripsInstance {
  return useActiveInstance("trips", "/trips", t("trips.panelLabel"));
}
