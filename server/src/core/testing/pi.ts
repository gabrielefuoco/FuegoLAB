export {
  FakeAgentSession,
  createFakeAssistantMessage,
  fakeAgentSettledEvent,
  fakeCompactionEndEvent,
  fakeCompactionStartEvent,
  fakeMessageEndEvent,
  fakeTextDeltaEvent,
  fakeThinkingDeltaEvent,
  fakeThinkingEndEvent,
  fakeThinkingStartEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
  type FakeAgentSessionOptions,
  type FakePromptContext,
  type FakeTurnConfig,
} from "../pi/fakeSession";

export interface ParsedSseEvent {
  event: string;
  data: unknown;
}

export function parseSseText(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const blocks = raw.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith(":")) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const joined = dataLines.join("\n");
      let parsed: unknown = joined;
      try {
        parsed = JSON.parse(joined);
      } catch {
        // leave raw string
      }
      events.push({ event: eventName, data: parsed });
    }
  }
  return events;
}
