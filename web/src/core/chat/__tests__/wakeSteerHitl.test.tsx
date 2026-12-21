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
import { t } from "@/core/i18n/strings.it";
import { ChatWorkspace } from "../ChatWorkspace";

let root: Root | null = null;
const originalFetch = globalThis.fetch;

const agents = [{ id: "librarian", name: "Libraio", description: "Libri" }];

function chatSummary(pendingCount: number): ChatSummary {
  return {
    id: "chat-1",
    appId: "books",
    agentId: "librarian",
    title: "Chat di prova",
    archived: false,
    lastContextTokens: null,
    pendingCount,
    updatedAt: "2026-12-16T10:00:00.000Z",
  };
}

function msg(
  id: string,
  turnId: string,
  role: "user" | "assistant",
  content: string,
  seq: number,
): ChatMessageDto {
  return {
    id,
    chatId: "chat-1",
    turnId,
    role,
    content,
    seq,
    createdAt: "2026-12-16T10:00:00.000Z",
  };
}

const BASE_MESSAGES: ChatMessageDto[] = [
  msg("u-1", "t-1", "user", "Prepara la playlist QA4", 1),
  msg("a-1", "t-1", "assistant", "Vuoi creare la playlist QA4 Test?", 2),
];

function makeAction(
  id: string,
  turnId: string,
  status: PendingActionStatus,
  title: string,
): PendingAction {
  return {
    id,
    appId: "books",
    chatId: "chat-1",
    turnId,
    actionType: "trips.itinerary",
    status,
    payload: { title },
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

function propsReact(el: Element): Record<string, (...args: never[]) => unknown> {
  const voce = Object.entries(el).find(([chiave]) =>
    chiave.startsWith("__reactProps"),
  );
  return (voce?.[1] ?? {}) as Record<string, (...args: never[]) => unknown>;
}

describe("wake HITL + messaggio steered (QA4 N4)", () => {
  test(
    "la risposta e la nuova card proposta nel turno steered compaiono senza reload e sono decidibili",
    async () => {
      let decisionDone = false;
      let steered = false;
      let wakeComplete = false;
      let messagesCalls = 0;
      let rejectCalls = 0;
      let steerPosts = 0;
      let confirmAct2 = 0;
      let act2Status: PendingActionStatus = "pending";

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";

        if (url.endsWith("/api/apps/books/chats") && method === "GET") {
          const pending = act2Status === "pending" ? 1 : 0;
          return jsonResponse([chatSummary(pending)]);
        }

        if (url.includes("/api/chats/chat-1/messages") && method === "GET") {
          messagesCalls += 1;
          const act1 = makeAction(
            "act-1",
            "t-1",
            decisionDone ? "rejected" : "pending",
            "QA4 Test",
          );
          const actions: PendingAction[] = [act1];
          if (wakeComplete || act2Status !== "pending") {
            actions.push(
              makeAction("act-2", "wake-1", act2Status, "Nuova proposta QA4"),
            );
          }

          if (wakeComplete || act2Status !== "pending") {
            return jsonResponse({
              messages: [
                ...BASE_MESSAGES,
                msg("u-steered-1", "wake-1", "user", "Riprova: crea la playlist QA4 Test", 3),
                msg("a-wake-1", "wake-1", "assistant", "Ecco la nuova proposta.", 4),
              ],
              actions,
              activeTurnId: null,
              hasMore: false,
              nextCursor: null,
            });
          }
          if (steered) {
            return jsonResponse({
              messages: [
                ...BASE_MESSAGES,
                msg("u-steered-1", "wake-1", "user", "Riprova: crea la playlist QA4 Test", 3),
              ],
              actions,
              activeTurnId: "wake-1",
              hasMore: false,
              nextCursor: null,
            });
          }
          return jsonResponse({
            messages: BASE_MESSAGES,
            actions,
            activeTurnId: null,
            hasMore: false,
            nextCursor: null,
          });
        }

        if (url.includes("/api/chats/chat-1/messages") && method === "POST") {
          steerPosts += 1;
          steered = true;
          setTimeout(() => {
            wakeComplete = true;
          }, 400);
          return sseResponse([
            {
              event: "steer_queued",
              data: {
                turnId: "wake-1",
                userMessageId: "u-steered-1",
                status: "queued",
              },
            },
          ]);
        }

        if (url.endsWith("/api/actions/act-1/reject") && method === "POST") {
          rejectCalls += 1;
          decisionDone = true;
          return jsonResponse(makeAction("act-1", "t-1", "rejected", "QA4 Test"));
        }

        if (url.endsWith("/api/actions/act-2/confirm") && method === "POST") {
          confirmAct2 += 1;
          act2Status = "confirmed";
          return jsonResponse(
            makeAction("act-2", "wake-1", "confirmed", "Nuova proposta QA4"),
          );
        }

        if (url.endsWith("/api/chats/chat-1/queue")) {
          return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
        }

        return jsonResponse(null);
      }) as unknown as typeof fetch;

      const host = mount();
      await waitFor(() => buttonsByText(host, "Scarta").length > 0);

      // 1. Scarta la card: parte il turno di wake.
      act(() => {
        buttonsByText(host, "Scarta")[0]!.click();
      });
      await waitFor(() => rejectCalls === 1);
      await waitFor(
        () => !(host.textContent?.includes("Azioni in attesa di conferma") ?? false),
      );

      // 2. Entro il turno di wake, invia un messaggio (steered).
      const textarea = host.querySelector("textarea") as HTMLTextAreaElement | null;
      expect(textarea).not.toBeNull();
      const onChange = propsReact(textarea!).onChange as
        | ((e: { target: { value: string } }) => void)
        | undefined;
      expect(onChange).toBeDefined();
      act(() => {
        onChange!({ target: { value: "Riprova: crea la playlist QA4 Test" } });
      });
      const sendBtn = [...host.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === t("chat.sendAria"),
      );
      expect(sendBtn).toBeDefined();
      act(() => {
        sendBtn!.click();
      });
      await waitFor(() => steerPosts === 1);

      // 3. Senza reload, a fine turno compaiono risposta e nuova card pending.
      await waitFor(
        () =>
          (host.textContent?.includes("Ecco la nuova proposta.") ?? false) &&
          (host.textContent?.includes("Nuova proposta QA4") ?? false),
      );
      expect(messagesCalls > 1).toBe(true);
      expect(buttonsByText(host, "Conferma").length > 0).toBe(true);
      expect(buttonsByText(host, "Scarta").length > 0).toBe(true);

      // 4. La card nuova è decidibile dalla stessa UI senza reload.
      act(() => {
        buttonsByText(host, "Conferma")[0]!.click();
      });
      await waitFor(() => confirmAct2 === 1);
      await waitFor(
        () => host.textContent?.includes("Confermato: Nuova proposta QA4") ?? false,
      );
    },
    45_000,
  );
});
