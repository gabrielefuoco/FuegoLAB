import { and, eq, inArray } from "drizzle-orm";
import type { ChatQueueHoldReason, ChatQueueStatus } from "@fuegolab/shared/queue";
import { chatQueue, chatSessions, chatTurns } from "../db/schema";
import type { ProviderHost } from "../providers/types";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import type { BackendAppDefinition } from "../registry/types";
import { runHeadlessTurn } from "./headlessTurn";
import type { ChatDb } from "./messagesRepo";
import {
  chatsWithWaitingItems,
  claimNextQueueItem,
  finishQueueItem,
  holdWaitingItems,
  markQueueItemRunning,
  readQueueSnapshot,
  requeueOrphanedStarters,
  revertQueueItemToQueued,
  type QueueRow,
} from "./queue";import { publishDeliveryUpdated, publishQueueChanged } from "./queueEvents";
import { findRunningTurn, startDurableTurn } from "./turns";
import { makeChatTitle } from "./prompt";
import { HITL_NO_ANSWER, hitlPolicyForQueueItem } from "./hitlPolicy";

/**
 * Il **drain** della coda (ticket 152): il pezzo che rende la coda qualcosa di più di una
 * tabella.
 *
 * Regola d'oro: niente polling. Il drain è una funzione chiamata **esplicitamente** nel
 * punto in cui il turno finisce (il `finally` della rotta, come il `release` della
 * sessione) e all'avvio del processo. Un elemento in coda non ha un timer: aspetta il
 * prossimo evento che libera la chat.
 *
 * Ordine dei controlli, e perché:
 *
 * 1. **riconciliazione** — un elemento `running` il cui turno è già terminale (processo
 *    morto fra la scrittura del turno e quella dell'elemento) viene chiuso con l'esito del
 *    turno; un `starting` senza turno torna `queued` (mai `failed`);
 * 2. **pausa** — la chat ferma la coda: gli elementi restano `queued` con
 *    `holdReason = "paused"`;
 * 3. **chat occupata** — c'è un `running`: non si accoda niente e non si tocca niente; il
 *    prossimo drain (fine di quel turno) riparte da qui;
 * 4. **tetto globale** — `getActiveTurnCount() >= maxConcurrentTurns`: gli elementi
 *    restano `queued` con `holdReason = "server-busy"`. **Nessun turno nasce `failed`**:
 *    è la differenza fra "aspetta" e "è andata male" (ticket 142 → 152);
 * 5. **claim** — `queued → starting` atomico, poi turno durevole e turno headless, in
 *    sequenza: il secondo elemento parte quando il primo ha finito.
 *
 * Un solo drain per chat alla volta **nel processo** (`draining`): due chiamate concorrenti
 * sullo stesso chatId non devono aprire due turni. Fra processi diversi l'arbitro resta il
 * mutex del DB (`uq_turns_single_running_per_chat`).
 */
export interface QueueDrainDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
  /** Iniettabile nei test che non vogliono una sessione vera. */
  runTurn?: typeof runHeadlessTurn;
}

export interface QueueDrainResult {
  /** Quanti elementi sono diventati un turno in questa passata. */
  started: number;
  /** Perché il drain si è fermato, se non ha svuotato la fila. */
  hold: ChatQueueHoldReason | "chat-busy" | "empty" | "draining" | "paused" | "done";
}

const draining = new Set<string>();
/**
 * Chat per cui è arrivata una chiamata a `drainChatQueue` mentre un drain era in corso.
 * Il drain attivo la ricontrolla prima di uscire: senza, la chiamata scartata con
 * `hold: "draining"` lascerebbe l'elemento appena accodato orfano in `queued`.
 */
const rerunRequested = new Set<string>();

/** `true` se un drain è in corso su questa chat in questo processo (diagnostica e test). */
export function isDrainingQueue(chatId: string): boolean {
  return draining.has(chatId);
}

/** Solo per i test: dimentica i drain in corso (nessuno stato persistente). */
export function resetQueueDrainState(): void {
  draining.clear();
  rerunRequested.clear();
}

interface ChatRow {
  id: string;
  userId: string;
  appId: string;
  agentId: string;
  title: string;
  paused: boolean;
}

