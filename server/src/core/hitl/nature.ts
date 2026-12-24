import type { HitlCardNature } from "./handlerTypes";

/**
 * Ciò che il Core sa leggere di un handler senza importare il tipo completo: la **natura**
 * della card e i suoi **topic** di invalidazione (ticket film-v2/01 e 02).
 * Strutturale di proposito: `HitlHandler` vero e gli handler finti dei test lo soddisfano
 * senza adattatori.
 */
export interface HitlHandlerShape {
  readonly nature?: HitlCardNature;
  readonly topics?: (payload: any) => string | string[] | null | undefined;
}

/**
 * La natura e i topic di una card si risolvono **dall'handler registrato**, non dalla
 * riga in `pending_actions`: nessuna colonna nuova, nessuna migration (ticket film-v2/01).
 *
 * Il tipo è strutturale di proposito: `getApp` del Core, `getBackendApp` del registry e i
 * `getApp` finti dei test hanno tutti questa forma, quindi nessun adattatore.
 */
export type HitlAppLookup = (
  appId: string,
) =>
  | {
      hitlHandlers: Record<string, HitlHandlerShape | undefined>;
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
 * L'handler registrato per `(appId, actionType)`, con il fallback al registry di default
 * (vedi `setDefaultHitlAppLookup`). `undefined` = nessun handler: chi chiama decide il
 * default prudente (natura `confirm`, nessun topic).
 */
export function hitlHandlerOf(
  getApp: HitlAppLookup | undefined,
  appId: string,
  actionType: string,
): HitlHandlerShape | undefined {
  const lookup = getApp ?? defaultGetApp;
  return lookup?.(appId)?.hitlHandlers[actionType];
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
  const handler = hitlHandlerOf(getApp, appId, actionType);
  return handler?.nature === "post" ? "post" : "confirm";
}

/**
 * I topic dichiarati dall'handler per un payload, calcolati in modo **difensivo**: un
 * handler assente, una funzione che lancia o un payload che non è un oggetto valgono
 * «nessun topic», mai un errore. L'invalidazione è un effetto collaterale di una
 * scrittura già riuscita: non deve mai poterla far fallire.
 *
 * Vale per **ogni** natura (`confirm` e `post`): l'invalidazione non è una scadenza ma la
 * presa d'atto che lo stato che la card rappresentava è cambiato (es. una proposta
 * spontanea `post` sulla cura, superata da una scrittura diretta della stessa cura).
 * Un `post` che non dichiara topic resta intoccato, come prima.
 */
export function hitlTopicsOf(
  getApp: HitlAppLookup | undefined,
  appId: string,
  actionType: string,
  payloadJson: string,
): string[] {
  const handler = hitlHandlerOf(getApp, appId, actionType);
  if (!handler) return [];
  if (typeof handler.topics !== "function") return [];
  let payload: unknown;
  try {
    payload = JSON.parse(payloadJson);
  } catch {
    return [];
  }
  if (payload === null || typeof payload !== "object") return [];
  let declared: string | string[] | null | undefined;
  try {
    declared = handler.topics(payload);
  } catch {
    return [];
  }
  const raw = typeof declared === "string" ? [declared] : declared;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (key): key is string => typeof key === "string" && key.length > 0,
  );
}

/** `true` se la card è un `post` (non scade, non apre attese, si accumula). */
export function isPostNature(
  getApp: HitlAppLookup | undefined,
  appId: string,
  actionType: string,
): boolean {
  return hitlNatureOf(getApp, appId, actionType) === "post";
}
