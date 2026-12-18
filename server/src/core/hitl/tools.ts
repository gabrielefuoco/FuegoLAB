import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Type } from "typebox";
import { db as defaultDb } from "../db/client";
import { pendingActions } from "../db/schema";
import type { CustomToolDefinition, ToolContext } from "../registry/types";
import { labelFromPayload, parseResultJson } from "./outcome";
import type { HitlDatabase, PendingActionRow } from "./propose";
import { canDecideAction } from "./service";
import { MAX_HITL_WAIT_NOTE_CHARS, openHitlWait } from "./waits";

export const HITL_STATUS_TOOL = "hitl_status";
export const HITL_WAIT_TOOL = "hitl_wait";

export const HITL_TOOL_NAMES = [HITL_STATUS_TOOL, HITL_WAIT_TOOL] as const;

export const HITL_TOOL_LABELS: Record<string, string> = {
  [HITL_STATUS_TOOL]: "Controllo lo stato delle proposte...",
  [HITL_WAIT_TOOL]: "Mi metto in attesa della conferma...",
};

const DEFAULT_STATUS_LIMIT = 10;
const MAX_STATUS_LIMIT = 50;

export interface HitlToolsParams {
  ctx: ToolContext;
  database?: HitlDatabase;
  now?: () => Date;
}

const HitlStatusParams = Type.Object({
  actionId: Type.Optional(
    Type.String({
      description: "Id di una specifica proposta HITL da controllare.",
    }),
  ),
  ids: Type.Optional(
    Type.Array(Type.String(), {
      description: "Elenco di id di proposte HITL da controllare.",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_STATUS_LIMIT,
      description:
        "Numero massimo di proposte recenti della chat corrente da mostrare se ometti actionId/ids (default 10).",
    }),
  ),
});

const HitlWaitParams = Type.Object({
  actionId: Type.Optional(
    Type.String({
      description: "Id della proposta HITL da aspettare.",
    }),
  ),
  ids: Type.Optional(
    Type.Array(Type.String(), {
      description: "Elenco di id di proposte HITL da aspettare.",
    }),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: MAX_HITL_WAIT_NOTE_CHARS,
      description:
        "Promemoria opzionale su cosa fare al risveglio (es. «se confermata crea anche l'allenamento»).",
    }),
  ),
});

function textResult(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

function collectRequestedIds(params: {
  actionId?: unknown;
  ids?: unknown;
}): string[] {
  const out: string[] = [];
  const push = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  };
  push(params.actionId);
  if (Array.isArray(params.ids)) {
    for (const item of params.ids) push(item);
  }
  return out;
}

function findVisibleChatActions(
  database: HitlDatabase,
  ctx: ToolContext,
  opts: { ids?: readonly string[]; limit?: number },
): PendingActionRow[] {
  if (!ctx.chatId) return [];

  if (opts.ids) {
    if (opts.ids.length === 0) return [];
    const rows = database
      .select()
      .from(pendingActions)
      .where(
        and(
          eq(pendingActions.chatId, ctx.chatId),
          inArray(pendingActions.id, [...opts.ids]),
        ),
      )
      .orderBy(asc(pendingActions.createdAt), asc(pendingActions.id))
      .all();
    return rows.filter((row) => canDecideAction(database, row, ctx.userId));
  }

  const limit =
    typeof opts.limit === "number" && Number.isFinite(opts.limit)
      ? Math.min(MAX_STATUS_LIMIT, Math.max(1, Math.floor(opts.limit)))
      : DEFAULT_STATUS_LIMIT;

  const rows = database
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.chatId, ctx.chatId))
    .orderBy(desc(pendingActions.createdAt), desc(pendingActions.id))
    .limit(limit)
    .all();

  return rows.filter((row) => canDecideAction(database, row, ctx.userId));
}

