import type { PendingAction } from "@personal-os/shared/hitl";
import { and, eq } from "drizzle-orm";
import type { TSchema } from "typebox";
import Value from "typebox/value";
import { db } from "../db/client";
import { pendingActions } from "../db/schema";

export type HitlDatabase = typeof db;
export type PendingActionRow = typeof pendingActions.$inferSelect;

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
