import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { SourcesPanelView } from "../SourcesPanel";
import type { BriefingSource, FeedDiscoveryResult } from "../api";

/**
 * `react-dom/client` **dopo** `dom.ts` (import dinamico): con un import statico React
 * cattura i globali prima che `document` esista e gli eventi `input` nativi non arrivano
 * più a `onChange` nei file di test che vengono dopo (stesso rimedio di
 * `MacroInputsGrid.test.tsx`).
 */
const { createRoot } = await import("react-dom/client");

/**
 * Il pannello Fonti (ticket 187) montato su DOM vero, con un server finto **stateful**:
 * elenco per tier, cambio tier in un click, attiva/spegni, «Aggiungi fonte» con la
 * discovery, cancella a due tempi e «Genera adesso».
 *
 * Si monta `SourcesPanelView` con l'istanza esplicita: la risoluzione dell'istanza dal
 * guscio (`useActiveBriefingInstance`) è la stessa regola di Viaggi e non ha bisogno di
 * una sessione per essere provata.
 */

let root: Root | null = null;
const originalFetch = globalThis.fetch;

function isSessionRequest(url: string): boolean {
  return url.includes("/api/auth/get-session");
}
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function iso(hoursAgo: number): string {
  return new Date(Date.UTC(2026, 11, 17, 6, 0, 0) - hoursAgo * 3_600_000).toISOString();
}

interface FakeBriefingServer {
  sources: BriefingSource[];
  patchBodies: Array<{ id: string; body: Record<string, unknown> }>;
  created: Array<Record<string, unknown>>;
  deleted: string[];
  discoveries: string[];
}

function makeServer(initial: BriefingSource[]): FakeBriefingServer {
  const server: FakeBriefingServer = {
    sources: [...initial],
    patchBodies: [],
    created: [],
    deleted: [],
    discoveries: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (isSessionRequest(url)) return jsonResponse(null);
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
    if (url.startsWith("/api/briefing/sources") && method === "GET") {
      return jsonResponse(server.sources);
    }
    if (url === "/api/briefing/discover" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { url?: string };
      server.discoveries.push(body.url ?? "");
      const result: FeedDiscoveryResult = {
        ok: true,
        feed: {
          url: "https://nuovo.test/feed.xml",
          kind: "rss",
          title: "Il blog nuovo",
          items: 12,
          latestPublishedAt: iso(2),
        },
      };
      return jsonResponse(result);
    }
    if (url.startsWith("/api/briefing/sources") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        name: string;
        url: string;
        kind: "rss" | "youtube";
        tier?: "important" | "normal";
      };
      server.created.push(body);
      const created: BriefingSource = {
        id: `src-${server.sources.length + 1}`,
        instanceId: "inst-1",
        name: body.name,
        url: body.url,
        kind: body.kind,
        tier: body.tier ?? "normal",
        category: null,
        active: true,
        addedAt: iso(0),
        lastFetchAt: null,
        etag: null,
        lastModified: null,
        lastError: null,
        lastErrorAt: null,
      };
      server.sources = [...server.sources, created];
      return jsonResponse(created, 201);
    }
    const patch = /^\/api\/briefing\/sources\/([^/?]+)/.exec(url);
    if (patch && method === "PATCH") {
      const id = patch[1]!;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      server.patchBodies.push({ id, body });
      server.sources = server.sources.map((source) =>
        source.id === id ? { ...source, ...(body as Partial<BriefingSource>) } : source,
      );
      return jsonResponse(server.sources.find((source) => source.id === id));
    }
    if (patch && method === "DELETE") {
      const id = patch[1]!;
      server.deleted.push(id);
      server.sources = server.sources.filter((source) => source.id !== id);
      return jsonResponse({ ok: true });
    }
    return jsonResponse(null);
  }) as unknown as typeof fetch;
  return server;
}

const BASE_SOURCES: BriefingSource[] = [
  {
    id: "s-important",
    instanceId: "inst-1",
    name: "Quotidiano AI",
    url: "https://ai.test/feed.xml",
    kind: "rss",
    tier: "important",
    category: "AI",
    active: true,
    addedAt: iso(48),
    lastFetchAt: iso(1),
    etag: '"v1"',
    lastModified: null,
    lastError: null,
    lastErrorAt: null,
  },
  {
    id: "s-normal",
    instanceId: "inst-1",
    name: "Canale YouTube",
    url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefgh12345678",
    kind: "youtube",
    tier: "normal",
    category: null,
    active: false,
    addedAt: iso(24),
    lastFetchAt: null,
    etag: null,
    lastModified: null,
    lastError: "HTTP 503",
    lastErrorAt: iso(3),
  },
];

