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
  type HitlCardNature,
  type HitlHandler,
  type HitlTransaction,
  type SyncResult,
  type TypedHitlHandler,
} from "./handlerTypes";
export {
  hitlHandlerOf,
  hitlNatureOf,
  hitlTopicsOf,
  isPostNature,
  type HitlAppLookup,
  type HitlHandlerShape,
} from "./nature";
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
  labelFromPayload,
  parseResultJson,
  pendingHitlOutcomes,
  type HitlOutcomeEntry,
} from "./outcome";
export {
  HITL_STATUS_TOOL,
  HITL_TOOL_LABELS,
  HITL_TOOL_NAMES,
  HITL_WAIT_TOOL,
  createHitlTools,
  type HitlToolsParams,
} from "./tools";
export {
  MAX_HITL_WAIT_NOTE_CHARS,
  buildHitlWakeMessage,
  claimOpenHitlWaitsForActions,
  closeHitlWaitsForActions,
  closeHitlWaitsForChat,
  listOpenHitlWaits,
  openHitlWait,
  reopenHitlWaits,
  wakeHitlWaitersForActions,
  type HitlWaitClosedReason,
  type HitlWaitRow,
  type HitlWakeDeps,
  type OpenHitlWaitInput,
} from "./waits";
export {
  CONFIRM_TTL_MS,
  expireOverdueConfirmActions,
  expireOverdueConfirmActionsForChat,
  expirePendingActionsForChat,
  expireSupersededConfirmActions,
  expireUnansweredPendingActions,
  invalidatePendingActionsByTopics,
  type ExpiryWriter,
} from "./expiry";
export {
  batchConfirmActions,
  canDecideAction,
  cleanupPendingActionsForChat,
  confirmAction,
  findActionForUser,
  listPendingActionsByType,
  proposePendingAction,
  rejectAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type BatchConfirmMode,
  type BatchConfirmResult,
  type GetBackendAppFn,
  type HitlDatabase,
  type HitlDeps,
  type HitlWakeDeps as ServiceHitlWakeDeps,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
} from "./service";
