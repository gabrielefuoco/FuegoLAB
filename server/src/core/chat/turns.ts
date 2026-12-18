import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { chatMessages, chatSessions, chatTurns } from "../db/schema";
import { expirePendingActionsOfOtherTurns } from "../hitl/expiry";
import {
  finalizeChatMessageWithSeq,
  insertChatMessageInTx,
  insertChatMessageWithSeq,
  type ChatDb,
} from "./messagesRepo";

/**
 * Turni durevoli (ticket 123): `chat_turns` è la **fonte di verità** dello stato di un
 * turno, non il registro in memoria di `PiSessionHost`.
 *
 * Macchina a stati, tutte le transizioni partono da `running`:
 *
 * | da        | evento                              | a           | error_code                        |
 * | --------- | ----------------------------------- | ----------- | --------------------------------- |
 * | (nessuno) | POST /messages su chat libera       | `running`   | —                                 |
 * | `running` | fine turno senza abort              | `completed` | —                                 |
 * | `running` | abort utente o `agent_settled`      | `aborted`   | `USER_ABORT`                      |
 * | `running` | timeout del turno (90 s)            | `aborted`   | `TURN_TIMEOUT`                    |
 * | `running` | eccezione provider/runtime          | `failed`    | `PROVIDER_ERROR`                  |
 * | `running` | tetto turni simultanei raggiunto    | `failed`    | `PROVIDER_BUSY`                   |
 * | `running` | processo morto (recovery all'avvio) | `failed`    | `PROCESS_RESTART`                 |
 *
 * Gli stati terminali non tornano mai indietro: ogni UPDATE di chiusura ha
 * `WHERE status = 'running'`, quindi una seconda chiusura è un no-op idempotente.
 *
 * Il **mutex** vive nel DB: l'indice unico parziale `uq_turns_single_running_per_chat`
 * (`chat_id WHERE status = 'running'`) rende impossibile avere due turni aperti sulla
 * stessa chat, anche fra processi diversi. Per questo l'inserimento del turno e del primo
 * messaggio utente stanno nella **stessa** transazione `IMMEDIATE`: o nasce il turno con la
 * sua richiesta, o non nasce niente.
 *
 * Nella stessa transazione scadono anche le proposte HITL dei turni precedenti (ticket 146):
 * un turno nuovo cambia il contesto in cui le card erano nate, quindi o nasce il turno con
 * le sue scadenze, o non nasce niente (nessuno stato intermedio). Lo `steer` non passa di qui:
 * entra nello stesso turno, quindi non fa scadere nulla.
 *
 * Cosa **non** c'è qui (di proposito): il messaggio dell'assistente nasce ancora come
 * placeholder all'inizio del turno (la FK di `deliver_file` ne ha bisogno) e riceve
 * contenuto e `seq` alla fine. Spostarlo a fine turno richiede `attachments.turn_id` +
 * `direction`, cioè una migrazione dedicata: fuori dallo scope di questo ticket.
 */

export type TurnStatus = "running" | "completed" | "aborted" | "failed";
export type TerminalTurnStatus = Exclude<TurnStatus, "running">;

export type TurnErrorCode =
  | "USER_ABORT"
  | "TURN_TIMEOUT"
  | "PROVIDER_ERROR"
  | "PROCESS_RESTART"
  | "PROVIDER_BUSY"
  /**
   * Ticket 153: il turno è finito `completed`, ma nella chat c'era una card HITL che
   * nessuno poteva confermare (un run di routine non aspetta una persona). Non è un
   * errore del modello: è un lavoro che si è fermato in attesa di una firma.
   */
  | "HITL_NO_ANSWER"
  /** Solo guardia: corsa con una sessione di `/compact` (nessun turno durevole). */
  | "CHAT_BUSY";

/** Testo del messaggio di chiusura scritto dal recovery. */
export const PROCESS_RESTART_MESSAGE =
  "⚠︎ interrotto: il server è stato riavviato mentre la risposta era in corso";

/**
 * Cosa dire all'agente quando riprende dopo un riavvio (voce 2 del ticket 159).
 *
 * Senza, il turno nuovo comincia nel vuoto: l'agente vede il proprio storico ma non sa che il
 * processo è stato ucciso, e può annunciare una perdita che non c'è (o peggio, credere che i
 * processi che aveva avviato siano ancora vivi). Una riga, in testa al turno, che dice cosa è
 * rimasto e cosa no.
 */
