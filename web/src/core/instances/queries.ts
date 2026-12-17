import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ANON_USER,
  instancesKeys,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { createInstance, fetchInstances, type InstanceDto } from "./api";

/**
 * Le istanze su React Query: **una** sorgente, la stessa per rail, selettore degli agenti e
 * fase vuota. Creare un'istanza invalida la chiave (e la aggiunge subito alla lista, così
 * il rail non aspetta il refetch per mostrarla).
 */

/** Le istanze dell'app. Non parte senza sessione: la chiave è dell'anonimo finché non c'è. */
export function useInstancesQuery(appId: string) {
  const userId = useCurrentUserId();
  return useQuery<InstanceDto[]>({
    queryKey: instancesKeys.byApp(userId, appId),
    queryFn: () => fetchInstances(appId),
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER,
  });
}

export function useCreateInstance(appId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = instancesKeys.byApp(userId, appId);

  return useMutation({
    mutationFn: (input: { name: string; agentIds: string[] }) =>
      createInstance({ appId, ...input }),
    onSuccess: (created) => {
      queryClient.setQueryData<InstanceDto[]>(key, (prev) => {
        const list = prev ?? [];
        return list.some((instance) => instance.id === created.id)
          ? list
          : [...list, created];
      });
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
