import type {
  AgentSessionEvent,
  AgentSessionEventListener,
  ContextUsage,
  PromptOptions,
} from "@earendil-works/pi-coding-agent";
import type { AgentSessionLike, CompactionResultLike } from "./sessionHost";

type MessageUpdateEvent = Extract<
  AgentSessionEvent,
  { type: "message_update" }
>;
type TextDeltaAssistantEvent = Extract<
  MessageUpdateEvent["assistantMessageEvent"],
  { type: "text_delta" }
>;
type AssistantMessage = TextDeltaAssistantEvent["partial"];
type StopReason = AssistantMessage["stopReason"];
type Usage = AssistantMessage["usage"];

const ZERO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
};

export function createFakeAssistantMessage(
  text = "",
  stopReason: StopReason = "stop",
): AssistantMessage {
  return {
    role: "assistant",
    content: text ? [{ type: "text", text }] : [],
    api: "openai-completions",
    provider: "fake",
    model: "fake-model",
    usage: ZERO_USAGE,
    stopReason,
    timestamp: Date.now(),
  };
}

export function fakeTextDeltaEvent(
  delta: string,
  partialText = delta,
): AgentSessionEvent {
  const partial = createFakeAssistantMessage(partialText, "pending");
  return {
    type: "message_update",
    message: partial,
    assistantMessageEvent: {
      type: "text_delta",
      contentIndex: 0,
      delta,
      partial,
    },
  };
}

export function fakeThinkingStartEvent(): AgentSessionEvent {
  const partial = createFakeAssistantMessage("", "pending");
  return {
    type: "message_update",
    message: partial,
    assistantMessageEvent: {
      type: "thinking_start",
      contentIndex: 0,
      partial,
    },
  };
}

export function fakeThinkingDeltaEvent(delta: string): AgentSessionEvent {
  const partial = createFakeAssistantMessage("", "pending");
  return {
    type: "message_update",
    message: partial,
    assistantMessageEvent: {
      type: "thinking_delta",
      contentIndex: 0,
      delta,
      partial,
    },
  };
}

export function fakeThinkingEndEvent(content = ""): AgentSessionEvent {
  const partial = createFakeAssistantMessage("", "pending");
  return {
    type: "message_update",
    message: partial,
    assistantMessageEvent: {
      type: "thinking_end",
      contentIndex: 0,
      content,
      partial,
    },
  };
}

export function fakeToolExecutionStartEvent(
  toolCallId: string,
  toolName: string,
  args: unknown = {},
): AgentSessionEvent {
  return {
    type: "tool_execution_start",
    toolCallId,
    toolName,
    args,
  };
}

export function fakeToolExecutionEndEvent(
  toolCallId: string,
  toolName: string,
  result: unknown = { content: [{ type: "text", text: "ok" }], details: {} },
  isError = false,
): AgentSessionEvent {
  return {
    type: "tool_execution_end",
    toolCallId,
    toolName,
    result,
    isError,
  };
}

export function fakeMessageEndEvent(
  text: string,
  stopReason: StopReason = "stop",
): AgentSessionEvent {
  return {
    type: "message_end",
    message: createFakeAssistantMessage(text, stopReason),
  };
}

export function fakeAgentSettledEvent(aborted = false): AgentSessionEvent {
  return {
    type: "agent_settled",
    aborted,
  };
}

/**
 * `turn_start`/`turn_end` come li emette il SDK a ogni giro dell'agente (ticket 156):
 * sono i due eventi da cui la riga `[turn]` ricava `turnMs`.
 */
export function fakeTurnStartEvent(): AgentSessionEvent {
  return { type: "turn_start" };
}

export function fakeTurnEndEvent(): AgentSessionEvent {
  return {
    type: "turn_end",
    message: createFakeAssistantMessage(""),
    toolResults: [],
  };
}

