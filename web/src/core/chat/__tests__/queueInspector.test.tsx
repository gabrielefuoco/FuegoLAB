import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatSummary } from "@fuegolab/shared/apps";
import type { ChatQueueItemDto, ChatQueueSnapshot } from "@fuegolab/shared/queue";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace } from "../ChatWorkspace";

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "librarian", name: "Libraio", description: "Libri" }];

const chats: ChatSummary[] = [
  {
    id: "chat-1",
    appId: "books",
    agentId: "librarian",
    title: "Chat di prova",
    archived: false,
    lastContextTokens: null,
    pendingCount: 0,
    updatedAt: "2026-12-16T10:00:00.000Z",
  },
];

function item(overrides: Partial<ChatQueueItemDto> & { id: string }): ChatQueueItemDto {
  return {
    chatId: "chat-1",
    text: "Testo in attesa",
    clientMessageId: null,
    status: "queued",
    holdReason: "paused",
    position: 1,
    turnId: null,
    errorCode: null,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    ...overrides,
  };
}

function snapshot(paused: boolean, items: ChatQueueItemDto[]): ChatQueueSnapshot {
  return {
    chatId: "chat-1",
    paused,
    waiting: items.filter((i) => i.position !== null).length,
    items,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  // happy-dom non definisce scrollTo: la chat lo chiama al cambio messaggi.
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
  return host;
}

async function flushUi(ms = 40): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(30);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function bottone(host: HTMLElement, testo: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((b) =>
    (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(testo),
  );
}

function click(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** Costruisce il finto server: la coda è una variabile, così la DELETE la cambia. */
function serverFinto(opts: {
  codaIniziale: () => ChatQueueSnapshot;
  onDelete?: (itemId: string) => Response;
}): { chiamateDelete: string[]; lettureCoda: () => number } {
  let coda = opts.codaIniziale();
  const chiamateDelete: string[] = [];
  let letture = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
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
      letture += 1;
      return jsonResponse(coda);
    }
    if (url.includes("/api/chats/chat-1/queue/") && method === "DELETE") {
      const itemId = url.slice(url.lastIndexOf("/") + 1);
      chiamateDelete.push(itemId);
      const risposta = opts.onDelete?.(itemId);
      if (risposta) return risposta;
      coda = { ...coda, items: coda.items.filter((i) => i.id !== itemId) };
      coda = { ...coda, waiting: coda.items.filter((i) => i.position !== null).length };
      return jsonResponse({ ok: true, queue: coda });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;

  return { chiamateDelete, lettureCoda: () => letture };
}

describe("Ispettore della coda (ticket 167)", () => {
  test("la striscia si apre sull'elenco numerato con testo, motivo tradotto e stato", async () => {
    const items = [
      item({ id: "q-1", position: 1, text: "Prima domanda in attesa" }),
      item({ id: "q-2", position: 2, text: "Seconda domanda", holdReason: "server-busy" }),
    ];
    serverFinto({ codaIniziale: () => snapshot(true, items) });

    const host = mount();
    await waitFor(() => host.textContent?.includes("2 messaggi in coda") ?? false);

    // Chiuso: l'elenco non c'è ancora.
    expect(host.textContent).not.toContain("#1");

    const striscia = bottone(host, "2 messaggi in coda");
    expect(striscia).toBeDefined();
    expect(striscia?.getAttribute("aria-expanded")).toBe("false");
    click(striscia!);

    await waitFor(() => host.textContent?.includes("#1") ?? false);
    expect(striscia?.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("#1");
    expect(host.textContent).toContain("#2");
    expect(host.textContent).toContain("Prima domanda in attesa");
    expect(host.textContent).toContain("Seconda domanda");
    // `holdReason` arriva dal server come token: in UI è italiano.
    expect(host.textContent).toContain("in attesa \u00b7 coda ferma");
    expect(host.textContent).toContain("in attesa \u00b7 in attesa di un turno libero");
    expect(bottone(host, "Annulla «Prima domanda in attesa»")).toBeDefined();
  });

  test("«Annulla» chiama la DELETE dell'elemento e toglie la riga", async () => {
    const items = [
      item({ id: "q-1", position: 1, text: "Prima domanda" }),
      item({ id: "q-2", position: 2, text: "Seconda domanda" }),
    ];
    const server = serverFinto({ codaIniziale: () => snapshot(true, items) });

    const host = mount();
    await waitFor(() => host.textContent?.includes("2 messaggi in coda") ?? false);
    click(bottone(host, "2 messaggi in coda")!);
    await waitFor(() => host.textContent?.includes("#1") ?? false);

    click(bottone(host, "Annulla «Prima domanda»")!);
    await waitFor(() => !(host.textContent?.includes("Prima domanda") ?? false));

    expect(server.chiamateDelete).toEqual(["q-1"]);
    expect(host.textContent).not.toContain("#1");
    expect(host.textContent).toContain("Seconda domanda");
    // La striscia si è riallineata senza una seconda lettura.
    expect(host.textContent).toContain("1 messaggio in coda");
    expect(server.lettureCoda()).toBe(1);
  });

  test("404 (già partito): toast, rilettura della coda e UI che regge", async () => {
    const items = [
      item({ id: "q-1", position: 1, text: "Prima domanda" }),
      item({ id: "q-2", position: 2, text: "Seconda domanda" }),
    ];
    let coda = snapshot(true, items);
    const letture: number[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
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
        letture.push(letture.length);
        return jsonResponse(coda);
      }
      if (url.endsWith("/api/chats/chat-1/queue/q-1") && method === "DELETE") {
        // Il drain l'ha reclamato: la DELETE non trova più nulla, la fila è avanzata.
        return jsonResponse({ error: { code: "NOT_FOUND" } }, 404);
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount();
    await waitFor(() => host.textContent?.includes("2 messaggi in coda") ?? false);
    click(bottone(host, "2 messaggi in coda")!);
    await waitFor(() => host.textContent?.includes("#1") ?? false);
    const letturePrimaDelClick = letture.length;

    // Alla rilettura la coda è cambiata: q-1 è partito, q-2 è la testa.
    coda = snapshot(true, [item({ id: "q-2", position: 1, text: "Seconda domanda" })]);
    click(bottone(host, "Annulla «Prima domanda»")!);

    await waitFor(() => host.textContent?.includes("già partito") ?? false);
    expect(host.textContent).toContain(
      "Questo messaggio è già partito: la coda è stata aggiornata",
    );
    await waitFor(() => host.textContent?.includes("1 messaggio in coda") ?? false);
    expect(letture.length > letturePrimaDelClick).toBe(true);
    // L'elenco è quello riletto: nessuna riga fantasma, nessun crash.
    expect(host.textContent).not.toContain("Prima domanda");
    expect(host.textContent).toContain("Seconda domanda");
    expect(bottone(host, "1 messaggio in coda")).toBeDefined();
  });

  test("fotografia senza elementi: aprendo si rilegge la coda, niente elenco vuoto ingannevole", async () => {
    const righe = [
      item({ id: "q-1", position: 1, text: "Domanda riletta dal server" }),
    ];
    let letture = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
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
        letture += 1;
        // Il primo giro porta solo il conteggio: è il percorso che il ticket teme.
        return jsonResponse(
          letture === 1
            ? { chatId: "chat-1", paused: true, waiting: 1, items: [] }
            : snapshot(true, righe),
        );
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mount();
    await waitFor(() => host.textContent?.includes("1 messaggio in coda") ?? false);
    click(bottone(host, "1 messaggio in coda")!);

    await waitFor(() => host.textContent?.includes("Domanda riletta dal server") ?? false);
    expect(host.textContent).toContain("#1");
    expect(host.textContent).not.toContain("Nessun messaggio in coda.");
    expect(letture > 1).toBe(true);
  });

  test("coda svuotata: il pannello si chiude e la striscia sparisce", async () => {
    const items = [item({ id: "q-1", position: 1, text: "Unica domanda" })];
    serverFinto({ codaIniziale: () => snapshot(false, items) });

    const host = mount();
    await waitFor(() => host.textContent?.includes("1 messaggio in coda") ?? false);
    click(bottone(host, "1 messaggio in coda")!);
    await waitFor(() => host.textContent?.includes("#1") ?? false);

    click(bottone(host, "Annulla «Unica domanda»")!);
    await waitFor(() => !(host.textContent?.includes("in coda") ?? false));

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(bottone(host, "Ferma la coda") === undefined).toBe(true);
  });
});
