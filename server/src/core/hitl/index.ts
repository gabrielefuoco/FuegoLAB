export {
  HitlConflictError,
  HitlHttpError,
  HitlIdempotencyConflictError,
  HitlMissingHandlerError,
  HitlNotFoundError,
  HitlValidationError,
  type HitlErrorOptions,
} from "./errors";
export {
  runCommitSync,
  runPlan,
  safeAbortPlan,
  safeAfterCommit,
} from "./executeHandler";
export {
  defineHitlHandler,
  type HitlActionContext,
  type HitlHandler,
  type HitlTransaction,
  type SyncResult,
  type TypedHitlHandler,
} from "./handlerTypes";
export {
  canonicalJson,
  decideRedelivery,
  payloadHashOf,
  REJECT_REQUEST_HASH,
  sha256Hex,
  type HitlIntent,
  type RedeliveryDecision,
} from "./idempotency";
export { createHitlRoutes } from "./routes";
export {
  hitlOutcomeContextForTurn,
  hitlOutcomePrefix,
  pendingHitlOutcomes,
  type HitlOutcomeEntry,
} from "./outcome";
export {
  expirePendingActionsForChat,
  expirePendingActionsOfOtherTurns,
  expireUnansweredPendingActions,
  type ExpiryWriter,
} from "./expiry";
export {
  batchConfirmActions,
  canDecideAction,
  cleanupPendingActionsForChat,
  confirmAction,
  findActionForUser,
  proposePendingAction,
  rejectAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type BatchConfirmMode,
  type BatchConfirmResult,
  type GetBackendAppFn,
  type HitlDatabase,
  type HitlDeps,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
} from "./service";
