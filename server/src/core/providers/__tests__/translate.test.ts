import { describe, expect, test } from "bun:test";
import type { ProviderEvent } from "@fuegolab/shared/provider";
import {
  fakeAgentSettledEvent,
  fakeCompactionEndEvent,
  fakeCompactionStartEvent,
  fakeTextDeltaEvent,
  fakeThinkingDeltaEvent,
  fakeThinkingEndEvent,
  fakeThinkingStartEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../../pi/fakeSession";
import { toProviderEvents } from "../pi/translate";

/**
 * La traduzione è l'unico punto in cui si legge la forma di un evento Pi (ticket 155): il
 * test fissa **cosa diventa cosa**, e cosa viene scartato di proposito.
 */
describe("providers/pi/translate: evento Pi → ProviderEvent", () => {
  const cases: Array<[string, unknown, ProviderEvent[]]> = [
    ["thinking_start", fakeThinkingStartEvent(), [{ type: "thinking_start" }]],
    [
      "thinking_delta",
      fakeThinkingDeltaEvent("sto pensando"),
      [{ type: "thinking_delta", delta: "sto pensando" }],
    ],
    [
      "thinking_end con contenuto",
      fakeThinkingEndEvent("sto pensando"),
      [{ type: "thinking_end", content: "sto pensando" }],
    ],
    ["thinking_end vuoto", fakeThinkingEndEvent(""), [{ type: "thinking_end" }]],
    [
      "text_delta",
      fakeTextDeltaEvent("Ciao"),
      [{ type: "text_delta", delta: "Ciao" }],
    ],
    [
      "tool_execution_start",
      fakeToolExecutionStartEvent("tc-1", "read", { path: "a.md" }),
      [{ type: "tool_start", toolCallId: "tc-1", toolName: "read" }],
    ],
    [
      "tool_execution_end (ok)",
      fakeToolExecutionEndEvent("tc-1", "read"),
      [{ type: "tool_end", toolCallId: "tc-1", toolName: "read", ok: true }],
    ],
    [
      "compaction_start",
      fakeCompactionStartEvent("overflow"),
      [{ type: "compaction_start", reason: "overflow" }],
    ],
    [
      "compaction_end",
      fakeCompactionEndEvent({
        reason: "threshold",
        tokensBefore: 120_000,
        tokensAfter: 8_000,
      }),
      [
        {
          type: "compaction_end",
          reason: "threshold",
          tokensBefore: 120_000,
          tokensAfter: 8_000,
          aborted: false,
          willRetry: false,
        },
      ],
    ],
    [
      "compaction_end fallita",
      fakeCompactionEndEvent({ reason: "manual", errorMessage: "boom" }),
      [
        {
          type: "compaction_end",
          reason: "manual",
          tokensBefore: null,
          tokensAfter: null,
          aborted: false,
          willRetry: false,
          errorMessage: "boom",
        },
      ],
    ],
    [
      "agent_settled",
      fakeAgentSettledEvent(true),
      [{ type: "turn_settled", aborted: true }],
    ],
  ];

  test.each(cases)("%s", (_name, piEvent, expected) => {
    // Gli eventi finti del repo sono eventi del SDK: il tipo lo sa, il test lo segue.
    expect(toProviderEvents(piEvent as never)).toEqual(expected);
  });

  test("un delta vuoto non diventa un evento: il Core non deve ricevere rumore", () => {
    expect(toProviderEvents(fakeTextDeltaEvent(""))).toEqual([]);
    expect(toProviderEvents(fakeThinkingDeltaEvent(""))).toEqual([]);
  });

  test("ciò che il Core non usa non passa il confine (niente riflesso automatico)", () => {
    // `message_end` e `agent_end` portano payload del vendor che il Core non legge: la
    // traduzione è una decisione, non un `switch` generico su tutto.
    expect(
      toProviderEvents({
        type: "agent_end",
        messages: [],
        willRetry: false,
      } as never),
    ).toEqual([]);
  });
});
