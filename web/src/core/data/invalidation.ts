import type { QueryClient } from "@tanstack/react-query";
import { artifactsKeys, booksKeys, chatKeys } from "./keys";
import { bumpDataVersion } from "./useDataVersion";

/**
 * L'invalidazione condivisa: **una** conferma HITL tocca libri, artefatti e chat insieme.
 *
 * Il caso che questa funzione esiste per coprire: l'agente propone «aggiungi questo libro»
 * e la persona conferma. Il libro compare in libreria (famiglia `books`), il widget fissato
 * che contava i libri è vecchio (famiglia `artifacts`) e la chat ha una card da marcare
 * come applicata (famiglia `chat`). Tre `invalidateQueries` scritti a mano in tre punti
 * diversi sono tre occasioni di dimenticarne uno: qui sono una chiamata sola.
 *
 * `refetch` immediato: `invalidateQueries` rilegge le query **attive** (cioè quelle che una
 * superficie sta guardando) e marca le altre come vecchie, che è quello che serve — non si
 * scarica un'app che nessuno sta guardando.
 */
export interface AppScope {
  userId: string;
  appId: string;
}

export async function invalidateApp(
  queryClient: QueryClient,
  { userId, appId }: AppScope,
): Promise<void> {
  // Prima il contatore: i widget ripartono subito, anche se le fetch qui sotto tardano.
  bumpDataVersion();
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: booksKeys.root(userId) }),
    queryClient.invalidateQueries({ queryKey: artifactsKeys.byApp(userId, appId) }),
    queryClient.invalidateQueries({ queryKey: chatKeys.root(userId) }),
  ]);
}

/**
 * Invalidazione di **dominio**: la usa un plugin dopo una sua mutazione (un set registrato,
 * una ricetta cancellata). Fa avanzare anche `dataVersion`, perché il widget fissato che
 * legge quel dominio deve ridisegnarsi: senza il bump mostrerebbe il numero di prima.
 */
export async function invalidateDomain(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): Promise<void> {
  bumpDataVersion();
  await queryClient.invalidateQueries({ queryKey });
}
