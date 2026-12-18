import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace } from "../ChatWorkspace";

/**
 * Movimento della chat (`chat-motion.css`): due invarianti che, se cadono, si vedono subito
 * a occhio — e in effetti erano i due difetti da chiudere.
 *
 * 1. Il foglio anima **solo** `transform` e `opacity` (più `grid-template-rows` per
 *    l'apertura dei passi), e spegne tutto con `prefers-reduced-motion: reduce`.
 * 2. La cronologia letta dal server **non** entra con l'animazione: `chat-enter` sta solo
 *    sui messaggi comparsi dopo che la chat è a schermo. Un messaggio appena inviato, invece,
 *    ce l'ha.
 */

const CSS = readFileSync(new URL("../chat-motion.css", import.meta.url), "utf8");

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "librarian", name: "Libraio", description: "Libri" }];

const CHAT: ChatSummary = {
  id: "chat-1",
  appId: "books",
  agentId: "librarian",
  title: "Chat di prova",
  archived: false,
  lastContextTokens: null,
  pendingCount: 0,
  updatedAt: "2026-12-16T10:00:00.000Z",
};

function messaggio(id: string, seq: number, role: "user" | "assistant"): ChatMessageDto {
  return {
    id,
    chatId: "chat-1",
    turnId: `turn-${seq}`,
    role,
    content: `messaggio ${seq}`,
    seq,
    createdAt: "2026-12-16T10:00:00.000Z",
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function propsReact(el: Element): Record<string, (...args: never[]) => unknown> {
  const voce = Object.entries(el).find(([chiave]) => chiave.startsWith("__reactProps"));
  return (voce?.[1] ?? {}) as Record<string, (...args: never[]) => unknown>;
}

function flushUi(ms = 30): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(20);
  }
  throw new Error("Timeout in attesa della condizione");
}

/** Server finto: due messaggi di cronologia; l'invio non risponde mai (bolla ottimistica viva). */
function serverConCronologia(): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/apps/books/chats") && method === "GET") {
      return jsonResponse([CHAT]);
    }
    if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
      return jsonResponse({
        messages: [messaggio("m-1", 1, "user"), messaggio("m-2", 2, "assistant")],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    if (url.includes("/api/chats/chat-1/messages") && method === "POST") {
      return await new Promise<Response>(() => {});
    }
    if (url.endsWith("/api/chats/chat-1/queue") && method === "GET") {
      return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
}

function mount(): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <ChatWorkspace
                  appId="books"
                  agents={agents}
                  activeAgentId="librarian"
                  hitlRenderers={{}}
                  initialChatId="chat-1"
                />
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

function articoli(host: HTMLElement): HTMLElement[] {
  return [...host.querySelectorAll('[role="article"]')] as HTMLElement[];
}

describe("chat-motion.css", () => {
  test("anima solo transform/opacity e ha la regola reduced-motion", () => {
    expect(CSS).toContain("@media (prefers-reduced-motion: reduce)");

    // Dentro ogni `@keyframes`, le sole proprietà ammesse sono opacità e trasformazione:
    // niente height/width/margin/top (farebbero scattare il layout a ogni frame).
    const blocchi = [...CSS.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?)\n\}/g)].map(
      (m) => m[1]!,
    );
    expect(blocchi.length > 0).toBe(true);
    for (const blocco of blocchi) {
      const proprieta = [...blocco.matchAll(/([a-z-]+)\s*:/g)]
        .map((m) => m[1]!)
        .filter((p) => p !== "from" && p !== "to");
      expect(proprieta.length > 0).toBe(true);
      for (const p of proprieta) {
        expect(["opacity", "transform"]).toContain(p);
      }
    }

    // I token arrivano da fuori, con fallback: il foglio si armonizza con `core/theme`.
    expect(CSS).toContain("var(--motion-fast, 140ms)");
    expect(CSS).toContain("var(--ease-out, cubic-bezier(0.2, 0, 0, 1))");
  });
});

describe("entrata dei messaggi", () => {
  beforeEach(() => {
    if (typeof HTMLElement.prototype.scrollTo !== "function") {
      HTMLElement.prototype.scrollTo = () => {};
    }
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  test("la cronologia letta dal server non anima; il messaggio appena inviato sì", async () => {
    serverConCronologia();
    const host = mount();

    await waitFor(() => articoli(host).length === 2);
    // Al reload/apertura chat: nessuna bolla di storia ha la classe di entrata.
    for (const bolla of articoli(host)) {
      expect(bolla.className).not.toContain("chat-enter");
    }

    const campo = host.querySelector("textarea");
    expect(campo).not.toBeNull();
    const onChange = propsReact(campo!).onChange as
      | ((e: { target: { value: string } }) => void)
      | undefined;
    act(() => {
      onChange?.({ target: { value: "domanda nuova" } });
    });
    // Le prop si rileggono **dopo** il render dell'onChange: prima, `onKeyDown` è ancora
    // la chiusura con `input` vuoto e l'invio non farebbe nulla.
    const onKeyDown = propsReact(campo!).onKeyDown as
      | ((e: { key: string; shiftKey: boolean; preventDefault: () => void }) => void)
      | undefined;
    act(() => {
      onKeyDown?.({ key: "Enter", shiftKey: false, preventDefault: () => {} });
    });

    await waitFor(() => articoli(host).length === 3);
    const nuove = articoli(host).filter((b) => b.className.includes("chat-enter"));
    expect(nuove.length).toBe(1);
    expect(nuove[0]!.textContent).toContain("domanda nuova");
  });
});
