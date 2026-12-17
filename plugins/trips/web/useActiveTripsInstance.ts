import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useCurrentUserId } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { useInstancesQuery } from "@/core/instances";
import {
  panelSegment,
  parseShellPath,
  pickActiveInstanceId,
  readStoredInstance,
  subPath,
} from "@/core/layout";

/**
 * Quale viaggio sta guardando l'utente (ticket 179).
 *
 * La cornice (`AppWorkspace`) sa già qual è l'istanza attiva, ma non la passa al contenuto
 * del pannello: il pannello è un `ReactNode` costruito dal plugin. Qui si rilegge **la
 * stessa regola del guscio** — route (`/trips/i/<id>`), poi `localStorage`, poi la prima —
 * dalle stesse fonti, senza toccare il core: le istanze vengono da `useInstancesQuery`
 * (stessa chiave → stessa cache, una richiesta sola) e la route da `useLocation`.
 */

/** L'id dell'istanza scritto nell'URL (`/trips/i/<id>/…`), `null` se non c'è. */
export function tripsRouteInstanceId(pathname: string): string | null {
  const slug = panelSegment(t("trips.panelLabel"));
  return parseShellPath(subPath(pathname, "/trips"), slug).instanceId;
}

export interface ActiveTripsInstance {
  /** `null` finché la lista non è arrivata, o se l'utente non ha viaggi. */
  instanceId: string | null;
  /** Il nome del viaggio (l'istanza *è* il viaggio). */
  name: string | null;
  loading: boolean;
}

export function useActiveTripsInstance(): ActiveTripsInstance {
  const userId = useCurrentUserId();
  const location = useLocation();
  const query = useInstancesQuery("trips");
  const instances = useMemo(() => query.data ?? [], [query.data]);
  const routeInstanceId = tripsRouteInstanceId(location.pathname);
  const storedInstanceId = readStoredInstance(userId, "trips");
  const instanceId = pickActiveInstanceId(instances, {
    routeInstanceId,
    storedInstanceId,
  });
  const active = instances.find((instance) => instance.id === instanceId) ?? null;
  return {
    instanceId,
    name: active?.name ?? null,
    loading: query.data === undefined && !query.isError,
  };
}
