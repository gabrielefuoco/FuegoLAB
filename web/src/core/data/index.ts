/**
 * Il meccanismo unico per i dati del core: chiavi per utente, invalidazione condivisa,
 * freschezza legata alla visibilità della superficie, e il contatore per i widget.
 */
export {
  artifactsKeys,
  booksKeys,
  chatHistoryKeys,
  chatKeys,
  fitnessKeys,
  instancesKeys,
  notificationsKeys,
  pinsKeys,
  ANON_USER,
  keyHasUser,
  surfaceRoots,
  type Surface,
} from "./keys";
export { invalidateApp, invalidateDomain } from "./invalidation";
export type { AppScope } from "./invalidation";
export {
  catalogQueryOptions,
  queryClientOptions,
  volatileQueryOptions,
} from "./queryClientOptions";
export { useCurrentUserId } from "./useCurrentUserId";
export {
  bindQueryCacheToDataVersion,
  bumpDataVersion,
  getDataVersion,
  useDataVersion,
} from "./useDataVersion";
export { useSurfaceRefresh } from "./useSurfaceRefresh";
