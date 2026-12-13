import type { ProviderEvent } from "@fuegolab/shared/provider";
import type { SseEvent } from "@fuegolab/shared/sse";
import { CORE_TOOL_LABELS } from "../attachments/readTool";
import { toSseCompactionEvents } from "./compaction";

/**
 * Dal vocabolario **dei provider** a quello **del protocollo** (ticket `155`).
 *
 * È l'unico punto in cui `ProviderEvent` diventa `SseEvent`: un adapter nuovo non tocca
 * niente qui, e il protocollo verso il client non cambia se non quando cambia questo file.
 * La traduzione è pura, quindi è testabile senza un server: è ciò che permette al test a
 * due adapter di dimostrare che il Core non sa chi ha emesso gli eventi.
 *
 * Nota: l'etichetta di un tool è **copy dell'interfaccia**, quindi è del Core. L'adapter
 * manda il nome; il plugin può dichiarare l'etichetta (`agent.toolLabels`), e ha la
 * precedenza sul fallback del Core.
 */
export interface TurnSseContext {
  /** Etichette dichiarate dall'agente del plugin: vincono sul fallback del Core. */
  toolLabels?: Record<string, string> | undefined;
}

export function toolLabelFor(name: string, ctx: TurnSseContext = {}): string {
  return ctx.toolLabels?.[name] ?? CORE_TOOL_LABELS[name] ?? `Eseguo ${name}...`;
}

/**
 * Un evento del provider diventa **zero o più** eventi SSE (la compaction è l'unico caso
 * che ne produce due: il divisore e, se è fallita, l'errore).
 *
 * `turn_settled` non produce niente: è la fine del turno, e chiuderlo è del Core
 * (`routes.ts` legge `aborted`, poi decide l'esito durevole).
 */
export function toSseEvents(
  event: ProviderEvent,
  ctx: TurnSseContext = {},
): SseEvent[] {
  switch (event.type) {
    case "thinking_start":
      return [{ event: "thinking_start", data: {} }];

    case "thinking_delta":
      return [{ event: "thinking_delta", data: { delta: event.delta } }];

    case "thinking_end":
      return [
        {
          event: "thinking_end",
          data: event.content ? { content: event.content } : {},
        },
      ];

    case "text_delta":
      return [{ event: "text_delta", data: { delta: event.delta } }];

    case "tool_start":
      return [
        {
          event: "tool_start",
          data: {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            label: toolLabelFor(event.toolName, ctx),
          },
        },
      ];

    case "tool_end":
      return [
        {
          event: "tool_end",
          data: {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            ok: event.ok,
          },
        },
      ];

    case "compaction_start":
    case "compaction_end":
      return toSseCompactionEvents(event);

    case "turn_settled":
      return [];
  }
}
