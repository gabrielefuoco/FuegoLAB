import { and, asc, eq, gt, ne, sql } from "drizzle-orm";
import { chatTurns, pendingActions } from "../db/schema";
import type { ChatDb } from "../chat/messagesRepo";

/**
 * **L'esito delle card HITL entra nel contesto del turno dopo.**
 *
 * Il problema (collaudo dal vivo, 2026-12-18): il modello propone una card, il turno
 * finisce con il proprio messaggio «in attesa di conferma utente», l'utente conferma…
 * e al turno successivo il modello vede solo il proprio storico (la memoria di Pi è il
 * JSONL della sessione, dove l'esito non è mai stato scritto). Conclusione che ne traeva:
 * «non è stato salvato, era una card in attesa». Falso: la riga in `pending_actions` è
 * `confirmed` e la transazione è già committata.
 *
 * Il ponte è lo stesso di `/human` (`chat/human.ts`): un preambolo `[sistema]` in testa al
 * prompt del turno, costruito al volo dalle righe `pending_actions` **decise dopo la fine
 * dell'ultimo turno chiuso**. Niente colonne nuove, niente da marcare come «letto»: la
 * finestra temporale è la stessa cosa che chiede il modello («cosa è successo mentre non
 * c'ero?»).
 *
 * Cosa entra: confermate, annullate e scadute. Le `pending` no: sono ancora da decidere, e
 * il modello le vede già nella chat.
 */

export interface HitlOutcomeEntry {
  actionType: string;
  status: "confirmed" | "rejected" | "expired";
  /** Etichetta leggibile ricavata dal payload (`name`, `title`, `description`, …). */
  label: string | null;
  /** Il risultato committato (solo per le confermate), già parsato. */
  result: unknown;
}

/** La fine dell'ultimo turno chiuso della chat: le decisioni più recenti sono quelle nuove. */
function lastTurnFinishedAt(db: ChatDb, chatId: string): Date | null {
  const row = db
    .select({ last: sql<number | null>`max(${chatTurns.finishedAt})` })
    .from(chatTurns)
    .where(eq(chatTurns.chatId, chatId))
    .get();
  const last = row?.last;
  return last == null ? null : new Date(Number(last));
}

/**
 * Dal payload di una card, la cosa che l'utente chiamerebbe per nome. Il Core non conosce
 * gli schemi dei plugin: guarda i campi che per convenzione descrivono l'entità.
 */
export function labelFromPayload(raw: string): string | null {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const rec = payload as Record<string, unknown>;
  const metadata =
    rec.metadata && typeof rec.metadata === "object"
      ? (rec.metadata as Record<string, unknown>)
      : null;
  for (const candidate of [
    rec.name,
    rec.title,
    rec.description,
    rec.videoTitle,
    rec.exerciseName,
    metadata?.title,
    rec.date,
  ]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

export function parseResultJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Le decisioni HITL prese dopo la fine dell'ultimo turno chiuso di questa chat.
 * Ordinate come sono state decise: è la cronologia che il modello deve leggere.
 */
export function pendingHitlOutcomes(db: ChatDb, chatId: string): HitlOutcomeEntry[] {
  const since = lastTurnFinishedAt(db, chatId);
  const rows = db
    .select({
      actionType: pendingActions.actionType,
      status: pendingActions.status,
      payloadJson: pendingActions.payloadJson,
      resultJson: pendingActions.resultJson,
    })
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.chatId, chatId),
        ne(pendingActions.status, "pending"),
        ...(since ? [gt(pendingActions.resolvedAt, since)] : []),
      ),
    )
    .orderBy(asc(pendingActions.resolvedAt), asc(pendingActions.id))
    .all();

  const entries: HitlOutcomeEntry[] = [];
  for (const row of rows) {
    if (
      row.status !== "confirmed" &&
      row.status !== "rejected" &&
      row.status !== "expired"
    ) {
      continue;
    }
    entries.push({
      actionType: row.actionType,
      status: row.status,
      label: labelFromPayload(row.payloadJson),
      result: parseResultJson(row.resultJson),
    });
  }
  return entries;
}

const STATUS_LABEL: Record<HitlOutcomeEntry["status"], string> = {
  confirmed: "CONFERMATA (modifica già applicata al database)",
  rejected: "ANNULLATA dall'utente (nessuna modifica)",
  expired: "SCADUTA senza risposta (nessuna modifica: un nuovo turno l'ha invalidata)",
};

/** Il preambolo da mettere davanti al prompt del turno, o `""` se non c'è niente. */
export function hitlOutcomePrefix(entries: HitlOutcomeEntry[]): string {
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => {
    const who = entry.label ? `${entry.actionType} «${entry.label}»` : entry.actionType;
    const result =
      entry.status === "confirmed" && entry.result !== null
        ? ` → ${JSON.stringify(entry.result)}`
        : "";
    return `- ${STATUS_LABEL[entry.status]} — ${who}${result}`;
  });
  return [
    "[sistema] Esiti delle card HITL decise dopo il tuo ultimo turno (non sono più «in attesa»: se qui è scritto CONFERMATA la modifica è già nel database, non dire il contrario):",
    ...lines,
    "",
    "",
  ].join("\n");
}

/** Preambolo pronto per il turno di questa chat. */
export function hitlOutcomeContextForTurn(db: ChatDb, chatId: string): string {
  return hitlOutcomePrefix(pendingHitlOutcomes(db, chatId));
}