export const RESUME_AFTER_RESTART_NOTE =
  "[sistema] Il server è stato riavviato mentre lavoravi: il workspace e i file sono intatti, i processi che avevi avviato no. Non annunciare perdite di dati.";

/**
 * `true` se il turno **immediatamente precedente** di questa chat è morto per un riavvio: è la
 * condizione per cui il turno nuovo porta la nota di ripresa. Guarda solo l'ultimo turno chiuso,
 * non tutto lo storico: dopo un turno riuscito la nota non serve più.
 */
export function needsResumeNote(db: ChatDb, chatId: string, currentTurnId: string): boolean {
  const precedente = db
    .select({ errorCode: chatTurns.errorCode })
    .from(chatTurns)
    .where(and(eq(chatTurns.chatId, chatId), ne(chatTurns.id, currentTurnId)))
    .orderBy(desc(chatTurns.startedAt))
    .limit(1)
    .get();
  return precedente?.errorCode === "PROCESS_RESTART";
}

/**
 * Lo stesso esito (`PROCESS_RESTART`) visto dallo **spegnimento ordinato** (ticket `156`):
 * il server non è caduto, si sta riavviando, e dirlo con le parole giuste evita di far
 * sembrare un deploy un bug.
 */
export const PROCESS_SHUTDOWN_MESSAGE =
  "⚠︎ interrotto: il server si è spento mentre la risposta era in corso";

export type TurnRow = typeof chatTurns.$inferSelect;

/** Il `running` della chat, se c'è: al massimo uno per l'indice unico parziale. */
export function findRunningTurn(db: ChatDb, chatId: string): TurnRow | null {
  return (
    db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.chatId, chatId), eq(chatTurns.status, "running")))
      .get() ?? null
  );
}

export interface StartDurableTurnInput {
  turnId: string;
  chatId: string;
  userId: string;
  /**
   * L'autore del messaggio che apre il turno (ticket 173): in un'istanza condivisa può
   * essere un membro diverso dal titolare della chat. Default: `userId`.
   */
  authorId?: string | null;
  /** Id del primo messaggio utente del turno (ruolo `user`). */
  messageId: string;
  content: string;
  clientMessageId?: string | null;
  hidden?: boolean;
  /** Titolo da impostare se la chat è ancora "Nuova chat" (primo messaggio). */
  title?: string;
  /**
   * Non far scadere le proposte HITL degli altri turni: serve ai messaggi di **risveglio**
   * (slave in background che finisce) — non sono una nuova richiesta della persona e non
   * devono invalidare il piano che sta ancora guardando (QA giro 3, D1).
   */
  keepPending?: boolean;
  now?: Date;
}

export type StartDurableTurnResult =
  | { ok: true; seq: number }
  | { ok: false; reason: "already_running" };

/**
 * L'unique parziale è l'arbitro: l'errore di SQLite è l'unico segnale affidabile, perché
 * un `SELECT` seguito da `INSERT` fuori transazione è di nuovo una corsa.
 */
function isSingleRunningViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("UNIQUE constraint failed") && message.includes("chat_turns")
  );
}

/**
 * Apre un turno durevole: riga `chat_turns(status='running')`, **scadenza delle proposte dei
 * turni precedenti** e primo messaggio utente (con `seq`) nella stessa transazione.
 * `already_running` = la chat è occupata (409) e nulla è stato scritto.
 */
