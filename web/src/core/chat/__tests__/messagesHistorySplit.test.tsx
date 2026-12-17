import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import { ANON_USER, chatKeys } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace } from "../ChatWorkspace";

/**
 * Ticket 159, voce 5 — la **misura** della separazione: la pagina più recente è una
 * `useQuery` (l'unica che si rilegge da sola: focus, invalidazione, polling), le pagine
 * vecchie stanno in una `useInfiniteQuery` (`chatHistoryKeys`) che nessuno rifà.
 *
 * Prima: con 5 pagine di storico caricate, un refetch (come quello di `useSurfaceRefresh`)
 * rifaceva **tutte** le pagine → 5 richieste di messaggi (più quella della lista chat).
 * Dopo: **1 richiesta di messaggi** (solo la pagina recente), verificato qui sotto.
 */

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

function messaggio(id: string, seq: number): ChatMessageDto {
  return {
    id,
    chatId: "chat-1",
    turnId: `turn-${seq}`,
    role: "user",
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

/** 5 pagine di storico: la recente (senza `before`) e cinque vecchie (`c100`…`c20`). */
const PAGINE_VECCHIE: Record<string, { nextCursor: string | null; seq: number }> = {
  c100: { seq: 100, nextCursor: "c80" },
  c80: { seq: 80, nextCursor: "c60" },
  c60: { seq: 60, nextCursor: "c40" },
  c40: { seq: 40, nextCursor: "c20" },
  c20: { seq: 20, nextCursor: null },
};

function serverFinto() {
  const richiesteMessaggi: Array<{ before: string | null }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/apps/books/chats") && method === "GET") {
      return jsonResponse([CHAT]);
    }
    if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
      const before = new URL(url, "http://test").searchParams.get("before");
      richiesteMessaggi.push({ before });
      if (!before) {
        return jsonResponse({
          messages: [messaggio("m-latest", 500)],
          actions: [],
          activeTurnId: null,
          hasMore: true,
          nextCursor: "c100",
        });
      }
      const pagina = PAGINE_VECCHIE[before];
      return jsonResponse({
        messages: pagina ? [messaggio(`m-${pagina.seq}`, pagina.seq)] : [],
        actions: [],
        activeTurnId: null,
        hasMore: Boolean(pagina?.nextCursor),
        nextCursor: pagina?.nextCursor ?? null,
      });
    }
    if (url.endsWith("/api/chats/chat-1/queue") && method === "GET") {
      return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;

  return {
    messaggi: () => richiesteMessaggi.length,
    diCuiRecenti: () => richiesteMessaggi.filter((r) => r.before === null).length,
    diCuiVecchie: () => richiesteMessaggi.filter((r) => r.before !== null).length,
  };
}

interface Montata {
  queryClient: QueryClient;
}

function monta(): Montata {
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
  return { queryClient };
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
  throw new Error("Timeout in attesa della condizione");
}

function bottoneCaricaPrecedenti(): HTMLButtonElement | null {
  const testo = t("chat.loadMore");
  return (
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === testo,
    ) ?? null
  );
}

function click(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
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

describe("la pagina recente e le pagine vecchie (ticket 159, voce 5)", () => {
  test("con 5 pagine di storico caricate, un refetch rifà 1 richiesta di messaggi, non 5", async () => {
    const server = serverFinto();
    const { queryClient } = monta();

    // All'apertura: solo la pagina recente.
    await waitFor(() => server.diCuiRecenti() === 1);
    expect(server.diCuiVecchie()).toBe(0);
    await waitFor(() => {
      const b = bottoneCaricaPrecedenti();
      return b !== null && !b.disabled;
    });

    // Si caricano 5 pagine vecchie, una alla volta, col bottone.
    for (let i = 0; i < 5; i += 1) {
      await waitFor(() => {
        const b = bottoneCaricaPrecedenti();
        return b !== null && !b.disabled;
      });
      const prima = server.diCuiVecchie();
      click(bottoneCaricaPrecedenti()!);
      await waitFor(() => server.diCuiVecchie() === prima + 1);
      await flushUi(30);
    }
    await waitFor(() => bottoneCaricaPrecedenti() === null); // finita la storia
    expect(server.diCuiVecchie()).toBe(5);

    // Il refetch che `useSurfaceRefresh("chat")` fa quando la superficie torna visibile
    // (invariato: `refetchQueries` sulla radice della famiglia chat, type: active).
    const messaggiPrima = server.messaggi();
    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: chatKeys.root(ANON_USER),
        type: "active",
      });
    });
    await flushUi(60);

    // MISURA: dopo, un refetch con 5 pagine caricate costa **1** richiesta di messaggi
    // (la sola pagina recente); prima costava 5 (tutte le pagine della useInfiniteQuery).
    expect(server.messaggi() - messaggiPrima).toBe(1);
    expect(server.diCuiRecenti()).toBe(2);

    // Le pagine vecchie non sono rilette al focus: il loro observer lo dichiara.
    const queryVecchie = queryClient
      .getQueryCache()
      .findAll()
      .filter((q) => q.queryKey[0] === "chat-history");
    expect(queryVecchie.length > 0).toBe(true);
    for (const q of queryVecchie) {
      const opzioni = q.options as { refetchOnWindowFocus?: boolean };
      expect(opzioni.refetchOnWindowFocus).toBe(false);
    }
  });
});
