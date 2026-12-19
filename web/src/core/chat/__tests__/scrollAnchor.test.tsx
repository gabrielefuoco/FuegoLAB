import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace, isNearScrollBottom } from "../ChatWorkspace";

let root: Root | null = null;
const originalFetch = globalThis.fetch;
const originalResizeObserver = globalThis.ResizeObserver;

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
  throw new Error("Timeout in attesa della condizione UI");
}

function mockServer(): void {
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
    if (url.endsWith("/api/chats/chat-1/queue") && method === "GET") {
      return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
}

describe("scroll anchoring in ChatWorkspace", () => {
  let resizeCallbacks: Array<() => void> = [];

  beforeEach(() => {
    resizeCallbacks = [];
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
        resizeCallbacks.push(() => this.cb([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
    globalThis.ResizeObserver = originalResizeObserver;
  });

  test("isNearScrollBottom riconosce il fondo entro la soglia di 40px", () => {
    expect(isNearScrollBottom({ scrollHeight: 1000, scrollTop: 580, clientHeight: 400 })).toBe(true);
    expect(isNearScrollBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 })).toBe(false);
  });

  test("mantiene lo scroll ancorato al fondo al resize del contenitore e non forza se l'utente è risalito", async () => {
    mockServer();
    const scrollCalls: Array<{ top?: number; behavior?: ScrollBehavior }> = [];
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

    await waitFor(() => host.querySelectorAll('[role="article"]').length === 2);

    const scroller = host.querySelector('[role="log"]') as HTMLElement;
    let clientH = 600;
    let scrollH = 1200;
    let scrollT = 600;
    Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => clientH });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => scrollH });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollT,
      set: (v: number) => {
        scrollT = v;
      },
    });
    scroller.scrollTo = ((opts?: ScrollToOptions) => {
      if (opts) {
        scrollCalls.push({ top: opts.top, behavior: opts.behavior });
        if (typeof opts.top === "number") scrollT = opts.top;
      }
    }) as HTMLElement["scrollTo"];

    // Un tap in area messaggi da fermo non deve sganciare lo stickiness
    act(() => {
      scroller.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });

    // La tastiera si apre: clientHeight scende da 600 a 350, scatta ResizeObserver
    clientH = 350;
    scrollCalls.length = 0;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(scrollCalls.length > 0).toBe(true);
    expect(scrollCalls[scrollCalls.length - 1]!.top).toBe(1200);

    // L'utente risale manualmente verso l'alto (lontano dal fondo)
    scrollT = 200;
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    });

    // Nuovo resize (es. messaggio/tastiera): NON deve forzare lo scroll in fondo
    scrollCalls.length = 0;
    scrollH = 1400;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(scrollCalls).toHaveLength(0);
  });
});
