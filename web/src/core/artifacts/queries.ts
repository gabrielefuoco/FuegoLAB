import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ArtifactDto, PinArtifactInput } from "@fuegolab/shared/artifacts";
import {
  artifactsKeys,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { deleteArtifact, fetchArtifacts, pinArtifact, renameArtifact } from "./api";
import { notifyArtifactsChanged } from "./events";

/**
 * Gli artefatti su React Query: **una** sorgente, non un contatore `revision` + un
 * `useEffect` + un `fetch` a mano.
 *
 * Prima erano tre cose che dovevano restare d'accordo: chi pinnava incrementava
 * `revision`, la sheet rileggeva quando cambiava, e il contatore nell'header si
 * aggiornava da un evento sul `window`. Tre modi per dire «è cambiato qualcosa». Adesso
 * c'è la cache: `pin`/`rename`/`delete` sono mutazioni che invalidano **la chiave** (per
 * utente e per app), e la lista si rilegge perché è quella la regola, non perché qualcuno
 * se n'è ricordato.
 */

/** La lista degli artefatti dell'app. `enabled: false` = non scaricare finché non serve. */
export function useArtifactsQuery(appId: string, options?: { enabled?: boolean }) {
  const userId = useCurrentUserId();
  return useQuery<ArtifactDto[]>({
    queryKey: artifactsKeys.byApp(userId, appId),
    queryFn: () => fetchArtifacts(appId),
    // Nessuna scadenza scelta a mano: si rilegge quando torna visibile o quando è
    // invalidata da una mutazione.
    ...volatileQueryOptions,
    ...(options?.enabled === undefined ? {} : { enabled: options.enabled }),
  });
}

/**
 * Le tre mutazioni che toccano la lista. Invalidano la chiave (e fanno avanzare
 * `dataVersion`, perché un widget fissato può leggere gli stessi dati) e avvisano la
 * cornice con l'evento sul `window`: il contatore nell'header vive in `core/layout`, che
 * non conosce React Query (e che questo lavoro non tocca).
 */
export function useArtifactMutations(appId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = artifactsKeys.byApp(userId, appId);

  const refresh = useCallback(async () => {
    await invalidateDomain(queryClient, key);
    notifyArtifactsChanged();
  }, [key, queryClient]);

  const pin = useMutation({
    mutationFn: (input: PinArtifactInput) => pinArtifact(appId, input),
    onSuccess: refresh,
  });

  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      renameArtifact(id, title),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteArtifact(id),
    onSuccess: refresh,
  });

  return { pin, rename, remove, invalidate: refresh };
}
