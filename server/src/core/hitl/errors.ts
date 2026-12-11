import type { HitlErrorCode, PendingAction } from "@fuegolab/shared/hitl";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface HitlErrorOptions {
  failedActionId?: string;
  reason?: string;
  details?: unknown;
  /** Stato reale dell'azione sul server, allegato al 409 per la riconciliazione UI. */
  currentAction?: PendingAction;
}

/**
 * Base HTTP error thrown by the HITL engine for deterministic REST status mapping.
 */
export class HitlHttpError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: HitlErrorCode;
  readonly failedActionId?: string;
  readonly reason?: string;
  readonly details?: unknown;
  readonly currentAction?: PendingAction;

  constructor(
    status: ContentfulStatusCode,
    code: HitlErrorCode,
    message: string,
    options: HitlErrorOptions = {},
  ) {
    super(message);
    this.name = "HitlHttpError";
    this.status = status;
    this.code = code;
    this.failedActionId = options.failedActionId;
    this.reason = options.reason;
    this.details = options.details;
    this.currentAction = options.currentAction;
  }
}

export class HitlValidationError extends HitlHttpError {
  constructor(message: string, options: HitlErrorOptions = {}) {
    super(400, "VALIDATION", message, options);
    this.name = "HitlValidationError";
  }
}

export class HitlNotFoundError extends HitlHttpError {
  constructor(message = "Azione non trovata", options: HitlErrorOptions = {}) {
    super(404, "NOT_FOUND", message, options);
    this.name = "HitlNotFoundError";
  }
}

export class HitlConflictError extends HitlHttpError {
  constructor(message: string, options: HitlErrorOptions = {}) {
    super(409, "HITL_CONFLICT", message, options);
    this.name = "HitlConflictError";
  }
}

/**
 * Stessa chiave di idempotenza (`requestId`) riusata con un payload diverso:
 * bug del client, non un conflitto di stato sull'azione.
 */
export class HitlIdempotencyConflictError extends HitlHttpError {
  constructor(message: string, options: HitlErrorOptions = {}) {
    super(409, "IDEMPOTENCY_CONFLICT", message, options);
    this.name = "HitlIdempotencyConflictError";
  }
}

export class HitlMissingHandlerError extends HitlHttpError {
  constructor(actionType: string, options: HitlErrorOptions = {}) {
    super(
      500,
      "INTERNAL",
      `Handler HITL mancante per actionType "${actionType}"`,
      options,
    );
    this.name = "HitlMissingHandlerError";
  }
}
