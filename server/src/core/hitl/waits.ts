import type { PendingAction } from "@fuegolab/shared/hitl";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { chatSessions, hitlWaits } from "../db/schema";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import { wakeWaitWithMessage } from "../waits/wake";
import type { ExpiryWriter } from "./expiry";
import { proposalObjectLabel, type HitlDatabase } from "./propose";

export type HitlWaitRow = typeof hitlWaits.$inferSelect;
export type HitlWaitClosedReason = "woken" | "expired" | "closed_by_agent";

export const MAX_HITL_WAIT_NOTE_CHARS = 500;
const MAX_WAKE_RESULT_CHARS = 2_000;

export interface HitlWakeDeps {
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
}

export interface OpenHitlWaitInput {
  id: string;
  userId: string;
  appId: string;
  agentId: string;
  chatId: string;
  openedTurnId: string;
  actionId: string;
  note?: string | null;
  now?: Date;
}

/**
 * Registra (o aggiorna in modo idempotente) un'attesa HITL aperta per `(chatId, actionId)`.
 * L'indice unico parziale `uq_hitl_waits_open_action` garantisce al più una riga aperta per
 * coppia `(chat_id, action_id)`, evitando risvegli duplicati.
 */
export function openHitlWait(
  database: HitlDatabase,
  input: OpenHitlWaitInput,
): { wait: HitlWaitRow; created: boolean } {
  const now = input.now ?? new Date();
  const note = input.note?.trim() ? input.note.trim() : null;

  return database.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(hitlWaits)
        .where(
          and(
            eq(hitlWaits.chatId, input.chatId),
            eq(hitlWaits.actionId, input.actionId),
            isNull(hitlWaits.closedAt),
          ),
        )
        .get();

      if (existing) {
        if (note !== null && note !== existing.note) {
          const [updated] = tx
            .update(hitlWaits)
            .set({ note, openedTurnId: input.openedTurnId })
            .where(eq(hitlWaits.id, existing.id))
            .returning()
            .all();
          return { wait: updated ?? existing, created: false };
        }
        return { wait: existing, created: false };
      }

      const [inserted] = tx
        .insert(hitlWaits)
        .values({
          id: input.id,
          userId: input.userId,
          appId: input.appId,
          agentId: input.agentId,
          chatId: input.chatId,
          openedTurnId: input.openedTurnId,
          actionId: input.actionId,
          note,
          openedAt: now,
          closedAt: null,
          closedReason: null,
        })
        .returning()
        .all();

      return { wait: inserted!, created: true };
    },
    { behavior: "immediate" },
  );
}

/**
 * Claim atomico delle attese HITL aperte per le azioni indicate:
 * `UPDATE ... WHERE action_id IN (...) AND closed_at IS NULL RETURNING`.
 */
export function claimOpenHitlWaitsForActions(
  database: HitlDatabase,
  params: {
    actionIds: readonly string[];
    reason: HitlWaitClosedReason;
    now?: Date;
  },
): HitlWaitRow[] {
  if (params.actionIds.length === 0) return [];
  const now = params.now ?? new Date();
  return database
    .update(hitlWaits)
    .set({ closedAt: now, closedReason: params.reason })
    .where(
      and(
        inArray(hitlWaits.actionId, [...params.actionIds]),
        isNull(hitlWaits.closedAt),
      ),
    )
    .returning()
    .all();
}

/** Chiude senza svegliare le attese aperte collegate a proposte scadute. */
export function closeHitlWaitsForActions(
  writer: ExpiryWriter,
  params: {
    actionIds: readonly string[];
    reason: HitlWaitClosedReason;
    now?: Date;
  },
): number {
  if (params.actionIds.length === 0) return 0;
  const now = params.now ?? new Date();
  return writer
    .update(hitlWaits)
    .set({ closedAt: now, closedReason: params.reason })
    .where(
      and(
        inArray(hitlWaits.actionId, [...params.actionIds]),
        isNull(hitlWaits.closedAt),
      ),
    )
    .returning({ id: hitlWaits.id })
    .all().length;
}

/** Chiude senza svegliare tutte le attese HITL aperte della chat (es. archiviazione). */
export function closeHitlWaitsForChat(
  writer: ExpiryWriter,
  chatId: string,
  reason: HitlWaitClosedReason = "expired",
  now = new Date(),
): number {
  return writer
    .update(hitlWaits)
    .set({ closedAt: now, closedReason: reason })
    .where(and(eq(hitlWaits.chatId, chatId), isNull(hitlWaits.closedAt)))
    .returning({ id: hitlWaits.id })
    .all().length;
}

export function reopenHitlWaits(
  database: HitlDatabase,
  ids: readonly string[],
): void {
  if (ids.length === 0) return;
  database
    .update(hitlWaits)
    .set({ closedAt: null, closedReason: null })
    .where(inArray(hitlWaits.id, [...ids]))
    .run();
}

