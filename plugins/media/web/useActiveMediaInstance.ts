import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useCurrentUserId } from "@/core/data";
import { useInstancesQuery } from "@/core/instances";
import {
  parseShellPath,
  pickActiveInstanceId,
  readStoredInstance,
  subPath,
} from "@/core/layout";

/**
 * Quale istanza Media si sta guardando (stessa regola del guscio): `/media/i/<id>`,
 * poi l'ultima scelta in `localStorage`, poi la prima. La lista viene dalla cache
 * condivisa di `useInstancesQuery("media")`, con il ruolo del chiamante (owner/member).
 */
export function useActiveMediaInstance() {
  const userId = useCurrentUserId();
  const location = useLocation();
  const query = useInstancesQuery("media");
  const instances = useMemo(() => query.data ?? [], [query.data]);
  const route = parseShellPath(subPath(location.pathname, "/media"), []);
  const storedInstanceId = readStoredInstance(userId, "media");
  const instanceId = pickActiveInstanceId(instances, {
    routeInstanceId: route.instanceId,
    storedInstanceId,
  });
  const active = instances.find((instance) => instance.id === instanceId) ?? null;
  return {
    instanceId: instanceId ?? null,
    name: active?.name ?? null,
    role: active?.role ?? null,
    loading: query.data === undefined && !query.isError,
  };
}
