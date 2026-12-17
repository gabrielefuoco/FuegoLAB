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
 * Quale istanza del Briefing si sta guardando (ticket 187).
 *
 * La cornice (`AppWorkspace`) sa già qual è l'istanza attiva, ma non la passa al contenuto
 * del pannello: il pannello è un `ReactNode` costruito dal plugin. Qui si rilegge **la
 * stessa regola del guscio** — route (`/briefing/i/<id>`), poi `localStorage`, poi la prima —
 * dalle stesse fonti, come fa Viaggi (`useActiveTripsInstance`): le istanze vengono da
 * `useInstancesQuery` (stessa chiave → stessa cache, una richiesta sola).
 */

/** L'id dell'istanza scritto nell'URL (`/briefing/i/<id>/…`), `null` se non c'è. */
export function briefingRouteInstanceId(pathname: string): string | null {
  const slug = panelSegment(t("briefing.panelLabel"));
  return parseShellPath(subPath(pathname, "/briefing"), slug).instanceId;
}

export interface ActiveBriefingInstance {
  /** `null` finché la lista non è arrivata, o se l'utente non ha istanze. */
  instanceId: string | null;
  name: string | null;
  loading: boolean;
}

export function useActiveBriefingInstance(): ActiveBriefingInstance {
  const userId = useCurrentUserId();
  const location = useLocation();
  const query = useInstancesQuery("briefing");
  const instances = useMemo(() => query.data ?? [], [query.data]);
  const routeInstanceId = briefingRouteInstanceId(location.pathname);
  const storedInstanceId = readStoredInstance(userId, "briefing");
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
