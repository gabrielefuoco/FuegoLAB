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
    await flushUi(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

/**
 * In `happy-dom` React 19 non consegna gli eventi tastiera che nascono su un campo di testo: il
 * listener delegato alla radice non trova il fiber del `<textarea>`. L'invio si inietta quindi
 * nelle prop React del nodo; `Esc` invece è un listener nativo su `window` (in cattura) e lo si
 * prova con un evento DOM vero.
 */
function propsReact(el: Element): Record<string, (...args: never[]) => unknown> {
  const voce = Object.entries(el).find(([chiave]) => chiave.startsWith("__reactProps"));
  return (voce?.[1] ?? {}) as Record<string, (...args: never[]) => unknown>;
}

function scrivi(campo: HTMLTextAreaElement, valore: string): void {
  const onChange = propsReact(campo).onChange as
    | ((e: { target: { value: string } }) => void)
    | undefined;
  if (!onChange) throw new Error("il composer non ha onChange");
  act(() => {
    onChange({ target: { value: valore } });
  });
}

function invio(campo: HTMLTextAreaElement): void {
  const onKeyDown = propsReact(campo).onKeyDown as
    | ((e: { key: string; shiftKey: boolean; preventDefault: () => void }) => void)
    | undefined;
  if (!onKeyDown) throw new Error("il composer non ha onKeyDown");
  act(() => {
    onKeyDown({ key: "Enter", shiftKey: false, preventDefault: () => {} });
  });
}

function esc(campo: HTMLTextAreaElement): void {
  act(() => {
    campo.focus();
  });
  act(() => {
    campo.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

/**
 * Il server finto: la risposta del turno non arriva mai, così il turno resta «in corso» e si
 * vede se `Esc` chiama davvero l'abort.
 */
function serverTurnoInfinito(): { abort: () => number; invii: () => number } {
  let chiamateAbort = 0;
  let invii = 0;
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
      return jsonResponse({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
    if (url.includes("/api/chats/chat-1/messages") && method === "POST") {
      invii += 1;
      return await new Promise<Response>(() => {});
    }
    if (url.endsWith("/api/chats/chat-1/abort") && method === "POST") {
      chiamateAbort += 1;
      return jsonResponse({ ok: true });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
  return { abort: () => chiamateAbort, invii: () => invii };
}

function campo(host: HTMLElement): HTMLTextAreaElement {
  const el = host.querySelector("textarea");
  if (!el) throw new Error("composer non montato");
  return el as HTMLTextAreaElement;
}

function bottone(host: HTMLElement, etichetta: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent ?? "") === etichetta,
  ) as HTMLButtonElement | undefined;
}

describe("Esc nel composer (ticket 169)", () => {
  test("a campo vuoto, con un turno in corso, Esc chiama l'abort dello Stop", async () => {
    const server = serverTurnoInfinito();
    const host = mount();
    await waitFor(() => host.querySelector("textarea") !== null);

    scrivi(campo(host), "ciao");
    invio(campo(host));
    await waitFor(() => server.invii() === 1);
    await waitFor(() => bottone(host, "Interrompi") !== undefined);
    // L'invio svuota il campo: il turno corre, il composer è vuoto.
    await waitFor(() => campo(host).value === "");

    esc(campo(host));
    await waitFor(() => server.abort() === 1);
    expect(server.abort()).toBe(1);
  });

  test("con del testo nel campo, Esc non ferma il turno e non cancella il testo", async () => {
    const server = serverTurnoInfinito();
    const host = mount();
    await waitFor(() => host.querySelector("textarea") !== null);

    scrivi(campo(host), "ciao");
    invio(campo(host));
    await waitFor(() => bottone(host, "Interrompi") !== undefined);

    scrivi(campo(host), "bozza da non perdere");
    esc(campo(host));
    await flushUi(80);

    expect(server.abort()).toBe(0);
    expect(campo(host).value).toBe("bozza da non perdere");
  });

  test("senza turno in corso, Esc a campo vuoto non chiama l'abort", async () => {
    const server = serverTurnoInfinito();
    const host = mount();
    await waitFor(() => host.querySelector("textarea") !== null);

    esc(campo(host));
    await flushUi(80);
    expect(server.abort()).toBe(0);
    expect(bottone(host, "Interrompi") === undefined).toBe(true);
  });

  test("composer mobile: placeholder compatto su una riga e altezza azzerata quando è vuoto", async () => {
    const server = serverTurnoInfinito();
    const host = mount();
    await waitFor(() => host.querySelector("textarea") !== null);

    const ta = campo(host);
    expect(ta.getAttribute("rows")).toBe("1");
    expect((ta.placeholder ?? "").length <= 16).toBe(true);
    expect(ta.className).toContain("whitespace-nowrap");
    expect(ta.className).toContain("placeholder:truncate");
    expect(ta.style.height).toBe("");

    // Scrive testo su più righe e poi svuota: l'altezza inline deve azzerarsi per restare a 1 riga.
    Object.defineProperty(ta, "scrollHeight", { configurable: true, value: 84 });
    scrivi(ta, "riga 1\nriga 2\nriga 3");
    expect(ta.style.height).toBe("84px");
    scrivi(ta, "");
    expect(ta.style.height).toBe("");

    // Durante un turno in corso (steer), il placeholder resta corto e non va a capo.
    scrivi(ta, "ciao");
    invio(ta);
    await waitFor(() => server.invii() === 1);
    await waitFor(() => bottone(host, "Interrompi") !== undefined);
    expect(ta.value).toBe("");
    expect((ta.placeholder ?? "").length <= 24).toBe(true);
    expect(ta.className).toContain("whitespace-nowrap");
    expect(ta.style.height).toBe("");
  });
});
