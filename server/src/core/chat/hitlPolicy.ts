import { eq } from "drizzle-orm";
import { routineRuns } from "../db/schema";
import type { ChatDb } from "./messagesRepo";

/**
 * La **politica HITL** del turno headless (ticket 153, ultimo punto dell'acceptance).
 *
 * Il turno senza SSE è condiviso da due mondi che non vogliono la stessa cosa:
 *
 * | chi apre il turno                  | cosa deve succedere a una card proposta |
 * | ---------------------------------- | --------------------------------------- |
 * | porta locale (`151`), automation   | resta `pending`: a rispondere è uno script o una persona |
 * | run di routine (`153`, anche il risveglio di un'attesa `154`) | scade con il turno: **un run non aspetta una persona** |
 *
 * Da qui i due valori, e nient'altro:
 *
 * - `keep` (default): nessuna scadenza. È il comportamento di sempre, quindi la porta
 *   locale non cambia di una riga;
 * - `require-answer`: a fine turno le `pending` **di quel turno** diventano `expired` e la
 *   conclusione è `HITL_NO_ANSWER` (`queueDrain` lo legge dal turno e chiude l'elemento
 *   `failed`, `syncRuns` lo proietta sul run). Il turno dell'agente resta `completed`: la
 *   risposta c'è, è la conferma che manca.
 *
 * Il vocabolario dell'esito vive qui perché lo leggono in tre (il turno, la coda, il run):
 * un solo posto che decide, un solo posto che nomina il motivo.
 */
export type HitlPolicy = "keep" | "require-answer";

/** `error_code` della conclusione: sta nel vocabolario di `chat_turns.error_code`. */
export const HITL_NO_ANSWER = "HITL_NO_ANSWER";

/** Il motivo leggibile, quello che finisce in `routine_runs.error_message`. */
export const HITL_NO_ANSWER_MESSAGE =
  "L'agente ha chiesto una conferma che nessuno ha dato: la proposta è scaduta con il run.";

/**
 * La policy di un elemento della coda, **decisa una volta sola al claim**.
 *
 * Perché non un parametro dei chiamanti: chi accoda (scheduler, risveglio, porta locale,
 * PWA) non è chi fa partire il turno. Il drain parte da `afterTurnDrain` a fine di un
 * *altro* turno, dal recovery all'avvio o dallo scheduler, e in nessuno di quei punti la
 * provenienza dell'elemento è in memoria. La provenienza è nel DB: un elemento che è
 * diventato un run di routine ha una riga in `routine_runs` che lo punta.
 *
 * Alternativa scartata: una colonna `origin` su `chat_queue` (una migrazione per una cosa
 * che si sa già) e il prefisso di `client_message_id` (una chiave che il client scrive:
 * `routine:` non è una prova, è una convenzione).
 */
export function hitlPolicyForQueueItem(
  db: ChatDb,
  queueItemId: string,
): HitlPolicy {
  const run = db
    .select({ id: routineRuns.id })
    .from(routineRuns)
    .where(eq(routineRuns.queueItemId, queueItemId))
    .get();
  return run ? "require-answer" : "keep";
}
