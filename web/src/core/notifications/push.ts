import { readErrorMessage } from "@/core/http/errorMessage";

/**
 * Il **Web Push** dal lato del browser (ticket 193): iscrizione e disiscrizione del
 * dispositivo, e le chiamate alle rotte `/api/push/*`.
 *
 * Il patto con il server:
 * 1. `GET /api/push/public-key` dice se il push è acceso e dà la chiave pubblica VAPID;
 * 2. il browser, dato il permesso, crea un abbonamento (`pushManager.subscribe`) legato a
 *    quella chiave: endpoint del push service + due chiavi del dispositivo;
 * 3. l'abbonamento si registra con `POST /api/push/subscriptions`; disiscrivendosi si
 *    chiama `DELETE` e si chiude l'abbonamento nel browser.
 *
 * Niente eccezioni verso la UI: il permesso rifiutato, un browser senza service worker o
 * un server senza chiavi sono **stati** (`PushDeviceState`), non errori. L'inbox resta lì.
 */

export interface PushConfigDto {
  /** `true` = il server ha le chiavi VAPID e sa firmare gli invii. */
  enabled: boolean;
  publicKey: string | null;
}

/** Lo stato del push **su questo dispositivo**, come lo mostra l'interruttore. */
export type PushDeviceState =
  | "subscribed"
  | "unsubscribed"
  /** Permesso negato (o rifiutato ora): resta l'inbox, nessun errore. */
  | "denied"
  /** Il server non ha le chiavi VAPID: il push è spento per tutti. */
  | "disabled"
  /** Browser senza service worker / PushManager / notifiche: niente push, pazienza. */
  | "unsupported";

/** Cosa è successo provando ad attivare/disattivare: la UI mostra il nuovo stato. */
export type PushToggleOutcome = PushDeviceState | "error";

async function readError(res: Response, fallback: string): Promise<Error> {
  const error = new Error(await readErrorMessage(res, `${fallback} (${res.status})`));
  error.name = "PushApiError";
  return error;
}

/** `GET /api/push/public-key`: acceso/spento e chiave pubblica VAPID. */
export async function fetchPushConfig(): Promise<PushConfigDto> {
  const res = await fetch("/api/push/public-key", { credentials: "include" });
  if (!res.ok) throw await readError(res, "Impossibile leggere la chiave del push");
  return (await res.json()) as PushConfigDto;
}

export interface PushSubscriptionRegistration {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}

/** `POST /api/push/subscriptions`: registra questo dispositivo per l'utente della sessione. */
export async function registerPushSubscription(
  registration: PushSubscriptionRegistration,
): Promise<void> {
  const res = await fetch("/api/push/subscriptions", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(registration),
  });
  if (!res.ok) throw await readError(res, "Impossibile registrare il dispositivo");
}

/** `DELETE /api/push/subscriptions?endpoint=…`: toglie il dispositivo dall'account. */
export async function unregisterPushSubscription(endpoint: string): Promise<void> {
  const res = await fetch(
    `/api/push/subscriptions?endpoint=${encodeURIComponent(endpoint)}`,
    { method: "DELETE", credentials: "include" },
  );
  if (!res.ok) throw await readError(res, "Impossibile rimuovere il dispositivo");
}

/** base64url (senza padding) → byte, per `applicationServerKey`. Funzione pura. */
export function urlBase64ToUint8Array(value: string): Uint8Array {
  const padded = value.length % 4 === 0 ? value : value + "=".repeat(4 - (value.length % 4));
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Il corpo del `POST` a partire da ciò che dà il browser. `null` se incompleto. */
export function registrationFromSubscription(
  json: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null,
  userAgent?: string,
): PushSubscriptionRegistration | null {
  if (!json || typeof json.endpoint !== "string" || json.endpoint === "") return null;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  return {
    endpoint: json.endpoint,
    keys: { p256dh, auth },
    ...(userAgent ? { userAgent } : {}),
  };
}

/**
 * Su iPhone e iPad il Web Push arriva **solo** alla PWA installata nella schermata Home:
 * detto qui, o si aspetta che «non funziona». Funzione pura sul user agent.
 */
export function needsIosInstallHint(userAgent: string, standalone: boolean): boolean {
  if (standalone) return false;
  return /iPhone|iPad|iPod/i.test(userAgent);
}

function pushApiAvailable(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof PushManager !== "undefined" &&
    typeof Notification !== "undefined"
  );
}

/**
 * La registrazione del service worker attiva: quella dell'app se c'è (la crea
 * `useAppUpdate` in produzione), altrimenti la si registra qui. In dev `/sw.js` non
 * esiste: `null` = niente push, e la UI lo dice.
 */
async function ensureRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (existing) return existing;
    // `updateViaCache: "none"` come in `useAppUpdate` (ticket 224): il worker non si legge
    // dalla cache HTTP, o su mobile resta quello vecchio dopo un deploy.
    return await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  } catch {
    return null;
  }
}

/** Lo stato del push su questo dispositivo, senza chiedere permessi né scrivere niente. */
export async function getPushDeviceState(): Promise<PushToggleOutcome> {
  if (!pushApiAvailable()) return "unsupported";
  try {
    const config = await fetchPushConfig();
    if (!config.enabled) return "disabled";
  } catch {
    return "error";
  }
  if (Notification.permission === "denied") return "denied";
  const registration = await ensureRegistration();
  if (!registration) return "unsupported";
  try {
    const subscription = await registration.pushManager.getSubscription();
    return subscription ? "subscribed" : "unsubscribed";
  } catch {
    return "unsupported";
  }
}

/**
 * Attiva il push su questo dispositivo: permesso → abbonamento → registrazione al server.
 * Permesso rifiutato = `denied` (nessun errore da mostrare: l'inbox c'è comunque).
 */
export async function subscribeThisDevice(): Promise<PushToggleOutcome> {
  if (!pushApiAvailable()) return "unsupported";
  let config: PushConfigDto;
  try {
    config = await fetchPushConfig();
  } catch {
    return "error";
  }
  if (!config.enabled || !config.publicKey) return "disabled";

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
  }
  if (permission !== "granted") return "denied";

  const registration = await ensureRegistration();
  if (!registration) return "unsupported";

  try {
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey) as BufferSource,
      }));
    const payload = registrationFromSubscription(
      subscription.toJSON() as {
        endpoint?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      },
      typeof navigator !== "undefined" ? navigator.userAgent : undefined,
    );
    if (!payload) return "error";
    await registerPushSubscription(payload);
    return "subscribed";
  } catch {
    return "error";
  }
}

/** Disattiva il push su questo dispositivo: via dal server e dal browser. */
export async function unsubscribeThisDevice(): Promise<PushToggleOutcome> {
  if (!pushApiAvailable()) return "unsupported";
  const registration = await ensureRegistration();
  if (!registration) return "unsupported";
  try {
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return "unsubscribed";
    const endpoint = subscription.endpoint;
    await unregisterPushSubscription(endpoint);
    await subscription.unsubscribe();
    return "unsubscribed";
  } catch {
    return "error";
  }
}
