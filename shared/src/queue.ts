/**
 * Coda durevole per chat (ticket 152).
 *
 * Un messaggio che arriva mentre la chat lavora non è più un `409`: è una riga in
 * `chat_queue` con uno stato pubblico, una posizione in fila e un motivo di attesa. Il
 * vocabolario vive qui perché lo leggono il server (la rotta e il drain), la PWA (il
 * badge in composer) e la CLI (`fuego`): un nome di stato è un contratto, non un dettaglio
 * di implementazione.
 *
 * `interrupted` esiste separatamente da `failed`: un riavvio del processo interrompe un
 * turno senza che il lavoro sia sbagliato, e il client deve poterlo dire.
 */
export const CHAT_QUEUE_STATUSES = [
  "queued",
  "starting",
  "running",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export type ChatQueueStatus = (typeof CHAT_QUEUE_STATUSES)[number];

/** Stati in cui l'elemento aspetta il suo turno: sono quelli che hanno una `position`. */
export const CHAT_QUEUE_WAITING_STATUSES = ["queued", "starting"] as const;

export type ChatQueueWaitingStatus = (typeof CHAT_QUEUE_WAITING_STATUSES)[number];

/**
 * Perché un elemento non è partito. **Non** è un errore: l'elemento resta `queued` e il
 * turno non nasce. Sono i due motivi che il server sa distinguere in questa iterazione;
 * `paused` è la pausa esplicita della chat, `server-busy` il tetto globale di turni
 * simultanei (`MAX_CONCURRENT_TURNS`).
 */
export const CHAT_QUEUE_HOLD_REASONS = ["paused", "server-busy"] as const;

export type ChatQueueHoldReason = (typeof CHAT_QUEUE_HOLD_REASONS)[number];

/** Tetto per chat: oltre, `429` con il numero — mai una crescita illimitata. */
export const MAX_CHAT_QUEUE_ITEMS = 50;

/**
 * Un elemento della coda come lo vede il client.
 *
 * `position` è la posizione **in fila**: `1` è il prossimo a partire, `null` quando
 * l'elemento non aspetta più (sta girando o è finito). Non è un id e non è stabile nel
 * tempo: la fila avanza, quindi due letture possono dare numeri diversi per lo stesso
 * elemento — è proprio quello che serve mostrare.
 */
export interface ChatQueueItemDto {
  id: string;
  chatId: string;
  text: string;
  clientMessageId: string | null;
  status: ChatQueueStatus;
  holdReason: ChatQueueHoldReason | null;
  position: number | null;
  turnId: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Fotografia della coda di una chat (`queue_changed` la trasporta intera). */
export interface ChatQueueSnapshot {
  chatId: string;
  /** `true` = drain fermo: gli elementi restano `queued` con `holdReason = "paused"`. */
  paused: boolean;
  /** Quanti elementi aspettano davvero (esclusi quelli già partiti). */
  waiting: number;
  items: ChatQueueItemDto[];
}
