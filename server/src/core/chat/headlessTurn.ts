import { eq } from "drizzle-orm";
import { resolveUi } from "@fuegolab/shared/plugin";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { chatMessages, chatSessions } from "../db/schema";
import { workspaceKeyForChat } from "../workspace/paths";
import type { ChatDb } from "./messagesRepo";
import { finalizeChatMessageWithSeq } from "./messagesRepo";
import { makeChatTitle, resolvePromptText } from "./prompt";
import { humanContextForTurn } from "./human";
import { hitlOutcomeContextForTurn } from "../hitl/outcome";
import {
  finishDurableTurn,
  needsResumeNote,
  RESUME_AFTER_RESTART_NOTE,
  type TerminalTurnStatus,
  type TurnErrorCode,
} from "./turns";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition, BackendAgentDefinition } from "../registry/types";
import { expireUnansweredPendingActions } from "../hitl/expiry";
import { HITL_NO_ANSWER, HITL_NO_ANSWER_MESSAGE, type HitlPolicy } from "./hitlPolicy";

/** Tipo del messaggio custom Pi per un risveglio/evento di sistema (non un input umano). */
export const WAKE_CUSTOM_TYPE = "fuegolab.wake";

/**
 * Il turno **headless**: la stessa macchina a stati della chat, senza SSE e senza client.
 *
 * Serve a chi fa partire un turno dopo aver già risposto `202` — la porta locale (ticket
 * 151) e il drain della coda (ticket 152). Non può lanciare: ogni esito, compreso un
 * errore, deve finire in `chat_turns`, che è la sola cosa che un client può leggere.
 * Nessuna bolla in streaming, nessun `seq` provvisorio: la riga dell'assistente nasce vuota
 * (serve alla FK di `deliver_file`) e riceve contenuto e `seq` alla fine.
 */
export interface HeadlessTurnDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
}

export interface HeadlessTurnInput {
  userId: string;
  /** Chi ha scritto il messaggio del turno (ticket 174): default `userId`. */
  authorId?: string;
  appId: string;
  agentId: string;
  chatId: string;
  chatTitle: string;
  turnId: string;
  assistantMessageId: string;
  content: string;
  /**
   * Cosa fare con una card proposta durante il turno: `keep` (default, porta locale e
   * automation) o `require-answer` (run di routine). Vedi `./hitlPolicy.ts`.
   */
  hitlPolicy?: HitlPolicy;
  /**
   * Il turno nasce da un **risveglio** (slave/HITL): non è una richiesta della persona.
   * Il prompt parte come messaggio custom Pi (`fuegolab.wake`) e non cambia il titolo.
   */
  wake?: boolean;
  /**
   * La bolla dell'assistente resta **fuori dal thread** (ticket 229): è il turno di un
   * evento di sistema, l'utente lo legge dalla notifica e non dalla chat.
   */
  hidden?: boolean;
}

