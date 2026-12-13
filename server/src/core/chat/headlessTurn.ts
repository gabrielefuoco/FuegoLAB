import { eq } from "drizzle-orm";
import { resolveUi } from "@fuegolab/shared/plugin";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { chatMessages, chatSessions } from "../db/schema";
import type { ChatDb } from "./messagesRepo";
import { finalizeChatMessageWithSeq } from "./messagesRepo";
import { makeChatTitle, resolvePromptText } from "./prompt";
import { finishDurableTurn, type TerminalTurnStatus, type TurnErrorCode } from "./turns";
import type { ProviderHost } from "../providers/types";
import type { BackendAgentDefinition, BackendAppDefinition } from "../registry/types";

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
  appId: string;
  agentId: string;
  chatId: string;
  chatTitle: string;
  turnId: string;
  assistantMessageId: string;
  content: string;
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
    esitoMisura = {
      status,
      errorCode: turnResult.timedOut ? "TURN_TIMEOUT" : isAborted ? "USER_ABORT" : null,
    };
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
