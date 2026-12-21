import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import type { PendingAction, PendingActionStatus } from "@fuegolab/shared/hitl";
import { AuthProvider } from "@/core/auth/AuthContext";
import { bindQueryCacheToDataVersion, queryClientOptions } from "@/core/data";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import type { HitlRendererEntry } from "@/core/hitl/types";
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
  pendingCount: 1,
  updatedAt: "2026-12-16T10:00:00.000Z",
};

const MESSAGES: ChatMessageDto[] = [
  {
    id: "u-1",
    chatId: "chat-1",
    turnId: "t-1",
    role: "user",
    content: "Prepara l'itinerario",
    seq: 1,
    createdAt: "2026-12-16T10:00:00.000Z",
  },
  {
    id: "a-1",
    chatId: "chat-1",
    turnId: "t-1",
    role: "assistant",
    content: "Ecco la proposta: confermala o scartala.",
    seq: 2,
    createdAt: "2026-12-16T10:00:01.000Z",
  },
];

function makeAction(status: PendingActionStatus): PendingAction {
  return {
    id: "act-1",
    appId: "books",
    chatId: "chat-1",
    turnId: "t-1",
    actionType: "trips.itinerary",
    status,
    payload: { title: "Itinerario QA2" },
    createdAt: "2026-12-16T10:00:02.000Z",
    resolvedAt: status === "pending" ? null : "2026-12-16T10:05:00.000Z",
  };
}

const renderers: Record<string, HitlRendererEntry<{ title: string }>> = {
  "trips.itinerary": {
    getHeader: () => ({ label: "Itinerario", tone: "accent" as const }),
    CardBody: ({ draft }) => <div>{draft.title}</div>,
    ReceiptRow: ({ action }) => (
      <div>
        {action.status === "confirmed" ? "Confermato" : "Scartato"}:{" "}
        {(action.payload as { title: string }).title}
      </div>
    ),
  },
};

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

function mount(): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({ defaultOptions: queryClientOptions });
  bindQueryCacheToDataVersion(queryClient);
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
                  hitlRenderers={renderers}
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

async function flushUi(ms = 40): Promise<void> {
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

function buttonsByText(host: HTMLElement, text: string): HTMLButtonElement[] {
  return [...host.querySelectorAll("button")].filter((b) =>
    b.textContent?.trim().includes(text),
  );
}

describe("pending HITL aggiornate senza reload (QA2 B5)", () => {
  test(
    "una decisione presa da un'altra porta fa sparire i bottoni dalla chat aperta (polling)",
    async () => {
    // Stato del server: la decisione arriva da fuori (API, altra finestra, notifica).
    let status: PendingActionStatus = "pending";
    let messagesCalls = 0;
    let chatsCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        chatsCalls += 1;
        return jsonResponse([{ ...CHAT, pendingCount: status === "pending" ? 1 : 0 }]);
      }
      if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
        messagesCalls += 1;
        return jsonResponse({
          messages: MESSAGES,
          actions: [makeAction(status)],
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

    const host = mount();
    await waitFor(() => host.textContent?.includes("Azioni in attesa di conferma") ?? false);
    expect(host.textContent).toContain("Itinerario QA2");
    expect(buttonsByText(host, "Conferma").length > 0).toBe(true);
    expect(buttonsByText(host, "Scarta").length > 0).toBe(true);

    // Un'altra porta conferma: il client non riceve nessun evento, se ne accorge il polling.
    status = "confirmed";
    await waitFor(
      () => !(host.textContent?.includes("Azioni in attesa di conferma") ?? false),
      30_000,
    );
    expect(host.textContent).not.toContain("Azioni in attesa di conferma");
    expect(buttonsByText(host, "Conferma")).toHaveLength(0);
    expect(buttonsByText(host, "Scarta")).toHaveLength(0);
    expect(host.textContent).toContain("Confermato: Itinerario QA2");
    expect(messagesCalls > 1).toBe(true);
    // Anche la lista chat (badge delle pending) si riallinea dopo la decisione esterna.
    expect(chatsCalls > 1).toBe(true);

    // Senza più pending il polling si ferma: nessuna richiesta nuova nei secondi dopo.
    // La finestra copre un intervallo di polling (4 s) con margine per la CI carica.
    const callsAfterResolved = messagesCalls;
    await flushUi(6000);
    expect(messagesCalls <= callsAfterResolved + 1).toBe(true);
    },
    45_000,
  );

  test("una decisione locale fa sparire i bottoni e mostra la ricevuta", async () => {
    let status: PendingActionStatus = "pending";
    let messagesCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([{ ...CHAT, pendingCount: status === "pending" ? 1 : 0 }]);
      }
      if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
        messagesCalls += 1;
        return jsonResponse({
          messages: MESSAGES,
          actions: [makeAction(status)],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      if (url.endsWith("/api/actions/act-1/confirm") && method === "POST") {
        status = "confirmed";
        return jsonResponse(makeAction(status));
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount();
    await waitFor(() => buttonsByText(host, "Conferma").length > 0);
    const callsBeforeConfirm = messagesCalls;

    act(() => {
      buttonsByText(host, "Conferma")[0]!.click();
    });
    await waitFor(
      () => !(host.textContent?.includes("Azioni in attesa di conferma") ?? false),
    );
    expect(buttonsByText(host, "Conferma")).toHaveLength(0);
    expect(host.textContent).toContain("Confermato: Itinerario QA2");
    // La decisione locale rilegge i messaggi per scoprire un eventuale turno di wake
    // (QA4 N4): lo stato della card resta comunque aggiornato subito dalla cache.
    expect(messagesCalls > callsBeforeConfirm).toBe(true);
  }, 45_000);
});