export function startDurableTurn(
  db: ChatDb,
  input: StartDurableTurnInput,
): StartDurableTurnResult {
  const now = input.now ?? new Date();

  try {
    const seq = db.transaction(
      (tx) => {
        tx.insert(chatTurns)
          .values({
            id: input.turnId,
            chatId: input.chatId,
            userId: input.userId,
            status: "running",
            startedAt: now,
            lastHeartbeatAt: now,
            steerCount: 0,
          })
          .run();

        // Ticket 146: un turno nuovo invalida il contesto delle proposte precedenti. La
        // scadenza è nella stessa transazione del turno: se l'insert fallisce (chat già
        // occupata) non scade niente. I messaggi di risveglio (keepPending) non scadono
        // nulla: non sono una richiesta della persona (QA giro 3, D1).
        if (!input.keepPending) {
          expirePendingActionsOfOtherTurns(
            tx,
            { chatId: input.chatId, turnId: input.turnId },
            now,
          );
        }

        const row = insertChatMessageInTx(tx, {
          id: input.messageId,
          chatId: input.chatId,
          turnId: input.turnId,
          role: "user",
          authorId: input.authorId ?? input.userId,
          content: input.content,
          clientMessageId: input.clientMessageId ?? null,
          ...(input.hidden ? { hidden: true } : {}),
          createdAt: now,
        });

        // La chat diventa subito la più recente: senza questo, ricaricando durante il
        // turno la lista chat (ordinata per `updated_at`) aprirebbe un'altra chat e il
        // messaggio sembrerebbe perso. Il titolo si aggiorna solo al primo messaggio.
        tx.update(chatSessions)
          .set({
            updatedAt: now,
            ...(input.title ? { title: input.title } : {}),
          })
          .where(eq(chatSessions.id, input.chatId))
          .run();

        return row.seq ?? 0;
      },
      { behavior: "immediate" },
    );

    return { ok: true, seq };
  } catch (error) {
    if (isSingleRunningViolation(error)) {
      return { ok: false, reason: "already_running" };
    }
    throw error;
  }
}

/**
 * Heartbeat: `last_heartbeat_at = now` **solo** se il turno è ancora `running`. Un turno
 * già chiuso non viene rianimato da un timer che arriva in ritardo.
 */
export function touchTurnHeartbeat(
  db: ChatDb,
  turnId: string,
  now = new Date(),
): void {
  db.update(chatTurns)
    .set({ lastHeartbeatAt: now })
    .where(and(eq(chatTurns.id, turnId), eq(chatTurns.status, "running")))
    .run();
}

/**
 * `steer_count` è incrementato qui e non nel finalize: lo steer arriva da un'altra
 * richiesta HTTP mentre il turno gira, e riscriverlo alla fine (con un valore letto
 * all'inizio) perderebbe l'incremento.
 */
export function bumpTurnSteerCount(db: ChatDb, turnId: string): void {
  if (!turnId) return;
  db.update(chatTurns)
    .set({ steerCount: sql`${chatTurns.steerCount} + 1` })
    .where(and(eq(chatTurns.id, turnId), eq(chatTurns.status, "running")))
    .run();
}

export interface FinishDurableTurnInput {
  turnId: string;
  status: TerminalTurnStatus;
  /** Riga `chat_messages` dell'assistente: `null` se il turno non ne ha prodotta una. */
  assistantMessageId?: string | null;
  errorCode?: TurnErrorCode | null;
  errorMessage?: string | null;
  now?: Date;
}

/**
 * Chiude il turno (idempotente): `WHERE status='running'` significa che una seconda
 * chiusura non cambia niente e non riapre mai uno stato terminale.
 */
export function finishDurableTurn(
  db: ChatDb,
  input: FinishDurableTurnInput,
): boolean {
  const now = input.now ?? new Date();
  const updated = db
    .update(chatTurns)
    .set({
      status: input.status,
      finishedAt: now,
      assistantMessageId: input.assistantMessageId ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
    })
    .where(and(eq(chatTurns.id, input.turnId), eq(chatTurns.status, "running")))
    .returning({ id: chatTurns.id })
    .all();

  return updated.length > 0;
}

export interface RecoveredTurn {
  turnId: string;
  chatId: string;
  assistantMessageId: string;
  seq: number | null;
}

/**
 * Recovery all'avvio (`createCore`), prima di accettare traffico.
 *
 * Ogni `running` ancora in tabella appartiene a un processo morto: un `SIGKILL`, un
 * deploy, un OOM. Va chiuso come `failed` / `PROCESS_RESTART`, altrimenti il mutex nel DB
 * lascia la chat occupata **per sempre** e il client crede che la risposta sia in corso.
 *
 * Il turno interrotto riceve comunque una bolla dell'assistente visibile in cronologia:
 * se il placeholder esiste già (il turno era arrivato ad aprire la sessione) viene
 * riempito e numerato, altrimenti se ne crea uno. Niente scan periodici: si esegue una
 * volta sola, su un indice `(chat_id, status)`… che qui non serve, perché la cardinalità
 * è "i turni vivi al momento del crash".
 */