function monta(nodo: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <TooltipProvider>{nodo}</TooltipProvider>
          </ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

const pannello = (onGenerateNow: () => void = () => {}) => (
  <SourcesPanelView instanceId="inst-1" onGenerateNow={onGenerateNow} />
);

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

/** I bottoni si trovano per aria-label (le icone non hanno testo). */
function bottone(host: ParentNode, etichetta: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim() === etichetta,
    ) ?? null
  );
}

/** I bottoni dentro un contenitore (il form, una riga): «Importante» da solo è ambiguo. */
function bottoneIn(contenitore: ParentNode, etichetta: string): HTMLButtonElement | null {
  return (
    [...contenitore.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim() === etichetta,
    ) ?? null
  );
}

/** In happy-dom React 19 non consegna gli eventi tastiera: si chiama l'onChange del campo. */
function scrivi(el: HTMLInputElement | HTMLTextAreaElement, valore: string): void {
  const voce = Object.entries(el).find(([chiave]) => chiave.startsWith("__reactProps"));
  const props = (voce?.[1] ?? {}) as Record<string, unknown>;
  const onChange = props.onChange as ((e: { target: { value: string } }) => void) | undefined;
  if (!onChange) throw new Error("il campo non ha onChange");
  act(() => {
    onChange({ target: { value: valore } });
  });
}