function readChat(db: ChatDb, chatId: string): ChatRow | null {
  const row = db
    .select({
      id: chatSessions.id,
      userId: chatSessions.userId,
      appId: chatSessions.appId,
      agentId: chatSessions.agentId,
      title: chatSessions.title,
      paused: chatSessions.queuePaused,
    })
    .from(chatSessions)
    .where(eq(chatSessions.id, chatId))
    .get();
  return row ?? null;
}

/**
 * Mappa l'esito del turno sullo stato dell'elemento. `completed` non è l'unico esito
 * possibile e gli altri non sono tutti uguali: `interrupted` (timeout) non è un lavoro
 * sbagliato, `cancelled` (stop della persona) nemmeno.
 *
 * `completed` + `HITL_NO_ANSWER` (ticket 153) è l'eccezione che vale la pena leggere: il
 * turno dell'agente è finito bene, ma un run di routine **non poteva** aspettare la
 * conferma di una persona, quindi il lavoro è fallito per una ragione che non è un errore
 * del modello. L'elemento lo dice con il suo `error_code`, così il run lo proietta uguale.
 */
function outcomeOfTurn(
  status: "running" | "completed" | "aborted" | "failed",
  errorCode: string | null,
): { status: Extract<ChatQueueStatus, "completed" | "failed" | "cancelled" | "interrupted">; errorCode: string | null } {
  if (status === "completed") {
    return errorCode === HITL_NO_ANSWER
      ? { status: "failed", errorCode: HITL_NO_ANSWER }
      : { status: "completed", errorCode: null };
  }
  if (status === "failed") return { status: "failed", errorCode };
  return errorCode === "TURN_TIMEOUT"
    ? { status: "interrupted", errorCode }
    : { status: "cancelled", errorCode: errorCode ?? "USER_ABORT" };
}

/**
 * Riconciliazione: chiude gli elementi il cui turno è finito e rimette in fila i
 * `starting` rimasti senza turno. Non apre niente.
 */
export function reconcileQueue(db: ChatDb, chatId: string, now = new Date()): number {
  const open = db
    .select()
    .from(chatQueue)
    .where(
      and(
        eq(chatQueue.chatId, chatId),
        inArray(chatQueue.status, ["starting", "running"]),
      ),
    )
    .all();

  let closed = 0;
  for (const item of open) {
    if (item.status === "starting" && !item.turnId) {
      // Claim senza turno: processo morto in mezzo. Torna in testa, non `failed`.
      revertQueueItemToQueued(db, { itemId: item.id, now });
      continue;
    }
    if (!item.turnId) continue;
    const turn = db
      .select({
        status: chatTurns.status,
        errorCode: chatTurns.errorCode,
      })
      .from(chatTurns)
      .where(eq(chatTurns.id, item.turnId))
      .get();

    if (!turn) {
      // Turno sparito (chat cancellata a metà): l'elemento non può restare appeso.
      finishQueueItem(db, {
        itemId: item.id,
        status: "failed",
        errorCode: "PROVIDER_ERROR",
        now,
      });
      closed += 1;
      continue;
    }
    if (turn.status === "running") continue;

    const outcome = outcomeOfTurn(turn.status, turn.errorCode);
    finishQueueItem(db, {
      itemId: item.id,
      status: outcome.status,
      errorCode: outcome.errorCode,
      now,
    });
    closed += 1;
  }

  return closed;
}

function refreshItem(db: ChatDb, itemId: string): QueueRow | null {
  return db.select().from(chatQueue).where(eq(chatQueue.id, itemId)).get() ?? null;
}

/**
 * Prova a far partire il prossimo elemento in fila. **Una** passata: chi chiama decide se
 * ripetere (il drain lo fa in loop finché la fila non si svuota o un hold lo ferma).
 */
