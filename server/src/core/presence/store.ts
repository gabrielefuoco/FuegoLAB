import type { NotificationLink } from "@fuegolab/shared/notifications";
import type { PresenceTarget } from "../notifications/notify";

/**
 * La **presenza** (ticket 190): dove sta guardando ciascuno, in questo momento.
 *
 * Vive **in memoria del processo** — niente tabella, niente migration: è stato effimero, e
 * a un riavvio si riparte con la presenza vuota (che è il default sicuro: si notifica).
 *
 * Due regole non negoziabili:
 *
 * 1. **vince l'ultimo battito** — per utente c'è una sola voce: l'ultima vista dichiarata
 *    dal client (anche da un altro dispositivo) sostituisce la precedente;
 * 2. **la presenza scade da sola** — un battito più vecchio del TTL non conta più. Non
 *    serve un timer: la scadenza si legge al momento della domanda (`get`), così il TTL
 *    non dipende da un orologio di sfondo e i test lo attraversano con un orologio finto.
 *
 * Il rischio è asimmetrico (vedi il ticket): un battito perso fa nascere una notifica in
 * più (male minore); una presenza che resta accesa per errore **perde** una notifica
 * (peggio). Per questo il TTL è corto (45 s: due battiti del client a 20 s, uno perso lo
 * si perdona) e il confronto col bersaglio è **stretto** (stessa chat, stesso artefatto,
 * stessa istanza), mai «stessa app» per un link che punta all'app.
 */

/**
 * Quanto dura un battito, in millisecondi. Il client ribatte ogni 20 s
 * (`web/src/core/presence/heartbeat.ts`): 45 s tollera un battito perso e lascia la
 * presenza spenta entro tre quarti di minuto da quando la tab va in background.
 */
export const PRESENCE_TTL_MS = 45_000;

/**
 * Il **battito** che il client manda a `POST /api/presence` (la stessa forma sta in
 * `web/src/core/presence/beat.ts`: sono due lati del filo, non un tipo condiviso perché
 * il web non importa dal server).
 *
 * `appId` c'è sempre; `instanceId`, `chatId`, `artifactId` ci sono quando la vista li
 * conosce. Non è il `NotificationLink` (che è un'unica variante per volta): il battito è
 * il **contesto intero** di dove si è — essere in una chat di un'istanza significa anche
 * essere in quell'istanza e in quell'app, e la soppressione confronta il campo giusto.
 */
export interface PresenceBeat {
  appId: string;
  instanceId?: string;
  chatId?: string;
  artifactId?: string;
}

/** L'ultimo battito di un utente, con il suo istante (epoch ms). */
export interface PresenceEntry {
  beat: PresenceBeat;
  at: number;
}

export interface PresenceStoreOptions {
  /** TTL del battito, in ms. Default: `PRESENCE_TTL_MS`. */
  ttlMs?: number;
  /** Orologio iniettabile (test). Default: `new Date()`. */
  now?: () => Date;
}

export class PresenceStore {
  readonly ttlMs: number;
  private readonly now: () => Date;
  private readonly beats = new Map<string, PresenceEntry>();

  constructor(options: PresenceStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? PRESENCE_TTL_MS;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Registra l'ultimo battito di un utente: **vince l'ultimo**, anche se arriva da un
   * altro dispositivo. Si copiano solo i campi valorizzati (niente `undefined` in giro).
   */
  beat(userId: string, input: PresenceBeat): void {
    const beat: PresenceBeat = { appId: input.appId };
    if (input.instanceId) beat.instanceId = input.instanceId;
    if (input.chatId) beat.chatId = input.chatId;
    if (input.artifactId) beat.artifactId = input.artifactId;
    this.beats.set(userId, { beat, at: this.now().getTime() });
  }

  /** L'ultimo battito **non scaduto** dell'utente, oppure `null` (nessun battito, o scaduto). */
  get(userId: string): PresenceEntry | null {
    const entry = this.beats.get(userId);
    if (!entry) return null;
    if (this.now().getTime() - entry.at >= this.ttlMs) {
      // Scaduta: si butta via mentre si legge. Nessun timer, nessuna tabella.
      this.beats.delete(userId);
      return null;
    }
    return entry;
  }

  /**
   * Il `PresenceCheck` di `notify()` (ticket 189): `true` = il destinatario sta già
   * guardando ciò di cui parla la notifica, quindi la riga **non nasce**.
   *
   * È una funzione legata all'istanza (proprietà freccia): si passa direttamente a
   * `setPresenceCheck(presence.isPresent)` e la sua identità è stabile.
   */
  readonly isPresent = (target: PresenceTarget): boolean => {
    const entry = this.get(target.recipientId);
    if (!entry) return false;
    return beatCoversTarget(entry.beat, target);
  };

  /** Solo per diagnosi e test: quanti utenti hanno un battito in mappa (anche scaduto). */
  size(): number {
    return this.beats.size;
  }

  /** Svuota tutto (test, o un core che si spegne). */
  clear(): void {
    this.beats.clear();
  }
}

/**
 * «Il battito copre il bersaglio della notifica?» — la regola di soppressione, pura.
 *
 * | link della notifica | è presente se…                                   |
 * | -------------------- | ------------------------------------------------- |
 * | `chat`               | il battito è su **quella chat** (stessa app)      |
 * | `artifact`           | il battito è su **quell'artefatto** (stessa app)  |
 * | `instance`           | il battito è in **quell'istanza** (stessa app)    |
 * | `app`                | **mai**                                           |
 *
 * `app` non si sopprime di proposito: il battito porta sempre l'app, quindi zittire su
 * «stessa app» vorrebbe dire zittire ogni notifica finché si è da qualche parte in
 * quell'app — e una notifica che punta all'app (per esempio la rimozione da un'istanza)
 * è proprio quella che non si può perdere. Perdere una notifica è il male peggiore.
 */
export function beatCoversTarget(beat: PresenceBeat, target: PresenceTarget): boolean {
  const link: NotificationLink = target.link;
  if (beat.appId !== link.appId) return false;
  switch (link.kind) {
    case "chat":
      return beat.chatId === link.chatId;
    case "artifact":
      return beat.artifactId === link.artifactId;
    case "instance":
      return beat.instanceId === target.instanceId;
    case "app":
      return false;
  }
}