export function recoverOrphanedTurns(
  db: ChatDb,
  now = new Date(),
  options: { message?: string; errorMessage?: string } = {},
): RecoveredTurn[] {
  const message = options.message ?? PROCESS_RESTART_MESSAGE;
  const errorMessage =
    options.errorMessage ?? "Il server è stato riavviato mentre la risposta era in corso.";
  const orphans = db
    .select()
    .from(chatTurns)
    .where(eq(chatTurns.status, "running"))
    .all();

  const recovered: RecoveredTurn[] = [];

  for (const turn of orphans) {
    // Placeholder presente = il turno era arrivato ad aprire la sessione: si riempie.
    const placeholderId = closeInterruptedAssistantMessage(db, turn);
    const assistantMessageId = placeholderId ?? crypto.randomUUID();

    if (!placeholderId) {
      insertChatMessageWithSeq(db, {
        id: assistantMessageId,
        chatId: turn.chatId,
        turnId: turn.id,
        role: "assistant",
        content: message,
        createdAt: now,
      });
    }

    const closed = finishDurableTurn(db, {
      turnId: turn.id,
      status: "failed",
      assistantMessageId,
      errorCode: "PROCESS_RESTART",
      errorMessage,
      now,
    });

    if (!closed) continue;

    // La chat risale in cima alla lista: l'utente vede subito cosa è successo.
    db.update(chatSessions)
      .set({ updatedAt: now })
      .where(eq(chatSessions.id, turn.chatId))
      .run();

    recovered.push({
      turnId: turn.id,
      chatId: turn.chatId,
      assistantMessageId,
      seq: findSeq(db, assistantMessageId),
    });
  }

  return recovered;
}

/**
 * Spegnimento ordinato (ticket `156`): gli stessi turni del recovery, chiusi **adesso**
 * invece che al prossimo avvio.
 *
 * Serve perché il DB si chiude mentre il processo è ancora vivo: lasciare righe `running`
 * significa che il riavvio successivo deve recuperarle — e significa anche che, fino a
 * quel momento, la chat risulta occupata a chiunque guardi. L'esito è lo stesso
 * (`failed` + `PROCESS_RESTART`, che il report conta come `interrupted`), le parole no.
 * Idempotente come il recovery: `WHERE status = 'running'`.
 */
export function closeRunningTurnsForShutdown(
  db: ChatDb,
  now = new Date(),
): RecoveredTurn[] {
  return recoverOrphanedTurns(db, now, {
    message: PROCESS_SHUTDOWN_MESSAGE,
    errorMessage: "Il server si è spento mentre la risposta era in corso.",
  });
}

/**
 * Il placeholder dell'assistente del turno (riga senza `seq`, creata all'inizio del turno
 * per la FK di `deliver_file`): lo si riempie invece di lasciare una bolla vuota.
 * `null` se il turno è morto prima di crearlo.
 */
function closeInterruptedAssistantMessage(
  db: ChatDb,
  turn: TurnRow,
): string | null {
  const placeholder = db
    .select({ id: chatMessages.id, content: chatMessages.content })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.chatId, turn.chatId),
        eq(chatMessages.turnId, turn.id),
        eq(chatMessages.role, "assistant"),
        isNull(chatMessages.seq),
      ),
    )
    .orderBy(desc(chatMessages.createdAt))
    .get();

  if (!placeholder) return null;

  const content = placeholder.content.trim()
    ? `${placeholder.content.trimEnd()}\n\n${PROCESS_RESTART_MESSAGE}`
    : PROCESS_RESTART_MESSAGE;

  finalizeChatMessageWithSeq(db, {
    chatId: turn.chatId,
    messageId: placeholder.id,
    content,
  });

  return placeholder.id;
}

function findSeq(db: ChatDb, messageId: string): number | null {
  const row = db
    .select({ seq: chatMessages.seq })
    .from(chatMessages)
    .where(eq(chatMessages.id, messageId))
    .get();
  return row?.seq ?? null;
}
