import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { AuthProvider } from "@/core/auth/AuthContext";

/** `react-dom/client` dopo `dom.ts` (import dinamico): vedi `sourcesPanel.test.tsx`. */
const { createRoot } = await import("react-dom/client");

/**
 * Ticket 187: il pannello Fonti **dentro il guscio** (`BriefingApp`).
 *
 * La cornice rende la pillola con la voce «Fonti», il pannello si apre coi suoi comandi
 * («Aggiungi fonte», «Genera adesso») e «Genera adesso» manda davvero il messaggio al
 * Curatore nella chat — stesso percorso di un Invio: `POST /api/chats/:id/messages`.
 *
 * Qui non c'è sessione (better-auth in happy-dom non la carica): l'elenco delle fonti
 * dell'istanza è coperto da `sourcesPanel.test.tsx`, dove l'istanza è esplicita.
 */

const { default: BriefingApp } = await import("../BriefingApp");

let root: Root | null = null;
const originalFetch = globalThis.fetch;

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
  if (typeof Element !== "undefined") {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
    if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
    if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
    if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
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

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function clicca(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function bottone(host: ParentNode, etichetta: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim() === etichetta,
    ) ?? null
  );
}

describe("BriefingApp: pannello Fonti nel guscio (ticket 187)", () => {
  test("la pillola ha la voce «Fonti» e «Genera adesso» manda il messaggio al Curatore", async () => {
    const chat = {
      id: "chat-1",
      appId: "briefing",
      agentId: "curator",
      title: "Chat del Curatore",
      archived: false,
      lastContextTokens: null,
      pendingCount: 0,
      updatedAt: "2026-12-17T06:00:00.000Z",
    };
    const invii: Array<{ chatId: string; content: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/v1/instances")) {
        return jsonResponse({
          instances: [
            {
              id: "inst-1",
              appId: "briefing",
              name: "Il mio briefing",
              role: "owner",
              agents: [{ agentId: "curator", name: null, sort: 0 }],
              createdAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/apps/briefing/chats") && method === "GET") {
        return jsonResponse([chat]);
      }
      if (url.endsWith("/api/apps/briefing/chats") && method === "POST") {
        return jsonResponse(chat, 201);
      }
      if (url.startsWith("/api/apps/briefing/artifacts")) return jsonResponse([]);
      if (url.startsWith("/api/briefing/sources") && method === "GET") {
        return jsonResponse([
          {
            id: "s1",
            instanceId: "inst-1",
            name: "Quotidiano AI",
            url: "https://ai.test/feed.xml",
            kind: "rss",
            tier: "important",
            category: "AI",
            active: true,
            addedAt: "2026-12-01T00:00:00.000Z",
            lastFetchAt: "2026-12-17T05:00:00.000Z",
            etag: null,
            lastModified: null,
            lastError: null,
            lastErrorAt: null,
          },
        ]);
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
        const body = JSON.parse(String(init?.body ?? "{}")) as { content?: string };
        invii.push({ chatId: messaggi[1]!, content: body.content ?? "" });
        return sseResponse([
          { event: "turn_start", data: { turnId: "t1", userMessageId: "m1" } },
          {
            event: "turn_end",
            data: {
              turnId: "t1",
              assistantMessageId: "m2",
              contextTokens: null,
              aborted: false,
              chatTitle: "Briefing",
              seq: 1,
            },
          },
        ]);
      }
      if (/\/api\/chats\/[^/]+\/queue$/.test(url)) {
        return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    root = createRoot(host);
    act(() => {
      root!.render(
        <MemoryRouter initialEntries={["/briefing"]}>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <ToastProvider>
                <TooltipProvider>
                  <BriefingApp />
                </TooltipProvider>
              </ToastProvider>
            </AuthProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });

    // La pillola delle superfici ha la voce del pannello: «Fonti».
    await waitFor(() => {
      const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
      return tablist !== null && bottone(tablist, "Fonti") !== null;
    });
    const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]')!;
    clicca(bottone(tablist, "Fonti")!);

    // La chat dell'istanza è già aperta (l'elenco è arrivato): «Genera adesso» parla lì.
    await waitFor(() => host.textContent?.includes("Chat del Curatore") ?? false);
    await waitFor(() => bottone(host, "Genera adesso") !== null);
    expect(bottone(host, "Aggiungi fonte")).not.toBeNull();

    clicca(bottone(host, "Genera adesso")!);
    await waitFor(() => invii.length === 1);
    expect(invii[0]).toEqual({
      chatId: "chat-1",
      content: "Fammi il briefing di oggi",
    });
  });
});
