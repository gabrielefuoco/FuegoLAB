import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { ChatWorkspace } from "../ChatWorkspace";

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [
  {
    id: "librarian",
    name: "Libraio",
    description: "Cataloga e consiglia letture",
    icon: BookOpen,
    starters: ["Mostrami i libri da leggere"],
  },
];

const CHAT: ChatSummary = {
  id: "chat-1",
  appId: "books",
  agentId: "librarian",
  title: "Letture",
  archived: false,
  lastContextTokens: null,
  pendingCount: 0,
  updatedAt: "2026-12-19T10:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mount(initialChatId: string | null): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <TooltipProvider>
                  <ChatWorkspace
                    appId="books"
                    agents={agents}
                    activeAgentId="librarian"
                    hitlRenderers={{}}
                    headerless
                    initialChatId={initialChatId}
                  />
                </TooltipProvider>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(20);
  }
  throw new Error("Timeout in attesa della condizione UI");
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

describe("ChatWorkspace stati iniziali, caricamento e composer", () => {
  test("durante il fetch iniziale dei messaggi mostra lo skeleton invece di lampeggiare lo stato vuoto", async () => {
    let releaseMessages!: (res: Response) => void;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse([CHAT]);
      if (url.includes("/api/chats/chat-1/messages")) {
        return await new Promise<Response>((resolve) => {
          releaseMessages = resolve;
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount("chat-1");
    await waitFor(() => host.querySelector('[role="status"][aria-label="Caricamento..."]') !== null);

    // Mentre carica non devono apparire né il titolo vuoto né gli starter.
    expect(host.textContent).not.toContain("Mostrami i libri da leggere");

    act(() => {
      releaseMessages(
        jsonResponse({
          messages: [],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        }),
      );
    });

    await waitFor(() => host.textContent?.includes("Mostrami i libri da leggere") ?? false);
    expect(host.querySelector('[role="status"][aria-label="Caricamento..."]')).toBeNull();
    // Lo stato vuoto ancora mostra l'icona dell'agente, il nome e la descrizione.
    expect(host.querySelector("svg.lucide-book-open")).not.toBeNull();
    expect(host.textContent).toContain("Cataloga e consiglia letture");
  });

  test("il composer non espone bottoni segnaposto disabilitati del microfono", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse([]);
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount(null);
    await waitFor(() => host.querySelector("textarea") !== null);

    expect(
      host.querySelector('button[aria-label*="vocale" i]'),
    ).toBeNull();
    expect(host.querySelector('button[aria-label="Allega un file"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Invia"]')).not.toBeNull();
  });

  test("i toolSummary legacy usano la traccia pulita senza riquadri bordati interni", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse([CHAT]);
      if (url.includes("/api/chats/chat-1/messages")) {
        return jsonResponse({
          messages: [
            {
              id: "m-legacy",
              chatId: "chat-1",
              turnId: "t-1",
              role: "assistant",
              content: "Fatto",
              toolSummary: [{ toolName: "books_search", ok: true }],
              seq: 1,
              createdAt: "2026-12-19T10:00:00.000Z",
            },
          ],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount("chat-1");
    await waitFor(() => host.textContent?.includes("books_search") ?? false);

    const article = host.querySelector('[role="article"]')!;
    expect(article.textContent).toContain("Fatto");
    expect(article.querySelector("div.border-subtle.bg-elevated\\/60")).toBeNull();
  });
});
