import {
  isNotificationType,
  type NotificationDto,
  type NotificationLink,
  type NotificationType,
} from "@fuegolab/shared/notifications";
import type { ChatDb } from "../chat/messagesRepo";
import {
  fireAndForgetPush,
  getPushHub,
  type PushDispatch,
} from "../push/dispatch";
import {
  insertNotificationRow,
  isNotificationTypeEnabled,
  linkToColumns,
  toNotificationDto,
} from "./store";

/**
 * `notify()` (ticket 189): **l'unico** modo di creare una notifica, dal Core o da un
 * plugin. Non è una rotta: è una funzione che prende il `db` (il Core passa il suo, un
 * plugin il proprio scoped db) e scrive **solo se** valgono due condizioni:
 *
 * 1. il destinatario **non è presente** su ciò di cui si parla. La presenza è il ticket
 *    190 e qui non esiste ancora: il controllo è **iniettabile** (`PresenceCheck`) e il
 *    default è «nessuno è presente», quindi oggi la notifica si crea sempre. 190 chiama
 *    `setPresenceCheck()` una volta all'avvio e non tocca nient'altro.
 * 2. il **tipo è acceso** nelle preferenze del destinatario (`notification_preferences`,
 *    default: tutti e quattro i tipi accesi). Spento → nessuna riga, non una riga letta.
 *
 * Chi chiama non decide «se»: decide **cosa** è successo. La scelta di zittire (presenza)
 * e di rispettare l'interruttore (preferenze) sta qui dentro, in un posto solo.
 */

export interface NotifyInput {
  /** L'istanza di cui parla la notifica: il destinatario ne è (o era) membro. */
  instanceId: string;
  /** Chi deve vederla. */
  recipientId: string;
  type: NotificationType;
  /** Riga in chiaro, già scritta: la notifica non si compone nella UI. */
  title: string;
  /** Dove porta il click: app, istanza, chat o artefatto. */
  link: NotificationLink;
  /** Chi l'ha causata: un utente, oppure `null` (o assente) per l'agente. */
  actorId?: string | null;
}

/** Su cosa si sta battendo la presenza: il destinatario, l'istanza e il bersaglio del click. */
export interface PresenceTarget {
  recipientId: string;
  instanceId: string;
  link: NotificationLink;
}

/**
 * «Il destinatario è presente su questa cosa?» — `true` = sta già guardando, quindi la
 * notifica **non** si crea. La implementa il ticket 190 (battito del client, in memoria).
 */
export type PresenceCheck = (target: PresenceTarget) => boolean;

/** Default: nessuno è presente → la notifica si crea (comportamento del 189). */
const nobodyIsPresent: PresenceCheck = () => false;

let activePresenceCheck: PresenceCheck = nobodyIsPresent;

/**
 * Collega il controllo di presenza (ticket 190). `null` riporta al default («nessuno è
 * presente»). Vive nel modulo, non nel `Core`, perché `notify()` è una funzione libera
 * chiamata anche dai plugin, che non vedono l'istanza del Core.
 */
export function setPresenceCheck(check: PresenceCheck | null): void {
  activePresenceCheck = check ?? nobodyIsPresent;
}

/** Il controllo in uso: lo legge solo chi deve (test, diagnosi). */
export function getPresenceCheck(): PresenceCheck {
  return activePresenceCheck;
}

export interface NotifyOptions {
  /** Orologio iniettabile (test). Default: `new Date()`. */
  now?: () => Date;
  /** Override **per chiamata** del controllo di presenza: vince su quello globale. */
  presenceCheck?: PresenceCheck;
  /** Generatore di id iniettabile (test). Default: `crypto.randomUUID()`. */
  newId?: () => string;
  /**
   * Recapito del **Web Push** (ticket 193), iniettabile: nei test si passa un finto e si
   * guarda se e quante volte è stato chiamato, senza toccare la rete. Assente → l'hub
   * attivo (`setPushHub`), se c'è; nessun hub → nessun push (VAPID non configurate).
   */
  push?: PushDispatch;
}

/**
 * Crea la notifica, se c'è da crearla. Restituisce la riga scritta (come DTO), oppure
 * `null` quando una delle due condizioni la zittisce: chiamare `notify()` non è un
 * errore, è un tentativo.
 *
 * Un input malformato (tipo sconosciuto, link senza il suo id, titolo vuoto) **lancia**:
 * è un bug di chi chiama, non un fatto da nascondere.
 *
 * La riga viene scritta anche se il destinatario non è (più) membro dell'istanza: in quel
 * caso non la vedrà mai (il filtro di appartenenza è in lettura) — la notifica di
 * rimozione è per chi c'era.
 */
export function notify(
  db: ChatDb,
  input: NotifyInput,
  options: NotifyOptions = {},
): NotificationDto | null {
  assertNotifyInput(input);

  const isPresent = options.presenceCheck ?? activePresenceCheck;
  if (isPresent({ recipientId: input.recipientId, instanceId: input.instanceId, link: input.link })) {
    return null;
  }
  if (!isNotificationTypeEnabled(db, input.recipientId, input.type)) {
    return null;
  }

  const now = (options.now ?? (() => new Date()))();
  const id = (options.newId ?? (() => crypto.randomUUID()))();
  const link = linkToColumns(input.link);

  const row = insertNotificationRow(db, {
    id,
    instanceId: input.instanceId,
    recipientId: input.recipientId,
    type: input.type,
    title: input.title,
    ...link,
    actorId: input.actorId ?? null,
    createdAt: now,
    readAt: null,
  });
  const dto = toNotificationDto(row);
  // Il push parte **solo** qui: la riga esiste, quindi presenza e preferenze hanno già
  // detto sì. Fuori da qui non c'è modo di mandare un push per una notifica zittita.
  const push = options.push;
  if (push) {
    try {
      void Promise.resolve(push(db, dto)).catch(() => {});
    } catch {
      // Un recapito che lancia non deve trasformare una notifica scritta in un errore.
    }
  } else if (getPushHub()?.sender) {
    fireAndForgetPush(db, dto);
  }
  return dto;
}

function assertNotifyInput(input: NotifyInput): void {
  if (!input.instanceId) throw new Error("notify(): instanceId obbligatorio");
  if (!input.recipientId) throw new Error("notify(): recipientId obbligatorio");
  if (!isNotificationType(input.type)) {
    throw new Error(`notify(): tipo di notifica sconosciuto "${String(input.type)}"`);
  }
  if (typeof input.title !== "string" || input.title.trim() === "") {
    throw new Error("notify(): title obbligatorio");
  }
  assertLink(input.link);
}

/** Le varianti valide sono quelle di `NotificationLink`: ognuna con i suoi id. */
function assertLink(link: NotificationLink): void {
  const invalid = (reason: string): never => {
    throw new Error(`notify(): link non valido — ${reason}`);
  };
  if (!link || typeof link !== "object") invalid("manca il link");
  if (typeof link.appId !== "string" || link.appId.trim() === "") {
    invalid("appId obbligatorio in ogni variante");
  }
  switch (link.kind) {
    case "app":
    case "instance":
      return;
    case "chat":
      if (typeof link.chatId !== "string" || link.chatId.trim() === "") {
        invalid("kind 'chat' richiede chatId");
      }
      return;
    case "artifact":
      if (typeof link.artifactId !== "string" || link.artifactId.trim() === "") {
        invalid("kind 'artifact' richiede artifactId");
      }
      return;
    default:
      invalid(`kind sconosciuto "${String((link as { kind?: unknown }).kind)}"`);
  }
}
