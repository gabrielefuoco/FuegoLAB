import { and, eq } from "drizzle-orm";
import type { SteerResponse } from "@fuegolab/shared/apps";
import { chatMessages } from "../db/schema";
import type { ProviderHost } from "../providers/types";
import { insertChatMessageWithSeq, type ChatDb } from "./messagesRepo";
import { bumpTurnSteerCount } from "./turns";

/**
 * Steer idempotente (ticket 124).
 *
 * Due difetti del ramo steer di `POST /messages`, entrambi chiusi qui:
 *
 * 1. **Persistenza parziale.** Il messaggio utente veniva scritto solo con disposizione
 *    `"queued"`: con `"handled"` il testo spariva dalla cronologia (l'utente lo vedeva
 *    come una bolla ottimistica che al refetch svaniva). Ora si persiste **sempre**, con
 *    lo stesso `turn_id` del turno in corso e il `seq` del repository (ticket 122).
 * 2. **Nessuna idempotenza.** Un doppio tap o un retry dopo un timeout di rete chiamava
 *    `steer()` due volte e inseriva due righe identiche. Ora `(chat_id,
 *    client_message_id)` (indice unico parziale, migrazione 0005) è la chiave: la seconda
 *    richiesta rilegge la riga esistente, **non** richiama `steer()` e risponde con lo
 *    stesso `userMessageId`/`seq`.
 *
 * L'ordine delle operazioni è deliberato: prima la deduplica (così un retry che arriva
 * dopo la fine del turno ritrova la riga invece di prendere un 409), poi il controllo del
 * turno attivo, poi `steer()`. Persistere *prima* di aver chiamato `steer()` lascerebbe in
 * cronologia un messaggio che nessuno ha ricevuto se la sessione muore nel mezzo.
 */

export type SteerDisposition = SteerResponse["disposition"];

export type PerformSteerOutcome =
  | { kind: "ok"; response: SteerResponse }
  | { kind: "no_active_turn" };

/** Etichetta della disposizione dentro `tool_summary_json`: nessuna migrazione. */
const DISPOSITION_KEY = "steerDisposition";

/**
 * La disposizione è un dato del turno, non un tool: la si annota nel campo libero
 * `tool_summary_json`, che `parseToolSummaryJson` ignora (non è un array né `{parts}`).
 * Serve solo a rispondere identico a un retry, che non può richiamare `steer()`.
 */
export function steerDispositionOf(
  toolSummaryJson: string | null,
): SteerDisposition {
  if (!toolSummaryJson) return "queued";
  try {
    const parsed: unknown = JSON.parse(toolSummaryJson);
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as Record<string, unknown>)[DISPOSITION_KEY] === "handled"
    ) {
      return "handled";
    }
  } catch {
    // JSON legacy o corrotto: lo steer è comunque avvenuto, si assume "queued".
  }
  return "queued";
}

export function findAcceptedSteer(
  db: ChatDb,
  chatId: string,
  clientMessageId: string,
): typeof chatMessages.$inferSelect | null {
  return (
    db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.chatId, chatId),
          eq(chatMessages.clientMessageId, clientMessageId),
        ),
      )
      .get() ?? null
  );
}

function responseFromRow(
  row: typeof chatMessages.$inferSelect,
  deduplicated: boolean,
): PerformSteerOutcome {
  return {
    kind: "ok",
    response: {
      accepted: true,
      deduplicated,
      turnId: row.turnId,
      userMessageId: row.id,
      seq: row.seq ?? 0,
      disposition: steerDispositionOf(row.toolSummaryJson),
    },
  };
}

export interface PerformIdempotentSteerInput {
  db: ChatDb;
  sessionHost: Pick<ProviderHost, "steer" | "getActiveTurnId">;
  userId: string;
  /** Chi scrive lo steer (ticket 173): in un'istanza condivisa può non essere il titolare. */
  authorId?: string | null;
  chatId: string;
  content: string;
  clientMessageId?: string | null;
  hidden?: boolean;
}

/**
 * Esegue uno steer idempotente e persistente. `no_active_turn` significa "nessuna
 * sessione viva su cui steerare": chi chiama decide se è un 409 (`/steer`) o se deve
 * proseguire con l'apertura di un nuovo turno (`/messages`, retrocompatibile).
 */
export async function performIdempotentSteer(
  params: PerformIdempotentSteerInput,
): Promise<PerformSteerOutcome> {
  const { db, sessionHost, userId, chatId, content } = params;
  const clientMessageId = params.clientMessageId?.trim() || null;

  // 1. Deduplica: doppio tap o retry di rete. Nessuna seconda chiamata a Pi.
  if (clientMessageId) {
    const existing = findAcceptedSteer(db, chatId, clientMessageId);
    if (existing) return responseFromRow(existing, true);
  }

  // 2. Serve un turno vivo: durante l'apertura della sessione il turno non c'è ancora.
  const activeTurnId = sessionHost.getActiveTurnId(userId, chatId);
  if (!activeTurnId) return { kind: "no_active_turn" };

  const disposition = await sessionHost.steer(userId, chatId, content);
  if (disposition === "no_session") return { kind: "no_active_turn" };

  // 3. Persistenza **sempre** (queued e handled), con lo stesso turn_id e il seq del
  //    repository. `steer_count` una volta per messaggio accettato, non per retry.
  const messageId = crypto.randomUUID();
  let inserted: typeof chatMessages.$inferSelect;
  try {
    inserted = insertChatMessageWithSeq(db, {
      id: messageId,
      chatId,
      turnId: activeTurnId,
      role: "user",
      authorId: params.authorId ?? userId,
      content,
      clientMessageId,
      ...(params.hidden ? { hidden: true } : {}),
      toolSummaryJson: JSON.stringify({ [DISPOSITION_KEY]: disposition }),
    });
  } catch (err) {
    // Corsa strettissima: due retry concorrenti con lo stesso id. L'indice unico parziale
    // fa perdere uno dei due; quello che perde rilegge la riga del vincitore e risponde
    // con la stessa forma, senza secondo `steer()`.
    if (clientMessageId) {
      const raced = findAcceptedSteer(db, chatId, clientMessageId);
      if (raced) return responseFromRow(raced, true);
    }
    throw err;
  }

  bumpTurnSteerCount(db, activeTurnId);

  return {
    kind: "ok",
    response: {
      accepted: true,
      deduplicated: false,
      turnId: activeTurnId,
      userMessageId: inserted.id,
      seq: inserted.seq ?? 0,
      disposition,
    },
  };
}
