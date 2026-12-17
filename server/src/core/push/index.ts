import type { VapidKeys } from "./vapid";
import { createWebPushSender, type PushFetch } from "./webPush";
import type { PushSender } from "./sender";
import { setPushHub, type PushHub } from "./dispatch";

/**
 * Il **Web Push** del Core (ticket 193): gli stessi eventi dell'inbox, con le stesse
 * preferenze per tipo, e solo se il destinatario non sta già guardando il bersaglio
 * (presenza, 190). Tutto il resto — chiavi VAPID, abbonamenti per dispositivo, service
 * worker — vive qui dentro; `notify()` lo chiama e non sa come funziona.
 *
 * - `vapid.ts` — chiavi VAPID, JWT ES256, header `Authorization: vapid ...`;
 * - `webPush.ts` — cifratura RFC 8291 (`aes128gcm`) e `PushSender` vero;
 * - `sender.ts` — l'interfaccia (`PushSender`) e l'esito (`expired` → si rimuove);
 * - `store.ts` — `push_subscriptions` (upsert per endpoint, lista per utente, delete);
 * - `dispatch.ts` — il richiamo da `notify()`: payload, invio a tutti i dispositivi;
 * - `routes.ts` — `/api/push/public-key`, `/api/push/subscriptions`.
 */
export * from "./vapid";
export * from "./sender";
export * from "./store";
export * from "./webPush";
export * from "./dispatch";
export * from "./routes";

export interface PushServiceOptions {
  /** `env.push`: `undefined` = chiavi VAPID assenti → push spento, inbox intatta. */
  vapid?: VapidKeys;
  fetchImpl?: PushFetch;
  now?: () => Date;
}

export interface PushService {
  /** `true` = il server sa firmare e spedire. */
  enabled: boolean;
  /** Il mittente vero, oppure `null` se il push è spento. */
  sender: PushSender | null;
  /** L'hub da installare con `setPushHub()` (e da togliere allo shutdown). */
  hub: PushHub;
}

/**
 * Costruisce il servizio del push a partire dall'env. **Non installa niente**: l'hub lo
 * attacca `createCore` (e lo stacca allo shutdown), così due core non si pestano i piedi.
 */
export function createPushService(options: PushServiceOptions = {}): PushService {
  if (!options.vapid) {
    return { enabled: false, sender: null, hub: { sender: null } };
  }
  const sender = createWebPushSender({
    vapid: options.vapid,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return { enabled: true, sender, hub: { sender } };
}

/** Installa l'hub del push (o lo spegne con `null`). */
export function installPushHub(hub: PushHub | null): void {
  setPushHub(hub);
}