export function fakeCompactionStartEvent(
  reason: "manual" | "threshold" | "overflow" = "threshold",
): AgentSessionEvent {
  return { type: "compaction_start", reason };
}

export function fakeCompactionEndEvent(options: {
  reason?: "manual" | "threshold" | "overflow";
  tokensBefore?: number;
  tokensAfter?: number;
  aborted?: boolean;
  willRetry?: boolean;
  errorMessage?: string;
  /** `false` per simulare una compaction che non ha prodotto un risultato. */
  withResult?: boolean;
} = {}): AgentSessionEvent {
  const {
    reason = "threshold",
    tokensBefore = 120_000,
    tokensAfter,
    aborted = false,
    willRetry = false,
    errorMessage,
    withResult = errorMessage === undefined,
  } = options;
  return {
    type: "compaction_end",
    reason,
    result: withResult
      ? {
          summary: "riassunto finto",
          firstKeptEntryId: "entry-1",
          tokensBefore,
          ...(tokensAfter !== undefined
            ? { estimatedTokensAfter: tokensAfter }
            : {}),
        }
      : undefined,
    aborted,
    willRetry,
    ...(errorMessage ? { errorMessage } : {}),
  };
}

export interface FakePromptContext {
  text: string;
  options?: PromptOptions;
  emit: (event: AgentSessionEvent) => void;
  signal: AbortSignal;
  session: FakeAgentSession;
}

export interface FakeTurnConfig {
  events?: AgentSessionEvent[];
  stepDelayMs?: number;
  hangUntilAbort?: boolean;
  finalText?: string;
  contextUsage?: ContextUsage;
  onPrompt?: (ctx: FakePromptContext) => Promise<void> | void;
}

export interface FakeAgentSessionOptions {
  activeToolNames?: string[];
  contextUsage?: ContextUsage;
  turns?: FakeTurnConfig[];
  events?: AgentSessionEvent[];
  stepDelayMs?: number;
  hangUntilAbort?: boolean;
  onPrompt?: FakeTurnConfig["onPrompt"];
  steerDisposition?: "queued" | "handled";
  /** Risultato di `compact()`: di default una compaction riuscita. */
  onCompact?: (ctx: {
    instructions: string | undefined;
    emit: (event: AgentSessionEvent) => void;
    session: FakeAgentSession;
  }) => Promise<FakeCompactOutcome> | FakeCompactOutcome;
  onSteer?: (
    text: string,
    ctx: {
      emit: (event: AgentSessionEvent) => void;
      session: FakeAgentSession;
    },
  ) => Promise<"queued" | "handled"> | "queued" | "handled";
}

export interface FakeCompactOutcome {
  tokensBefore?: number;
  tokensAfter?: number;
  /** Se presente, `compact()` rigetta con questo messaggio. */
  error?: string;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

export class FakeAgentSession implements AgentSessionLike {
  readonly promptHistory: Array<{ text: string; options?: PromptOptions }> = [];
  readonly customMessages: Array<{
    customType: string;
    content: string;
    display: boolean;
    details?: unknown;
    triggerTurn?: boolean;
    deliverAs?: "steer" | "followUp" | "nextTurn";
  }> = [];
  readonly steerHistory: Array<{ text: string }> = [];
  /** Istruzioni ricevute da `compact()`: `undefined` quando non ce ne sono. */
  readonly compactHistory: Array<{ instructions: string | undefined }> = [];
  disposed = false;
  abortCount = 0;
  /**
   * Come nel SDK vero: parte dal default e cambia con `setAutoCompactionEnabled()`.
   * Il default è `false` perché `createDefaultSession` lo alza esplicitamente a `true`:
   * un test può così verificare che la chiamata avvenga davvero.
   */
  private autoCompaction = false;

  private listeners = new Set<AgentSessionEventListener>();
  private activeToolNames: string[];
  private contextUsage: ContextUsage | undefined;
  private turnQueue: FakeTurnConfig[];
  private defaultTurn: FakeTurnConfig;
  private steerDisposition: "queued" | "handled";
  private onSteer?: FakeAgentSessionOptions["onSteer"];
  private onCompact?: FakeAgentSessionOptions["onCompact"];

