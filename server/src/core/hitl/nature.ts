import type { HitlCardNature } from "./handlerTypes";

/**
 * La natura di una card HITL si risolve **dall'handler registrato**, non dalla riga in
 * `pending_actions`: nessuna colonna nuova, nessuna migration (ticket film-v2/01).
 *
 * Il tipo è strutturale di proposito: `getApp` del Core, `getBackendApp` del registry e i
 * `getApp` finti dei test hanno tutti questa forma, quindi nessun adattatore.
 */
export type HitlAppLookup = (
  appId: string,
) =>
  | {
      hitlHandlers: Record<
        string,
        { readonly nature?: HitlCardNature } | undefined
      >;
    }
  | undefined;

/**
 * Il registry vero, registrato da `registry/index.ts` appena esiste.
 *
 * Perché una variabile e non un import: `propose.ts` (che deve far scadere le card superate)
 * importare `registry` chiuderebbe il ciclo `propose → registry → plugin → propose`, e in
 * ESM il plugin verrebbe valutato prima che le sue dichiarazioni esistano (TDZ su
 * `*BackendApp`). La registrazione a posteriori rompe il ciclo senza perdere il default.
 */
let defaultGetApp: HitlAppLookup | undefined;

/** Chiamata dal registry (una volta sola, al caricamento del modulo). */
export function setDefaultHitlAppLookup(lookup: HitlAppLookup | undefined): void {
  defaultGetApp = lookup;
}

/**
 * Natura della card prodotta da `(appId, actionType)`.
 *
 * Default `confirm` in ogni dubbio (handler non dichiarato, app non montata, resolver
 * assente): è il comportamento storico e la scelta prudente — una card `post` scambiata
 * per `confirm` scade prima, mai il contrario.
 */
export function hitlNatureOf(
  getApp: HitlAppLookup | undefined,
  appId: string,
  actionType: string,
): HitlCardNature {
  const lookup = getApp ?? defaultGetApp;
  const handler = lookup?.(appId)?.hitlHandlers[actionType];
  return handler?.nature === "post" ? "post" : "confirm";
}

/** `true` se la card è un `post` (non scade, non apre attese, si accumula). */
export function isPostNature(
  getApp: HitlAppLookup | undefined,
  appId: string,
  actionType: string,
): boolean {
  return hitlNatureOf(getApp, appId, actionType) === "post";
}
