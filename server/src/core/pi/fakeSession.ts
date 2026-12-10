import type {
  AgentSessionEvent,
  AgentSessionEventListener,
  ContextUsage,
  PromptOptions,
} from "@earendil-works/pi-coding-agent";
import type { AgentSessionLike } from "./sessionHost";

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
  onSteer?: (
    text: string,
    ctx: {
      emit: (event: AgentSessionEvent) => void;
      session: FakeAgentSession;
    },
  ) => Promise<"queued" | "handled"> | "queued" | "handled";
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
  readonly steerHistory: Array<{ text: string }> = [];
  disposed = false;
  abortCount = 0;

  private listeners = new Set<AgentSessionEventListener>();
  private activeToolNames: string[];
  private contextUsage: ContextUsage | undefined;
  private turnQueue: FakeTurnConfig[];
  private defaultTurn: FakeTurnConfig;
  private steerDisposition: "queued" | "handled";
  private onSteer?: FakeAgentSessionOptions["onSteer"];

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
    if (this.activePromptPromise) {
      throw new Error("FakeAgentSession: prompt() concorrente non consentito");
    }

    this.promptHistory.push({ text, options });
    this.currentTurnBuffer = "";
    this.settledCurrentTurn = false;

    const controller = new AbortController();
    this.activeAbortController = controller;
    const turn = this.turnQueue.shift() ?? this.defaultTurn;

    const run = (async () => {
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
