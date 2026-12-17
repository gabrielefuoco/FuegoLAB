import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { ChatWorkspace, type ChatWorkspaceProps } from "..";

/** `react-dom/client` dopo `dom.ts` (import dinamico): vedi `composerEsc.test.tsx`. */
const { createRoot } = await import("react-dom/client");

/**
 * Ticket 187: la bozza iniettata dal pannello Fonti («Genera adesso»).
 *
 * `pendingDraft.send: true` fa partire il messaggio come se la persona avesse premuto
 * Invio; senza `send` (il default, il caso di «Modifica in chat») il testo resta solo nel
 * composer. E la stessa bozza non parte due volte se il componente si ri-renderizza.
 */

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "curator", name: "Curatore", description: "Scrive il briefing" }];

function chatSummary(id: string): ChatSummary {
  return {
    id,
    appId: "briefing",
    agentId: "curator",
    title: "Briefing",
    archived: false,
    lastContextTokens: null,
    pendingCount: 0,
    updatedAt: "2026-12-17T06:00:00.000Z",
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(events: Array<{ event: string; data: unknown }>): Response {
  const encoder = new TextEncoder();
  const payload = events
    .map((ev) => `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`)
    .join("");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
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

interface FakeServer {
  invii: Array<{ chatId: string; content: string }>;
  chatCreati: string[];
}

function fakeServer(options: { chats: ChatSummary[] }): FakeServer {
  const server: FakeServer = { invii: [], chatCreati: [] };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/apps/briefing/chats") && method === "GET") {
      return jsonResponse(options.chats);
    }
    if (url.endsWith("/api/apps/briefing/chats") && method === "POST") {
      const created = chatSummary(`chat-${options.chats.length + server.chatCreati.length + 1}`);
      server.chatCreati.push(created.id);
      options.chats.push(created);
      return jsonResponse(created, 201);
    }
    const messaggi = /\/api\/chats\/([^/]+)\/messages$/.exec(url);
    if (messaggi && method === "GET") {
      return jsonResponse({
        messages: [],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    if (messaggi && method === "POST") {
      const chatId = messaggi[1]!;
      const body = JSON.parse(String(init?.body ?? "{}")) as { content?: string };
      server.invii.push({ chatId, content: body.content ?? "" });
      return sseResponse([
        {
          event: "turn_start",
          data: { turnId: "turn-1", userMessageId: "msg-user-1" },
        },
        {
          event: "turn_end",
          data: {
            turnId: "turn-1",
            assistantMessageId: "msg-assistant-1",
            contextTokens: null,
            aborted: false,
            chatTitle: "Briefing",
            seq: 1,
          },
        },
      ]);
    }
    if (/\/api\/chats\/[^/]+\/queue$/.test(url)) {
      return jsonResponse({ chatId: messaggi?.[1] ?? "", paused: false, waiting: 0, items: [] });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
  return server;
}

function mount(
  pendingDraft?: ChatWorkspaceProps["pendingDraft"],
  initialChatId: string | null = "chat-1",
): HTMLElement {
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
                  initialChatId={initialChatId}
                  {...(pendingDraft ? { pendingDraft } : {})}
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

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function campo(host: HTMLElement): HTMLTextAreaElement {
  const el = host.querySelector("textarea");
  if (!el) throw new Error("composer non montato");
  return el as HTMLTextAreaElement;
}

describe("pendingDraft.send (ticket 187)", () => {
  test("send: true manda il messaggio al Curatore come se si fosse premuto Invio", async () => {
    const server = fakeServer({ chats: [chatSummary("chat-1")] });
    const host = mount({
      text: "Fammi il briefing di oggi",
      agentId: "curator",
      send: true,
      nonce: 1,
    });
    await waitFor(() => server.invii.length === 1);
    expect(server.invii[0]).toEqual({
      chatId: "chat-1",
      content: "Fammi il briefing di oggi",
    });
    // L'invio svuota il composer, come l'Invio vero.
    await waitFor(() => host.querySelector("textarea") !== null && campo(host).value === "");
  });

  test("senza send il testo resta nel composer: nessun turno parte", async () => {
    const server = fakeServer({ chats: [chatSummary("chat-1")] });
    const host = mount({ text: "bozza da correggere", nonce: 2 });
    await waitFor(() => host.querySelector("textarea") !== null);
    await flushUi(60);
    expect(campo(host).value).toBe("bozza da correggere");
    expect(server.invii).toHaveLength(0);
  });

  test("send: true senza chat aperta ne crea una per il Curatore e poi invia", async () => {
    const server = fakeServer({ chats: [] });
    const host = mount(
      {
        text: "Fammi il briefing di oggi",
        agentId: "curator",
        send: true,
        nonce: 3,
      },
      null,
    );
    await waitFor(() => server.invii.length === 1);
    expect(server.chatCreati).toHaveLength(1);
    expect(server.invii[0]).toEqual({
      chatId: server.chatCreati[0]!,
      content: "Fammi il briefing di oggi",
    });
    await waitFor(() => host.querySelector("textarea") !== null);
    await waitFor(() => campo(host).value === "");
  });

  test("la stessa bozza (stesso nonce) non si invia due volte", async () => {
    const server = fakeServer({ chats: [chatSummary("chat-1")] });
    const draft: NonNullable<ChatWorkspaceProps["pendingDraft"]> = {
      text: "Fammi il briefing di oggi",
      agentId: "curator",
      send: true,
      nonce: 4,
    };
    const host = mount(draft);
    await waitFor(() => server.invii.length === 1);
    // Un re-render con lo stesso oggetto non deve rilanciare l'invio.
    act(() => {
      root!.render(
        <MemoryRouter>
          <QueryClientProvider client={new QueryClient()}>
            <AuthProvider>
              <ThemeProvider>
                <ToastProvider>
                  <ChatWorkspace
                    appId="briefing"
                    agents={agents}
                    activeAgentId="curator"
                    hitlRenderers={{}}
                    initialChatId="chat-1"
                    pendingDraft={draft}
                  />
                </ToastProvider>
              </ThemeProvider>
            </AuthProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await flushUi(80);
    expect(host.querySelector("textarea")).not.toBeNull();
    expect(server.invii).toHaveLength(1);
  });
});
