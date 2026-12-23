import { Type } from "typebox";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import type { CustomToolDefinition, ToolContext } from "../registry/types";
import { notify } from "./notify";

/**
 * `notify_user` (mappa 12, ticket 235): l'agente manda una **notifica** alla persona, senza
 * scrivere messaggi nel thread. Serve a ciò che l'agente fa senza che glielo abbia chiesto
 * — la stima su una sessione chiusa in automatico — e che la persona deve sapere (e poter
 * correggere in chat).
 *
 * La notifica è di tipo `agent`, il titolo lo scrive l'agente, il collegamento è **questa
 * chat** (dove la persona può rispondere). Passa da `notify()`: presenza e preferenze
 * restano lì (se la persona è già in chat la notifica non si crea, e non è un errore).
 */

export const NOTIFY_USER_TOOL = "notify_user";
export const NOTIFY_USER_TITLE_MAX_CHARS = 160;

export const NOTIFY_USER_TOOL_LABELS: Record<string, string> = {
  [NOTIFY_USER_TOOL]: "Mando una notifica...",
};

const NotifyUserParams = Type.Object({
  title: Type.String({
    minLength: 1,
    maxLength: NOTIFY_USER_TITLE_MAX_CHARS,
    description:
      "Il testo della notifica, una riga (es. «Ho chiuso la sessione di ieri: RPE 8 stimato — dimmi se era diverso»).",
  }),
});

function textResult(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

export interface NotifyUserToolParams {
  ctx: ToolContext;
  database?: ChatDb;
}

export function createNotifyUserTool(
  params: NotifyUserToolParams,
): CustomToolDefinition {
  const { ctx } = params;
  return {
    name: NOTIFY_USER_TOOL,
    label: NOTIFY_USER_TOOL_LABELS[NOTIFY_USER_TOOL]!,
    description:
      "Manda una notifica alla persona (tipo «agent») collegata a questa chat, senza scrivere messaggi nel thread. Usala per ciò che fai senza richiesta e che deve sapere (es. la stima su una sessione chiusa in automatico).",
    parameters: NotifyUserParams,
    async execute(_toolCallId: string, input: { title?: string }) {
      const title = typeof input?.title === "string" ? input.title.trim() : "";
      if (!title) {
        return textResult("Titolo della notifica mancante.");
      }
      const instanceId = ctx.chatInstanceId ?? null;
      if (!instanceId) {
        return textResult(
          "Nessuna istanza in questa chat: la notifica non si può mandare.",
        );
      }
      const created = notify(params.database ?? (defaultDb as unknown as ChatDb), {
        instanceId,
        recipientId: ctx.userId,
        type: "agent",
        title,
        link: { kind: "chat", appId: ctx.appId, chatId: ctx.chatId },
      });
      return textResult(
        created
          ? JSON.stringify({ status: "sent", notificationId: created.id }, null, 2)
          : JSON.stringify(
              {
                status: "skipped",
                reason:
                  "La persona è già in chat (presenza) o ha spento le notifiche di tipo agent.",
              },
              null,
              2,
            ),
      );
    },
  };
}
