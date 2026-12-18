import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useCurrentUserId } from "@/core/data";
import {
  panelSegment,
  parseShellPath,
  pickActiveInstanceId,
  readStoredInstance,
  subPath,
} from "@/core/layout/shell";
import { useInstancesQuery } from "./queries";

/**
 * Quale istanza di un'app si sta guardando — la **stessa regola del guscio** (ticket 175):
 * la route (`/<base>/i/<id>/…`), poi l'ultima usata in `localStorage`, poi la prima.
 *
 * Serve ai **pannelli** (per-agente o del plugin): `AppWorkspace` sa qual è l'istanza attiva
 * ma non la passa nel `ReactNode` del pannello. Rileggerla dalle stesse fonti costa una
 * query in meno — `useInstancesQuery(appId)` usa la stessa chiave, quindi la stessa cache —
 * e tiene la regola in un posto solo invece di ricopiarla in ogni plugin.
 *
 * Gli import sono dai moduli foglia (`@/core/layout/shell`): `@/core/layout` importa
 * `@/core/instances`, e un ciclo qui non servirebbe a niente.
 */
export interface ActiveInstance {
  /** `null` finché la lista non è arrivata, o se l'utente non ha istanze. */
  instanceId: string | null;
  name: string | null;
  role: "owner" | "member" | null;
  loading: boolean;
}

/** L'id dell'istanza scritto nell'URL (`/<base>/i/<id>/…`), `null` se non c'è. */
export function routeInstanceId(
  pathname: string,
  basePath: string,
  panelLabel: string | readonly string[] = [],
): string | null {
  const slug =
    typeof panelLabel === "string"
      ? panelSegment(panelLabel)
      : panelLabel.map(panelSegment);
  return parseShellPath(subPath(pathname, basePath), slug).instanceId;
}

export function useActiveInstance(
  appId: string,
  basePath: string,
  panelLabel: string | readonly string[] = [],
): ActiveInstance {
  const userId = useCurrentUserId();
  const location = useLocation();
  const query = useInstancesQuery(appId);
  const instances = useMemo(() => query.data ?? [], [query.data]);
  const instanceId = pickActiveInstanceId(instances, {
    routeInstanceId: routeInstanceId(location.pathname, basePath, panelLabel),
    storedInstanceId: readStoredInstance(userId, appId),
  });
  const active = instances.find((instance) => instance.id === instanceId) ?? null;
  return {
    instanceId,
    name: active?.name ?? null,
    role: active?.role ?? null,
    loading: query.data === undefined && !query.isError,
  };
}
