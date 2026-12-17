/**
 * L'**interfaccia** del Web Push (ticket 193): `PushSender`.
 *
 * `notify()` non conosce la rete: chiede a un `PushSender` di consegnare il messaggio a un
 * abbonamento. Il sender vero (`createWebPushSender`, in `webPush.ts`) firma VAPID, cifra
 * e fa la POST; nei test se ne mette uno **finto** che registra le chiamate e risponde
 * `expired: true` quando serve — niente rete, niente flakiness.
 */

/** Un abbonamento come sta in tabella (`push_subscriptions`). */
export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  /** Chiave pubblica P-256 del dispositivo, base64url (65 byte). */
  p256dh: string;
  /** Segreto di autenticazione del dispositivo, base64url (16 byte). */
  auth: string;
  createdAt: Date;
  userAgent: string | null;
}

/**
 * L'esito di un invio.
 *
 * - `ok: true` → il push service l'ha preso in carico;
 * - `expired: true` → l'abbonamento **non esiste più** (404/410): va rimosso dalla tabella;
 * - `expired: false` con `ok: false` → errore passeggero (rete, 429, 5xx): l'abbonamento
 *   resta, il prossimo evento ci riprova.
 */
export type PushSendResult =
  | { ok: true }
  | { ok: false; expired: boolean; status?: number; error?: string };

export interface PushSender {
  send(
    subscription: PushSubscriptionRecord,
    payload: import("./webPush").PushPayload,
  ): Promise<PushSendResult>;
}