  private lastAssistantText: string | undefined;
  private currentTurnBuffer = "";
  private settledCurrentTurn = false;
  private activeAbortController: AbortController | null = null;
  private activePromptPromise: Promise<void> | null = null;

  constructor(options: FakeAgentSessionOptions = {}) {
    this.activeToolNames = [...(options.activeToolNames ?? [])];
    this.contextUsage = options.contextUsage ?? {
      tokens: 120,
      contextWindow: 1_000_000,
      percent: 0.012,
    };
    this.turnQueue = [...(options.turns ?? [])];
    this.defaultTurn = {
      events: options.events,
      stepDelayMs: options.stepDelayMs,
      hangUntilAbort: options.hangUntilAbort,
      onPrompt: options.onPrompt,
    };
    this.steerDisposition = options.steerDisposition ?? "queued";
    this.onSteer = options.onSteer;
    this.onCompact = options.onCompact;
  }

  setAutoCompactionEnabled(enabled: boolean): void {
    this.autoCompaction = enabled;
  }

  get autoCompactionEnabled(): boolean {
    return this.autoCompaction;
  }

  /**
   * `compact()` come nel SDK: emette `compaction_start`/`compaction_end` e restituisce il
   * risultato. Di default compatta 120k → 8k token senza istruzioni.
   */
  async compact(customInstructions?: string): Promise<CompactionResultLike> {
    if (this.disposed) {
      throw new Error("FakeAgentSession è già stata dismessa");
    }
    this.compactHistory.push({ instructions: customInstructions });

    const emit = (event: AgentSessionEvent) => this.emit(event);
    emit(fakeCompactionStartEvent("manual"));

    let outcome: FakeCompactOutcome = {
      tokensBefore: 120_000,
      tokensAfter: 8_000,
    };
    if (this.onCompact) {
      outcome = await this.onCompact({
        instructions: customInstructions,
        emit,
        session: this,
      });
    }

    if (outcome.error) {
      emit(
        fakeCompactionEndEvent({
          reason: "manual",
          errorMessage: outcome.error,
        }),
      );
      throw new Error(outcome.error);
    }

    const tokensBefore = outcome.tokensBefore ?? 120_000;
    emit(
      fakeCompactionEndEvent({
        reason: "manual",
        tokensBefore,
        tokensAfter: outcome.tokensAfter ?? 8_000,
      }),
    );
    if (outcome.tokensAfter !== undefined) {
      this.contextUsage = {
        tokens: outcome.tokensAfter,
        contextWindow: this.contextUsage?.contextWindow ?? 1_000_000,
        percent: 0,
      };
    }
    return {
      summary: "riassunto finto",
      tokensBefore,
      ...(outcome.tokensAfter !== undefined
        ? { estimatedTokensAfter: outcome.tokensAfter }
        : {}),
    };
  }

  setSteerDisposition(disposition: "queued" | "handled"): void {
    this.steerDisposition = disposition;
  }

  enqueueTurn(turn: FakeTurnConfig): void {
    this.turnQueue.push(turn);
  }

  setActiveToolNames(names: string[]): void {
    this.activeToolNames = [...names];
  }

  setContextUsage(usage: ContextUsage | undefined): void {
    this.contextUsage = usage;
  }

