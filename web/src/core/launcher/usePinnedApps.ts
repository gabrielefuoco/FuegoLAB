import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ANON_USER, pinsKeys, useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { fetchPinnedApps, pinApp, unpinApp } from "./pinsApi";

/**
 * Le **app fissate in Home** (D11 / T09): la query (`GET /api/me/pins`) e le due
 * mutazioni con **aggiornamento ottimistico** — il pin/unpin si vede subito, la risposta
 * del server (la lista ordinata) rimpiazza la copia ottimista, e un errore riporta la
 * lista a com'era prima. Dopo ogni mutazione la lista si invalida: il server resta la
 * verità (l'ordine è suo, per `created_at`).
 *
 * La griglia non ha cap qui: il 4 è solo il layout del telefono (D20).
 */
export function usePinnedApps(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useQuery<string[]>({
    queryKey: pinsKeys.list(userId),
    queryFn: fetchPinnedApps,
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER && (options.enabled ?? true),
  });
}

/** `{ appId, pinned }`: un solo hook per fissare e togliere (l'UI ha un solo gesto). */
export function usePinAppMutation() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = pinsKeys.list(userId);

  return useMutation<string[], Error, { appId: string; pinned: boolean }, { previous: string[] | undefined }>({
    mutationFn: ({ appId, pinned }) => (pinned ? pinApp(appId) : unpinApp(appId)),
    onMutate: async ({ appId, pinned }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<string[]>(key);
      queryClient.setQueryData<string[]>(key, (prev) => {
        const list = prev ?? [];
        if (pinned) return list.includes(appId) ? list : [...list, appId];
        return list.filter((id) => id !== appId);
      });
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context) queryClient.setQueryData<string[]>(key, context.previous);
    },
    onSuccess: (serverList) => {
      queryClient.setQueryData<string[]>(key, serverList);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
