import type { PendingAction } from "@fuegolab/shared/hitl";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { pendingActions } from "../db/schema";
import { AppError } from "../http/errors";
import { getBackendApp } from "../registry";
import type { HitlHandler } from "../registry/types";
import {
  HitlConflictError,
  HitlHttpError,
  HitlMissingHandlerError,
  HitlNotFoundError,
  HitlValidationError,
} from "./errors";
import {
  runCommitSync,
  runPlan,
  safeAbortPlan,
  safeAfterCommit,
} from "./executeHandler";
import type { HitlActionContext } from "./handlerTypes";
import {
  cleanupPendingActionsForChat,
  proposePendingAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type HitlDatabase,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
} from "./propose";

export {
  cleanupPendingActionsForChat,
  proposePendingAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type HitlDatabase,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
};
export type GetBackendAppFn = typeof getBackendApp;

export interface HitlDeps {
  database?: HitlDatabase;
  getApp?: GetBackendAppFn;
}

function resolveHandler(
  getApp: GetBackendAppFn,
  appId: string,
  actionType: string,
  failedActionId?: string,
): HitlHandler {
  const handler = getApp(appId)?.hitlHandlers[actionType];
  if (!handler) {
    throw new HitlMissingHandlerError(actionType, { failedActionId });
  }
  return handler;
}

function mapSingleConfirmError(err: unknown): never {
  if (err instanceof HitlHttpError) {
    throw err;
  }
  if (err instanceof AppError) {
    if (err.status === 409) {
      throw new HitlConflictError(err.message, { reason: err.message });
    }
    throw err;
  }
  if (
    err &&
    typeof err === "object" &&
    "status" in err &&
    (err as { status?: unknown }).status === 409
  ) {
    const message =
      err instanceof Error ? err.message : "Conflitto durante la conferma";
    throw new HitlConflictError(message, { reason: message });
  }
  throw err;
}

function abortSettledPlans(
  prepared: Array<{ handler: HitlHandler }>,
  settledPlans: Array<PromiseSettledResult<unknown>>,
): void {
  for (let i = 0; i < settledPlans.length; i++) {
    const settled = settledPlans[i];
    if (settled.status === "fulfilled") {
      safeAbortPlan(prepared[i].handler, settled.value);
    }
  }
}

/**
 * Confirms a single pending action with the three-phase contract:
 * 1) `plan` (async, fuori transazione: I/O, download, file temporanei)
 * 2) atomic claim + `commit(tx, plan)` (sync, dentro una transazione SQLite)
 * 3) `afterCommit` se il commit riesce, `abortPlan` se il claim è perso o la tx fallisce
 */
export async function confirmAction(
  params: { userId: string; actionId: string; editedPayload: unknown },
  deps: HitlDeps = {},
): Promise<PendingAction> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId, actionId, editedPayload } = params;

  const row = database
    .select()
    .from(pendingActions)
    .where(
      and(eq(pendingActions.id, actionId), eq(pendingActions.userId, userId)),
    )
    .get();

  if (!row) {
    throw new HitlNotFoundError("Azione non trovata");
  }

  const handler = resolveHandler(getApp, row.appId, row.actionType);

  if (row.status === "rejected") {
    throw new HitlConflictError("Azione già rifiutata", {
      failedActionId: actionId,
      reason: "Azione già rifiutata",
    });
  }
  if (row.status === "confirmed") {
    return toPendingActionDto(row);
  }

  const validation = validatePayloadWithSchema(
    handler.payloadSchema,
    editedPayload,
  );
  if (!validation.ok) {
    throw new HitlValidationError("Payload non valido", {
      failedActionId: actionId,
      details: validation.issues,
    });
  }

  const action = toPendingActionDto(row);
  const ctx: HitlActionContext = { userId, action, editedPayload };

  // Fase 1: pianificazione async, fuori transazione (I/O, download, file temporanei).
  const plan = await runPlan(handler, editedPayload, ctx);

  let result: unknown;
  let txOutcome: { dto: PendingAction; claimed: boolean };
  try {
    txOutcome = database.transaction(
      (tx) => {
        const resolvedAt = new Date();
        const claimedRows = tx
          .update(pendingActions)
          .set({
            payloadJson: JSON.stringify(editedPayload),
            status: "confirmed",
            resolvedAt,
          })
          .where(
            and(
              eq(pendingActions.id, actionId),
              eq(pendingActions.userId, userId),
              eq(pendingActions.status, "pending"),
            ),
          )
          .returning({ id: pendingActions.id })
          .all();

        if (claimedRows.length === 0) {
          const current = tx
            .select()
            .from(pendingActions)
            .where(
              and(
                eq(pendingActions.id, actionId),
                eq(pendingActions.userId, userId),
              ),
            )
            .get();

          if (!current) {
            throw new HitlNotFoundError("Azione non trovata");
          }
          if (current.status === "rejected") {
            throw new HitlConflictError("Azione già rifiutata", {
              failedActionId: actionId,
              reason: "Azione già rifiutata",
            });
          }
          return { dto: toPendingActionDto(current), claimed: false };
        }

        // Fase 2: commit sincrono dentro la transazione, con la transazione esplicita.
        try {
          result = runCommitSync(row.actionType, handler, tx, plan, ctx);
        } catch (err) {
          mapSingleConfirmError(err);
        }

        const [updated] = tx
          .update(pendingActions)
          .set({ resultJson: JSON.stringify(result) })
          .where(
            and(
              eq(pendingActions.id, actionId),
              eq(pendingActions.userId, userId),
            ),
          )
          .returning()
          .all();

        return { dto: toPendingActionDto(updated), claimed: true };
      },
      { behavior: "immediate" },
    );
  } catch (err) {
    // Rollback o claim perso: i file temporanei del piano non devono restare su disco.
    safeAbortPlan(handler, plan);
    throw err;
  }

  if (!txOutcome.claimed) {
    // Un'altra richiesta ha già confermato: il piano di questa richiesta è sprecato.
    safeAbortPlan(handler, plan);
    return txOutcome.dto;
  }

  // Fase 3: cleanup post-commit (rename copertina, unlink vecchi file).
  safeAfterCommit(handler, result, plan, ctx);

  return txOutcome.dto;
}

