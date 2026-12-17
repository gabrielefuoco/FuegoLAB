/**
 * Ciclo di vita di una proposta.
 *
 * `expired` (ticket 146) è **un evento, non un orologio**: una proposta scade quando la
 * chat viene archiviata o quando parte un nuovo turno nella chat (decisione del ticket
 * 141: nessun TTL, nessuno sweep). La riga resta, la card resta visibile ma grigia e non
 * confermabile; `pendingCount` continua a contare solo `pending`.
 */
export type PendingActionStatus =
  | "pending"
  | "confirmed"
  | "rejected"
  | "expired";

/**
 * Una persona coinvolta in una proposta (ticket 174): chi l'ha proposta e chi l'ha
 * decisa. Il nome lo risolve il server, la card lo mostra così com'è («proposto da X ·
 * confermato da Y»).
 */
export interface HitlUserRef {
  id: string;
  name: string;
}

export interface PendingAction<TPayload = unknown, TResult = unknown> {
  id: string;
  appId: string;
  chatId: string;
  turnId: string;
  actionType: string;
  status: PendingActionStatus;
  payload: TPayload;
  result?: TResult | null;
  createdAt: string;
  resolvedAt?: string | null;
  /** Chi ha proposto (l'autore del messaggio che ha generato il turno). */
  proposedBy?: HitlUserRef | null;
  /** Chi ha confermato o annullato; `null` se ancora `pending` o se è scaduta. */
  decidedBy?: HitlUserRef | null;
  /** Quando è stata decisa (ISO 8601); `null` se non decisa o scaduta. */
  decidedAt?: string | null;
}

export interface ConfirmActionRequest<TPayload = unknown> {
  payload: TPayload;
  /**
   * Chiave di idempotenza generata dal client per la singola conferma.
   * Opzionale: i client legacy funzionano (idempotenza sul solo payload).
   */
  requestId?: string;
}

/** Default deciso nel ticket 141: `partial` (207 quando l'esito è misto). */
export type BatchConfirmMode = "atomic" | "partial";

export interface BatchConfirmRequest {
  items: Array<{
    id: string;
    payload: unknown;
  }>;
  /** Chiave di idempotenza del batch (replay dopo perdita di rete). */
  requestId?: string;
  /** `partial` (default): una transazione breve per item, 207 se misto. */
  mode?: BatchConfirmMode;
}

export type BatchItemResult =
  | {
      id: string;
      ok: true;
      status: 200;
      action: PendingAction;
    }
  | {
      id: string;
      ok: false;
      status: 400 | 404 | 409 | 500;
      code: string;
      message: string;
      /** Stato reale dell'azione sul server (429/409): la card si riconcilia subito. */
      currentAction?: PendingAction;
    };

/** Corpo della risposta 207 Multi-Status del batch in `mode: "partial"`. */
export interface BatchPartialResponse {
  mode: "partial";
  succeeded: number;
  failed: number;
  results: BatchItemResult[];
}

export type HitlErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "HITL_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "INTERNAL";

export interface HitlErrorResponse {
  code: HitlErrorCode | string;
  message: string;
  requestId?: string;
  failedActionId?: string;
  reason?: string;
  details?: unknown;
  /** Stato reale dell'azione quando la richiesta confligge (409 HITL_CONFLICT). */
  currentAction?: PendingAction;
}