  emit(event: AgentSessionEvent): void {
    if (event.type === "message_update") {
      const ame = event.assistantMessageEvent;
      if (ame.type === "text_delta") {
        this.currentTurnBuffer += ame.delta;
        this.lastAssistantText = this.currentTurnBuffer;
      }
    } else if (event.type === "message_end" && event.message.role === "assistant") {
      const text = event.message.content
        .filter((part): part is { type: "text"; text: string } => part.type === "text")
        .map((part) => part.text)
        .join("");
      if (text) {
        this.lastAssistantText = text;
      }
    } else if (event.type === "agent_settled") {
      this.settledCurrentTurn = true;
    }

    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  async prompt(text: string, options?: PromptOptions): Promise<void> {
    if (this.disposed) {
      throw new Error("FakeAgentSession è già stata dismessa");
    }
    this.promptHistory.push({ text, options });
    await this.runPromptTurn(text, options);
  }

  async sendCustomMessage(
    message: {
      customType: string;
      content: string;
      display: boolean;
      details?: unknown;
    },
    options?: {
      triggerTurn?: boolean;
      deliverAs?: "steer" | "followUp" | "nextTurn";
    },
  ): Promise<void> {
    if (this.disposed) {
      throw new Error("FakeAgentSession è già stata dismessa");
    }
    this.customMessages.push({
      customType: message.customType,
      content: message.content,
      display: message.display,
      ...(message.details !== undefined ? { details: message.details } : {}),
      ...(options?.triggerTurn !== undefined ? { triggerTurn: options.triggerTurn } : {}),
      ...(options?.deliverAs !== undefined ? { deliverAs: options.deliverAs } : {}),
    });
    await this.runPromptTurn(message.content, undefined);
  }

  private async runPromptTurn(text: string, options?: PromptOptions): Promise<void> {
    if (this.activePromptPromise) {
      throw new Error("FakeAgentSession: prompt() concorrente non consentito");
    }

    this.currentTurnBuffer = "";
    this.settledCurrentTurn = false;

    const controller = new AbortController();
    this.activeAbortController = controller;
    const turn = this.turnQueue.shift() ?? this.defaultTurn;

    const run = (async () => {
      this.emit(fakeTurnStartEvent());
      if (turn.onPrompt) {
        await turn.onPrompt({
          text,
          options,
          emit: (event) => this.emit(event),
          signal: controller.signal,
          session: this,
        });
      }

      if (turn.events) {
        for (const event of turn.events) {
          if (controller.signal.aborted) break;
          if (turn.stepDelayMs && turn.stepDelayMs > 0) {
            await waitAbortable(turn.stepDelayMs, controller.signal);
            if (controller.signal.aborted) break;
          }
          this.emit(event);
        }
      }

      if (turn.hangUntilAbort && !controller.signal.aborted) {
        await waitForAbort(controller.signal);
      }

      if (turn.finalText !== undefined && !controller.signal.aborted) {
        this.lastAssistantText = turn.finalText;
      }
      if (turn.contextUsage !== undefined) {
        this.contextUsage = turn.contextUsage;
      }

      if (!this.settledCurrentTurn) {
        this.emit(fakeTurnEndEvent());
        this.emit(fakeAgentSettledEvent(controller.signal.aborted));
      }
    })();

    this.activePromptPromise = run;
    try {
      await run;
    } finally {
      this.activePromptPromise = null;
      this.activeAbortController = null;
    }
  }

  async steer(text: string): Promise<"queued" | "handled"> {
    if (this.disposed) {
      throw new Error("FakeAgentSession è già stata dismessa");
    }
    this.steerHistory.push({ text });
    if (this.onSteer) {
      return this.onSteer(text, {
        emit: (event) => this.emit(event),
        session: this,
      });
    }
    return this.steerDisposition;
  }

  subscribe(listener: AgentSessionEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async abort(): Promise<void> {
    this.abortCount += 1;
    this.activeAbortController?.abort();
    if (this.activePromptPromise) {
      await this.activePromptPromise;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.activeAbortController?.abort();
    this.listeners.clear();
  }

  getActiveToolNames(): string[] {
    return [...this.activeToolNames];
  }

  getContextUsage(): ContextUsage | undefined {
    return this.contextUsage;
  }

  getLastAssistantText(): string | undefined {
    return this.lastAssistantText;
  }
}
