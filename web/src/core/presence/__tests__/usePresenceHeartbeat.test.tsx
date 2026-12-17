import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PresenceBeat } from "../beat";
import { usePresenceHeartbeat } from "../usePresenceHeartbeat";

/**
 * Il gancio del guscio (ticket 190): montato una volta, batte subito la vista in cui si è,
 * ribatte appena la vista cambia, e non riparte per un ridisegno che dice la stessa cosa.
 *
 * Il ritmo, il background e il blur sono provati senza DOM in `heartbeat.test.ts`; qui si
 * prova il pezzo che il guscio vede: il battito parte al mount e al cambio di vista.
 */

const originalFetch = globalThis.fetch;
let root: Root | null = null;
let sent: unknown[] = [];

function mockFetch(): void {
  sent = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
}

function Sonda({ beat }: { beat: PresenceBeat | null }) {
  usePresenceHeartbeat(beat);
  return null;
}

function monta(beat: PresenceBeat | null): void {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  root = createRoot(contenitore);
  act(() => root!.render(<Sonda beat={beat} />));
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  // happy-dom non cambia `hasFocus` da solo: si riporta com'era.
  (document as unknown as { hasFocus: () => boolean }).hasFocus = () => true;
});

describe("usePresenceHeartbeat", () => {
  test("al mount batte subito la vista in cui si è", () => {
    mockFetch();
    monta({ appId: "books", instanceId: "inst-1", chatId: "chat-1" });
    expect(sent).toEqual([{ appId: "books", instanceId: "inst-1", chatId: "chat-1" }]);
  });

  test("un cambio di vista batte subito; un ridisegno con la stessa vista no", () => {
    mockFetch();
    monta({ appId: "books", instanceId: "inst-1", chatId: "chat-1" });
    expect(sent).toHaveLength(1);

    // Stessa vista, oggetto nuovo (come a ogni render): nessun battito in più.
    act(() =>
      root!.render(<Sonda beat={{ appId: "books", instanceId: "inst-1", chatId: "chat-1" }} />),
    );
    expect(sent).toHaveLength(1);

    // Un'altra chat: il vecchio bersaglio smette di zittire adesso, non fra 20 secondi.
    act(() =>
      root!.render(<Sonda beat={{ appId: "books", instanceId: "inst-1", chatId: "chat-2" }} />),
    );
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ appId: "books", instanceId: "inst-1", chatId: "chat-2" });
  });

  test("con la finestra senza focus non batte, nemmeno al cambio di vista", () => {
    mockFetch();
    monta({ appId: "books", chatId: "chat-1" });
    expect(sent).toHaveLength(1);

    // La finestra perde il focus, come farebbe il browser.
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    (document as unknown as { hasFocus: () => boolean }).hasFocus = () => false;

    act(() => root!.render(<Sonda beat={{ appId: "books", chatId: "chat-2" }} />));
    expect(sent).toHaveLength(1);

    // Torna il focus: batte la vista nuova.
    (document as unknown as { hasFocus: () => boolean }).hasFocus = () => true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ appId: "books", chatId: "chat-2" });
  });
});