async function drainOnce(
  deps: QueueDrainDeps,
  chatId: string,
): Promise<{ result: QueueDrainResult }> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const runTurn = deps.runTurn ?? runHeadlessTurn;

  reconcileQueue(db, chatId, now());

  const chat = readChat(db, chatId);
  if (!chat) return { result: { started: 0, hold: "empty" } };

  if (chat.paused) {
    const held = holdWaitingItems(db, { chatId, reason: "paused", now: now() });
    if (held > 0) publishQueueChanged(db, chatId);
    return { result: { started: 0, hold: "paused" } };
  }

  if (findRunningTurn(db, chatId)) {
    // La chat lavora: gli elementi restano in fila senza motivo di attesa. Il drain del
    // turno in corso (o quello della coda) riparte da qui.
    const cleared = holdWaitingItems(db, { chatId, reason: null, now: now() });
    if (cleared > 0) publishQueueChanged(db, chatId);
    return { result: { started: 0, hold: "chat-busy" } };
  }

  if (deps.sessionHost.getActiveTurnCount() >= deps.sessionHost.maxConcurrentTurns) {
    // Tetto globale: si aspetta, non si fallisce. Nessun turno nasce `failed` con
    // `PROVIDER_BUSY` per colpa di un altro turno.
    const held = holdWaitingItems(db, { chatId, reason: "server-busy", now: now() });
    if (held > 0) publishQueueChanged(db, chatId);
    return { result: { started: 0, hold: "server-busy" } };
  }

  const item = claimNextQueueItem(db, { chatId, now: now() });
  if (!item) {
    // Fila vuota: nessun evento. Un `queue_changed` a coda vuota sarebbe rumore su ogni
    // turno finito, e i client esistenti non devono vedere eventi in più senza motivo.
    return { result: { started: 0, hold: "empty" } };
  }

  const turnId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const isSlaveWake = item.clientMessageId?.startsWith("slave:") ?? false;
  const isHitlWake = item.clientMessageId?.startsWith("hitl:") ?? false;
  // Evento di sistema a un agente (ticket 229): né la richiesta (già hidden) né la
  // risposta compaiono nel thread — l'utente lo viene a sapere dalla notifica.
  const isEventWake = item.clientMessageId?.startsWith("event:") ?? false;
  const isWake = isSlaveWake || isHitlWake || isEventWake;
  const started = startDurableTurn(db, {
    turnId,
    chatId,
    userId: chat.userId,
    // L'autore del messaggio è chi l'ha accodato (ticket 173), non il titolare della chat.
    authorId: item.userId,
    messageId,
    content: item.text,
    clientMessageId: item.clientMessageId,
    // Il risveglio (slave in background o attesa HITL) non è una nuova richiesta della
    // persona: non deve far scadere altre card HITL che sta ancora guardando (QA giro 3, D1).
    // Ogni risveglio resta hidden in chat_messages: non è una bolla utente in UI ed è solo
    // la contabilità del turno; il titolo non viene mai preso dal testo del risveglio.
    ...(isWake ? { keepPending: true, hidden: true } : {}),
    ...(!isWake && chat.title === "Nuova chat"
      ? { title: makeChatTitle(item.text) }
      : {}),
    now: now(),
  });

  if (!started.ok) {
    // Corsa persa (un altro percorso ha aperto il turno): l'elemento torna in testa.
    revertQueueItemToQueued(db, { itemId: item.id, now: now() });
    publishQueueChanged(db, chatId);
    return { result: { started: 0, hold: "chat-busy" } };
  }

  markQueueItemRunning(db, { itemId: item.id, turnId, now: now() });
  const running = refreshItem(db, item.id);
  if (running) publishDeliveryUpdated(db, running);
  publishQueueChanged(db, chatId);

  await runTurn(
    { db, sessionHost: deps.sessionHost, getApp: deps.getApp, dataDir: deps.dataDir },
    {
      userId: chat.userId,
      // Chi ha accodato il messaggio è l'autore del turno (ticket 174): la proposta
      // HITL che nasce qui porta il suo nome.
      authorId: item.userId,
      appId: chat.appId,
      agentId: chat.agentId,
      chatId,
      chatTitle: chat.title,
      turnId,
      assistantMessageId: crypto.randomUUID(),
      content: item.text,
      /**
       * Chi decide la politica è **l'origine dell'elemento**, non chi chiama il drain
       * (ticket 153): un run di routine non aspetta una persona, un messaggio accodato da
       * una persona sì. Vedi `./hitlPolicy.ts` per il perché di questa forma.
       */
      hitlPolicy: hitlPolicyForQueueItem(db, item.id),
      /** Risveglio: in Pi parte come messaggio custom, non come prompt utente. */
      ...(isWake ? { wake: true } : {}),
      /** Evento: anche la bolla dell'assistente resta fuori dal thread. */
      ...(isEventWake ? { hidden: true } : {}),
    },
  );

  const turn = db
    .select({ status: chatTurns.status, errorCode: chatTurns.errorCode })
    .from(chatTurns)
    .where(eq(chatTurns.id, turnId))
    .get();

  const outcome = turn
    ? outcomeOfTurn(turn.status, turn.errorCode)
    : { status: "failed" as const, errorCode: "PROVIDER_ERROR" };

  finishQueueItem(db, {
    itemId: item.id,
    status: outcome.status,
    errorCode: outcome.errorCode,
    turnId,
    now: now(),
  });

  const finished = refreshItem(db, item.id);
  if (finished) publishDeliveryUpdated(db, finished);
  publishQueueChanged(db, chatId);

  return { result: { started: 1, hold: "done" } };
}