/**
 * Rejects a single pending action with atomic claim and idempotency.
 */
export async function rejectAction(
  params: { userId: string; actionId: string },
  deps: HitlDeps = {},
): Promise<PendingAction> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId, actionId } = params;

  const row = database
    .select()
    .from(pendingActions)
    .where(
      and(eq(pendingActions.id, actionId), eq(pendingActions.userId, userId)),
    )
    .get();

  if (!row) {
    throw new HitlNotFoundError("Azione non trovata");
  }

  const handler = resolveHandler(getApp, row.appId, row.actionType);

  if (row.status === "confirmed") {
    throw new HitlConflictError("Azione già confermata", {
      failedActionId: actionId,
      reason: "Azione già confermata",
    });
  }
  if (row.status === "rejected") {
    return toPendingActionDto(row);
  }

  const claimOutcome = database.transaction(
    (tx) => {
      const [claimedRow] = tx
        .update(pendingActions)
        .set({ status: "rejected", resolvedAt: new Date() })
        .where(
          and(
            eq(pendingActions.id, actionId),
            eq(pendingActions.userId, userId),
            eq(pendingActions.status, "pending"),
          ),
        )
        .returning()
        .all();

      if (!claimedRow) {
        const current = tx
          .select()
          .from(pendingActions)
          .where(
            and(
              eq(pendingActions.id, actionId),
              eq(pendingActions.userId, userId),
            ),
          )
          .get();

        if (!current) {
          throw new HitlNotFoundError("Azione non trovata");
        }
        if (current.status === "confirmed") {
          throw new HitlConflictError("Azione già confermata", {
            failedActionId: actionId,
            reason: "Azione già confermata",
          });
        }
        return { dto: toPendingActionDto(current), claimed: false as const };
      }

      return { dto: toPendingActionDto(claimedRow), claimed: true as const };
    },
    { behavior: "immediate" },
  );

  if (!claimOutcome.claimed) {
    return claimOutcome.dto;
  }

  if (handler.reject) {
    try {
      await handler.reject({ userId, action: claimOutcome.dto });
    } catch (err) {
      database
        .update(pendingActions)
        .set({ status: "pending", resolvedAt: null })
        .where(
          and(
            eq(pendingActions.id, actionId),
            eq(pendingActions.userId, userId),
            eq(pendingActions.status, "rejected"),
          ),
        )
        .run();
      throw err;
    }
  }

  return claimOutcome.dto;
}

/**
 * Atomically confirms all items in a batch (all-or-nothing).
 * External assets are resolved for all pending items before opening the transaction.
 */
