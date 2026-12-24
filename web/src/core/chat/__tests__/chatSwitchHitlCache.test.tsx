import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import type { PendingAction, PendingActionStatus } from "@fuegolab/shared/hitl";
import { AuthProvider } from "@/core/auth/AuthContext";
import {
  ANON_USER,
  bindQueryCacheToDataVersion,
  chatKeys,
  queryClientOptions,
} from "@/core/data";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import type { HitlRendererEntry } from "@/core/hitl/types";
import { ChatWorkspace } from "../ChatWorkspace";

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "librarian", name: "Libraio", description: "Libri" }];

function makeChat(id: string, title: string, pendingCount = 0): ChatSummary {
  return {
    id,
    appId: "books",
    agentId: "librarian",
    title,
    archived: false,
    lastContextTokens: null,
    pendingCount,
    updatedAt: "2026-12-24T10:00:00.000Z",
  };
}

function makeMessages(chatId: string, turnId: string, text: string): ChatMessageDto[] {
  return [
    {
      id: `u-${chatId}`,
      chatId,
      turnId,
      role: "user",
      content: `Domanda in ${chatId}`,
      seq: 1,
      createdAt: "2026-12-24T10:00:00.000Z",
    },
    {
      id: `a-${chatId}`,
      chatId,
      turnId,
      role: "assistant",
      content: text,
      seq: 2,
      createdAt: "2026-12-24T10:00:01.000Z",
    },
  ];
}

function makeAction(
  id: string,
  chatId: string,
  turnId: string,
  title: string,
  status: PendingActionStatus = "pending",
): PendingAction {
  return {
    id,
    appId: "books",
    chatId,
    turnId,
    actionType: "film.voti",
    status,
    payload: { title },
    createdAt: "2026-12-24T10:00:02.000Z",
    resolvedAt: status === "pending" ? null : "2026-12-24T10:05:00.000Z",
  };
}

