import { PROTOCOL_VERSION } from "./version";
import { SSE_EVENT_VERSIONS, type SseEvent } from "./sse";
import type { ChatQueueItemDto, ChatQueueSnapshot } from "./queue";

/**
 * Il contratto **leggibile dalla macchina** (ticket 157): la lista degli eventi SSE con la
 * versione che li ha introdotti e i campi di ogni `data`. `shared/src/__tests__/
 * protocolSnapshot.test.ts` confronta `protocolSnapshot()` con uno snapshot scritto a mano.
 *
 * Perché un registro e non un `JSON.stringify` di un payload d'esempio: il payload d'esempio
 * racconta cosa *può* arrivare, il registro racconta cosa **deve** arrivare. I `Record`
 * esaustivi qui sotto sono la parte che non compila se un campo sparisce o viene rinominato
 * — e la sparizione di un campo è esattamente ciò che rompe un client installato che non si
 * può aggiornare.
 *
 * Regola d'uso (docs/spec/10-contratti.md): un campo nuovo **opzionale** è additivo e va
 * nello snapshot con la stessa `PROTOCOL_VERSION`; togliere o rinominare un campo è una
 * rotta nuova o una `-v(N+1)`.
 */

type DataOf<E extends SseEvent["event"]> = Extract<SseEvent, { event: E }>["data"];

/** Ogni campo del tipo deve comparire, e nient'altro: esaustivo nelle due direzioni. */
type Fields<T> = Record<keyof T, true>;

/**
 * I campi di ogni evento. Il tipo mappa su `SseEvent["event"]`, quindi aggiungere un evento
 * a `SseEvent` senza aggiungere la riga qui **non compila**.
 */
const EVENT_DTO_FIELDS: { readonly [K in SseEvent["event"]]: Fields<DataOf<K>> } = {
  turn_start: { turnId: true, userMessageId: true, attachments: true },
  steer_queued: {
    turnId: true,
    userMessageId: true,
    status: true,
    seq: true,
    clientMessageId: true,
  },
  thinking_start: {},
  thinking_delta: { delta: true },
  thinking_end: { content: true },
  tool_start: { toolCallId: true, toolName: true, label: true },
  tool_end: { toolCallId: true, toolName: true, ok: true, summary: true },
  text_delta: { delta: true },
  compaction_start: { reason: true },
  compaction_end: {
    reason: true,
    tokensBefore: true,
    tokensAfter: true,
    aborted: true,
    willRetry: true,
    errorMessage: true,
  },
  hitl_proposed: { action: true },
  attachment_delivered: { attachment: true, turnId: true },
  turn_end: {
    turnId: true,
    assistantMessageId: true,
    seq: true,
    contextTokens: true,
    aborted: true,
    chatTitle: true,
  },
  error: { code: true, message: true },
  queue_changed: { chatId: true, paused: true, waiting: true, items: true },
  delivery_updated: {
    id: true,
    chatId: true,
    text: true,
    clientMessageId: true,
    status: true,
    holdReason: true,
    position: true,
    turnId: true,
    errorCode: true,
    createdAt: true,
    updatedAt: true,
  },
};

/**
 * Un elemento della coda e la sua fotografia: sono gli stessi tipi che viaggiano dentro
 * `delivery_updated` / `queue_changed`, tenuti anche qui perché sono **DTO di rotta** oltre
 * che di evento (`GET /api/chats/:id/queue`).
 */
const QUEUE_ITEM_FIELDS: Fields<ChatQueueItemDto> = EVENT_DTO_FIELDS.delivery_updated;
const QUEUE_SNAPSHOT_FIELDS: Fields<ChatQueueSnapshot> = EVENT_DTO_FIELDS.queue_changed;

export interface ProtocolEventSnapshot {
  name: string;
  /** La versione che ha introdotto l'evento (`@since` in `shared/src/sse.ts`). */
  since: number;
  /** I campi del `data`, ordinati: l'ordine non è contratto, la presenza sì. */
  fields: string[];
}

export interface ProtocolSnapshot {
  protocolVersion: number;
  events: ProtocolEventSnapshot[];
  dtos: Record<string, string[]>;
}

function sortedFields(record: Record<string, true>): string[] {
  return Object.keys(record).sort();
}

/**
 * Fotografia del contratto. Ordina tutto: due esecuzioni devono produrre la stessa stringa,
 * o il test che la confronta fallirebbe a caso.
 */
export function protocolSnapshot(): ProtocolSnapshot {
  const events: ProtocolEventSnapshot[] = Object.entries(SSE_EVENT_VERSIONS)
    .map(([name, since]) => ({
      name,
      since,
      fields: sortedFields(
        EVENT_DTO_FIELDS[name as SseEvent["event"]] as Record<string, true>,
      ),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return {
    protocolVersion: PROTOCOL_VERSION,
    events,
    dtos: {
      ChatQueueItemDto: sortedFields(QUEUE_ITEM_FIELDS as Record<string, true>),
      ChatQueueSnapshot: sortedFields(QUEUE_SNAPSHOT_FIELDS as Record<string, true>),
    },
  };
}

/**
 * Le incoerenze fra `PROTOCOL_VERSION`, la tabella e gli eventi: un evento che dichiara una
 * versione più nuova del protocollo corrente è una dimenticanza (l'evento è stato aggiunto
 * senza alzare il numero), e va vista come un test rosso, non come un dettaglio.
 */
export function protocolVersionViolations(): string[] {
  const violations: string[] = [];
  for (const [name, since] of Object.entries(SSE_EVENT_VERSIONS)) {
    if (since < 1 || !Number.isSafeInteger(since)) {
      violations.push(`${name}: versione non valida (${since})`);
    } else if (since > PROTOCOL_VERSION) {
      violations.push(
        `${name}: introduce v${since}, ma PROTOCOL_VERSION è ${PROTOCOL_VERSION}`,
      );
    }
  }
  return violations;
}
