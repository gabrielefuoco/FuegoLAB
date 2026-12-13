import fs from "node:fs";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { resolveUi } from "@fuegolab/shared/plugin";
import { db as defaultDb } from "../db/client";
import { chatMessages, chatSessions, chatTurns } from "../db/schema";
import { finalizeChatMessageWithSeq } from "../chat/messagesRepo";
import { makeChatTitle, resolvePromptText } from "../chat/prompt";
import {
  findRunningTurn,
  finishDurableTurn,
  type TerminalTurnStatus,
  type TurnErrorCode,
} from "../chat/turns";
import {
  buildPiSessionPath,
  getDataDir,
  sessionsDirFor,
} from "../pi/paths";
import type { ProviderHost } from "../providers/types";
import type { BackendAgentDefinition, BackendAppDefinition } from "../registry/types";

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
        eq(chatSessions.userId, params.userId),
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
        eq(chatSessions.userId, params.userId),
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
    })
    .from(chatTurns)
    .innerJoin(chatSessions, eq(chatSessions.id, chatTurns.chatId))
    .where(
      and(
        eq(chatTurns.id, params.deliveryId),
        eq(chatSessions.userId, params.userId),
      ),
    )
    .get();

  if (!turn) return null;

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
  const remaining = running.startedAt.getTime() + turnTimeoutMs - now.getTime();
  return Math.max(500, Math.min(remaining, turnTimeoutMs));
}

export interface AutomationTurnDeps {
  db: AutomationDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
}

export interface AutomationTurnInput {
  userId: string;
  appId: string;
  agentId: string;
  chatId: string;
  chatTitle: string;
  turnId: string;
  assistantMessageId: string;
  content: string;
}

/**
 * Il turno headless: la stessa macchina a stati della chat, senza SSE.
 *
 * Non può lanciare: chi lo chiama lo fa con `void …` dopo aver già risposto `202`, quindi
 * ogni esito — compreso un errore — deve finire in `chat_turns`, che è la sola cosa che un
 * cron legge. Nessuna bolla in streaming, nessun `seq` provvisorio: la riga dell'assistente
 * nasce vuota (serve alla FK di `deliver_file`) e riceve contenuto e `seq` alla fine.
 */