const renderers: Record<string, HitlRendererEntry<{ title: string }>> = {
  "film.voti": {
    getHeader: () => ({ label: "Voti film", tone: "accent" as const }),
    CardBody: ({ draft }) => <div>Card HITL: {draft.title}</div>,
    ReceiptRow: ({ action }) => (
      <div>
        Ricevuta ({action.status}): {(action.payload as { title: string }).title}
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

function createTestHarness(
  initialChatId: string,
  seed?: (queryClient: QueryClient) => void,
) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: {
      ...queryClientOptions,
      queries: {
        ...queryClientOptions.queries,
        // Mantiene i dati in cache senza refetch automatico durante lo switch A -> B -> A,
        // così `serverActions` conserva esattamente lo stesso riferimento oggetto.
        staleTime: Infinity,
        refetchOnMount: false,
      },
    },
  });
  bindQueryCacheToDataVersion(queryClient);
  seed?.(queryClient);
  root = createRoot(host);

  const render = (chatId: string) => {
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
                    initialChatId={chatId}
                  />
                </ToastProvider>
              </ThemeProvider>
            </AuthProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
  };

  render(initialChatId);
  return { host, queryClient, render };
}

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(20);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("cache azioni HITL al cambio chat (A -> B -> A)", () => {
  test("tornando su una chat già in cache la card HITL resta visibile nel turno giusto", async () => {
    const chatA = makeChat("chat-a", "Chat A", 1);
    const chatB = makeChat("chat-b", "Chat B", 0);
    const pageA = {
      messages: makeMessages("chat-a", "t-a", "Risposta assistente A"),
      actions: [makeAction("act-a", "chat-a", "t-a", "Valuta film A", "pending")],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    };
    const pageB = {
      messages: makeMessages("chat-b", "t-b", "Risposta assistente B"),
      actions: [],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    };

    let resolveSecondFetchA: ((res: Response) => void) | null = null;
    let fetchACount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([chatA, chatB]);
      }
      if (url.includes("/api/chats/chat-a/messages") && method === "GET") {
        fetchACount += 1;
        // La prima lettura ritorna subito `pageA`; al ritorno B -> A teniamo in sospeso
        // il refetch per dimostrare che la card arriva dalla cache (stesso riferimento).
        if (fetchACount >= 2) {
          return new Promise<Response>((resolve) => {
            resolveSecondFetchA = resolve;
          });
        }
        return jsonResponse(pageA);
      }
      if (url.includes("/api/chats/chat-b/messages") && method === "GET") {
        return jsonResponse(pageB);
      }
      if (url.includes("/queue")) {
        return jsonResponse({ chatId: "chat-a", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const { host, render } = createTestHarness("chat-a", (queryClient) => {
      // Pre-popoliamo la cache prima del mount con gli stessi riferimenti `pageA` e `pageB`.
      queryClient.setQueryData(chatKeys.messagesLatest(ANON_USER, "chat-a"), pageA);
      queryClient.setQueryData(chatKeys.messagesLatest(ANON_USER, "chat-b"), pageB);
    });

    await waitFor(
      () =>
        (host.textContent?.includes("Card HITL: Valuta film A") ?? false) &&
        (host.textContent?.includes("Risposta assistente A") ?? false),
    );

    // Switch A -> B (in cache, senza azioni).
    render("chat-b");
    await waitFor(() => host.textContent?.includes("Risposta assistente B") ?? false);
    expect(host.textContent).not.toContain("Card HITL: Valuta film A");

    // Ritorno B -> A (in cache, stesso riferimento `pageA.actions`; eventuale refetch ancora pendente).
    render("chat-a");
    await waitFor(() => host.textContent?.includes("Risposta assistente A") ?? false);
    expect(host.textContent).toContain("Card HITL: Valuta film A");

    // Chiudiamo l'eventuale refetch pendente per non lasciare promesse aperte.
    if (resolveSecondFetchA) {
      await act(async () => {
        resolveSecondFetchA!(jsonResponse(pageA));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(host.textContent).toContain("Card HITL: Valuta film A");
  });

  test("tornando su una chat con azione risolta (confirmed/rejected/expired) la ricevuta resta visibile", async () => {
    const chatA = makeChat("chat-a", "Chat A", 0);
    const chatB = makeChat("chat-b", "Chat B", 0);
    const pageA = {
      messages: makeMessages("chat-a", "t-a", "Risposta assistente A"),
      actions: [
        makeAction("act-confirmed", "chat-a", "t-a", "Film confermato", "confirmed"),
        makeAction("act-rejected", "chat-a", "t-a", "Film scartato", "rejected"),
        makeAction("act-expired", "chat-a", "t-a", "Film scaduto", "expired"),
      ],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    };
    const pageB = {
      messages: makeMessages("chat-b", "t-b", "Risposta assistente B"),
      actions: [],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([chatA, chatB]);
      }
      if (url.includes("/api/chats/chat-a/messages") && method === "GET") {
        return jsonResponse(pageA);
      }
      if (url.includes("/api/chats/chat-b/messages") && method === "GET") {
        return jsonResponse(pageB);
      }
      if (url.includes("/queue")) {
        return jsonResponse({ chatId: "chat-a", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const { host, render } = createTestHarness("chat-a", (queryClient) => {
      queryClient.setQueryData(chatKeys.messagesLatest(ANON_USER, "chat-a"), pageA);
      queryClient.setQueryData(chatKeys.messagesLatest(ANON_USER, "chat-b"), pageB);
    });

    await waitFor(() => host.textContent?.includes("Ricevuta (confirmed): Film confermato") ?? false);
    expect(host.textContent).toContain("Ricevuta (rejected): Film scartato");
    expect(host.textContent).toContain("Card HITL: Film scaduto");
    expect(host.textContent).toContain("Scaduta");

    render("chat-b");
    await waitFor(() => host.textContent?.includes("Risposta assistente B") ?? false);
    expect(host.textContent).not.toContain("Film confermato");
    expect(host.textContent).not.toContain("Film scartato");
    expect(host.textContent).not.toContain("Film scaduto");

    render("chat-a");
    await waitFor(() => host.textContent?.includes("Risposta assistente A") ?? false);
    expect(host.textContent).toContain("Ricevuta (confirmed): Film confermato");
    expect(host.textContent).toContain("Ricevuta (rejected): Film scartato");
    expect(host.textContent).toContain("Card HITL: Film scaduto");
    expect(host.textContent).toContain("Scaduta");
  });

  test("passando a una chat nuova non ancora in cache non compaiono azioni fantasma della chat precedente", async () => {
    const chatA = makeChat("chat-a", "Chat A", 1);
    const chatC = makeChat("chat-c", "Chat C nuova", 0);
    const pageA = {
      messages: makeMessages("chat-a", "t-a", "Risposta assistente A"),
      actions: [makeAction("act-a", "chat-a", "t-a", "Valuta film A", "pending")],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    };

    let resolveChatC: ((res: Response) => void) | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats") && method === "GET") {
        return jsonResponse([chatA, chatC]);
      }
      if (url.includes("/api/chats/chat-a/messages") && method === "GET") {
        return jsonResponse(pageA);
      }
      if (url.includes("/api/chats/chat-c/messages") && method === "GET") {
        return new Promise<Response>((resolve) => {
          resolveChatC = resolve;
        });
      }
      if (url.includes("/queue")) {
        return jsonResponse({ chatId: "chat-c", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const { host, render } = createTestHarness("chat-a", (queryClient) => {
      queryClient.setQueryData(chatKeys.messagesLatest(ANON_USER, "chat-a"), pageA);
    });

    await waitFor(() => host.textContent?.includes("Card HITL: Valuta film A") ?? false);

    // Switch verso una chat non in cache: la risposta resta pendente.
    render("chat-c");
    await waitFor(() => resolveChatC !== null);
    await flushUi(30);
    expect(host.textContent).not.toContain("Card HITL: Valuta film A");
    expect(host.textContent).not.toContain("Azioni in attesa di conferma");

    // Risolviamo la chat C vuota: ancora nessuna azione fantasma.
    await act(async () => {
      resolveChatC?.(
        jsonResponse({
          messages: [],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(host.textContent).not.toContain("Card HITL: Valuta film A");

    // Tornando ad A in cache la card riappare.
    render("chat-a");
    await waitFor(() => host.textContent?.includes("Card HITL: Valuta film A") ?? false);
  });
});