export async function runHeadlessTurn(
  deps: HeadlessTurnDeps,
  input: HeadlessTurnInput,
): Promise<void> {
  const { db } = deps;
  let opened: Awaited<ReturnType<ProviderHost["openSession"]>> | null = null;
  let assistantRowPersisted = false;
  /**
   * Esito per la riga `[turn]`: impostato in ogni ramo, letto nel `finally`. Il turno headless
   * non passa da `chat/routes.ts`, quindi senza questo la misura mancherebbe proprio per i turni
   * che nessuno guarda — script e routine.
   */
  let esitoMisura: { status: TerminalTurnStatus; errorCode: TurnErrorCode | null } = {
    status: "failed",
    errorCode: "PROVIDER_ERROR",
  };
  let turnStartedAtMs = Date.now();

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
    const chatRow = db
      .select({ instanceId: chatSessions.instanceId })
      .from(chatSessions)
      .where(eq(chatSessions.id, input.chatId))
      .get();
    const workspaceKey = workspaceKeyForChat({
      instanceId: chatRow?.instanceId ?? null,
      userId: input.userId,
      agentId: input.agentId,
    });

    db.insert(chatMessages)
      .values({
        id: input.assistantMessageId,
        chatId: input.chatId,
        turnId: input.turnId,
        role: "assistant",
        content: "",
        ...(input.hidden ? { hidden: true } : {}),
        createdAt: new Date(),
      })
      .run();
    assistantRowPersisted = true;

    opened = await deps.sessionHost.openSession({
      userId: input.userId,
      appId: input.appId,
      agent,
      chatId: input.chatId,
      instanceId: workspaceKey,
      turnRuntime: {
        turnId: input.turnId,
        // Nessuna UI da aggiornare: la proposta vive in `pending_actions`, che è dove la
        // legge `GET /api/v1/pending`.
        emitHitlProposed: () => {},
        authorId: input.authorId ?? input.userId,
        chatInstanceId: chatRow?.instanceId ?? null,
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
      authorId: input.authorId ?? input.userId,
      chatInstanceId: chatRow?.instanceId ?? null,
      emitHitlProposed: () => {},
      assistantMessageId: input.assistantMessageId,
    };

    // I messaggi `/human` arrivati dopo l'ultimo turno chiuso entrano nello storico del
    // modello qui (ticket 173): la memoria di Pi è il JSONL della sessione e non li contiene.
    const promptBase =
      hitlOutcomeContextForTurn(db, input.chatId) +
      humanContextForTurn(db, input.chatId) +
      resolvePromptText(
        input.content,
        agent,
        workspaceKey,
        deps.dataDir,
      );
    /*
     * Se il turno precedente è morto per un riavvio, il nuovo comincia dicendolo: il workspace
     * è intatto, i processi no. Una riga in testa — il resto del turno è quello dell'utente.
     */
    const prompt = needsResumeNote(db, input.chatId, input.turnId)
      ? `${RESUME_AFTER_RESTART_NOTE}\n\n${promptBase}`
      : promptBase;
    const turnResult = await deps.sessionHost.runTurn(
      opened.session,
      prompt,
      input.wake ? { customType: WAKE_CUSTOM_TYPE } : undefined,
    );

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
      !input.wake && input.chatTitle === "Nuova chat"
        ? makeChatTitle(input.content)
        : undefined;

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

    /**
     * La politica HITL si applica **a fine turno**, quando la risposta c'è già: `keep`
     * lascia la card `pending` (chi risponde esiste: uno script o una persona),
     * `require-answer` la scade e trasforma l'esito in `HITL_NO_ANSWER`.
     */
    const hitlPolicy: HitlPolicy = input.hitlPolicy ?? "keep";
    const unanswered =
      hitlPolicy === "require-answer"
        ? expireUnansweredPendingActions(db, {
            chatId: input.chatId,
            turnId: input.turnId,
            // La natura (`confirm`/`post`) si risolve dall'handler registrato: a fine run di
            // routine scadono solo le `confirm`, i `post` restano lì per l'utente.
            getApp: deps.getApp,
            now: finishedAt,
          })
        : 0;

    const status: TerminalTurnStatus = isAborted ? "aborted" : "completed";
    /**
     * Il turno resta `completed` anche con `HITL_NO_ANSWER`: la risposta dell'agente c'è,
     * è la **conferma** che manca. `errorCode` è quello che la coda legge per chiudere
     * l'elemento `failed` e per far finire il run con la ragione giusta.
     */
    const errorCode: TurnErrorCode | null = turnResult.timedOut
      ? "TURN_TIMEOUT"
      : isAborted
        ? "USER_ABORT"
        : unanswered > 0
          ? HITL_NO_ANSWER
          : null;
    esitoMisura = { status, errorCode };

    finishDurableTurn(db, {
      turnId: input.turnId,
      status,
      assistantMessageId: input.assistantMessageId,
      errorCode,
      errorMessage: turnResult.timedOut
        ? "Il modello ha impiegato troppo tempo a rispondere."
        : unanswered > 0
          ? HITL_NO_ANSWER_MESSAGE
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
    // La misura non deve mai far fallire un turno.
    try {
      opened?.measure.finish({
        status: esitoMisura.status,
        errorCode: esitoMisura.errorCode,
        elapsedMs: Date.now() - turnStartedAtMs,
      });
    } catch {
      /* niente: si perde una riga di log, non il turno */
    }
    opened?.release();
  }
}
