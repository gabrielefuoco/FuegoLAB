export type PendingActionStatus = "pending" | "confirmed" | "rejected";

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
}

export interface ConfirmActionRequest<TPayload = unknown> {
  payload: TPayload;
}

export interface BatchConfirmRequest {
  items: Array<{
    id: string;
    payload: unknown;
  }>;
}

export type HitlErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "HITL_CONFLICT"
  | "INTERNAL";

export interface HitlErrorResponse {
  code: HitlErrorCode | string;
  message: string;
  requestId?: string;
  failedActionId?: string;
  reason?: string;
  details?: unknown;
}
