import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import {
  artifactsKeys,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import {
  deleteArtifact,
  fetchArtifactContent,
  fetchArtifacts,
  renameArtifact,
} from "./api";
import { notifyArtifactsChanged } from "./events";

/**
 * Gli artefatti su React Query: **una** sorgente, non un contatore `revision` + un
 * `useEffect` + un `fetch` a mano.
 *
 * Gli artefatti sono dell'**istanza** (ticket 182): la chiave porta anche l'istanza, così
 * due istanze della stessa app non si contendono la cache. `rename`/`remove` invalidano la
 * chiave (per utente e per app: tutte le istanze) e avvisano la cornice con l'evento sul
 * `window`, perché il contatore nell'header vive in `core/layout`.
 */

/** La lista degli artefatti dell'istanza attiva. `enabled: false` = non scaricare finché non serve. */
export function useArtifactsQuery(
  appId: string,
  instanceId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  const userId = useCurrentUserId();
  const instance = instanceId ?? "";
  return useQuery<ArtifactDto[]>({
    queryKey: artifactsKeys.byInstance(userId, appId, instance),
    queryFn: () => fetchArtifacts(appId, instance),
    // Nessuna scadenza scelta a mano: si rilegge quando torna visibile o quando è
    // invalidata da una mutazione.
    ...volatileQueryOptions,
    ...(options?.enabled === undefined
      ? { enabled: Boolean(instance) }
      : { enabled: options.enabled }),
  });
}

/** Il contenuto di un artefatto aperto: il file, così com'è su disco. */
export function useArtifactContentQuery(
  artifactId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  const userId = useCurrentUserId();
  return useQuery<ArtifactContentDto>({
    queryKey: artifactsKeys.content(userId, artifactId ?? ""),
    queryFn: () => fetchArtifactContent(artifactId as string),
    ...volatileQueryOptions,
    ...(options?.enabled === undefined
      ? { enabled: Boolean(artifactId) }
      : { enabled: options.enabled }),
  });
}

/** Le due mutazioni che toccano la lista: rinomina e togli. */
export function useArtifactMutations(appId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = artifactsKeys.byApp(userId, appId);

  const refresh = useCallback(async () => {
    await invalidateDomain(queryClient, key);
    notifyArtifactsChanged();
  }, [key, queryClient]);

  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      renameArtifact(id, title),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteArtifact(id),
    onSuccess: refresh,
  });

  return { rename, remove, invalidate: refresh };
}
