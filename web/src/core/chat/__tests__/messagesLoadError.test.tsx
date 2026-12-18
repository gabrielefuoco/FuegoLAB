import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
 * Se la lettura dei messaggi fallisce, la chat non deve sembrare **vuota** (con le domande
 * di partenza al posto della conversazione): resta un errore a schermo con «Riprova», e il
 * click rilegge davvero.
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

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("chat: errore di lettura dei messaggi", () => {
  test("resta l'errore con Riprova (niente domande di partenza) e Riprova rilegge", async () => {
    let chiamateMessaggi = 0;
    let fallisci = true;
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
        chiamateMessaggi += 1;
        if (fallisci) {
          return jsonResponse({ message: "Errore interno" }, 500);
        }
        return jsonResponse({
          messages: [
            {
              id: "m-1",
              chatId: "chat-1",
              role: "user",
              content: "Messaggio recuperato",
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

    await waitFor(() => host.textContent?.includes("Impossibile caricare i messaggi") ?? false);
    // L'errore è a schermo, e la chat non finge di essere nuova.
    const avviso = host.querySelector('[role="alert"][class*="border-danger"]');
    expect(avviso).not.toBeNull();
    expect(avviso!.textContent).toContain("Impossibile caricare i messaggi");
    expect(host.textContent).not.toContain("Fammi il briefing di oggi");

    // «Riprova» rilegge: stavolta il server risponde.
    fallisci = false;
    const riprova = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Riprova"),
    );
    expect(riprova).toBeDefined();
    const prima = chiamateMessaggi;
    act(() => {
      riprova!.click();
    });
    await waitFor(() => host.textContent?.includes("Messaggio recuperato") ?? false);
    expect(chiamateMessaggi > prima).toBe(true);
    // L'avviso in linea (bordo d'errore, con «Riprova») sparisce; il toast vive per conto suo.
    expect(host.querySelector('[role="alert"][class*="border-danger"]')).toBeNull();
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.includes("Riprova"))).toBe(
      false,
    );
  });
});