export function listOpenHitlWaits(
  database: HitlDatabase,
  chatId: string,
): HitlWaitRow[] {
  return database
    .select()
    .from(hitlWaits)
    .where(and(eq(hitlWaits.chatId, chatId), isNull(hitlWaits.closedAt)))
    .orderBy(asc(hitlWaits.openedAt), asc(hitlWaits.id))
    .all();
}

function summarizeResult(result: unknown): string {
  if (result === null || result === undefined) return "";
  try {
    const serialized = JSON.stringify(result);
    if (!serialized) return "";
    if (serialized.length <= MAX_WAKE_RESULT_CHARS) return serialized;
    return `${serialized.slice(0, MAX_WAKE_RESULT_CHARS - 1)}…`;
  } catch {
    return "";
  }
}

export function buildHitlWakeMessage(
  items: ReadonlyArray<{ action: PendingAction; wait: HitlWaitRow }>,
): string {
  const plural = items.length > 1;
  const lines = [
    plural
      ? "[sistema] Risveglio attesa HITL: l'utente ha deciso le proposte che stavi aspettando."
      : "[sistema] Risveglio attesa HITL: l'utente ha deciso la proposta che stavi aspettando.",
  ];

  for (const { action, wait } of items) {
    const statusText =
      action.status === "confirmed"
        ? "CONFERMATA (modifica già applicata al database)"
        : action.status === "rejected"
          ? "ANNULLATA dall'utente (nessuna modifica)"
          : "SCADUTA (nessuna modifica)";
    const label = proposalObjectLabel(action);
    const who =
      label && label !== action.actionType
        ? `${action.actionType} «${label}»`
        : action.actionType;
    const resultText =
      action.status === "confirmed" ? summarizeResult(action.result) : "";
    const suffix = resultText ? ` → ${resultText}` : "";
    lines.push(`- ${statusText} — ${who} (id: ${action.id})${suffix}`);
    if (wait.note) {
      lines.push(`  Nota della tua attesa: ${wait.note}`);
    }
  }

  lines.push(
    "",
    "Riprendi il lavoro tenendo conto dell'esito qui sopra: se confermata prosegui, se rifiutata proponi un'alternativa (non riaprire `hitl_wait` sulle azioni già decise).",
  );
  return lines.join("\n");
}

/**
 * Se esiste un'attesa HITL aperta per una delle azioni appena confermate/rifiutate,
 * la chiude atomicamente (`woken`) e accoda un turno di risveglio nella chat interessata.
 * Se nessuno aspettava, non accoda niente (resta il comportamento preambolo al turno dopo).
 */
export function wakeHitlWaitersForActions(
  database: HitlDatabase,
  actions: readonly PendingAction[],
  wake?: HitlWakeDeps,
): { wokenChats: number } {
  if (!wake || actions.length === 0) return { wokenChats: 0 };
  const now = wake.now ?? (() => new Date());
  const decided = actions.filter(
    (action) => action.status === "confirmed" || action.status === "rejected",
  );
  if (decided.length === 0) return { wokenChats: 0 };

  const claimed = claimOpenHitlWaitsForActions(database, {
    actionIds: decided.map((a) => a.id),
    reason: "woken",
    now: now(),
  });
  if (claimed.length === 0) return { wokenChats: 0 };

  const actionById = new Map(decided.map((a) => [a.id, a]));
  const waitsByChat = new Map<string, HitlWaitRow[]>();
  for (const wait of claimed) {
    const group = waitsByChat.get(wait.chatId);
    if (group) group.push(wait);
    else waitsByChat.set(wait.chatId, [wait]);
  }

  let wokenChats = 0;
  for (const [chatId, waits] of waitsByChat) {
    const chat = database
      .select({
        userId: chatSessions.userId,
        appId: chatSessions.appId,
        agentId: chatSessions.agentId,
      })
      .from(chatSessions)
      .where(eq(chatSessions.id, chatId))
      .get();

    if (!chat) continue;

    const pairs = waits
      .map((wait) => {
        const action = actionById.get(wait.actionId);
        return action ? { action, wait } : null;
      })
      .filter((entry): entry is { action: PendingAction; wait: HitlWaitRow } =>
        Boolean(entry),
      );

    if (pairs.length === 0) continue;

    const sortedIds = waits.map((w) => w.id).sort();
    const clientMessageId =
      sortedIds.length === 1
        ? `hitl:${sortedIds[0]}`
        : `hitl:batch:${sortedIds[0]}`;

    const wakeResult = wakeWaitWithMessage(
      {
        db: database as unknown as ChatDb,
        sessionHost: wake.sessionHost,
        getApp: wake.getApp,
        dataDir: wake.dataDir,
        now,
      },
      {
        userId: chat.userId,
        appId: chat.appId,
        agentId: chat.agentId,
        chatId,
        text: buildHitlWakeMessage(pairs),
        clientMessageId,
      },
    );

    if (!wakeResult.ok && wakeResult.reason === "queue_full") {
      reopenHitlWaits(
        database,
        waits.map((w) => w.id),
      );
      continue;
    }

    if (wakeResult.ok) {
      wokenChats += 1;
    }
  }

  return { wokenChats };
}
