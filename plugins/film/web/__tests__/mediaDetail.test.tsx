import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FilmPanelView } from "../FilmPanel";
import { FilmApiError, fetchFilmDetail, type FilmDetailDto } from "../api";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;
const originalIntersectionObserver = globalThis.IntersectionObserver;

function installAutoIntersectionObserver() {
  globalThis.IntersectionObserver = class AutoIO {
    private cb: IntersectionObserverCallback;
    constructor(cb: IntersectionObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.cb(
        [{ isIntersecting: true, target } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(nodo: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter initialEntries={["/film/i/inst-film-1"]}>
        <QueryClientProvider client={qc}>{nodo}</QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flush(30);
  }
}

function buildBaseFetchMock(options?: {
  onDetail?: (url: string) => Response | Promise<Response>;
  homeCards?: Array<Record<string, unknown>>;
  explorePreviewCards?: Array<Record<string, unknown>>;
}) {
  const detailCalls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const path = url.split("?")[0] ?? url;
    const method = init?.method ?? "GET";

    if (path === "/api/film/status") {
      return json({
        connected: true,
        status: "ok",
        profiles: [
          { id: "p1", name: "Generale", tipo: "generale", attivo: true },
        ],
        activeProfileId: "p1",
        baseUrl: "https://yaca.test",
      });
    }
    if (path === "/api/film/profili") {
      return json({
        profiles: [
          { id: "p1", name: "Generale", tipo: "generale", attivo: true },
        ],
        activeProfileId: "p1",
      });
    }
    if (path === "/api/film/state") {
      return json({
        versioni: { artefatto: "v1", ricetta: "r1" },
        profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
        semi: { totale: 2, loved: 1, liked: 1, watched: 0, libreria: 0 },
        righe: [],
        cura: { versione: 1, operazioni: 0, aggiornataIl: null },
        compilata: { il: "2026-12-20T10:00:00.000Z", durataMs: 420, esito: "ok" },
        segnaliDopo: 0,
      });
    }
    if (path === "/api/film/cure") {
      return json({
        versioni: { artefatto: "v1", ricetta: "r1" },
        profileId: "p1",
        versione: 1,
        operazioni: [],
        aggiornataIl: null,
      });
    }
    if (path === "/api/film/rows") {
      return json({
        versioni: { artefatto: "v1", ricetta: "r1" },
        righe: [
          {
            rowId: "r1",
            catalog_id: "cat_r1",
            nome: "Sci-fi consigliati",
            ordine: 0,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            card: options?.homeCards ?? [
              {
                id: "tmdb:603",
                titolo: "Matrix",
                anno: "1999",
                poster: "https://yaca.test/posters/matrix.jpg",
                type: "movie",
                badgeIta: true,
              },
              {
                id: "tt0133093",
                titolo: "Dark",
                anno: "2017",
                poster: "https://yaca.test/posters/dark.jpg",
                type: "series",
              },
            ],
            cardSorgente: "anteprima",
          },
        ],
        totaleRighe: 1,
        troncato: false,
      });
    }
    if (path === "/api/film/esplora") {
      return json({
        profiloId: "p1",
        tipo: "generale",
        configVersion: "c1",
        attivi: ["cat_r1"],
        gruppi: {
          suggerimenti: [
            {
              id: "cat_r1",
              nome: "Sci-fi consigliati",
              tipo: "film",
              media: "movie",
              stremioType: "movie",
              fonte: "grafo",
              attivo: true,
              ordine: 0,
            },
          ],
          tutti: [
            {
              id: "preset_thriller",
              nome: "Thriller moderni",
              tipo: "serie",
              media: "series",
              stremioType: "series",
              fonte: "preset",
              attivo: false,
              ordine: null,
            },
          ],
        },
      });
    }
    if (path === "/api/film/anteprima" && method === "POST") {
      return json({
        id: "preset_thriller",
        name: "Thriller moderni",
        type: "series",
        cards: options?.explorePreviewCards ?? [
          {
            id: "tmdb:70523",
            titolo: "Severance",
            anno: "2022",
            poster: "https://yaca.test/posters/severance.jpg",
            type: "series",
          },
        ],
        diagnosi: { candidati: 1, entrati: 1, tagliati: {} },
        total: 1,
      });
    }
    if (path === "/api/film/scheda") {
      detailCalls.push(url);
      if (options?.onDetail) {
        return options.onDetail(url);
      }
      const detail: FilmDetailDto = {
        tmdbId: 603,
        medium: "movie",
        titolo: "Matrix",
        anno: "1999",
        poster: "https://yaca.test/posters/matrix.jpg",
        trama: "L'hacker Neo scopre che la realtà è una simulazione.",
        voto: 8.3,
        generi: ["Azione", "Fantascienza"],
        durata: "136m",
        trailer: {
          ytId: "ECEgpFPVFns",
          url: "https://www.youtube.com/watch?v=ECEgpFPVFns",
        },
      };
      return json(detail);
    }

    return json({ error: `Unmocked ${method} ${url}` }, 404);
  }) as unknown as typeof fetch;

  return { detailCalls };
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  globalThis.IntersectionObserver = originalIntersectionObserver;
});

describe("fetchFilmDetail", () => {
  test("costruisce la query con id+medium+instance oppure tmdbId+medium+instance", async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(typeof input === "string" ? input : input.toString());
      return json({
        tmdbId: 603,
        medium: "movie",
        titolo: "Matrix",
        anno: "1999",
        poster: null,
        trama: null,
        voto: null,
        generi: [],
        durata: null,
        trailer: null,
      });
    }) as unknown as typeof fetch;

    await fetchFilmDetail("inst-1", { id: "tmdb:603", medium: "movie" });
    await fetchFilmDetail("inst-1", { id: "tt0133093", medium: "series" });
    await fetchFilmDetail("inst-1", { tmdbId: 603, medium: "movie" });

    expect(requestedUrls[0]).toBe(
      "/api/film/scheda?instance=inst-1&medium=movie&id=tmdb%3A603",
    );
    expect(requestedUrls[1]).toBe(
      "/api/film/scheda?instance=inst-1&medium=series&id=tt0133093",
    );
    expect(requestedUrls[2]).toBe(
      "/api/film/scheda?instance=inst-1&medium=movie&tmdbId=603",
    );

    let caught: unknown = null;
    try {
      await fetchFilmDetail("inst-1", { medium: "movie" });
    } catch (err) {
      caught = err;
    }
    expect(caught instanceof FilmApiError).toBe(true);
    expect((caught as FilmApiError).status).toBe(400);
  });
});

