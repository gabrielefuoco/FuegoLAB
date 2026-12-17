import fs from "node:fs";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { db as defaultDb } from "../db/client";
import { chatMessages, chatSessions, chatTurns } from "../db/schema";
import { finalizeChatMessageWithSeq } from "../chat/messagesRepo";
import { findRunningTurn } from "../chat/turns";
import {
  buildPiSessionPath,
  getDataDir,
  sessionsDirFor,
} from "../pi/paths";
import type { ProviderHost } from "../providers/types";
import type { BackendAgentDefinition, BackendAppDefinition } from "../registry/types";
import { runHeadlessTurn } from "../chat/headlessTurn";
import type { HeadlessTurnDeps, HeadlessTurnInput } from "../chat/headlessTurn";
import { ensureDefaultInstance } from "../instances/store";
import { canAccessChat } from "../instances/access";

/**
 * Il **delivery** dell'automazione (ticket 151).
 *
 * Il ticket lo chiama «id pubblico del lavoro»: qui un delivery **è** il turno. Non
 * esiste una seconda entità, quindi `deliveryId === chat_turns.id`. La coda del ticket
 * `152` potrà aggiungere una `position` senza cambiare questo contratto, e il turno
 * resta l'unica fonte di verità (lettura, stato, esito, messaggio finale).
 *
 * Gli stati sono quelli del turno, con i nomi del contratto esterno:
 *
 * | `chat_turns.status` | `errorCode`     | `delivery.status` |
 * | ------------------- | --------------- | ----------------- |
 * | `running`           | —               | `running`         |
 * | `completed`         | —               | `completed`       |
 * | `failed`            | qualsiasi       | `failed`          |
 * | `aborted`           | `TURN_TIMEOUT`  | `interrupted`     |
 * | `aborted`           | altro           | `cancelled`       |
 */
export type DeliveryStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

/**
 * La chiave di uno script non deve collidere con quella di un client della PWA nello stesso
 * `(chat_id, client_message_id)`: si antepone `automation:`. Stessa spaziatura che fa
 * OpenBot (`automation:` davanti al `clientMessageId`), stesso motivo.
 */
export const AUTOMATION_KEY_PREFIX = "automation:";
/** Finestra di idempotenza: oltre, la stessa chiave è lavoro nuovo (regola 6). */
export const AUTOMATION_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

export function automationKey(clientMessageId: string): string {
  return `${AUTOMATION_KEY_PREFIX}${clientMessageId}`;
}

export type AutomationDb = typeof defaultDb;

export interface AutomationMessageRow {
  id: string;
  chatId: string;
  turnId: string;
  createdAt: Date;
}

/**
 * La ricevuta di un invio già accettato, **dentro la finestra di 24h**.
 *
 * Non c'è nessuna tabella di idempotenza (vedi `docs/automation.md`): la chiave è
 * `chat_messages.client_message_id`, che esiste dal ticket 122 con l'indice unico
 * parziale `(chat_id, client_message_id)`, e l'esito è `chat_messages.turn_id`, cioè il
 * delivery. La finestra è un predicato nella query, non una colonna TTL.
 */
