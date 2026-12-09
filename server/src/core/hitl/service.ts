import type { PendingAction } from "@personal-os/shared/hitl";
import { and, eq } from "drizzle-orm";
import type { TSchema } from "typebox";
import Value from "typebox/value";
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

export type HitlDatabase = typeof db;
export type GetBackendAppFn = typeof getBackendApp;
export type PendingActionRow = typeof pendingActions.$inferSelect;

export interface HitlDeps {
  database?: HitlDatabase;
  getApp?: GetBackendAppFn;
}

export interface ProposeActionInput<TPayload = unknown> {
  userId: string;
  appId: string;
  chatId: string;
  turnId: string;
  actionType: string;
  payload: TPayload;
  /**
   * Optional domain entity identifier used to deduplicate pending proposals
   * within `(chatId, turnId, actionType, entityId)` (e.g. `bookId`).
   * If omitted (`undefined`), `payload.bookId` is extracted when present.
   */
  dedupeEntityId?: string | null;
}

export interface ProposeActionResult {
  action: PendingAction;
  deduplicated: boolean;
}

export interface SchemaValidationIssue {
  path: string;
  message: string;
}

export function toPendingActionDto(row: PendingActionRow): PendingAction {
  return {
    id: row.id,
    appId: row.appId,
    chatId: row.chatId,
    turnId: row.turnId,
    actionType: row.actionType,
    status: row.status,
    payload: JSON.parse(row.payloadJson),
    result: row.resultJson ? JSON.parse(row.resultJson) : null,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

export function validatePayloadWithSchema(
  schema: TSchema,
  payload: unknown,
): { ok: true } | { ok: false; issues: SchemaValidationIssue[] } {
  if (Value.Check(schema, payload)) {
    return { ok: true };
  }
  const issues: SchemaValidationIssue[] = [];
  for (const err of Value.Errors(schema, payload)) {
    issues.push({
      path: err.instancePath || "/",
      message: err.message,
    });
  }
  return { ok: false, issues };
}

function extractEntityIdFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const bookId = (payload as Record<string, unknown>).bookId;
  return typeof bookId === "string" && bookId.trim().length > 0
    ? bookId.trim()
    : null;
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

/**
 * Invokes `handler.confirm` inside a synchronous SQLite transaction.
 * Because `HitlHandler.confirm` is typed as returning `Promise<{ result }>` while
 * `bun:sqlite` transactions are strictly synchronous, we inspect the settled Promise
 * via `Bun.peek` and reject immediately if the handler suspends on an `await`.
 */
function runSyncConfirmHandler(
  actionType: string,
  fn: () => Promise<{ result: unknown }>,
): { result: unknown } {
  const promise = fn();
  const status = Bun.peek.status(promise);

  if (status === "fulfilled") {
    return Bun.peek(promise) as { result: unknown };
  }

  if (status === "rejected") {
    promise.catch(() => {});
    throw Bun.peek(promise);
  }

  promise.catch(() => {});
  throw new HitlHttpError(
    500,
    "INTERNAL",
    `Handler HITL "${actionType}.confirm" ha eseguito un await asincrono dentro db.transaction; spostare I/O in resolveAssets/cleanup`,
  );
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

function safeCleanup(handler: HitlHandler, assets: unknown): void {
  if (!handler.cleanup) return;
  try {
    handler.cleanup(assets);
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "hitl_cleanup_error",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

/**
 * Proposes a new pending HITL action with deduplication on
 * `(chatId, turnId, actionType, entityId)` and no automatic expiration.
 */
export function proposePendingAction(
  input: ProposeActionInput,
  deps: { database?: HitlDatabase } = {},
): ProposeActionResult {
  const database = deps.database ?? db;
  const entityKey =
    input.dedupeEntityId !== undefined
      ? input.dedupeEntityId
      : extractEntityIdFromPayload(input.payload);

  return database.transaction(
    (tx) => {
      if (entityKey) {
        const candidates = tx
          .select()
          .from(pendingActions)
          .where(
            and(
              eq(pendingActions.userId, input.userId),
              eq(pendingActions.chatId, input.chatId),
              eq(pendingActions.turnId, input.turnId),
              eq(pendingActions.actionType, input.actionType),
              eq(pendingActions.status, "pending"),
            ),
          )
          .all();

        const existing = candidates.find(
          (row) =>
            extractEntityIdFromPayload(JSON.parse(row.payloadJson)) === entityKey,
        );
        if (existing) {
          return { action: toPendingActionDto(existing), deduplicated: true };
        }
      }

      const [inserted] = tx
        .insert(pendingActions)
        .values({
          id: crypto.randomUUID(),
          userId: input.userId,
          appId: input.appId,
          chatId: input.chatId,
          turnId: input.turnId,
          actionType: input.actionType,
          payloadJson: JSON.stringify(input.payload),
          status: "pending",
          createdAt: new Date(),
        })
        .returning()
        .all();

      return { action: toPendingActionDto(inserted), deduplicated: false };
    },
    { behavior: "immediate" },
  );
}

/**
 * Explicit cleanup hook for chat deletion (complements the DB `ON DELETE CASCADE`
 * FK on `pending_actions.chat_id`). Returns the number of deleted rows.
 */
export function cleanupPendingActionsForChat(
  userId: string,
  chatId: string,
  deps: { database?: HitlDatabase } = {},
): number {
  const database = deps.database ?? db;
  const deleted = database
    .delete(pendingActions)
    .where(
      and(
        eq(pendingActions.userId, userId),
        eq(pendingActions.chatId, chatId),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  return deleted.length;
}

/**
 * Confirms a single pending action using:
 * 1) pre-transaction validation and `resolveAssets`
 * 2) atomic claim (`WHERE status = 'pending'`) inside a synchronous SQLite transaction
 * 3) post-commit `cleanup`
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

  const assets = handler.resolveAssets
    ? await handler.resolveAssets(editedPayload)
    : undefined;

  const txOutcome = database.transaction(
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
        return { dto: toPendingActionDto(current), claimed: false as const };
      }

      let result: unknown;
      try {
        ({ result } = runSyncConfirmHandler(row.actionType, () =>
          handler.confirm({
            userId,
            action: toPendingActionDto(row),
            editedPayload,
            assets,
          }),
        ));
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

      return { dto: toPendingActionDto(updated), claimed: true as const };
    },
    { behavior: "immediate" },
  );

  if (txOutcome.claimed) {
    safeCleanup(handler, assets);
  }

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

  // Resolve all external assets outside SQLite transaction
  const settledAssets = await Promise.allSettled(
    prepared.map(async ({ item, row, handler }) => {
      if (row.status !== "pending" || !handler.resolveAssets) {
        return undefined;
      }
      return handler.resolveAssets(item.payload);
    }),
  );

  const assetsList: unknown[] = [];
  for (let i = 0; i < settledAssets.length; i++) {
    const settled = settledAssets[i];
    if (settled.status === "rejected") {
      const failedId = prepared[i].item.id;
      const reason =
        settled.reason instanceof Error
          ? settled.reason.message
          : String(settled.reason);
      throw new HitlConflictError(
        `Batch confirm fallito sull'item ${failedId}: ${reason}`,
        { failedActionId: failedId, reason },
      );
    }
    assetsList.push(settled.value);
  }

  const cleanupTargets: Array<{ handler: HitlHandler; assets: unknown }> = [];

  const results = database.transaction(
    (tx) => {
      const committed: PendingAction[] = [];
      const resolvedAt = new Date();

      for (let i = 0; i < prepared.length; i++) {
        const { item, row, handler } = prepared[i];
        const assets = assetsList[i];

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
          ({ result } = runSyncConfirmHandler(row.actionType, () =>
            handler.confirm({
              userId,
              action: toPendingActionDto(row),
              editedPayload: item.payload,
              assets,
            }),
          ));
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

        cleanupTargets.push({ handler, assets });
        committed.push(toPendingActionDto(updated));
      }

      return committed;
    },
    { behavior: "immediate" },
  );

  for (const target of cleanupTargets) {
    safeCleanup(target.handler, target.assets);
  }

  return results;
}