export async function runAutomationTurn(
  deps: AutomationTurnDeps,
  input: AutomationTurnInput,
): Promise<void> {
  const { db } = deps;
  let opened: Awaited<ReturnType<ProviderHost["openSession"]>> | null = null;
  /** Esito per la riga `[turn]`: impostato in ogni ramo, letto nel `finally`. */
  let esitoMisura: { status: TerminalTurnStatus; errorCode: TurnErrorCode | null } = {
    status: "failed",
    errorCode: "PROVIDER_ERROR",
  };
  let turnStartedAtMs = Date.now();
  let assistantRowPersisted = false;

  try {
    const appDef = deps.getApp(input.appId);
    const agent: (BackendAgentDefinition & { toolNames?: string[] }) | undefined =
      appDef?.agents[input.agentId];
    if (!agent) {
      finishDurableTurn(db, {
        turnId: input.turnId,
        status: "failed",
        assistantMessageId: null,
        errorCode: "PROVIDER_ERROR",
        errorMessage: `Agente "${input.appId}/${input.agentId}" non disponibile.`,
      });
      return;
    }

    db.insert(chatMessages)
      .values({
        id: input.assistantMessageId,
        chatId: input.chatId,
        turnId: input.turnId,
        role: "assistant",
        content: "",
        createdAt: new Date(),
      })
      .run();
    assistantRowPersisted = true;

    opened = await deps.sessionHost.openSession({
      userId: input.userId,
      appId: input.appId,
      agent,
      chatId: input.chatId,
      turnRuntime: {
        turnId: input.turnId,
        // Nessuna UI da aggiornare: la proposta vive in `pending_actions`, che è dove la
        // legge `GET /api/v1/pending`.
        emitHitlProposed: () => {},
      },
      ...(resolveUi(appDef?.capabilities)
        ? {
            ui: {
              preset: resolveUi(appDef?.capabilities)!.preset ?? "minimal",
            },
          }
        : {}),
    });

    opened.turnRef.current = {
      turnId: input.turnId,
      emitHitlProposed: () => {},
      assistantMessageId: input.assistantMessageId,
    };

    const turnStartedAtMs = Date.now();
    const prompt = resolvePromptText(
      input.content,
      agent,
      input.userId,
      deps.dataDir,
    );
    const turnResult = await deps.sessionHost.runTurn(opened.session, prompt);

    const rawText = opened.session.assistantText() ?? "";
    const isAborted = turnResult.timedOut || turnResult.aborted;
    const finalText = isAborted
      ? rawText.trimEnd()
        ? `${rawText.trimEnd()}\n\n⚠︎ interrotto`
        : "⚠︎ interrotto"
      : rawText;

    const finishedAt = new Date();
    const contextTokens = opened.session.contextTokens() ?? null;
    const candidateTitle =
      input.chatTitle === "Nuova chat" ? makeChatTitle(input.content) : undefined;

    finalizeChatMessageWithSeq(db, {
      chatId: input.chatId,
      messageId: input.assistantMessageId,
      content: finalText,
    });

    db.update(chatSessions)
      .set({
        ...(candidateTitle ? { title: candidateTitle } : {}),
        ...(contextTokens !== null ? { lastContextTokens: contextTokens } : {}),
        updatedAt: finishedAt,
      })
      .where(eq(chatSessions.id, input.chatId))
      .run();

    const status: TerminalTurnStatus = isAborted ? "aborted" : "completed";
    esitoMisura = { status, errorCode: turnResult.timedOut ? "TURN_TIMEOUT" : isAborted ? "USER_ABORT" : null };
    const errorCode: TurnErrorCode | null = isAborted
      ? turnResult.timedOut
        ? "TURN_TIMEOUT"
        : "USER_ABORT"
      : null;

    finishDurableTurn(db, {
      turnId: input.turnId,
      status,
      assistantMessageId: input.assistantMessageId,
      errorCode,
      errorMessage: turnResult.timedOut
        ? "Il modello ha impiegato troppo tempo a rispondere."
        : null,
    });
  } catch (err) {
    esitoMisura = { status: "failed", errorCode: "PROVIDER_ERROR" };
    const message =
      err instanceof Error && err.message
        ? err.message
        : "Errore durante la generazione.";
    try {
      if (assistantRowPersisted) {
        // Turno morto senza testo: niente bolla vuota in cronologia.
        const row = db
          .select({ content: chatMessages.content })
          .from(chatMessages)
          .where(eq(chatMessages.id, input.assistantMessageId))
          .get();
        if (row && row.content === "") {
          db.delete(chatMessages)
            .where(eq(chatMessages.id, input.assistantMessageId))
            .run();
          assistantRowPersisted = false;
        }
      }
      finishDurableTurn(db, {
        turnId: input.turnId,
        status: "failed",
        assistantMessageId: assistantRowPersisted
          ? input.assistantMessageId
          : null,
        errorCode: "PROVIDER_ERROR",
        errorMessage: message,
      });
    } catch {
      // DB chiuso: il recovery all'avvio chiuderà il turno (PROCESS_RESTART).
    }
  } finally {
    // Il turno headless non passa da `chat/routes.ts`, quindi la riga `[turn]` andrebbe persa
    // proprio per i turni che nessuno guarda (script, routine). Qui è dove si chiude il conto.
    try {
      opened?.measure.finish({
        status: esitoMisura.status,
        errorCode: esitoMisura.errorCode,
        elapsedMs: Date.now() - turnStartedAtMs,
      });
    } catch {
      // La misura non deve mai far fallire un turno.
    }
    opened?.release();
  }
}
