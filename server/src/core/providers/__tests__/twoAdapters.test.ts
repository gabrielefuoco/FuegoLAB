import { describe, expect, test } from "bun:test";
import type {
  ProviderAdapter,
  ProviderDescriptor,
  ProviderEvent,
  ProviderSession,
  RunTurnInput,
  SteerDisposition,
  TurnOutcome,
} from "@fuegolab/shared/provider";
import { toSseEvents } from "../../chat/turnEvents";
import {
  FakeAgentSession,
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
import { PI_DESCRIPTOR, PiProviderSession } from "../pi/adapter";

/**
 * Il **criterio di verità** del ticket 155: due adapter, **lo stesso test di turno**.
 *
 * Da una parte l'adapter di Pi, con la sessione finta che il repo usa già nei test
 * (`FakeAgentSession`): emette eventi del SDK, che `translate.ts` normalizza. Dall'altra un
 * adapter finto che emette direttamente `ProviderEvent`, senza SDK e senza traduzione.
 *
 * Se questi due producono la stessa sequenza di eventi, le stesse `SseEvent` e lo stesso
 * esito del turno, allora il Core non sa (e non può sapere) chi ha emesso cosa. Se per far
 * passare questo test servisse un `if (provider.id === "…")` nel Core, il confine sarebbe
 * nel posto sbagliato: il test è scritto apposta perché quel `if` non compili.
 */

/** Lo script del turno, nella forma neutra: è la verità di ciò che deve succedere. */
const SCRIPT: ProviderEvent[] = [
  { type: "thinking_start" },
  { type: "thinking_delta", delta: "sto pensando" },
  { type: "thinking_end", content: "sto pensando" },
  { type: "tool_start", toolCallId: "tc-1", toolName: "read" },
  { type: "tool_end", toolCallId: "tc-1", toolName: "read", ok: true },
  { type: "text_delta", delta: "Ciao" },
  { type: "text_delta", delta: " mondo" },
  { type: "compaction_start", reason: "threshold" },
  {
    type: "compaction_end",
    reason: "threshold",
    tokensBefore: 120_000,
    tokensAfter: 8_000,
    aborted: false,
    willRetry: false,
  },
  { type: "text_delta", delta: "!" },
  { type: "turn_settled", aborted: false },
];

const FINAL_TEXT = "Ciao mondo!";
const FINAL_TOKENS = 8_000;

/**
 * Lo **stesso** script in eventi del SDK Pi. Scritto a mano di proposito: se `translate.ts`
 * cambia idea su un campo, questo elenco e `SCRIPT` smettono di coincidere e il test lo
 * dice.
 */
const PI_SCRIPT = [
  fakeThinkingStartEvent(),
  fakeThinkingDeltaEvent("sto pensando"),
  fakeThinkingEndEvent("sto pensando"),
  fakeToolExecutionStartEvent("tc-1", "read", {}),
  fakeToolExecutionEndEvent("tc-1", "read"),
  fakeTextDeltaEvent("Ciao"),
  fakeTextDeltaEvent(" mondo"),
  fakeCompactionStartEvent("threshold"),
  fakeCompactionEndEvent({
    reason: "threshold",
    tokensBefore: 120_000,
    tokensAfter: 8_000,
  }),
  fakeTextDeltaEvent("!"),
  fakeAgentSettledEvent(false),
];

/** L'adapter di Pi, montato come lo monterebbe il Core: stesso contratto, stessa sessione. */
function piAdapter(): ProviderAdapter<string> {
  return {
    descriptor: PI_DESCRIPTOR,
    openSession: async () =>
      new PiProviderSession(
        new FakeAgentSession({
          activeToolNames: ["read"],
          turns: [
            {
              events: PI_SCRIPT,
              // Il SDK aggiorna il contesto a fine turno, non a `compaction_end`: qui il
              // valore che il Core leggerebbe davvero.
              contextUsage: {
                tokens: FINAL_TOKENS,
                contextWindow: 1_000_000,
                percent: 0.008,
              },
            },
          ],
          contextUsage: { tokens: 120, contextWindow: 1_000_000, percent: 0 },
        }),
        { turnTimeoutMs: 2_000 },
      ),
  };
}

/**
 * L'adapter finto: nessun SDK, nessuna traduzione. Raccoglie gli eventi da uno script e li
 * emette come `ProviderEvent`. È il secondo runtime che il ticket non vuole aggiungere — ma
 * che serve per dimostrare che si potrebbe.
 */
class ScriptedProviderSession implements ProviderSession {
  private listeners = new Set<(event: ProviderEvent) => void>();
  private disposedFlag = false;
  private contextTokensValue: number | null = 120;
  private assistantTextValue = "";
  readonly steerHistory: string[] = [];

  constructor(private readonly script: ProviderEvent[]) {}

  subscribe(listener: (event: ProviderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async runTurn(_input: RunTurnInput): Promise<TurnOutcome> {
    let aborted = false;
    for (const event of this.script) {
      if (event.type === "text_delta") this.assistantTextValue += event.delta;
      if (event.type === "turn_settled") aborted = event.aborted;
      if (event.type === "compaction_end") {
        this.contextTokensValue = event.tokensAfter;
      }
      for (const listener of [...this.listeners]) listener(event);
    }
    return {
      timedOut: false,
      aborted,
      partialText: this.assistantTextValue,
    };
  }

  async steer(text: string): Promise<SteerDisposition> {
    this.steerHistory.push(text);
    return "queued";
  }

  async abort(): Promise<void> {}

  async compact(): Promise<void> {}

  contextTokens(): number | null {
    return this.contextTokensValue;
  }

  assistantText(): string | null {
    return this.assistantTextValue || null;
  }

  getActiveToolNames(): string[] {
    return ["read"];
  }

  get autoCompactionEnabled(): boolean {
    return true;
  }

  get disposed(): boolean {
    return this.disposedFlag;
  }

  dispose(): void {
    this.disposedFlag = true;
    this.listeners.clear();
  }
}

const scriptedAdapter: ProviderAdapter<string> = {
  // Il descriptor del secondo adapter è un **dato**: il Core lo legge, non lo confronta.
  descriptor: {
    ...PI_DESCRIPTOR,
    capabilities: { ...PI_DESCRIPTOR.capabilities, steer: "queued" },
  },
  openSession: async () => new ScriptedProviderSession(SCRIPT),
};

/** Lo stesso "test di turno", eseguito su qualunque adapter. */
async function runTurnScenario(adapter: ProviderAdapter<string>, promptText: string) {
  const session = await adapter.openSession(promptText);
  const events: ProviderEvent[] = [];
  const unsubscribe = session.subscribe((event) => events.push(event));

  const outcome = await session.runTurn({ text: promptText, timeoutMs: 2_000 });

  unsubscribe();
  const contextTokens = session.contextTokens();
  const assistantText = session.assistantText();
  const activeTools = session.getActiveToolNames();
  session.dispose();

  return {
    providerKind: adapter.descriptor.id,
    events,
    sse: events.flatMap((event) => toSseEvents(event)),
    outcome,
    contextTokens,
    assistantText,
    activeTools,
    disposed: session.disposed,
  };
}

describe("due adapter, lo stesso turno (criterio di verità del ticket 155)", () => {
  test("l'adapter Pi e un adapter finto producono gli stessi ProviderEvent, le stesse SSE e lo stesso esito", async () => {
    const fromPi = await runTurnScenario(piAdapter(), "ciao");
    const fromScript = await runTurnScenario(scriptedAdapter, "ciao");

    // 1. Il vocabolario: identico, evento per evento.
    expect(fromPi.events).toEqual(SCRIPT);
    expect(fromScript.events).toEqual(SCRIPT);

    // 2. Il protocollo verso il client: il Core traduce gli uni e gli altri allo stesso modo.
    expect(fromPi.sse).toEqual(fromScript.sse);
    expect(fromPi.sse.map((event) => event.event)).toEqual([
      "thinking_start",
      "thinking_delta",
      "thinking_end",
      "tool_start",
      "tool_end",
      "text_delta",
      "text_delta",
      "compaction_start",
      "compaction_end",
      "text_delta",
      // `turn_settled` non emette niente: chiudere il turno è del Core.
    ]);

    // 3. L'esito del turno e lo stato leggibile dal Core.
    expect(fromPi.outcome).toEqual({
      timedOut: false,
      aborted: false,
      partialText: FINAL_TEXT,
    });
    expect(fromScript.outcome).toEqual(fromPi.outcome);
    expect(fromPi.contextTokens).toBe(FINAL_TOKENS);
    expect(fromScript.contextTokens).toBe(FINAL_TOKENS);
    expect(fromPi.assistantText).toBe(FINAL_TEXT);
    expect(fromScript.assistantText).toBe(FINAL_TEXT);
    expect(fromPi.activeTools).toEqual(["read"]);
    expect(fromScript.activeTools).toEqual(["read"]);
    expect(fromPi.disposed).toBe(true);
    expect(fromScript.disposed).toBe(true);
  });

  test("il turno abortito ha la stessa forma sui due adapter", async () => {
    const abortScript: ProviderEvent[] = [
      { type: "text_delta", delta: "Prima parte" },
      { type: "turn_settled", aborted: true },
    ];
    const piAbort = new PiProviderSession(
      new FakeAgentSession({
        turns: [
          {
            events: [
              fakeTextDeltaEvent("Prima parte"),
              fakeAgentSettledEvent(true),
            ],
          },
        ],
      }),
      { turnTimeoutMs: 2_000 },
    );
    const scripted = new ScriptedProviderSession(abortScript);

    const run = async (session: ProviderSession) => {
      const events: ProviderEvent[] = [];
      session.subscribe((event) => events.push(event));
      const outcome = await session.runTurn({ text: "scrivi", timeoutMs: 2_000 });
      session.dispose();
      return { events, outcome };
    };

    const a = await run(piAbort);
    const b = await run(scripted);
    expect(a).toEqual(b);
    expect(a.events).toEqual(abortScript);
    expect(a.outcome.aborted).toBe(true);
  });
});
