import type { NotificationDto, NotificationType } from "@fuegolab/shared/notifications";
import type { ChatDb } from "../chat/messagesRepo";
import type { PushSender } from "./sender";
import {
  deletePushSubscriptionByEndpoint,
  listPushSubscriptionsForUser,
} from "./store";
import type { PushPayload } from "./webPush";

/**
 * Il ponte fra `notify()` e il Web Push (ticket 193).
 *
 * `notify()` è una funzione **libera** (la chiamano il Core e i plugin, che non vedono
 * l'istanza del Core), quindi il mittente attivo vive nel modulo, come il controllo di
 * presenza: `createCore` ne installa uno solo con `setPushHub()` e lo spegne allo
 * shutdown. Nei test si mette un `PushSender` finto — o si passa `push` nelle opzioni di
 * `notify()`, che vince su quello globale.
 *
 * L'invio parte **solo** per una riga che esiste davvero: presenza e preferenze hanno già
 * zittito tutto prima. E parte a tutti i dispositivi della persona: il telefono e il
 * portatile suonano insieme, è il comportamento atteso.
 */

/** Il mittente attivo: `null` = Web Push spento (VAPID non configurate, o Core chiuso). */
export interface PushHub {
  sender: PushSender | null;
}

let activePushHub: PushHub | null = null;

export function setPushHub(hub: PushHub | null): void {
  activePushHub = hub;
}

export function getPushHub(): PushHub | null {
  return activePushHub;
}

/** Una riga sola per tipo: il resto della notifica si legge nell'inbox. */
const PUSH_BODY_BY_TYPE: Record<NotificationType, string> = {
  mention: "Ti ha menzionato in chat",
  artifact: "Nuovo artefatto salvato",
  hitl: "Proposta da confermare",
  member: "Cambio ai membri dell'istanza",
  agent: "L'agente ha fatto qualcosa per te",
};

/**
 * Il payload che viaggia nel push: **titolo** (lo stesso dell'inbox), **corpo breve** (una
 * riga per tipo), **collegamento strutturato** e istanza — gli ultimi due servono al
 * service worker per aprire il bersaglio al click. Funzione pura: la verificano i test.
 */
export function pushPayloadForNotification(
  notification: NotificationDto,
): PushPayload {
  return {
    title: notification.title,
    body: PUSH_BODY_BY_TYPE[notification.type],
    link: notification.link,
    instanceId: notification.instanceId,
  };
}

/** Il tipo di `push` iniettabile di `notify()`: stessa firma del dispatch reale. */
export type PushDispatch = (
  db: ChatDb,
  notification: NotificationDto,
) => Promise<void> | void;

export interface PushDispatchOutcome {
  /** Abbonamenti del destinatario percorsi. */
  attempted: number;
  /** Consegnati al push service. */
  sent: number;
  /** Scaduti (404/410), rimossi dalla tabella. */
  removed: number;
}

/**
 * Manda il push a **tutti** gli abbonamenti del destinatario. Un abbonamento scaduto si
 * rimuove; un errore di rete no (si riproverà al prossimo evento). Non lancia mai: una
 * notifica scritta in inbox non deve diventare un 500 perché il push service è giù.
 */
export async function dispatchNotificationPush(
  db: ChatDb,
  notification: NotificationDto,
  hub: PushHub | null = activePushHub,
): Promise<PushDispatchOutcome> {
  const outcome: PushDispatchOutcome = { attempted: 0, sent: 0, removed: 0 };
  const sender = hub?.sender;
  if (!sender) return outcome;

  const subscriptions = listPushSubscriptionsForUser(db, notification.recipientId);
  if (subscriptions.length === 0) return outcome;
  const payload = pushPayloadForNotification(notification);

  await Promise.all(
    subscriptions.map(async (subscription) => {
      outcome.attempted += 1;
      let result: Awaited<ReturnType<PushSender["send"]>>;
      try {
        result = await sender.send(subscription, payload);
      } catch {
        // Un sender che lancia è un sender rotto, non un abbonamento scaduto.
        return;
      }
      if (result.ok) {
        outcome.sent += 1;
        return;
      }
      if (result.expired) {
        if (deletePushSubscriptionByEndpoint(db, subscription.endpoint)) {
          outcome.removed += 1;
        }
      }
    }),
  );
  return outcome;
}

/**
 * Il dispatch **vero** da agganciare a `notify()`: fuoco e dimentica, l'errore non esce.
 * Usato da `notify()` quando c'è un hub attivo e nessun `push` iniettato.
 */
export function fireAndForgetPush(
  db: ChatDb,
  notification: NotificationDto,
): void {
  void dispatchNotificationPush(db, notification).catch(() => {});
}
