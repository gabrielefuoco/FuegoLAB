import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { bindQueryCacheToDataVersion, queryClientOptions } from "@/core/data";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { t } from "@/core/i18n/strings.it";
import { ChatWorkspace } from "../ChatWorkspace";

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

function msg(id: string, role: "user" | "assistant", content: string, seq: number): ChatMessageDto {
  return {
    id,
    chatId: "chat-1",
    turnId: "t-1",
    role,
    content,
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

function mount(initialChatId?: string): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({ defaultOptions: queryClientOptions });
  bindQueryCacheToDataVersion(queryClient);
  root = createRoot(host);
  act(() => {
    root!.render(
      <StrictMode>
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
                    initialChatId={initialChatId}
                  />
                </ToastProvider>
              </ThemeProvider>
            </AuthProvider>
          </QueryClientProvider>
        </MemoryRouter>
      </StrictMode>,
    );
  });
  return host;
}

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(30);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("recupero turno dopo reload", () => {
  test("con activeTurnId attivo al caricamento, il polling prosegue fino a fine turno e recupera la risposta finale", async () => {
    let getCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([CHAT]);
      }
      if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
        getCalls += 1;
        if (getCalls <= 2) {
          return jsonResponse({
            messages: [msg("m-1", "user", "Prompt lungo", 1)],
            actions: [],
            activeTurnId: "t-1",
            hasMore: false,
            nextCursor: null,
          });
        }
        return jsonResponse({
          messages: [
            msg("m-1", "user", "Prompt lungo", 1),
            msg("m-2", "assistant", "Risposta completata", 2),
          ],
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

    const host = mount("chat-1");
    await waitFor(() => host.textContent?.includes(t("chat.turnRunning")) ?? false);
    expect(getCalls).toBe(1);

    await waitFor(() => host.textContent?.includes("Risposta completata") ?? false, 30_000);
    expect(getCalls >= 3).toBe(true);
    expect(host.textContent).not.toContain(t("chat.turnRunning"));
  }, 45_000);

  test("con activeTurnId attivo dopo reload mostra Interrompi e ricarica subito dopo abort", async () => {
    let aborted = false;
    let abortCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([CHAT]);
      }
      if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
        if (!aborted) {
          return jsonResponse({
            messages: [msg("m-1", "user", "Prompt lungo", 1)],
            actions: [],
            activeTurnId: "t-1",
            hasMore: false,
            nextCursor: null,
          });
        }
        return jsonResponse({
          messages: [
            msg("m-1", "user", "Prompt lungo", 1),
            msg("m-2", "assistant", "⚠︎ interrotto", 2),
          ],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/abort") && method === "POST") {
        abortCalls += 1;
        aborted = true;
        return jsonResponse({ aborted: true, turnId: "t-1" });
      }
      if (url.endsWith("/api/chats/chat-1/queue") && method === "GET") {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount("chat-1");
    await waitFor(() => host.textContent?.includes(t("chat.turnRunning")) ?? false);

    const stopBtn = [...host.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === t("chat.abortAria"),
    );
    expect(stopBtn).toBeDefined();

    act(() => {
      stopBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    await waitFor(() => host.textContent?.includes("⚠︎ interrotto") ?? false, 15_000);
    expect(abortCalls).toBe(1);
    expect(host.textContent).not.toContain(t("chat.turnRunning"));
  }, 45_000);
});