describe("pannello Fonti (ticket 187)", () => {
  test("elenca le fonti per tier con tipo, ultimo fetch e ultimo errore", async () => {
    makeServer(BASE_SOURCES);
    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);

    expect(host.textContent).toContain("Importanti · 1");
    expect(host.textContent).toContain("Normali · 1");
    expect(host.textContent).toContain("RSS · AI ·");
    expect(host.textContent).toContain("YouTube · Mai letto");
    expect(host.textContent).toContain("Ultimo errore");
    expect(host.textContent).toContain("HTTP 503");
    // La fonte sospesa è un'etichetta di testo `text-micro text-accent-ink`, non una pillola.
    const pausedEl = [...host.querySelectorAll("span")].find(
      (s) => s.textContent === "Sospesa",
    )!;
    expect(pausedEl.className).toContain("text-micro");
    expect(pausedEl.className).toContain("text-accent-ink");
    expect(host.textContent).not.toContain("Attiva");
    // La stella del tier è un'IconButton bare con aria-pressed.
    const tierBtn = bottone(host, "Tier di Quotidiano AI: Importante")!;
    expect(tierBtn.getAttribute("aria-pressed")).toBe("true");
    expect(tierBtn.className.split(/\s+/)).not.toContain("bg-accent-soft");
    expect(tierBtn.textContent?.trim()).toBe("");
    const activeBtn = bottone(host, "Attiva o sospendi Quotidiano AI")!;
    expect(activeBtn.className.split(/\s+/)).not.toContain("bg-accent-soft");
    // «Genera adesso» non ha icone decorative (emoji/sparkles).
    const generateBtn = bottone(host, "Genera adesso")!;
    expect(generateBtn.querySelector("svg")).toBeNull();
  });

  test("la ricerca filtra le fonti", async () => {
    makeServer(BASE_SOURCES);
    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);

    const campo = host.querySelector<HTMLInputElement>('input[type="search"]');
    expect(campo).not.toBeNull();
    scrivi(campo!, "youtube");
    await flushUi();

    expect(host.textContent).not.toContain("Quotidiano AI");
    expect(host.textContent).toContain("Canale YouTube");

    scrivi(campo!, "nessuna-corrispondenza");
    await flushUi();
    expect(host.textContent).toContain("Nessuna fonte corrisponde alla ricerca.");
  });

  test("il tier cambia in un click e attiva/spegni manda la PATCH", async () => {
    const server = makeServer(BASE_SOURCES);
    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);

    // Tier: da importante a normale.
    const tierButton = bottone(host, "Tier di Quotidiano AI: Importante");
    expect(tierButton).not.toBeNull();
    clicca(tierButton!);
    await waitFor(() =>
      server.patchBodies.some(
        (entry) => entry.id === "s-important" && entry.body.tier === "normal",
      ),
    );
    // La fonte è passata fra i normali: adesso il suo bottone dice «Normale».
    await waitFor(() => bottone(host, "Tier di Quotidiano AI: Normale") !== null);
    expect(host.textContent).toContain("Normali · 2");

    // Attiva/spegni.
    const activeButton = bottone(host, "Attiva o sospendi Quotidiano AI");
    expect(activeButton).not.toBeNull();
    clicca(activeButton!);
    await waitFor(() =>
      server.patchBodies.some(
        (entry) => entry.id === "s-important" && entry.body.active === false,
      ),
    );
  });

  test("«Aggiungi fonte»: URL → discovery del server → conferma nome/tier", async () => {
    const server = makeServer(BASE_SOURCES);
    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);

    clicca(bottone(host, "Aggiungi fonte")!);
    await waitFor(() => host.querySelector('input[type="url"]') !== null);

    const urlInput = host.querySelector<HTMLInputElement>('input[type="url"]')!;
    scrivi(urlInput, "https://nuovo.test");
    await flushUi();
    const form = host.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await waitFor(() => host.textContent?.includes("Feed trovato: Il blog nuovo") ?? false);
    expect(server.discoveries).toEqual(["https://nuovo.test"]);

    // Il nome è proposto dalla discovery e si può correggere.
    const nameInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Nome della fonte"]',
    );
    expect(nameInput?.value).toBe("Il blog nuovo");
    scrivi(nameInput!, "Blog nuovo");

    // Il tier si sceglie prima di confermare (dentro il form: «Importante» da solo è
    // anche il bottone di riga di Quotidiano AI).
    clicca(bottoneIn(form, "Importante")!);
    await flushUi();
    clicca(bottoneIn(form, "Aggiungi")!);

    await waitFor(() => server.created.length === 1);
    expect(server.created[0]).toEqual({
      name: "Blog nuovo",
      url: "https://nuovo.test/feed.xml",
      kind: "rss",
      tier: "important",
    });
    await waitFor(() => host.textContent?.includes("Blog nuovo") ?? false);
  });

  test("la discovery che non trova un feed mostra il motivo", async () => {
    makeServer(BASE_SOURCES);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (isSessionRequest(url)) return jsonResponse(null);
      if (url.startsWith("/api/v1/instances")) {
        return jsonResponse({
          instances: [
            {
              id: "inst-1",
              appId: "briefing",
              name: "Il mio briefing",
              role: "owner",
              agents: [],
              createdAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        });
      }
      if (url.startsWith("/api/briefing/sources") && method === "GET") {
        return jsonResponse([]);
      }
      if (url === "/api/briefing/discover" && method === "POST") {
        return jsonResponse({
          ok: false,
          reason: "no_feed",
          message: "Nessun feed trovato su https://senza.test/",
        });
      }
      return jsonResponse(null);
    }) as unknown as typeof fetch;

    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Nessuna fonte") ?? false);
    clicca(bottone(host, "Aggiungi fonte")!);
    await waitFor(() => host.querySelector('input[type="url"]') !== null);
    scrivi(host.querySelector<HTMLInputElement>('input[type="url"]')!, "https://senza.test");
    await flushUi();
    act(() => {
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => host.textContent?.includes("Nessun feed trovato") ?? false);
  });

  test("cancella una fonte (conferma a due tempi)", async () => {
    const server = makeServer(BASE_SOURCES);
    const host = monta(pannello());
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);

    const del = bottone(host, "Elimina Quotidiano AI");
    expect(del).not.toBeNull();
    clicca(del!);
    await flushUi();
    expect(server.deleted).toEqual([]);
    // Secondo click: la pillola di conferma.
    clicca(bottone(host, "Conferma eliminazione")!);
    await waitFor(() => server.deleted.length === 1);
    expect(server.deleted).toEqual(["s-important"]);
    await waitFor(() => !(host.textContent?.includes("Quotidiano AI") ?? false));
  });

  test("«Genera adesso» chiama il guscio (che manda il messaggio al Curatore)", async () => {
    makeServer(BASE_SOURCES);
    let generate = 0;
    const host = monta(pannello(() => { generate += 1; }));
    await waitFor(() => host.textContent?.includes("Quotidiano AI") ?? false);
    clicca(bottone(host, "Genera adesso")!);
    expect(generate).toBe(1);
  });
});
