import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { ProviderEvent } from "@fuegolab/shared/provider";
import { BASH_TOOL } from "../../workspace/tools";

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

/**
 * Ciò che la riga `[turn]` (ticket `156`) deve sapere di un evento Pi: **fatti neutrali**.
 *
 * La misura non è un `ProviderEvent`: gli eventi sono il vocabolario del turno verso il
 * Core (e verso SSE), questa è la contabilità del costo. Tenerle separate evita che una
 * metrica nuova diventi un evento che il client deve ignorare — e permette di leggere
 * `durationMs`, che il Core non usa.
 */
export type MeasureSignal =
  | { kind: "turn_start" }
  | { kind: "turn_settled" }
  | { kind: "tool_start"; toolCallId: string }
  | {
      kind: "tool_end";
      toolCallId: string;
      /** Un comando shell: è il tempo che l'utente chiama «il sandbox». */
      command: boolean;
      durationMs?: number;
    }
  | {
      kind: "model_request";
      tokens: { cached: number; uncached: number; created: number };
    };

/**
 * L'unico altro punto in cui si legge la forma di un evento Pi: gli stessi eventi, ma con
 * i soli fatti che la riga `[turn]` somma. `null` = l'evento non dice niente sul costo.
 */
export function toMeasureSignal(event: AgentSessionEvent): MeasureSignal | null {
  switch (event.type) {
    case "turn_start":
      return { kind: "turn_start" };

    case "agent_settled":
      return { kind: "turn_settled" };

    case "tool_execution_start":
      return { kind: "tool_start", toolCallId: event.toolCallId };

    case "tool_execution_end":
      return {
        kind: "tool_end",
        toolCallId: event.toolCallId,
        command: event.toolName === BASH_TOOL,
        ...(typeof event.durationMs === "number"
          ? { durationMs: event.durationMs }
          : {}),
      };

    case "message_end": {
      // Un `message_end` dell'assistente = **una** risposta del modello (il SDK emette
      // usage anche sui `toolResult`: contarli gonfierebbe richieste e token).
      if (event.message.role !== "assistant") return null;
      const usage = event.message.usage;
      return {
        kind: "model_request",
        tokens: {
          cached: usage.cacheRead,
          uncached: usage.input,
          created: usage.cacheWrite,
        },
      };
    }

    default:
      return null;
  }
}
