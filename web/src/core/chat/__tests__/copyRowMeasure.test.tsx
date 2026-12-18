import { afterEach, beforeEach, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace } from "..";

const { createRoot } = await import("react-dom/client");

/**
 * La riga «Copia» sotto la bolla agente sta a filo della bolla: il tetto è
 * `--reading-column` in `ch`, quindi la riga deve avere lo **stesso corpo del testo** della
 * bolla (`text-body`). Senza, a 1440 la bolla è larga 571px e la riga 653px: l'icona finiva
 * ~80px a destra (QA UX giro B).
 */

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [
  {
    id: "curator",
    name: "Curatore",
    description: "Scrive il briefing",
    starters: ["Fammi il briefing di oggi"],
  },
];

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

async function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  throw new Error("Timeout in attesa della condizione UI");
}

test("la riga Copia ha lo stesso corpo della bolla (stessa misura in ch)", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/apps/briefing/chats")) {
      return jsonResponse([
        {
          id: "chat-1",
          appId: "briefing",
          agentId: "curator",
          title: "Briefing",
          archived: false,
          lastContextTokens: null,
          pendingCount: 0,
          updatedAt: "2026-12-17T06:00:00.000Z",
        },
      ]);
    }
    if (/\/api\/chats\/[^/]+\/messages$/.test(url)) {
      return jsonResponse({
        messages: [
          {
            id: "m-1",
            chatId: "chat-1",
            role: "assistant",
            content: "Ho letto le due fonti in inbox/ e ho scritto la lezione.",
            createdAt: "2026-12-17T06:00:00.000Z",
          },
        ],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
  }) as unknown as typeof fetch;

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
                  appId="briefing"
                  agents={agents}
                  activeAgentId="curator"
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

  await waitFor(() => host.textContent?.includes("Ho letto le due fonti") ?? false);

  const riga = host.querySelector(".tap-actions");
  expect(riga).not.toBeNull();
  // Stesso corpo del testo della bolla: i `ch` di `--reading-column` tornano.
  expect(riga!.className).toContain("text-body");
  expect(riga!.className).toContain("max-w-[var(--reading-column)]");
  expect(riga!.className).toContain("justify-end");
});
