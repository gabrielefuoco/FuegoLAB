import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { AssistantBody } from "@/core/widgets/AssistantBody";
import { ChatWorkspace } from "../ChatWorkspace";

const BROKEN_SPEC = 'root = Stack([TextContent("ciao")])';
const BROKEN_SPEC_2 = 'root = Stack([TextContent("due")])';
const BROKEN_SPEC_3 = 'root = Stack([TextContent("tre")])';
const VALID_SPEC = 'root = Card([CardHeader("Lettura", "Ok")])';

const fence = (spec: string) => `\`\`\`openui-lang\n${spec}\n\`\`\``;

let root: Root | null = null;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  // happy-dom non definisce scrollTo sugli elementi: la chat lo chiama al cambio messaggi.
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

function mountWithProviders(node: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>{node}</ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

async function flushUi(ms = 60): Promise<void> {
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("AssistantBody auto-riparazione", () => {
  test("chiama onAutoRepair una sola volta per spec anche con StrictMode (doppio render) e mostra stato neutro", async () => {
    globalThis.fetch = (async () => jsonResponse(null)) as unknown as typeof fetch;

    const autoCalls: string[] = [];
    const host = mountWithProviders(
      <StrictMode>
        <AssistantBody
          text={fence(BROKEN_SPEC)}
          onAutoRepair={(err) => {
            autoCalls.push(err);
            return true;
          }}
          onRepair={() => {}}
        />
      </StrictMode>,
    );

    await waitFor(() => host.textContent?.includes("Sto sistemando il widget…") ?? false);

    expect(autoCalls).toHaveLength(1);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Sto sistemando il widget…",
    );
    expect(host.textContent).not.toContain("Non riesco a disegnare questo widget");
    expect(host.textContent).not.toContain("Riprova");
  });

  test("fallback quando onAutoRepair ritorna false: mostra errore, spec e pulsante Riprova", async () => {
    globalThis.fetch = (async () => jsonResponse(null)) as unknown as typeof fetch;

    const autoCalls: string[] = [];
    const manualCalls: string[] = [];
    const host = mountWithProviders(
      <AssistantBody
        text={fence(BROKEN_SPEC)}
        onAutoRepair={(err) => {
          autoCalls.push(err);
          return false;
        }}
        onRepair={(err) => manualCalls.push(err)}
      />,
    );

    await waitFor(() => host.textContent?.includes("Non riesco a disegnare questo widget") ?? false);

    expect(autoCalls).toHaveLength(1);
    expect(host.querySelector("pre")?.textContent?.trim()).toBe(BROKEN_SPEC);

    const retryBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Riprova"),
    );
    expect(retryBtn).toBeDefined();

    act(() => {
      retryBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(manualCalls).toHaveLength(1);
    // Il Riprova manuale non consuma nè riattiva l'auto-riparazione.
    expect(autoCalls).toHaveLength(1);
  });
});

describe("ChatWorkspace messaggi silenziosi e budget auto-riparazione", () => {
  const agents = [
    {
      id: "librarian",
      name: "Libraio",
      description: "Libri",
    },
  ];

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

  test("non disegna i messaggi hidden: true (nessuna bolla né spazio) e non auto-ripara messaggi vecchi al carico", async () => {
    const initialMessages: ChatMessageDto[] = [
      {
        id: "m-user-vis",
        chatId: "chat-1",
        turnId: "t-1",
        role: "user",
        content: "Domanda visibile",
        seq: 1,
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      {
        id: "m-asst-old-broken",
        chatId: "chat-1",
        turnId: "t-1",
        role: "assistant",
        content: fence(BROKEN_SPEC),
        seq: 2,
        createdAt: "2026-12-16T10:00:01.000Z",
      },
      {
        id: "m-user-hidden",
        chatId: "chat-1",
        turnId: "t-2",
        role: "user",
        content: "PROMPT SILENZIOSO NASCOSTO",
        seq: 3,
        hidden: true,
        createdAt: "2026-12-16T10:00:02.000Z",
      },
      {
        id: "m-asst-repaired",
        chatId: "chat-1",
        turnId: "t-2",
        role: "assistant",
        content: "Risposta visibile dopo la riparazione",
        seq: 4,
        createdAt: "2026-12-16T10:00:03.000Z",
      },
    ];

    const postBodies: unknown[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
      if (url.includes("/api/chats/chat-1/messages") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          messages: initialMessages,
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      if (url.includes("/api/chats/chat-1/messages") && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return sseResponse([]);
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mountWithProviders(
      <ChatWorkspace
        appId="books"
        agents={agents}
        activeAgentId="librarian"
        hitlRenderers={{}}
        initialChatId="chat-1"
      />,
    );

    await waitFor(
      () =>
        (host.textContent?.includes("Domanda visibile") ?? false) &&
        (host.textContent?.includes("Non riesco a disegnare questo widget") ?? false),
    );

    // Il messaggio silenzioso non appare né come bolla né come nodo nel flusso messaggi.
    expect(host.textContent).not.toContain("PROMPT SILENZIOSO NASCOSTO");
    expect(host.textContent).toContain("Risposta visibile dopo la riparazione");
    const flowContainer = host.querySelector('[role="log"] > div');
    // 3 messaggi visibili + <div ref={bottomRef} /> = 4 figli (nessun nodo vuoto per il messaggio hidden).
    expect(flowContainer?.children.length).toBe(4);

    // Il widget rotto preesistente al caricamento non deve partire in auto-riparazione.
    expect(postBodies).toHaveLength(0);
  });

  test("budget di 2 auto-riparazioni consecutive poi fallback, fallback con isStreaming, e reset su messaggio normale o widget valido", async () => {
    const sentRequests: Array<{ content: string; hidden?: boolean }> = [];
    let releaseStreamingTurn: (() => void) | null = null;
    let turnStep = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
      if (url.includes("/api/chats/chat-1/messages") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          messages: [],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      if (url.includes("/api/chats/chat-1/messages") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { content: string; hidden?: boolean };
        sentRequests.push(body);
        turnStep += 1;

        // Turno 1 (utente): risposta con widget rotto #1.
        if (turnStep === 1) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-1", userMessageId: "u-1" } },
            { event: "text_delta", data: { delta: fence(BROKEN_SPEC) } },
            {
              event: "turn_end",
              data: {
                turnId: "t-1",
                assistantMessageId: "a-1",
                contextTokens: 100,
                aborted: false,
                seq: 2,
              },
            },
          ]);
        }

        // Turno 2 (auto-riparazione #1): resta in streaming mentre emette un widget rotto chiuso.
        if (turnStep === 2) {
          const encoder = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `event: turn_start\ndata: ${JSON.stringify({ turnId: "t-2", userMessageId: "u-2" })}\n\n` +
                    `event: text_delta\ndata: ${JSON.stringify({ delta: `${fence(BROKEN_SPEC_2)}\nTesto dopo` })}\n\n`,
                ),
              );
              releaseStreamingTurn = () => {
                controller.enqueue(
                  encoder.encode(
                    `event: turn_end\ndata: ${JSON.stringify({
                      turnId: "t-2",
                      assistantMessageId: "a-2",
                      contextTokens: 110,
                      aborted: false,
                      seq: 4,
                    })}\n\n`,
                  ),
                );
                controller.close();
              };
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }

        // Turno 3 (auto-riparazione #2): ancora widget rotto #3 -> deve andare in fallback (budget esaurito).
        if (turnStep === 3) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-3", userMessageId: "u-3" } },
            { event: "text_delta", data: { delta: fence(BROKEN_SPEC_3) } },
            {
              event: "turn_end",
              data: {
                turnId: "t-3",
                assistantMessageId: "a-3",
                contextTokens: 120,
                aborted: false,
                seq: 6,
              },
            },
          ]);
        }

        // Turno 4 (messaggio normale dell'utente, azzera il budget): widget rotto -> riparte l'auto-riparazione!
        if (turnStep === 4) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-4", userMessageId: "u-4" } },
            { event: "text_delta", data: { delta: fence(BROKEN_SPEC) } },
            {
              event: "turn_end",
              data: {
                turnId: "t-4",
                assistantMessageId: "a-4",
                contextTokens: 130,
                aborted: false,
                seq: 8,
              },
            },
          ]);
        }

        // Turno 5 (auto-riparazione dopo reset): widget VALIDO -> azzera di nuovo il budget!
        return sseResponse([
          { event: "turn_start", data: { turnId: "t-5", userMessageId: "u-5" } },
          { event: "text_delta", data: { delta: fence(VALID_SPEC) } },
          {
            event: "turn_end",
            data: {
              turnId: "t-5",
              assistantMessageId: "a-5",
              contextTokens: 140,
              aborted: false,
              seq: 10,
            },
          },
        ]);
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mountWithProviders(
      <ChatWorkspace
        appId="books"
        agents={agents}
        activeAgentId="librarian"
        hitlRenderers={{}}
        initialChatId="chat-1"
      />,
    );

    await waitFor(() => host.querySelector("textarea") !== null);

    const submitText = (value: string) => {
      const textarea = host.querySelector("textarea") as unknown as Record<
        string,
        { onChange?: (e: { target: { value: string } }) => void }
      >;
      const propsKey = Object.keys(textarea).find((k) =>
        k.startsWith("__reactProps$"),
      )!;
      act(() => {
        textarea[propsKey]!.onChange!({ target: { value } });
      });
      const form = host.querySelector("form")!;
      act(() => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    };

    // 1. Utente invia il primo messaggio; widget #1 si rompe -> parte auto-riparazione #1 (silenziosa).
    submitText("Mostrami i dati");
    await waitFor(() => sentRequests.length === 2);

    expect(sentRequests[1]!.hidden).toBe(true);
    expect(sentRequests[1]!.content).toContain("Unknown component");
    // Nessuna bolla utente aggiunta per il turno silenzioso.
    expect(host.textContent).not.toContain("Il widget che hai appena scritto non si disegna");
    expect(host.textContent).toContain("Sto sistemando il widget…");

    // 2. Mentre turno 2 è in streaming, la bolla in corso vede il blocco chiuso rotto:
    //    con isStreaming === true, handleWidgetAutoRepair ritorna false (fallback, nessuna 3ª chiamata ora).
    await waitFor(() => host.textContent?.includes("Testo dopo") ?? false);
    await flushUi(120);
    expect(sentRequests).toHaveLength(2);
    expect(host.textContent).toContain("Non riesco a disegnare questo widget");

    // 3. Chiudiamo lo streaming del turno 2 -> a-2 monta fuori da streaming -> parte auto-riparazione #2,
    //    che produce a-3 (anch'esso rotto) -> budget esaurito (2), quindi a-3 va in fallback con Riprova.
    act(() => {
      releaseStreamingTurn?.();
    });
    await waitFor(
      () =>
        sentRequests.length === 3 &&
        (host.querySelectorAll("pre").length >= 1),
    );
    await flushUi(120);
    expect(sentRequests).toHaveLength(3);
    expect(sentRequests[2]!.hidden).toBe(true);
    expect(host.textContent).toContain("Non riesco a disegnare questo widget");
    expect(host.textContent).toContain(BROKEN_SPEC_3);
    expect(host.textContent).toContain("Riprova");

    // 4. L'utente invia un messaggio normale -> il budget si azzera e un nuovo errore riparte (turno 5).
    submitText("Nuova richiesta");
    await waitFor(() => sentRequests.length === 5);
    expect(sentRequests[3]).toEqual({ content: "Nuova richiesta" });
    expect(sentRequests[4]!.hidden).toBe(true);
    await waitFor(() => host.textContent?.includes("Lettura") ?? false);
  });

  test("un widget valido azzera il budget delle auto-riparazioni e il cambio chat azzera il budget", async () => {
    const sentRequests: Array<{ content: string; hidden?: boolean }> = [];
    let turnStep = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/apps/books/chats")) return jsonResponse(chats);
      if (url.includes("/api/chats/chat-1/messages") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          messages: [],
          actions: [],
          activeTurnId: null,
          hasMore: false,
          nextCursor: null,
        });
      }
      if (url.endsWith("/api/chats/chat-1/queue")) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      if (url.includes("/api/chats/chat-1/messages") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { content: string; hidden?: boolean };
        sentRequests.push(body);
        turnStep += 1;

        // Turno 1: rotto -> auto-riparazione #1 (budget=1).
        // Turno 2: widget VALIDO (azzera budget 1->0) seguito da un secondo widget rotto ->
        // deve avere di nuovo 2 tentativi (Turno 3 e Turno 4), poi fallback al Turno 5!
        if (turnStep === 1) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-1", userMessageId: "u-1" } },
            { event: "text_delta", data: { delta: fence(BROKEN_SPEC) } },
            {
              event: "turn_end",
              data: { turnId: "t-1", assistantMessageId: "a-1", contextTokens: 10, aborted: false, seq: 2 },
            },
          ]);
        }
        if (turnStep === 2) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-2", userMessageId: "u-2" } },
            { event: "text_delta", data: { delta: `${fence(VALID_SPEC)}\n\n${fence(BROKEN_SPEC_2)}` } },
            {
              event: "turn_end",
              data: { turnId: "t-2", assistantMessageId: "a-2", contextTokens: 10, aborted: false, seq: 4 },
            },
          ]);
        }
        if (turnStep === 3) {
          return sseResponse([
            { event: "turn_start", data: { turnId: "t-3", userMessageId: "u-3" } },
            { event: "text_delta", data: { delta: fence(BROKEN_SPEC_3) } },
            {
              event: "turn_end",
              data: { turnId: "t-3", assistantMessageId: "a-3", contextTokens: 10, aborted: false, seq: 6 },
            },
          ]);
        }
        return sseResponse([
          { event: "turn_start", data: { turnId: `t-${turnStep}`, userMessageId: `u-${turnStep}` } },
          { event: "text_delta", data: { delta: fence(BROKEN_SPEC) } },
          {
            event: "turn_end",
            data: { turnId: `t-${turnStep}`, assistantMessageId: `a-${turnStep}`, contextTokens: 10, aborted: false, seq: turnStep * 2 },
          },
        ]);
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = mountWithProviders(
      <ChatWorkspace
        appId="books"
        agents={agents}
        activeAgentId="librarian"
        hitlRenderers={{}}
        initialChatId="chat-1"
      />,
    );

    await waitFor(() => host.querySelector("textarea") !== null);
    const textarea = host.querySelector("textarea") as unknown as Record<
      string,
      { onChange?: (e: { target: { value: string } }) => void }
    >;
    const propsKey = Object.keys(textarea).find((k) => k.startsWith("__reactProps$"))!;
    act(() => {
      textarea[propsKey]!.onChange!({ target: { value: "Primo" } });
    });
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await waitFor(
      () =>
        sentRequests.length === 4 &&
        (host.textContent?.includes("Non riesco a disegnare questo widget") ?? false),
    );
    await flushUi(120);
    // Turno 1 (utente) + Turno 2 (auto-1) + Turno 3 (auto-1 post-reset) + Turno 4 (auto-2 post-reset);
    // nessuna quinta chiamata perché dopo i 2 nuovi errori il budget è esaurito.
    expect(sentRequests).toHaveLength(4);
    expect(sentRequests[1]!.hidden).toBe(true);
    expect(sentRequests[2]!.hidden).toBe(true);
    expect(sentRequests[3]!.hidden).toBe(true);
  });
});
