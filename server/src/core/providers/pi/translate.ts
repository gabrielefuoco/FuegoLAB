import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { ProviderEvent } from "@fuegolab/shared/provider";

/**
 * L'**unico** posto in cui si legge la forma di un evento Pi (ticket `155`).
 *
 * Il Core non vede mai `message_update`, `assistantMessageEvent` o `agent_settled`: vede
 * `ProviderEvent`. Se un giorno il SDK cambia un nome di campo, si cambia qui — e il test
 * `providers/__tests__/translate.test.ts` dice subito cosa si è rotto.
 *
 * Gli eventi che il Core non usa (delta dei tool call, retry, `queue_update`, …) non
 * diventano `ProviderEvent`: la traduzione è una decisione, non un riflesso.
 */
export function toProviderEvents(event: AgentSessionEvent): ProviderEvent[] {
  switch (event.type) {
    case "message_update": {
      const ame = event.assistantMessageEvent;
      switch (ame?.type) {
        case "thinking_start":
          return [{ type: "thinking_start" }];
        case "thinking_delta": {
          const delta = ame.delta ?? "";
          return delta ? [{ type: "thinking_delta", delta }] : [];
        }
        case "thinking_end": {
          const content = ame.content ?? "";
          return [content ? { type: "thinking_end", content } : { type: "thinking_end" }];
        }
        case "text_delta": {
          const delta = ame.delta ?? "";
          return delta ? [{ type: "text_delta", delta }] : [];
        }
        default:
          return [];
      }
    }

    case "tool_execution_start":
      return [
        {
          type: "tool_start",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        },
      ];

    case "tool_execution_end":
      return [
        {
          type: "tool_end",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          ok: !event.isError,
        },
      ];

    case "compaction_start":
      return [{ type: "compaction_start", reason: event.reason }];

    case "compaction_end":
      return [
        {
          type: "compaction_end",
          reason: event.reason,
          tokensBefore: event.result?.tokensBefore ?? null,
          tokensAfter: event.result?.estimatedTokensAfter ?? null,
          aborted: event.aborted,
          willRetry: event.willRetry,
          ...(event.errorMessage ? { errorMessage: event.errorMessage } : {}),
        },
      ];

    case "agent_settled":
      return [{ type: "turn_settled", aborted: Boolean(event.aborted) }];

    default:
      return [];
  }
}
