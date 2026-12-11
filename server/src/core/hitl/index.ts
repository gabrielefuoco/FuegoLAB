export {
  HitlConflictError,
  HitlHttpError,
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
export { createHitlRoutes, hitlRoutes } from "./routes";
export {
  batchConfirmActions,
  cleanupPendingActionsForChat,
  confirmAction,
  proposePendingAction,
  rejectAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type GetBackendAppFn,
  type HitlDatabase,
  type HitlDeps,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
} from "./service";