export function findAutomationMessage(
  db: AutomationDb,
  params: {
    userId: string;
    appId: string;
    agentId: string;
    clientMessageId: string;
    /**
     * L'istanza della porta (ticket 210): con un'istanza la chiave è dell'istanza, non
     * dell'autore — due membri che usano la stessa `clientMessageId` sono lo stesso invio.
     */
    instanceId?: string | null;
    now?: Date;
  },
): AutomationMessageRow | null {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - AUTOMATION_IDEMPOTENCY_WINDOW_MS);

  const row = db
    .select({
      id: chatMessages.id,
      chatId: chatMessages.chatId,
      turnId: chatMessages.turnId,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .innerJoin(chatSessions, eq(chatSessions.id, chatMessages.chatId))
    .where(
      and(
        params.instanceId
          ? eq(chatSessions.instanceId, params.instanceId)
          : eq(chatSessions.userId, params.userId),
        eq(chatSessions.appId, params.appId),
        eq(chatSessions.agentId, params.agentId),
        eq(chatMessages.clientMessageId, params.clientMessageId),
        gte(chatMessages.createdAt, since),
      ),
    )
    .orderBy(asc(chatMessages.createdAt))
    .limit(1)
    .get();

  return row ?? null;
}

/**
 * Scadenza **pigra** della chiave (come `forgetIdempotencyKeys("user-send:", now - 24h)`
 * di OpenBot): non esiste una colonna TTL e nessuno sweep. Prima di inserire la stessa
 * chiave in una chat si azzera il riferimento delle righe più vecchie della finestra, così
 * l'indice unico non rifiuta un lavoro nuovo solo perché un giorno fa è passato lo stesso
 * script. Il messaggio resta: si azzera la chiave, mai la riga.
 */
export function releaseExpiredAutomationKey(
  db: AutomationDb,
  params: { chatId: string; clientMessageId: string; now?: Date },
): number {
  const now = params.now ?? new Date();
  const before = new Date(now.getTime() - AUTOMATION_IDEMPOTENCY_WINDOW_MS);
  return db
    .update(chatMessages)
    .set({ clientMessageId: null })
    .where(
      and(
        eq(chatMessages.chatId, params.chatId),
        eq(chatMessages.clientMessageId, params.clientMessageId),
        sql`${chatMessages.createdAt} < ${before.getTime()}`,
      ),
    )
    .returning({ id: chatMessages.id })
    .all().length;
}

export interface AutomationChatRow {
  id: string;
  title: string;
  appId: string;
  agentId: string;
}

/**
 * La chat in cui parla lo script: la più recente **aperta** di quell'agente, creata al
 * primo uso.
 *
 * Riusare la chat dell'agente (invece di crearne una per invocazione) è la scelta che rende
 * sensata la porta: un messaggio di un cron compare nella stessa conversazione che la
 * persona vede nella PWA, e `409 CHAT_BUSY` significa qualcosa (la persona sta parlando con
 * quell'agente; la coda è il ticket `152`). Non si toccano le chat archiviate: uno script
 * non riapre una conversazione che l'utente ha chiuso.
 */
export function findOrCreateAutomationChat(
  db: AutomationDb,
  params: {
    userId: string;
    appId: string;
    agentId: string;
    /**
     * L'istanza scelta dalla porta (ticket 210): la chat dell'agente è **dell'istanza**
     * (condivisa fra i membri), non dell'autore. Senza istanza resta il comportamento
     * storico per autore (`userId`), per i chiamanti legacy e le app senza istanze.
     */
    instanceId?: string | null;
    dataDir?: string | undefined;
    now?: Date;
  },
): AutomationChatRow {
  const existing = db
    .select({
      id: chatSessions.id,
      title: chatSessions.title,
      appId: chatSessions.appId,
      agentId: chatSessions.agentId,
    })
    .from(chatSessions)
    .where(
      and(
        params.instanceId
          ? eq(chatSessions.instanceId, params.instanceId)
          : eq(chatSessions.userId, params.userId),
        eq(chatSessions.appId, params.appId),
        eq(chatSessions.agentId, params.agentId),
        eq(chatSessions.archived, false),
      ),
    )
    .orderBy(desc(chatSessions.updatedAt))
    .limit(1)
    .get();

  if (existing) return existing;

  const id = crypto.randomUUID();
  const now = params.now ?? new Date();
  const resolvedInstanceId =
    params.instanceId ??
    ensureDefaultInstance(db, {
      userId: params.userId,
      appId: params.appId,
      now,
    })?.id ??
    null;
  const sessionsDir = sessionsDirFor(
    params.userId,
    params.appId,
    params.agentId,
    id,
    params.dataDir ? getDataDir(params.dataDir) : undefined,
  );
  fs.mkdirSync(sessionsDir, { recursive: true });

  db.insert(chatSessions)
    .values({
      id,
      userId: params.userId,
      appId: params.appId,
      agentId: params.agentId,
      instanceId: resolvedInstanceId,
      title: "Nuova chat",
      piSessionPath: buildPiSessionPath(params.userId, params.appId, params.agentId, id),
      archived: false,
      lastContextTokens: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { id, title: "Nuova chat", appId: params.appId, agentId: params.agentId };
}

export interface DeliveryReadResult {
  status: DeliveryStatus;
  turnId: string;
  error: { code: string; message: string } | null;
  answer: string | null;
  chatId: string;
}

/**
 * Lettura dell'esito: **non consuma quota e non scrive niente**.
 *
 * `answer` è l'ultimo messaggio dell'assistente del turno, e resta `null` finché il turno
 * non è finito. Con più messaggi accodati (ticket `152`) due delivery possono leggere la
 * stessa `answer`: è il limite dichiarato nel ticket, non una svista.
 */
export function readDelivery(
  db: AutomationDb,
  params: { userId: string; deliveryId: string },
): DeliveryReadResult | null {
  const turn = db
    .select({
      id: chatTurns.id,
      chatId: chatTurns.chatId,
      status: chatTurns.status,
      assistantMessageId: chatTurns.assistantMessageId,
      errorCode: chatTurns.errorCode,
      errorMessage: chatTurns.errorMessage,
      chatUserId: chatSessions.userId,
      chatInstanceId: chatSessions.instanceId,
    })
    .from(chatTurns)
    .innerJoin(chatSessions, eq(chatSessions.id, chatTurns.chatId))
    .where(eq(chatTurns.id, params.deliveryId))
    .get();

  if (!turn) return null;
  // L'accesso segue l'istanza della chat (ticket 210): un membro può leggere l'esito di
  // un turno della chat condivisa; un estraneo no, e una chat storica resta dell'autore.
  if (
    !canAccessChat(
      db,
      { instanceId: turn.chatInstanceId, userId: turn.chatUserId },
      params.userId,
    )
  ) {
    return null;
  }

  const terminal = turn.status !== "running";
  let answer: string | null = null;
  if (terminal && turn.assistantMessageId) {
    const row = db
      .select({ content: chatMessages.content })
      .from(chatMessages)
      .where(eq(chatMessages.id, turn.assistantMessageId))
      .get();
    answer = row?.content ?? null;
  }

  return {
    status: deliveryStatusOf(turn.status, turn.errorCode),
    turnId: turn.id,
    error: deliveryErrorOf(turn.status, turn.errorCode, turn.errorMessage),
    answer,
    chatId: turn.chatId,
  };
}

function deliveryStatusOf(
  status: "running" | "completed" | "aborted" | "failed",
  errorCode: string | null,
): DeliveryStatus {
  if (status === "running") return "running";
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  return errorCode === "TURN_TIMEOUT" ? "interrupted" : "cancelled";
}

function deliveryErrorOf(
  status: "running" | "completed" | "aborted" | "failed",
  errorCode: string | null,
  errorMessage: string | null,
): { code: string; message: string } | null {
  if (status === "completed" || status === "running") return null;
  return {
    code: errorCode ?? (status === "aborted" ? "USER_ABORT" : "PROVIDER_ERROR"),
    message:
      errorMessage ??
      (status === "aborted"
        ? "Il turno è stato interrotto."
        : "Il turno non è riuscito."),
  };
}

/** Il turno vivo di questa chat (mutex nel DB): la guardia `CHAT_BUSY` della rotta. */

/** Quanto aspettare prima che la chat si liberi: il turno vivo dice da quando gira. */
export function chatBusyRetryAfterMs(
  db: AutomationDb,
  params: { chatId: string; now?: Date; turnTimeoutMs?: number },
): number {
  const now = params.now ?? new Date();
  const turnTimeoutMs = params.turnTimeoutMs ?? 90_000;
  const running = findRunningTurn(db, params.chatId);
  if (!running) return 500;
  // Un turno non ha più una scadenza (vedi `DEFAULT_TURN_TIMEOUT_MS`): il suggerimento è un
  // breve riprova, non il conto alla rovescia di un tetto che non esiste.
  if (!Number.isFinite(turnTimeoutMs)) return 5_000;
  const remaining = running.startedAt.getTime() + turnTimeoutMs - now.getTime();
  return Math.max(500, Math.min(remaining, turnTimeoutMs));
}

/** Le deps del turno headless: le stesse della porta locale (ticket 151). */
export type AutomationTurnDeps = HeadlessTurnDeps;

/** L'input di un turno accodato dalla porta locale. */
export type AutomationTurnInput = HeadlessTurnInput;

/**
 * Il turno **headless** ora vive in `chat/headlessTurn.ts` (ticket 152): la coda durevole ne
 * ha bisogno quanto la porta locale, e due copie della stessa macchina a stati divergono
 * sempre. Qui resta il nome con cui la porta lo chiama (e `launchTurn` dei test continua a
 * essere iniettabile con questa firma).
 */
export const runAutomationTurn = runHeadlessTurn;