export async function batchConfirmActions(
  params: {
    userId: string;
    items: Array<{ id: string; payload: unknown }>;
  },
  deps: HitlDeps = {},
): Promise<PendingAction[]> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId, items } = params;

  if (!Array.isArray(items) || items.length === 0) {
    throw new HitlValidationError("Nessuna azione da confermare");
  }

  const seenIds = new Set<string>();
  for (const item of items) {
    if (seenIds.has(item.id)) {
      throw new HitlValidationError(
        `ID azione duplicato nel batch: ${item.id}`,
        { failedActionId: item.id },
      );
    }
    seenIds.add(item.id);
  }

  const prepared = items.map((item) => {
    const row = database
      .select()
      .from(pendingActions)
      .where(
        and(
          eq(pendingActions.id, item.id),
          eq(pendingActions.userId, userId),
        ),
      )
      .get();

    if (!row) {
      throw new HitlNotFoundError("Azione non trovata", {
        failedActionId: item.id,
      });
    }

    const handler = resolveHandler(getApp, row.appId, row.actionType, item.id);

    if (row.status === "rejected") {
      throw new HitlConflictError(
        `Batch confirm fallito sull'item ${item.id}: Azione già rifiutata`,
        { failedActionId: item.id, reason: "Azione già rifiutata" },
      );
    }

    if (row.status === "pending") {
      const validation = validatePayloadWithSchema(
        handler.payloadSchema,
        item.payload,
      );
      if (!validation.ok) {
        throw new HitlValidationError(
          `Payload non valido per l'item ${item.id}`,
          { failedActionId: item.id, details: validation.issues },
        );
      }
    }

    return { item, row, handler };
  });

  // Fase 1 del batch: pianifica tutto l'I/O fuori dalla transazione SQLite.
  const settledPlans = await Promise.allSettled(
    prepared.map(async ({ item, row, handler }) => {
      if (row.status !== "pending") return undefined;
      return runPlan(handler, item.payload, {
        userId,
        action: toPendingActionDto(row),
        editedPayload: item.payload,
      });
    }),
  );

  const plansList: unknown[] = [];
  for (let i = 0; i < settledPlans.length; i++) {
    const settled = settledPlans[i];
    if (settled.status === "rejected") {
      const failedId = prepared[i].item.id;
      const reason =
        settled.reason instanceof Error
          ? settled.reason.message
          : String(settled.reason);
      // I piani già creati dagli altri item non devono lasciare file orfani.
      abortSettledPlans(prepared, settledPlans);
      throw new HitlConflictError(
        `Batch confirm fallito sull'item ${failedId}: ${reason}`,
        { failedActionId: failedId, reason },
      );
    }
    plansList.push(settled.value);
  }

  const postCommitTargets: Array<{
    handler: HitlHandler;
    result: unknown;
    plan: unknown;
    ctx: HitlActionContext;
  }> = [];

  let results: PendingAction[];
  try {
    results = database.transaction(
      (tx) => {
        const committed: PendingAction[] = [];
        const resolvedAt = new Date();

        for (let i = 0; i < prepared.length; i++) {
          const { item, row, handler } = prepared[i];
          const plan = plansList[i];
          const ctx: HitlActionContext = {
            userId,
            action: toPendingActionDto(row),
            editedPayload: item.payload,
          };

          if (row.status === "confirmed") {
            const current = tx
              .select()
              .from(pendingActions)
              .where(
                and(
                  eq(pendingActions.id, item.id),
                  eq(pendingActions.userId, userId),
                ),
              )
              .get();
            if (!current) {
              throw new HitlNotFoundError("Azione non trovata", {
                failedActionId: item.id,
              });
            }
            if (current.status === "rejected") {
              throw new HitlConflictError(
                `Batch confirm fallito sull'item ${item.id}: Azione già rifiutata`,
                { failedActionId: item.id, reason: "Azione già rifiutata" },
              );
            }
            committed.push(toPendingActionDto(current));
            continue;
          }

          const claimedRows = tx
            .update(pendingActions)
            .set({
              payloadJson: JSON.stringify(item.payload),
              status: "confirmed",
              resolvedAt,
            })
            .where(
              and(
                eq(pendingActions.id, item.id),
                eq(pendingActions.userId, userId),
                eq(pendingActions.status, "pending"),
              ),
            )
            .returning({ id: pendingActions.id })
            .all();

          if (claimedRows.length === 0) {
            const current = tx
              .select()
              .from(pendingActions)
              .where(
                and(
                  eq(pendingActions.id, item.id),
                  eq(pendingActions.userId, userId),
                ),
              )
              .get();

            if (!current) {
              throw new HitlNotFoundError("Azione non trovata", {
                failedActionId: item.id,
              });
            }
            if (current.status === "rejected") {
              throw new HitlConflictError(
                `Batch confirm fallito sull'item ${item.id}: Azione già rifiutata`,
                { failedActionId: item.id, reason: "Azione già rifiutata" },
              );
            }
            committed.push(toPendingActionDto(current));
            continue;
          }

          let result: unknown;
          try {
            result = runCommitSync(row.actionType, handler, tx, plan, ctx);
          } catch (err) {
            if (err instanceof HitlHttpError && err.status === 500) {
              throw err;
            }
            const reason = err instanceof Error ? err.message : String(err);
            throw new HitlConflictError(
              `Batch confirm fallito sull'item ${item.id}: ${reason}`,
              { failedActionId: item.id, reason },
            );
          }

          const [updated] = tx
            .update(pendingActions)
            .set({ resultJson: JSON.stringify(result) })
            .where(
              and(
                eq(pendingActions.id, item.id),
                eq(pendingActions.userId, userId),
              ),
            )
            .returning()
            .all();

          postCommitTargets.push({ handler, result, plan, ctx });
          committed.push(toPendingActionDto(updated));
        }

        return committed;
      },
      { behavior: "immediate" },
    );
  } catch (err) {
    // Rollback del batch: nessun effetto, quindi tutti i piani vanno abortiti.
    for (let i = 0; i < prepared.length; i++) {
      safeAbortPlan(prepared[i].handler, plansList[i]);
    }
    throw err;
  }

  for (const target of postCommitTargets) {
    safeAfterCommit(target.handler, target.result, target.plan, target.ctx);
  }

  return results;
}