/**
 * Il drain completo di una chat: ripete finché la fila si svuota o qualcosa lo ferma.
 * Non lancia mai: è chiamato in `void` da un `finally`, quindi ogni errore finirebbe in una
 * promise rifiutata e invisibile.
 */
export async function drainChatQueue(
  deps: QueueDrainDeps,
  chatId: string,
): Promise<QueueDrainResult> {
  if (draining.has(chatId)) {
    // Il drain attivo è ancora dentro il suo ciclo: gli si chiede un altro giro prima di
    // uscire. Senza questo flag la chiamata verrebbe scartata e l'elemento appena
    // accodato (es. wake di uno slave) resterebbe `queued` fino al prossimo evento.
    rerunRequested.add(chatId);
    return { started: 0, hold: "draining" };
  }
  draining.add(chatId);

  let started = 0;
  let lastHold: QueueDrainResult["hold"] = "done";
  try {
    for (;;) {
      rerunRequested.delete(chatId);
      let failed = false;
      try {
        for (;;) {
          const { result } = await drainOnce(deps, chatId);
          started += result.started;
          lastHold = result.hold;
          if (result.hold !== "done") break;
        }
      } catch {
        // DB chiuso, sessione che non apre: la coda resta com'è e il prossimo drain riprova.
        lastHold = "done";
        failed = true;
      }
      // Un'altra chiamata è arrivata mentre questo drain era in corso (e aveva già
      // ritornato `draining`): si fa un altro giro prima di liberare la chat.
      if (failed || !rerunRequested.has(chatId)) break;
    }
  } finally {
    draining.delete(chatId);
    rerunRequested.delete(chatId);
  }

  return { started, hold: lastHold };
}

/**
 * Recovery all'avvio: i `starting` senza turno tornano in fila e ogni chat con elementi in
 * attesa viene drenata. È il pezzo che rende la coda **durevole**: senza, un deploy durante
 * un turno lascerebbe i messaggi accodati fermi per sempre.
 */
export function recoverQueueOnBoot(deps: QueueDrainDeps): {
  requeued: number;
  chats: string[];
} {
  const { db } = deps;
  const requeued = requeueOrphanedStarters(db);
  const chats = chatsWithWaitingItems(db);
  for (const chatId of chats) {
    void drainChatQueue(deps, chatId);
  }
  return { requeued, chats };
}

/** La fotografia della coda, per la rotta `GET /chats/:id/queue`. */
export function queueSnapshotFor(db: ChatDb, chatId: string) {
  return readQueueSnapshot(db, chatId);
}

/**
 * A turno finito: la coda di questa chat riparte, e ripartono anche le chat che aspettavano
 * il **tetto globale**. Il `server-busy` è l'unico hold la cui ragione vive fuori dalla
 * chat (un altro turno, un'altra conversazione): senza questo giro, la chat B resterebbe
 * ferma per sempre dopo che la chat A ha liberato lo slot — è il rischio "la coda che non
 * drena mai" scritto nel ticket.
 */
export function afterTurnDrain(deps: QueueDrainDeps, chatId: string): void {
  void drainChatQueue(deps, chatId);

  const { db } = deps;
  let held: string[] = [];
  try {
    held = db
      .select({ chatId: chatQueue.chatId })
      .from(chatQueue)
      .where(
        and(eq(chatQueue.status, "queued"), eq(chatQueue.holdReason, "server-busy")),
      )
      .groupBy(chatQueue.chatId)
      .all()
      .map((row) => row.chatId);
  } catch {
    return;
  }

  for (const otherChatId of held) {
    if (otherChatId === chatId) continue;
    void drainChatQueue(deps, otherChatId);
  }
}