describe("MediaDetail in FilmPanelView", () => {
  test("click poster apre scheda nascondendo i tab, carica trailer lazy e ripristina tab/scroll/focus su Indietro ed Esc", async () => {
    let resolveDetail!: (res: Response) => void;
    const { detailCalls } = buildBaseFetchMock({
      onDetail: () =>
        new Promise<Response>((resolve) => {
          resolveDetail = resolve;
        }),
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );
    await waitFor(
      () => container.querySelector('[data-detail-card-id="tmdb:603"]') !== null,
    );

    const scrollBox = container.querySelector(
      '[data-testid="film-panel-scroll"]',
    ) as HTMLDivElement;
    scrollBox.scrollTop = 240;

    const trigger = container.querySelector(
      '[data-detail-card-id="tmdb:603"]',
    ) as HTMLButtonElement;
    act(() => {
      trigger.focus();
      trigger.click();
    });
    await flush(30);

    // Tab e tabpanel nascosti mentre il dettaglio è aperto.
    const tabsWrapper = container.querySelector('[role="tablist"]')?.closest("[hidden]");
    expect(tabsWrapper).not.toBeNull();
    expect(scrollBox.scrollTop).toBe(0);

    // Placeholder immediato dalla card cliccata durante il fetch.
    const detailSection = container.querySelector(
      '[data-testid="film-media-detail"]',
    ) as HTMLElement;
    expect(detailSection).not.toBeNull();
    expect(detailSection.textContent).toContain("Matrix");
    expect(detailSection.textContent).toContain("1999");
    expect(
      detailSection.querySelector('[data-testid="film-detail-loading"]'),
    ).not.toBeNull();
    expect(
      detailSection.querySelector('[data-testid="film-detail-ita"]'),
    ).not.toBeNull();
    expect(document.activeElement).toBe(
      detailSection.querySelector('[data-testid="film-detail-back"]'),
    );

    expect(detailCalls[0]).toBe(
      "/api/film/scheda?instance=inst-film-1&medium=movie&id=tmdb%3A603",
    );

    // Completa risposta API con trailer e trama.
    act(() => {
      resolveDetail(
        json({
          tmdbId: 603,
          medium: "movie",
          titolo: "Matrix",
          anno: "1999",
          poster: "https://yaca.test/posters/matrix.jpg",
          trama: "L'hacker Neo scopre che la realtà è una simulazione.",
          voto: 8.3,
          generi: ["Azione", "Fantascienza"],
          durata: "136m",
          trailer: {
            ytId: "ECEgpFPVFns",
            url: "https://www.youtube.com/watch?v=ECEgpFPVFns",
          },
        }),
      );
    });
    await waitFor(
      () =>
        detailSection.querySelector('[data-testid="film-detail-plot"]') !== null,
    );

    expect(detailSection.querySelector('[data-testid="film-detail-meta"]')?.textContent).toContain(
      "1999 · 136 min · ★ 8,3",
    );
    expect(detailSection.querySelector('[data-testid="film-detail-genres"]')?.textContent).toBe(
      "Azione · Fantascienza",
    );
    expect(detailSection.querySelector('[data-testid="film-detail-plot"]')?.textContent).toBe(
      "L'hacker Neo scopre che la realtà è una simulazione.",
    );

    // Facciata trailer lazy: nessun iframe prima del click.
    expect(detailSection.querySelector("iframe")).toBeNull();
    const playBtn = detailSection.querySelector(
      '[data-testid="film-detail-trailer"] button',
    ) as HTMLButtonElement;
    expect(playBtn).not.toBeNull();
    act(() => playBtn.click());
    await flush(20);

    const iframe = detailSection.querySelector("iframe") as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("src")).toContain(
      "https://www.youtube-nocookie.com/embed/ECEgpFPVFns",
    );

    // Click su Indietro ripristina tab, scroll e focus sul trigger.
    const backBtn = detailSection.querySelector(
      '[data-testid="film-detail-back"]',
    ) as HTMLButtonElement;
    act(() => backBtn.click());
    await flush(40);

    expect(container.querySelector('[data-testid="film-media-detail"]')).toBeNull();
    expect(container.querySelector('[role="tablist"]')?.closest("[hidden]")).toBeNull();
    expect(scrollBox.scrollTop).toBe(240);
    expect(document.activeElement).toBe(trigger);

    // Riapri e verifica chiusura con Esc (ignorato se c'è un dialog aperto).
    scrollBox.scrollTop = 120;
    act(() => trigger.click());
    await flush(30);
    expect(container.querySelector('[data-testid="film-media-detail"]')).not.toBeNull();

    const fakeDialog = document.createElement("div");
    fakeDialog.setAttribute("role", "dialog");
    document.body.appendChild(fakeDialog);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flush(20);
    expect(container.querySelector('[data-testid="film-media-detail"]')).not.toBeNull();
    fakeDialog.remove();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flush(40);
    expect(container.querySelector('[data-testid="film-media-detail"]')).toBeNull();
    expect(scrollBox.scrollTop).toBe(120);
    expect(document.activeElement).toBe(trigger);
  });

  test("serie con id IMDb e campi opzionali null: omette trailer, trama, generi e ITA", async () => {
    const { detailCalls } = buildBaseFetchMock({
      onDetail: () =>
        json({
          tmdbId: null,
          medium: "series",
          titolo: "Dark",
          anno: null,
          poster: null,
          trama: null,
          voto: null,
          generi: [],
          durata: null,
          trailer: null,
        }),
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );
    await waitFor(
      () => container.querySelector('[data-detail-card-id="tt0133093"]') !== null,
    );

    const seriesTrigger = container.querySelector(
      '[data-detail-card-id="tt0133093"]',
    ) as HTMLButtonElement;
    act(() => seriesTrigger.click());
    await waitFor(
      () => container.querySelector('[data-testid="film-media-detail"]') !== null,
    );
    await flush(50);

    expect(detailCalls[0]).toBe(
      "/api/film/scheda?instance=inst-film-1&medium=series&id=tt0133093",
    );
    const detailSection = container.querySelector(
      '[data-testid="film-media-detail"]',
    ) as HTMLElement;
    expect(detailSection.textContent).toContain("Serie");
    expect(detailSection.querySelector('[data-testid="film-detail-trailer-section"]')).toBeNull();
    expect(detailSection.querySelector('[data-testid="film-detail-plot-section"]')).toBeNull();
    expect(detailSection.querySelector('[data-testid="film-detail-genres"]')).toBeNull();
    expect(detailSection.querySelector('[data-testid="film-detail-ita"]')).toBeNull();
  });

  test("errore 404 mostra stato dedicato con Riprova e recupera al secondo tentativo", async () => {
    let attempt = 0;
    buildBaseFetchMock({
      onDetail: () => {
        attempt += 1;
        if (attempt === 1) {
          return json({ message: "Non trovato" }, 404);
        }
        return json({
          tmdbId: 603,
          medium: "movie",
          titolo: "Matrix",
          anno: "1999",
          poster: "https://yaca.test/posters/matrix.jpg",
          trama: "Trama recuperata.",
          voto: 8,
          generi: ["Azione"],
          durata: "136m",
          trailer: null,
        });
      },
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );
    await waitFor(
      () => container.querySelector('[data-detail-card-id="tmdb:603"]') !== null,
    );

    act(() => {
      (container.querySelector('[data-detail-card-id="tmdb:603"]') as HTMLButtonElement).click();
    });
    await waitFor(() =>
      Boolean(container.querySelector('[data-testid="film-media-detail"]')?.textContent?.includes("Scheda non trovata")),
    );

    const detailSection = container.querySelector(
      '[data-testid="film-media-detail"]',
    ) as HTMLElement;
    expect(detailSection.textContent).toContain("Scheda non trovata per questo titolo.");

    const retryBtn = [...detailSection.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Riprova"),
    );
    expect(retryBtn).toBeDefined();
    act(() => retryBtn!.click());

    await waitFor(() =>
      Boolean(detailSection.querySelector('[data-testid="film-detail-plot"]')?.textContent?.includes("Trama recuperata.")),
    );
    expect(attempt).toBe(2);
    expect(detailSection.querySelector('[data-testid="film-detail-meta"]')?.textContent).toContain(
      "★ 8",
    );
  });

  test("click poster da Esplora apre dettaglio e Indietro ripristina tab Esplora", async () => {
    installAutoIntersectionObserver();
    const { detailCalls } = buildBaseFetchMock({
      onDetail: () =>
        json({
          tmdbId: 70523,
          medium: "series",
          titolo: "Severance",
          anno: "2022",
          poster: "https://yaca.test/posters/severance.jpg",
          trama: "Ricordi separati tra lavoro e vita privata.",
          voto: 8.7,
          generi: ["Dramma", "Thriller"],
          durata: null,
          trailer: null,
        }),
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );
    await waitFor(
      () => container.querySelector('[role="tab"]') !== null,
    );

    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => esploraTab.click());
    await waitFor(
      () => container.querySelector('[data-detail-card-id="tmdb:70523"]') !== null,
    );

    const exploreTrigger = container.querySelector(
      '[data-detail-card-id="tmdb:70523"]',
    ) as HTMLButtonElement;
    act(() => exploreTrigger.click());
    await waitFor(
      () => container.querySelector('[data-testid="film-detail-plot"]') !== null,
    );

    expect(detailCalls[0]).toBe(
      "/api/film/scheda?instance=inst-film-1&medium=series&id=tmdb%3A70523",
    );
    const backBtn = container.querySelector(
      '[data-testid="film-detail-back"]',
    ) as HTMLButtonElement;
    act(() => backBtn.click());
    await flush(40);

    expect(container.querySelector('[data-testid="film-media-detail"]')).toBeNull();
    expect(esploraTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(exploreTrigger);
  });
});
