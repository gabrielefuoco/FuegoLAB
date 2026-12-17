import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import type { ChatHeaderControls, ChatShellSnapshot } from "../types";
import { ChatWorkspace } from "../ChatWorkspace";

/**
 * Ticket 159, voce 4 — l'elenco chat è in React Query: le mutazioni aggiornano la cache,
 * invalidano la chiave (la lista torna dal server) e tornano indietro se il server dice no.
 *
 * Si passa da `controlsRef` (è il ponte che la cornice usa per la sidebar) e si legge lo
 * stato con `onShellSnapshot`, che è come la sidebar vede la lista.
 */

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "librarian", name: "Libraio", description: "Libri" }];

function chatDiProva(over: Partial<ChatSummary> = {}): ChatSummary {
  return {
    id: "chat-1",
    appId: "books",
    agentId: "librarian",
    title: "Chat di prova",
    archived: false,
    lastContextTokens: null,
    pendingCount: 0,
    updatedAt: "2026-12-16T10:00:00.000Z",
    ...over,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Chiamata {
  url: string;
  method: string;
  body?: string;
}

function serverFinto(opzioni: { falliscePatch?: boolean } = {}) {
  const stato = { chats: [chatDiProva()] };
  const chiamate: Chiamata[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    chiamate.push({
      url,
      method,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (url.endsWith("/api/apps/books/chats") && method === "GET") {
      return jsonResponse(stato.chats);
    }
    if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
      return jsonResponse({
        messages: [],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    if (url.endsWith("/api/chats/chat-1/queue") && method === "GET") {
      return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
    if (url.endsWith("/api/chats/chat-1") && method === "PATCH") {
      if (opzioni.falliscePatch) {
        return jsonResponse({ message: "Titolo non valido" }, 400);
      }
      const patch = JSON.parse(String(init?.body ?? "{}")) as Partial<ChatSummary>;
      stato.chats = stato.chats.map((c) =>
        c.id === "chat-1" ? { ...c, ...patch, updatedAt: "2026-12-16T12:00:00.000Z" } : c,
      );
      return jsonResponse(stato.chats[0]);
    }
    if (url.endsWith("/api/chats/chat-1") && method === "DELETE") {
      stato.chats = stato.chats.filter((c) => c.id !== "chat-1");
      return jsonResponse(null);
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
  return {
    chiamate,
    chatsGets: () =>
      chiamate.filter((c) => c.method === "GET" && c.url.endsWith("/api/apps/books/chats")).length,
    patch: () => chiamate.filter((c) => c.method === "PATCH"),
    delete: () => chiamate.filter((c) => c.method === "DELETE"),
  };
}

interface Montata {
  controls: { current: ChatHeaderControls | null };
  snapshot: () => ChatShellSnapshot | null;
}

function monta(): Montata {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const controls: { current: ChatHeaderControls | null } = { current: null };
  let ultimo: ChatShellSnapshot | null = null;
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
                  controlsRef={controls}
                  onShellSnapshot={(s) => {
                    ultimo = s;
                  }}
                />
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return { controls, snapshot: () => ultimo };
}

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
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

describe("elenco chat in React Query: le mutazioni (ticket 159, voce 4)", () => {
  test("rinomina: PATCH, la cache cambia, e la lista torna dal server (invalidazione)", async () => {
    const server = serverFinto();
    const { controls, snapshot } = monta();
    await waitFor(() => snapshot()?.chats.length === 1);
    const getsPrima = server.chatsGets();

    await act(async () => {
      await controls.current!.renameChat("chat-1", "Nuovo titolo");
    });
    await waitFor(() => snapshot()?.chats[0]?.title === "Nuovo titolo");

    expect(server.patch().length).toBe(1);
    expect(JSON.parse(server.patch()[0]!.body!)).toEqual({ title: "Nuovo titolo" });
    // Invalidazione: la lista è stata riletta dal server almeno una volta in più.
    expect(server.chatsGets() > getsPrima).toBe(true);
  });

  test("archivia: PATCH con archived e la riga si aggiorna", async () => {
    const server = serverFinto();
    const { controls, snapshot } = monta();
    await waitFor(() => snapshot()?.chats.length === 1);

    await act(async () => {
      await controls.current!.toggleArchiveChat("chat-1");
    });
    await waitFor(() => snapshot()?.chats[0]?.archived === true);

    expect(JSON.parse(server.patch()[0]!.body!)).toEqual({ archived: true });
  });

  test("elimina: DELETE, la chat sparisce e non resta aperta", async () => {
    const server = serverFinto();
    const { controls, snapshot } = monta();
    await waitFor(() => snapshot()?.chats.length === 1);

    await act(async () => {
      await controls.current!.deleteChat("chat-1");
    });
    await waitFor(() => snapshot()?.chats.length === 0);

    expect(server.delete().length).toBe(1);
    expect(snapshot()?.activeChatId ?? null).toBeNull();
  });

  test("se il server dice no la rinomina torna indietro (rollback della cache)", async () => {
    const server = serverFinto({ falliscePatch: true });
    const { controls, snapshot } = monta();
    await waitFor(() => snapshot()?.chats.length === 1);

    await act(async () => {
      await controls.current!.renameChat("chat-1", "Titolo rifiutato").catch(() => {});
    });
    await flushUi();

    expect(snapshot()?.chats[0]?.title).toBe("Chat di prova");
    expect(server.patch().length).toBe(1);
  });
});