function serializeActionStatus(row: PendingActionRow) {
  const parsedResult = parseResultJson(row.resultJson);
  return {
    id: row.id,
    actionType: row.actionType,
    status: row.status,
    label: labelFromPayload(row.payloadJson),
    ...(row.status === "confirmed"
      ? { result: parsedResult }
      : row.status !== "pending"
        ? { result: null }
        : {}),
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function formatActionLine(row: PendingActionRow): string {
  const label = labelFromPayload(row.payloadJson);
  const who = label ? `${row.actionType} «${label}»` : row.actionType;
  const result =
    row.status === "confirmed" && row.resultJson
      ? ` → ${JSON.stringify(parseResultJson(row.resultJson))}`
      : "";
  return `- ${row.id} (${who}): ${row.status}${result}`;
}

export function createHitlTools(params: HitlToolsParams): CustomToolDefinition[] {
  const database = params.database ?? (defaultDb as unknown as HitlDatabase);
  const now = params.now ?? (() => new Date());
  const { ctx } = params;

  return [
    {
      name: HITL_STATUS_TOOL,
      label: HITL_TOOL_LABELS[HITL_STATUS_TOOL]!,
      description:
        "Controlla in qualsiasi momento lo stato delle proposte HITL di questa chat (pending, confirmed, rejected, expired) con eventuale risultato committato. Passa `actionId` o `ids`, oppure omettili per leggere le ultime proposte della chat.",
      parameters: HitlStatusParams,
      async execute(
        _toolCallId: string,
        input: { actionId?: string; ids?: string[]; limit?: number },
      ) {
        const requestedIds = collectRequestedIds(input ?? {});
        const visible =
          requestedIds.length > 0
            ? findVisibleChatActions(database, ctx, { ids: requestedIds })
            : findVisibleChatActions(database, ctx, { limit: input?.limit });

        const visibleIds = new Set(visible.map((row) => row.id));
        const notFoundIds = requestedIds.filter((id) => !visibleIds.has(id));
        const actions = visible.map(serializeActionStatus);

        return textResult(
          JSON.stringify(
            {
              count: actions.length,
              actions,
              ...(notFoundIds.length > 0 ? { notFoundIds } : {}),
            },
            null,
            2,
          ),
        );
      },
    },
    {
      name: HITL_WAIT_TOOL,
      label: HITL_TOOL_LABELS[HITL_WAIT_TOOL]!,
      description: [
        "Registra un'attesa asincrona su una o più proposte HITL ancora pending (`actionId` o `ids`) e CHIUDI il turno:",
        "quando l'utente conferma o rifiuta la card vieni risvegliato automaticamente in chat con l'esito.",
        "Se la proposta è già stata decisa non apre l'attesa e restituisce subito lo stato attuale.",
      ].join(" "),
      parameters: HitlWaitParams,
      async execute(
        _toolCallId: string,
        input: { actionId?: string; ids?: string[]; note?: string },
      ) {
        const requestedIds = collectRequestedIds(input ?? {});
        if (requestedIds.length === 0) {
          return textResult(
            "Id mancante: passa `actionId` o `ids` con almeno una proposta HITL da aspettare.",
          );
        }

        const note = typeof input?.note === "string" ? input.note.trim() : "";
        if (note.length > MAX_HITL_WAIT_NOTE_CHARS) {
          return textResult(
            `Nota troppo lunga: ${note.length} caratteri, il massimo è ${MAX_HITL_WAIT_NOTE_CHARS}.`,
          );
        }

        const visible = findVisibleChatActions(database, ctx, {
          ids: requestedIds,
        });
        const visibleIds = new Set(visible.map((row) => row.id));
        const notFoundIds = requestedIds.filter((id) => !visibleIds.has(id));

        if (visible.length === 0) {
          return textResult(
            `Nessuna proposta trovata in questa chat per gli id indicati (${notFoundIds.join(", ")}).`,
          );
        }

        const pendingRows = visible.filter((row) => row.status === "pending");
        const decidedRows = visible.filter((row) => row.status !== "pending");

        if (pendingRows.length === 0) {
          const lines = [
            "Nessuna attesa aperta: le proposte indicate sono già state decise.",
            ...decidedRows.map(formatActionLine),
          ];
          if (notFoundIds.length > 0) {
            lines.push(`Non trovate in questa chat: ${notFoundIds.join(", ")}`);
          }
          lines.push(
            "",
            "NON chiudere il turno in attesa: procedi subito tenendo conto dell'esito qui sopra.",
          );
          return textResult(lines.join("\n"));
        }

        const opened = pendingRows.map((row) => ({
          row,
          ...openHitlWait(database, {
            id: crypto.randomUUID(),
            userId: ctx.userId,
            appId: ctx.appId,
            agentId: ctx.agentId,
            chatId: ctx.chatId,
            openedTurnId: ctx.turnId,
            actionId: row.id,
            note: note || null,
            now: now(),
          }),
        }));

        const lines = [
          opened.length === 1
            ? `Attesa HITL aperta: ${opened[0]!.wait.id}`
            : `Attese HITL aperte (${opened.length}):`,
          ...opened.map(
            ({ row, wait }) =>
              `- waitId ${wait.id} → ${row.id} (${
                labelFromPayload(row.payloadJson)
                  ? `${row.actionType} «${labelFromPayload(row.payloadJson)}»`
                  : row.actionType
              })`,
          ),
        ];

        if (decidedRows.length > 0) {
          lines.push("", "Già decise:", ...decidedRows.map(formatActionLine));
        }
        if (notFoundIds.length > 0) {
          lines.push("", `Non trovate in questa chat: ${notFoundIds.join(", ")}`);
        }

        lines.push(
          "",
          "CHIUDI IL TURNO ADESSO. Non chiamare altri tool: avvisa brevemente l'utente che attendi la decisione sulla card; appena conferma o rifiuta verrai risvegliato automaticamente con l'esito.",
        );
        return textResult(lines.join("\n"));
      },
    },
  ] as CustomToolDefinition[];
}
