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

test("D5/T12: agente nudo sul canvas, mia bolla bg-elevated rounded-control, membro in bolla a sinistra con avatar+nome, Copia presente", async () => {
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
            id: "m-own",
            chatId: "chat-1",
            role: "user",
            content: "Messaggio mio",
            createdAt: "2026-12-17T09:15:00.000Z",
          },
          {
            id: "m-other",
            chatId: "chat-1",
            role: "user",
            content: "Messaggio di Giulia",
            author: { id: "user-other", name: "Giulia", image: null },
            createdAt: "2026-12-17T09:16:00.000Z",
          },
          {
            id: "m-assistant",
            chatId: "chat-1",
            role: "assistant",
            content: "Risposta editoriale dell'agente.",
            createdAt: "2026-12-17T09:17:00.000Z",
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

  await waitFor(() => host.textContent?.includes("Risposta editoriale") ?? false);

  const articles = [...host.querySelectorAll('[role="article"]')];
  expect(articles).toHaveLength(3);

  // 1. Mia bolla: a destra, bg-elevated rounded-control, mai bg-accent-soft
  const ownArticle = articles[0]!;
  expect(ownArticle.className).toContain("items-end");
  const ownBubble = [...ownArticle.querySelectorAll("div")].find((el) =>
    el.textContent?.includes("Messaggio mio") && el.className.includes("whitespace-pre-wrap"),
  );
  expect(ownBubble).toBeDefined();
  expect(ownBubble!.className).toContain("bg-elevated");
  expect(ownBubble!.className).toContain("rounded-control");
  expect(ownBubble!.className).not.toContain("bg-accent-soft");
  expect(ownBubble!.className).not.toContain("rounded-br-control");

  // 2. Altri membri: bolla a sinistra bg-elevated rounded-card con avatar + nome
  const otherArticle = articles[1]!;
  expect(otherArticle.textContent).toContain("Giulia");
  const otherBubble = [...otherArticle.querySelectorAll("div")].find((el) =>
    el.textContent?.includes("Messaggio di Giulia") && el.className.includes("whitespace-pre-wrap"),
  );
  expect(otherBubble).toBeDefined();
  expect(otherBubble!.className).toContain("bg-elevated");
  expect(otherBubble!.className).toContain("rounded-card");
  expect(otherBubble!.className).not.toContain("rounded-bl-control");

  // 3. Agente: nudo sul canvas (nessuna superficie bg-surface né shadow-soft), header con nome + ora mono
  const assistantArticle = articles[2]!;
  expect(assistantArticle.textContent).toContain("Curatore");
  expect(assistantArticle.querySelector("time")?.className).toContain("text-data");
  expect(assistantArticle.innerHTML).not.toContain("bg-surface");
  expect(assistantArticle.innerHTML).not.toContain("shadow-soft");

  // 4. Azione Copia presente su tutti e tre i messaggi
  expect(host.querySelectorAll('button[aria-label="Copia messaggio"]')).toHaveLength(3);
});
