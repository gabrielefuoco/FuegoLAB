import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { validatePlugin } from "@fuegolab/shared/plugin-validation";
import { COMPILE_DEBOUNCE_MS, FilmPanelView } from "../FilmPanel";
import { filmHitlRenderers } from "../hitl/filmHitlRenderers";
import { filmManifest } from "../manifest";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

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
    await flush(50);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((btn) =>
    btn.textContent?.includes(label),
  );
}

async function waitForFanSettle(ms = 560) {
  await flush(ms);
}

async function openCatalogMenu(
  container: HTMLElement,
  name: string,
  kind: "row" | "catalog" = "row",
): Promise<HTMLElement> {
  const aria =
    kind === "row" ? `Azioni riga "${name}"` : `Azioni catalogo "${name}"`;
  const trigger = [...container.querySelectorAll("button")].find(
    (btn) => btn.getAttribute("aria-label") === aria,
  ) as HTMLButtonElement | undefined;
  if (!trigger) throw new Error(`Trigger menu ⋯ non trovato per "${name}"`);
  act(() => {
    trigger.focus();
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  await flush(40);
  const menu = document.body.querySelector('[role="menu"]') as HTMLElement | null;
  if (!menu) throw new Error(`Menu ⋯ non aperto per "${name}"`);
  return menu;
}

async function openRowMenu(
  container: HTMLElement,
  rowName: string,
): Promise<HTMLElement> {
  return openCatalogMenu(container, rowName, "row");
}

function clickMenuItem(menu: HTMLElement, label: string) {
  const item = [...menu.querySelectorAll('[role="menuitem"]')].find((el) =>
    el.textContent?.includes(label),
  ) as HTMLElement | undefined;
  if (!item) throw new Error(`Voce menu "${label}" non trovata`);
  act(() => {
    item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function openSettingsTab(container: HTMLElement) {
  const settingsTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
    el.textContent?.includes("Impostazioni"),
  ) as HTMLButtonElement | undefined;
  if (!settingsTab) throw new Error("Tab Impostazioni non trovato");
  act(() => settingsTab.click());
  await flush(40);
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("manifest film (YACA)", () => {
  test("espone nome YACA, istanza Cinema, agente yaca e categoria vita", () => {
    expect(filmManifest.id).toBe("film");
    expect(filmManifest.name).toBe("YACA");
    expect(filmManifest.basePath).toBe("/film");
    expect(filmManifest.category).toBe("vita");
    expect(filmManifest.layout).toBe("focus");
    expect(filmManifest.hasPanel).toBe(true);
    expect(filmManifest.frame).toBe("core");
    expect(filmManifest.defaultInstanceName).toBe("Cinema");
    expect(filmManifest.agents.map((a) => a.id)).toEqual(["yaca"]);
    expect(filmManifest.agents[0]?.name).toBe("YACA");
    expect(filmManifest.agents[0]?.workspace).toBe(true);
    expect(Boolean(filmManifest.capabilities.ui)).toBe(true);
    expect(Object.keys(filmManifest.hitlRenderers ?? {})).toEqual(["film.voti"]);
    expect(validatePlugin(filmManifest)).toEqual([]);
  });
});

describe("FilmPanelView", () => {
  test("non collegato (titolare): mostra form e completa l'onboarding senza scrivere segreti dal client", async () => {
    let connected = false;
    const requests: Array<{ url: string; method: string; body: unknown }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ url, method, body });

      if (url.startsWith("/api/film/status?")) {
        return json(
          connected
            ? {
                connected: true,
                status: "ok",
                profiles: [
                  { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
                  { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
                ],
                activeProfileId: "p_ani",
                baseUrl: "https://yaca.test",
              }
            : {
                connected: false,
                status: "disconnected",
                profiles: [],
                activeProfileId: null,
                baseUrl: "https://yaca.test",
              },
        );
      }
      if (url.startsWith("/api/film/onboarding?")) {
        connected = true;
        return json({
          connected: true,
          profiles: [
            { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
            { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
          ],
          activeProfileId: "p_ani",
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.textContent).toContain("Collega YACA");
    const emailInput = container.querySelector('input[type="email"]') as HTMLInputElement;
    const passwordInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    expect(emailInput).not.toBeNull();
    expect(passwordInput).not.toBeNull();

    act(() => {
      setInputValue(emailInput, "utente@example.com");
      setInputValue(passwordInput, "segreta");
    });

    const submit = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    act(() => {
      submit.click();
    });
    await flush(60);

    expect(
      requests.some((req) => req.url.includes("/secrets/")),
    ).toBe(false);

    expect(container.textContent).not.toContain("Collegato");
    expect(container.textContent).toContain("Anime");
    expect(container.textContent).toContain("Generale");

    const fan = container.querySelector('[data-testid="film-profile-fan"]');
    expect(fan).not.toBeNull();
    expect(fan?.querySelector('[data-profile-id="p_ani"]')?.getAttribute("data-active")).toBe(
      "true",
    );
    expect(fan?.querySelector('[data-profile-id="p_gen"]')?.getAttribute("data-active")).toBe(
      "false",
    );
  });

  test("non collegato (membro non titolare): non mostra form credenziali", async () => {
    globalThis.fetch = (async () =>
      json({
        connected: false,
        status: "disconnected",
        profiles: [],
        activeProfileId: null,
        baseUrl: "https://yaca.test",
      })) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="member" />,
    );
    await flush();

    expect(container.querySelector('input[type="email"]')).toBeNull();
    expect(container.textContent).toContain("Solo il titolare");
  });

  test("onboarding con errore mostra messaggio leggibile senza salvare il segreto", async () => {
    let secretPutCalled = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: false,
          status: "disconnected",
          profiles: [],
          activeProfileId: null,
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/onboarding?")) {
        return json(
          {
            code: "credenziali_stremio_non_valide",
            message: "Credenziali Stremio non valide. Controlla email e password.",
          },
          401,
        );
      }
      if (init?.method === "PUT") secretPutCalled = true;
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    act(() => {
      setInputValue(
        container.querySelector('input[type="email"]') as HTMLInputElement,
        "err@example.com",
      );
      setInputValue(
        container.querySelector('input[type="password"]') as HTMLInputElement,
        "sbagliata",
      );
    });
    act(() => {
      (container.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    });
    await flush(60);

    expect(secretPutCalled).toBe(false);
    expect(container.textContent).toContain("Credenziali Stremio non valide");
  });

  test("collegato: elenca profili con tipo, segna l'attivo e Disconnetti rimuove lato server senza chiamare /secrets", async () => {
    let disconnected = false;
    const calls: Array<{ url: string; method: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url.startsWith("/api/film/status?")) {
        return json(
          disconnected
            ? {
                connected: false,
                status: "disconnected",
                profiles: [],
                activeProfileId: null,
                baseUrl: "https://yaca.test",
              }
            : {
                connected: true,
                status: "ok",
                profiles: [
                  { id: "p1", name: "Principale", tipo: "generale", attivo: false },
                  { id: "p2", name: "Piccoli", tipo: "bambini", attivo: true },
                ],
                activeProfileId: "p2",
                baseUrl: "https://yaca.test",
              },
        );
      }
      if (url.startsWith("/api/film/disconnect?")) {
        disconnected = true;
        return json({
          revoked: false,
          warning:
            "YACA non è raggiungibile per revocare il token remoto: il segreto locale è stato comunque rimosso.",
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.textContent).toContain("Piccoli");
    expect(container.textContent).toContain("Principale");
    expect(container.textContent).not.toContain("Collegato");

    const fan = container.querySelector('[data-testid="film-profile-fan"]');
    expect(fan).not.toBeNull();
    expect(fan?.querySelector('[data-profile-id="p1"]')?.getAttribute("data-active")).toBe(
      "false",
    );
    expect(fan?.querySelector('[data-profile-id="p2"]')?.getAttribute("data-active")).toBe(
      "true",
    );

    // Disconnetti vive dentro la tab Impostazioni, non in Home.
    expect(findButton(container, "Disconnetti")).not.toBeDefined();
    await openSettingsTab(container);

    const btn = findButton(container, "Disconnetti");
    expect(btn).toBeDefined();
    act(() => btn!.click());
    await flush(60);

    expect(
      calls.some((c) => c.method === "POST" && c.url.startsWith("/api/film/disconnect?")),
    ).toBe(true);
    expect(calls.some((c) => c.url.includes("/secrets/"))).toBe(false);
    expect(container.textContent).toContain("YACA non è raggiungibile");
    expect(container.textContent).toContain("Collega YACA");
  });

  test("stato error mostra messaggio leggibile e bottoni Riprova/Disconnetti", async () => {
    globalThis.fetch = (async () =>
      json({
        connected: false,
        status: "error",
        errorCode: "motore_giu",
        error: "YACA non è raggiungibile in questo momento.",
        profiles: [],
        activeProfileId: null,
        baseUrl: "https://yaca.test",
      })) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.textContent).toContain("YACA non è raggiungibile");
    expect(findButton(container, "Riprova")).toBeDefined();
    expect(findButton(container, "Disconnetti")).toBeDefined();
  });

  test("stato caricamento iniziale", async () => {
    let resolveStatus!: (value: Response) => void;
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        resolveStatus = resolve;
      })) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    expect(container.textContent).toContain("Verifico il collegamento con YACA");

    resolveStatus(
      json({
        connected: false,
        status: "disconnected",
        profiles: [],
        activeProfileId: null,
        baseUrl: "https://yaca.test",
      }),
    );
    await flush();
    expect(container.textContent).toContain("Collega YACA");
  });

  test("home vuota senza istantanea viva: stato onesto senza errore", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: null, ricetta: null },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: null, ricetta: null },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json({
          profiloId: "p1",
          tipo: "generale",
          gruppi: {},
          attivi: [],
          fissi: [
            { id: "yaca_search_standard", type: "movie", nome: "Ricerca" },
            { id: "yaca_search_standard", type: "series", nome: "Ricerca" },
          ],
          configVersion: null,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.querySelector('[data-testid="film-empty-snapshot"]')).not.toBeNull();
    expect(container.textContent).toContain("Nessuna home compilata");
    // Home minimale: niente stato/date/versione cura quando non ci sono avvisi eccezionali.
    expect(container.querySelector('[data-testid="film-state-banner"]')).toBeNull();
    expect(container.querySelector('[data-testid="film-home-alerts"]')).toBeNull();
    expect(container.textContent).not.toContain("Mai compilata");
    expect(container.textContent).not.toContain("Cura v0");
  });

  test("home con righe, poster da YACA, fallback errore riga, banner segnaliDopo, switch profilo e Installa in Stremio", async () => {
    let activeProfile = "p1";
    let stateFetchCount = 0;
    let rowsFetchCount = 0;
    const switchCalls: Array<{ url: string; body: unknown }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      const profileList = [
        { id: "p1", name: "Generale", tipo: "generale", attivo: activeProfile === "p1" },
        { id: "p2", name: "Anime", tipo: "anime", attivo: activeProfile === "p2" },
      ];

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: profileList,
          activeProfileId: activeProfile,
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: profileList,
          activeProfileId: activeProfile,
        });
      }
      if (url.startsWith("/api/film/profili/attiva?") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { profileId: string };
        switchCalls.push({ url, body });
        activeProfile = body.profileId;
        return json({
          profiles: [
            { id: "p1", name: "Generale", tipo: "generale", attivo: activeProfile === "p1" },
            { id: "p2", name: "Anime", tipo: "anime", attivo: activeProfile === "p2" },
          ],
          activeProfileId: activeProfile,
          configVersion: "v2",
          manifestChanged: true,
        });
      }
      if (url.startsWith("/api/film/state?")) {
        stateFetchCount++;
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: `ist_${activeProfile}` },
          profilo: {
            id: activeProfile,
            nome: activeProfile === "p1" ? "Generale" : "Anime",
            tipo: activeProfile === "p1" ? "generale" : "anime",
            attivo: true,
          },
          semi: { totale: 10, loved: 4, liked: 4, watched: 2, libreria: 0 },
          righe: [],
          cura: { versione: activeProfile === "p1" ? 3 : 5, operazioni: 2, aggiornataIl: null },
          compilata: { il: "2026-12-23T15:13:02.410Z", durataMs: 3200, esito: "ok" },
          segnaliDopo: activeProfile === "p1" ? 2 : 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        rowsFetchCount++;
        return json(
          activeProfile === "p1"
            ? {
                versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_p1" },
                totaleRighe: 3,
                troncato: false,
                righe: [
                  {
                    rowId: "r_1",
                    catalog_id: "yaca_r_1_movie",
                    nome: "Sci-fi del venerdì",
                    ordine: 1,
                    origine: "agente",
                    stato: "accesa",
                    medium: "movie",
                    semi: [603],
                    cardSorgente: "anteprima",
                    card: [
                      {
                        id: "tt0133093",
                        titolo: "Matrix",
                        anno: "1999",
                        poster: "https://yaca.test/posters/matrix.jpg",
                        type: "movie",
                      },
                    ],
                  },
                  {
                    rowId: "r_2",
                    catalog_id: "yaca_r_2_movie",
                    nome: "Riga rotta",
                    ordine: 2,
                    origine: "motore",
                    stato: "accesa",
                    medium: "movie",
                    semi: [],
                    cardSorgente: "vuota",
                    cardErrore: "Timeout anteprima",
                    card: [],
                  },
                  {
                    rowId: "r_3",
                    catalog_id: null,
                    nome: "Solo titoli",
                    ordine: 3,
                    origine: "agente",
                    stato: "accesa",
                    medium: "movie",
                    semi: [604],
                    cardSorgente: "titoli",
                    cardNota: "Riga senza catalog_id: mostrati i titoli salvati senza poster.",
                    card: [
                      {
                        id: "movie:604",
                        titolo: null,
                        anno: "",
                        poster: null,
                        type: "movie",
                        tmdbId: 604,
                      },
                    ],
                  },
                ],
              }
            : {
                versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_p2" },
                totaleRighe: 1,
                troncato: false,
                righe: [
                  {
                    rowId: "r_ani",
                    catalog_id: "yaca_ani_series",
                    nome: "Anime della sera",
                    ordine: 1,
                    origine: "motore",
                    stato: "accesa",
                    medium: "series",
                    semi: [],
                    cardSorgente: "anteprima",
                    card: [
                      {
                        id: "tt0245429",
                        titolo: "La città incantata",
                        anno: "2001",
                        poster: "https://yaca.test/posters/spirited.jpg",
                        type: "series",
                      },
                    ],
                  },
                ],
              },
        );
      }
      if (url.startsWith("/api/film/install?")) {
        return json({
          ready: true,
          manifestUrl: "https://yaca.test/usr_1/v2/manifest.json",
          userId: "usr_1",
          addonUuid: "uuid_1",
          configVersion: "v2",
          activeProfileId: activeProfile,
          hostUrl: "https://yaca.test",
          hostUrlSource: "configured",
          missing: [],
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json(
          activeProfile === "p1"
            ? {
                profiloId: "p1",
                tipo: "generale",
                configVersion: "v2",
                attivi: ["yaca_r_1_movie", "yaca_r_2_movie"],
                gruppi: {
                  suggerimenti: [
                    {
                      id: "yaca_r_1_movie",
                      nome: "Sci-fi del venerdì",
                      tipo: "film",
                      media: "movie",
                      stremioType: "movie",
                      fonte: "grafo",
                      attivo: true,
                      ordine: 0,
                    },
                    {
                      id: "yaca_r_2_movie",
                      nome: "Riga rotta",
                      tipo: "film",
                      media: "movie",
                      stremioType: "movie",
                      fonte: "grafo",
                      attivo: true,
                      ordine: 1,
                    },
                  ],
                  watchlist: [
                    {
                      id: "wl_anime",
                      nome: "Watchlist Anime",
                      tipo: "anime",
                      media: null,
                      stremioType: "anime",
                      fonte: "watchlist",
                      attivo: false,
                      ordine: null,
                    },
                  ],
                },
              }
            : {
                profiloId: "p2",
                tipo: "anime",
                configVersion: "v2",
                attivi: ["yaca_ani_series"],
                gruppi: {
                  suggerimenti: [
                    {
                      id: "yaca_ani_series",
                      nome: "Anime della sera",
                      tipo: "anime",
                      media: "series",
                      stremioType: "series",
                      fonte: "grafo",
                      attivo: true,
                      ordine: 0,
                    },
                  ],
                  watchlist: [
                    {
                      id: "wl_anime",
                      nome: "Watchlist Anime",
                      tipo: "anime",
                      media: null,
                      stremioType: "anime",
                      fonte: "watchlist",
                      attivo: false,
                      ordine: null,
                    },
                  ],
                },
              },
        );
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // Home minimale: nessun banner stato/versione cura/server; solo l'avviso eccezionale segnaliDopo
    expect(container.querySelector('[data-testid="film-state-banner"]')).toBeNull();
    expect(container.textContent).not.toContain("Cura v3");
    expect(container.textContent).not.toContain("Segnali dopo: 2");
    expect(container.textContent).not.toContain("Collegato");
    expect(container.textContent).not.toContain("Server:");
    expect(container.textContent).not.toContain("Installa in Stremio");
    await waitFor(() =>
      Boolean(container.textContent?.includes("2 nuovi segnali")),
    );
    expect(container.textContent).toContain("2 nuovi segnali");

    // Righe attive ordinate con poster (solo titolo, niente anno/switch/tipo/diagnosi).
    // La riga senza catalog_id non fa parte del manifest Stremio e resta fuori dalla Home.
    const homeHeading = [...container.querySelectorAll("h3")].find((el) =>
      el.textContent?.includes("Cataloghi attivi"),
    );
    expect(homeHeading?.className).toContain("text-title");
    const rowNodes = [...container.querySelectorAll("[data-row-id]")];
    expect(rowNodes.map((n) => n.getAttribute("data-row-id"))).toEqual([
      "r_1",
      "r_2",
    ]);
    const posterBtn = container.querySelector(
      'button[data-card-id="tt0133093"]',
    ) as HTMLButtonElement | null;
    expect(posterBtn?.textContent).toContain("Matrix");
    const posterImg = posterBtn?.querySelector("img") as HTMLImageElement | null;
    expect(posterImg?.getAttribute("src")).toBe("https://yaca.test/posters/matrix.jpg");
    expect(container.querySelectorAll('button[role="switch"]').length).toBe(0);
    expect(container.textContent).not.toContain("1999");
    expect(container.textContent).not.toContain("Accesa");
    expect(container.textContent).not.toContain("Spenta");
    expect(container.textContent).not.toContain("Motore");
    expect(container.textContent).not.toContain("Agente");
    expect(container.textContent).toContain("Timeout anteprima");

    // Switch profilo via fan Opzione D (pallino + attesa 500ms) chiama POST /api/film/profili/attiva e ricarica Home
    const prevStateCalls = stateFetchCount;
    const prevRowsCalls = rowsFetchCount;
    const dotP2 = container.querySelector(
      '[data-dot-profile-id="p2"]',
    ) as HTMLButtonElement;
    expect(dotP2).not.toBeNull();
    act(() => dotP2.click());
    await waitForFanSettle();
    await waitFor(() => switchCalls.length >= 1 && stateFetchCount > prevStateCalls);

    expect(switchCalls).toHaveLength(1);
    expect(switchCalls[0]?.body).toEqual({ profileId: "p2" });
    expect(stateFetchCount > prevStateCalls).toBe(true);
    expect(rowsFetchCount > prevRowsCalls).toBe(true);
    expect(
      container.querySelector('[data-profile-id="p2"]')?.getAttribute("data-active"),
    ).toBe("true");
    expect(container.textContent).toContain("Anime della sera");
    expect(container.textContent).toContain("La città incantata");
    expect(container.querySelector('[data-testid="film-home-alerts"]')).toBeNull();

    // Tab Esplora carica i cataloghi del profilo attivo
    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => esploraTab.click());
    await flush(60);
    expect(container.textContent).toContain("Watchlist");
    expect(container.textContent).toContain("Watchlist Anime");
  });

  test("errore caricamento state/rows mostra stati di retry distinti dallo stato vuoto", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      return json(
        { code: "motore_giu", message: "YACA non risponde al momento." },
        503,
      );
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    // `volatileQueryOptions` applica `retry: 1` (backoff ~1s): attendiamo l'esito finale.
    await waitFor(
      () => Boolean(container.textContent?.includes("YACA non risponde al momento.")),
    );

    expect(container.querySelector('[data-testid="film-empty-snapshot"]')).toBeNull();
    expect(container.textContent).toContain("YACA non risponde al momento.");
    expect(findButton(container, "Riprova")).toBeDefined();
  });

  test("toggle, rinomina (limite 32 e errore server), riordino e debounce (due modifiche → una compile)", async () => {
    const curePuts: Array<{ expectedVersion?: number; operazioni: unknown[] }> = [];
    const toggleCalls: Array<{ id: string; attivo: boolean }> = [];
    const orderCalls: Array<{ ids: string[] }> = [];
    let activeIds = ["yaca_r_1_movie", "yaca_r_2_movie"];
    let compileCount = 0;
    let cureVersion = 2;
    let currentOps: unknown[] = [
      { op: "riga.aggiungi", rowId: "r_1", nome: "Sci-fi", semi: [603] },
    ];
    let serverRenameError: string | null = null;
    const rowsData = [
      {
        rowId: "r_1",
        catalog_id: "yaca_r_1_movie",
        nome: "Sci-fi",
        ordine: 1,
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        semi: [603],
        cardSorgente: "anteprima",
        card: [
          {
            id: "tt0133093",
            titolo: "Matrix",
            anno: "1999",
            poster: "https://yaca.test/posters/matrix.jpg",
            type: "movie",
          },
        ],
      },
      {
        rowId: "r_2",
        catalog_id: "yaca_r_2_movie",
        nome: "Thriller",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [807],
        cardSorgente: "anteprima",
        card: [],
      },
    ];

    const makeExplore = () => ({
      profiloId: "p1",
      tipo: "generale",
      configVersion: "v2",
      attivi: activeIds,
      gruppi: {
        suggerimenti: rowsData.map((r) => ({
          id: r.catalog_id,
          nome: r.nome,
          tipo: "film",
          media: "movie",
          stremioType: "movie",
          fonte: "grafo",
          attivo: activeIds.includes(r.catalog_id),
          ordine: activeIds.includes(r.catalog_id) ? activeIds.indexOf(r.catalog_id) : null,
        })),
      },
    });

    // Intercetta solo il timer di debounce della compilazione così i microtask/flush restano reali.
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    const capturedTimers = new Map<number, () => void>();
    let nextFakeId = 900_000;
    let clearedCount = 0;

    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms === COMPILE_DEBOUNCE_MS) {
        const id = nextFakeId++;
        capturedTimers.set(id, () => fn(...args));
        return id as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, ms, ...args);
    }) as typeof setTimeout;

    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      if (typeof id === "number" && capturedTimers.has(id)) {
        capturedTimers.delete(id);
        clearedCount++;
        return;
      }
      realClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (url.startsWith("/api/film/status?")) {
          return json({
            connected: true,
            status: "ok",
            profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
            baseUrl: "https://yaca.test",
          });
        }
        if (url.startsWith("/api/film/profili?")) {
          return json({
            profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
          });
        }
        if (url.startsWith("/api/film/state?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
            semi: { totale: 4, loved: 2, liked: 2, watched: 0, libreria: 0 },
            righe: [],
            cura: { versione: cureVersion, operazioni: currentOps.length, aggiornataIl: null },
            compilata: { il: "2026-12-23T15:00:00.000Z", durataMs: 1200, esito: "ok" },
            segnaliDopo: 0,
          });
        }
        if (url.startsWith("/api/film/rows?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            righe: rowsData,
            totaleRighe: rowsData.length,
            troncato: false,
          });
        }
        if (url.startsWith("/api/film/esplora/attiva?") && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { id: string; attivo: boolean };
          toggleCalls.push(body);
          activeIds = body.attivo
            ? [...activeIds.filter((id) => id !== body.id), body.id]
            : activeIds.filter((id) => id !== body.id);
          return json({
            profiloId: "p1",
            tipo: "generale",
            id: body.id,
            attivo: body.attivo,
            attivi: activeIds,
            configVersion: "v3",
            manifestChanged: true,
          });
        }
        if (url.startsWith("/api/film/esplora/ordine?") && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { ids: string[] };
          orderCalls.push(body);
          activeIds = body.ids;
          return json({
            profiloId: "p1",
            tipo: "generale",
            attivi: activeIds,
            configVersion: "v4",
            manifestChanged: true,
          });
        }
        if (url.startsWith("/api/film/esplora?")) {
          return json(makeExplore());
        }
        if (url.startsWith("/api/film/cure?") && method === "GET") {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profileId: "p1",
            versione: cureVersion,
            operazioni: currentOps,
            aggiornataIl: "2026-12-23T15:00:00.000Z",
          });
        }
        if (url.startsWith("/api/film/cure?") && method === "PUT") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            expectedVersion?: number;
            operazioni: unknown[];
          };
          if (serverRenameError) {
            return json(
              { code: "richiesta_non_valida", message: serverRenameError },
              400,
            );
          }
          curePuts.push(body);
          cureVersion += 1;
          currentOps = body.operazioni;
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profileId: "p1",
            versione: cureVersion,
            operazioni: currentOps,
            aggiornataIl: "2026-12-23T15:05:00.000Z",
          });
        }
        if (url.startsWith("/api/film/compile?") && method === "POST") {
          compileCount += 1;
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
            id: "ist_2",
            creataIl: "2026-12-23T15:05:05.000Z",
            durataMs: 1500,
            righe: [],
          });
        }
        return json({}, 404);
      }) as unknown as typeof fetch;

      const container = monta(
        <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
      );
      await flush(80);

      // 1) Riordino dal menu ⋯ di r_2 («Sposta su») → chiama POST /api/film/esplora/ordine con la lista completa
      const moveMenu = await openRowMenu(container, "Thriller");
      clickMenuItem(moveMenu, "Sposta su");
      await flush(60);

      expect(orderCalls).toEqual([{ ids: ["yaca_r_2_movie", "yaca_r_1_movie"] }]);
      expect(
        [...container.querySelectorAll("[data-row-id]")].map((el) =>
          el.getAttribute("data-row-id"),
        ),
      ).toEqual(["r_2", "r_1"]);

      // 2) Rinomina inline dal menu ⋯ di r_1: >32 caratteri rifiutato lato client, errore server, poi successo (resetta debounce!)
      const renameMenu = await openRowMenu(container, "Sci-fi");
      clickMenuItem(renameMenu, "Rinomina");
      await flush(20);

      const nameInput = container.querySelector(
        'input[aria-label="Nuovo nome riga"]',
      ) as HTMLInputElement;
      act(() => setInputValue(nameInput, "x".repeat(33)));
      const saveBtn = findButton(container, "Salva")!;
      act(() => saveBtn.click());
      await flush(20);
      expect(container.textContent).toContain("non può superare i 32 caratteri");
      expect(curePuts).toHaveLength(0);

      serverRenameError = "Nome rifiutato dal server";
      act(() => setInputValue(nameInput, "Sci-fi notte"));
      act(() => saveBtn.click());
      await flush(60);
      expect(container.textContent).toContain("Nome rifiutato dal server");

      serverRenameError = null;
      act(() => saveBtn.click());
      await flush(60);
      expect(curePuts).toHaveLength(1);
      expect(curePuts[0]).toEqual({
        expectedVersion: 2,
        operazioni: [
          { op: "riga.aggiungi", rowId: "r_1", nome: "Sci-fi", semi: [603] },
          { op: "riga.rinomina", rowId: "r_1", nome: "Sci-fi notte" },
        ],
      });

      // Debounce: prima che scada il timer, nessuna compile è partita e il primo timer è stato annullato.
      expect(compileCount).toBe(0);
      expect(clearedCount >= 1).toBe(true);
      expect(capturedTimers.size).toBe(1);
      expect(container.textContent).toContain("compilazione automatica tra poco");

      // Scatta l'unico timer residuo → esattamente UNA compilazione
      const [onlyTimer] = [...capturedTimers.values()];
      capturedTimers.clear();
      await act(async () => {
        onlyTimer!();
        await Promise.resolve();
      });
      await flush(80);
      expect(compileCount).toBe(1);
      expect(container.textContent).toContain("Compilazione completata");

      // 3) Menu ⋯ → Disattiva spegne r_1 via /api/film/esplora/attiva (nessuno switch in Home)
      expect(container.querySelectorAll('button[role="switch"]').length).toBe(0);
      const deactivateMenu = await openRowMenu(container, "Sci-fi");
      clickMenuItem(deactivateMenu, "Disattiva");
      await flush(60);
      expect(toggleCalls).toEqual([{ id: "yaca_r_1_movie", attivo: false }]);
      expect(container.querySelector('[data-row-id="r_1"]')).toBeNull();
    } finally {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }
  });

  test("errore compile (503 motore_giu e 409 compilazione_in_corso) e conflitto_versione 409", async () => {
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    const timers: Array<() => void> = [];

    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms === COMPILE_DEBOUNCE_MS) {
        timers.push(() => fn(...args));
        return (800_000 + timers.length) as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, ms, ...args);
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      if (typeof id === "number" && id >= 800_000) return;
      realClearTimeout(id);
    }) as typeof clearTimeout;

    let compileMode: "503" | "409" = "503";
    let putMode: "ok" | "conflict" = "ok";
    let cureGetCount = 0;

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (url.startsWith("/api/film/status?")) {
          return json({
            connected: true,
            status: "ok",
            profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
            baseUrl: "https://yaca.test",
          });
        }
        if (url.startsWith("/api/film/profili?")) {
          return json({
            profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
          });
        }
        if (url.startsWith("/api/film/state?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
            semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
            righe: [],
            cura: { versione: 2, operazioni: 0, aggiornataIl: null },
            compilata: { il: "2026-12-23T15:00:00.000Z", durataMs: 900, esito: "ok" },
            segnaliDopo: 0,
          });
        }
        if (url.startsWith("/api/film/rows?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            righe: [
              {
                rowId: "r_1",
                catalog_id: "yaca_r_1_movie",
                nome: "Viva precedente",
                ordine: 1,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [],
                cardSorgente: "anteprima",
                card: [],
              },
            ],
            totaleRighe: 1,
            troncato: false,
          });
        }
        if (url.startsWith("/api/film/esplora?")) {
          return json({
            profiloId: "p1",
            tipo: "generale",
            configVersion: "v1",
            attivi: ["yaca_r_1_movie"],
            gruppi: {
              suggerimenti: [
                {
                  id: "yaca_r_1_movie",
                  nome: "Viva precedente",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "grafo",
                  attivo: true,
                  ordine: 0,
                },
              ],
            },
          });
        }
        if (url.startsWith("/api/film/cure?") && method === "GET") {
          cureGetCount++;
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profileId: "p1",
            versione: 2,
            operazioni: [],
            aggiornataIl: null,
          });
        }
        if (url.startsWith("/api/film/cure?") && method === "PUT") {
          if (putMode === "conflict") {
            return json(
              { code: "conflitto_versione", message: "Versione obsoleta" },
              409,
            );
          }
          const body = JSON.parse(String(init?.body ?? "{}")) as { operazioni: unknown[] };
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profileId: "p1",
            versione: 3,
            operazioni: body.operazioni,
            aggiornataIl: "2026-12-23T15:10:00.000Z",
          });
        }
        if (url.startsWith("/api/film/compile?") && method === "POST") {
          if (compileMode === "503") {
            return json(
              { code: "motore_giu", message: "Motore non raggiungibile." },
              503,
            );
          }
          return json(
            { code: "compilazione_in_corso", message: "Altra compilazione attiva." },
            409,
          );
        }
        if (url.startsWith("/api/film/istantanee?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            profileId: "p1",
            istantanee: [],
          });
        }
        return json({}, 404);
      }) as unknown as typeof fetch;

      const container = monta(
        <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
      );
      await flush(80);

      const triggerRenameSave = async (nextName: string) => {
        const menu = await openRowMenu(container, "Viva precedente");
        clickMenuItem(menu, "Rinomina");
        await flush(20);
        const input = container.querySelector(
          'input[aria-label="Nuovo nome riga"]',
        ) as HTMLInputElement;
        act(() => setInputValue(input, nextName));
        act(() => findButton(container, "Salva")!.click());
        await flush(60);
      };

      await triggerRenameSave("Viva uno");

      // Motore giù (503): errore visibile, viva precedente intatta
      await act(async () => {
        timers.pop()?.();
        await Promise.resolve();
      });
      await flush(80);
      expect(container.textContent).toContain("Motore non raggiungibile.");
      expect(container.textContent).toContain("home compilata precedente resta intatta");
      expect(container.textContent).toContain("Viva precedente");
      expect(
        container.querySelector('[data-row-id="r_1"]')?.getAttribute("data-row-state"),
      ).toBe("accesa");

      // 409 compilazione_in_corso: messaggio calmo senza rompere la UI
      compileMode = "409";
      await triggerRenameSave("Viva due");
      await act(async () => {
        timers.pop()?.();
        await Promise.resolve();
      });
      await flush(80);
      expect(container.textContent).toContain("Compilazione già in corso");

      // 409 conflitto_versione su PUT /cure: ricarica cura e mostra avviso
      putMode = "conflict";
      const prevCureGets = cureGetCount;
      await triggerRenameSave("Viva tre");
      await flush(80);
      expect(container.textContent).toContain("modificata altrove");
      expect(cureGetCount > prevCureGets).toBe(true);
    } finally {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }
  });

  test("cronologia istantanee non è più presente nel pannello Impostazioni", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-23T19:00:00.000Z", durataMs: 900, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "r_new",
              catalog_id: "cat_1",
              nome: "Home attuale",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [],
              cardSorgente: "anteprima",
              card: [],
            },
          ],
          totaleRighe: 1,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          attivi: ["cat_1"],
          gruppi: {
            suggerimenti: [
              {
                id: "cat_1",
                nome: "Home attuale",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 0,
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(80);

    expect(container.textContent).toContain("Home attuale");
    expect(container.querySelector('[data-testid="film-snapshots-section"]')).toBeNull();
    await openSettingsTab(container);
    expect(container.querySelector('[data-testid="film-snapshots-section"]')).toBeNull();
  });
});

describe("FilmPanelView — Esplora (ticket 09)", () => {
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

  afterEach(() => {
    globalThis.IntersectionObserver = originalIntersectionObserver;
  });

  function baseHomeFetch(
    url: string,
    opts?: {
      profileTipo?: "generale" | "anime" | "bambini";
      exploreData?: unknown;
      onToggle?: (body: { id: string; attivo: boolean }) => Response | Promise<Response>;
      onOrder?: (body: { ids: string[] }) => Response | Promise<Response>;
      onPreview?: (body: { id: string; type: string }) => Response | Promise<Response>;
      onCompile?: () => Response | Promise<Response>;
    },
    body?: unknown,
  ): Response | Promise<Response> | null {
    const tipo = opts?.profileTipo ?? "generale";
    if (url.startsWith("/api/film/status?")) {
      return json({
        connected: true,
        status: "ok",
        profiles: [{ id: "p1", name: "Profilo", tipo, attivo: true }],
        activeProfileId: "p1",
        baseUrl: "https://yaca.test",
      });
    }
    if (url.startsWith("/api/film/profili?")) {
      return json({
        profiles: [{ id: "p1", name: "Profilo", tipo, attivo: true }],
        activeProfileId: "p1",
      });
    }
    if (url.startsWith("/api/film/state?")) {
      return json({
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        profilo: { id: "p1", nome: "Profilo", tipo, attivo: true },
        semi: { totale: 4, loved: 2, liked: 2, watched: 0, libreria: 0 },
        righe: [],
        cura: { versione: 1, operazioni: 0, aggiornataIl: null },
        compilata: { il: "2026-12-23T18:00:00.000Z", durataMs: 500, esito: "ok" },
        segnaliDopo: 0,
      });
    }
    if (url.startsWith("/api/film/rows?")) {
      return json({
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        righe: [
          {
            rowId: "r_live",
            catalog_id: "yaca_r_live_movie",
            nome: "Viva intatta",
            ordine: 1,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [],
            cardSorgente: "anteprima",
            card: [],
          },
        ],
        totaleRighe: 1,
        troncato: false,
      });
    }
    if (url.startsWith("/api/film/cure?")) {
      return json({
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        profileId: "p1",
        versione: 1,
        operazioni: [],
        aggiornataIl: null,
      });
    }
    if (url.startsWith("/api/film/istantanee?")) {
      return json({
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        profileId: "p1",
        istantanee: [],
      });
    }
    if (url.startsWith("/api/film/esplora/attiva?")) {
      return opts?.onToggle
        ? opts.onToggle(body as { id: string; attivo: boolean })
        : json({}, 500);
    }
    if (url.startsWith("/api/film/esplora/ordine?")) {
      return opts?.onOrder
        ? opts.onOrder(body as { ids: string[] })
        : json({}, 500);
    }
    if (url.startsWith("/api/film/esplora?")) {
      return json(opts?.exploreData ?? { profiloId: "p1", tipo, gruppi: {}, configVersion: "v1" });
    }
    if (url.startsWith("/api/film/anteprima?")) {
      return opts?.onPreview
        ? opts.onPreview(body as { id: string; type: string })
        : json({
            id: (body as { id: string }).id,
            name: "Anteprima",
            type: (body as { type: string }).type,
            cards: [],
            diagnosi: { candidati: 0, entrati: 0, tagliati: {} },
            total: 0,
          });
    }
    if (url.startsWith("/api/film/compile?")) {
      return opts?.onCompile
        ? opts.onCompile()
        : json({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
            id: "ist_2",
            creataIl: "2026-12-23T19:00:00.000Z",
            durataMs: 900,
            righe: [],
          });
    }
    return null;
  }

  function openEsplora(container: HTMLElement) {
    const tab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => tab.click());
  }

  function findGroupTab(container: HTMLElement, label: string): HTMLButtonElement {
    const panel = container.querySelector("#film-panel-esplora") as HTMLElement;
    const tab = [...panel.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes(label),
    ) as HTMLButtonElement | undefined;
    if (!tab) throw new Error(`Tab gruppo "${label}" non trovata`);
    return tab;
  }

  test("tab per gruppo con conteggi dei soli non attivi, cambio gruppo, vuoto onesto e nessun chip Origine", async () => {
    installAutoIntersectionObserver();
    const exploreData = {
      profiloId: "p1",
      tipo: "bambini",
      configVersion: "v3",
      attivi: ["yaca_r_1_movie"],
      fissi: [
        { id: "yaca_search_standard", type: "movie", nome: "YACA: Ricerca" },
      ],
      gruppi: {
        suggerimenti: [
          {
            id: "yaca_r_1_movie",
            nome: "Avventure del sabato",
            tipo: "bambini",
            media: "movie",
            stremioType: "movie",
            fonte: "grafo",
            attivo: true,
            ordine: 0,
            nomeFonte: "co_occ",
          },
          {
            id: "yaca_r_2_movie",
            nome: "Storie della buonanotte",
            tipo: "bambini",
            media: "movie",
            stremioType: "movie",
            fonte: "grafo",
            attivo: false,
            ordine: null,
            nomeFonte: "co_occ",
          },
        ],
        watchlist: [],
        creazioni: [],
        tutti: [
          {
            id: "yaca_preset_classici",
            nome: "Classici",
            descrizione: "Film senza tempo per tutta la famiglia",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
        ],
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return baseHomeFetch(url, { profileTipo: "bambini", exploreData }, body) ?? json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    openEsplora(container);
    await flush(60);

    const panel = container.querySelector("#film-panel-esplora") as HTMLElement;
    const groupTabs = [...panel.querySelectorAll('[role="tab"]')].map((el) =>
      el.textContent?.replace(/\s+/g, " ").trim(),
    );
    // Conteggi dei SOLI non attivi (yaca_r_1_movie attivo è escluso da Esplora)
    expect(groupTabs).toEqual([
      "Suggerimenti1",
      "Watchlist0",
      "Le mie creazioni0",
      "Tutti1",
    ]);

    // Attivi esclusi, fissi esclusi, nessun chip Origine / Grafo
    expect(panel.textContent).not.toContain("Avventure del sabato");
    expect(panel.textContent).not.toContain("yaca_search_standard");
    expect(panel.textContent).toContain("Storie della buonanotte");
    expect(panel.textContent).not.toContain("Origine:");
    expect(panel.textContent).not.toContain("co_occ");
    expect(panel.textContent).not.toContain("Grafo");
    expect(panel.textContent).not.toContain("#1");

    // Passando a un gruppo vuoto mostra lo stato vuoto onesto
    act(() => findGroupTab(container, "Watchlist").click());
    await flush(40);
    expect(panel.querySelector('[data-testid="film-explore-group-empty"]')).not.toBeNull();
    expect(panel.textContent).toContain("Nessun catalogo in Watchlist");

    // Passando a Tutti mostra Classici senza descrizione/tipo/switch/menu/riordino, con "+ Attiva"
    act(() => findGroupTab(container, "Tutti").click());
    await flush(40);
    const inactiveCard = panel.querySelector('[data-explore-id="yaca_preset_classici"]')!;
    expect(inactiveCard.textContent).toContain("Classici");
    expect(inactiveCard.textContent).not.toContain("Film senza tempo per tutta la famiglia");
    expect(inactiveCard.textContent).not.toContain("film");
    expect(inactiveCard.querySelector('button[role="switch"]')).toBeNull();
    expect(inactiveCard.querySelector('button[aria-haspopup="menu"]')).toBeNull();
    expect(
      inactiveCard.querySelector('button[aria-label=\'Attiva catalogo "Classici"\']'),
    ).not.toBeNull();
    expect(inactiveCard.textContent).not.toContain("Mostra anteprima");
    expect(inactiveCard.textContent).not.toContain("Nascondi anteprima");
  });

  test("ricerca (nome, id e descrizione) e filtro tipo senza filtro «Solo attivi»", async () => {
    installAutoIntersectionObserver();
    const exploreData = {
      profiloId: "p1",
      tipo: "generale",
      configVersion: "v2",
      attivi: [],
      gruppi: {
        tutti: [
          {
            id: "yaca_preset_noir",
            nome: "Noir classici",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
          {
            id: "yaca_preset_scifi_ser",
            nome: "Viaggi spaziali",
            descrizione: "Odissee interstellari selezionate",
            tipo: "serie",
            media: "series",
            stremioType: "series",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
          {
            id: "yaca_preset_mecha",
            nome: "Mecha storici",
            tipo: "anime",
            media: "series",
            stremioType: "anime",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
        ],
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return baseHomeFetch(url, { exploreData }, body) ?? json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    openEsplora(container);
    await flush(60);

    const panel = container.querySelector("#film-panel-esplora") as HTMLElement;
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(3);

    // Ricerca per ID (case-insensitive)
    const searchInput = panel.querySelector(
      'input[aria-label="Cerca cataloghi"]',
    ) as HTMLInputElement;
    act(() => setInputValue(searchInput, "MECHA"));
    await flush(30);
    expect(
      [...panel.querySelectorAll("[data-explore-id]")].map((el) =>
        el.getAttribute("data-explore-id"),
      ),
    ).toEqual(["yaca_preset_mecha"]);

    // Pulisce ricerca
    act(() => setInputValue(searchInput, ""));
    await flush(30);
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(3);

    // Apre FilterSheet: NON deve esistere "Solo attivi"; filtra solo per tipo "anime"
    const filtersBtn = findButton(panel, "Filtri")!;
    act(() => filtersBtn.click());
    await flush(40);
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).not.toContain("Solo attivi");
    act(() => {
      findButton(dialog, "anime")!.click();
    });
    await flush(20);
    act(() => findButton(dialog, "Applica")!.click());
    await flush(40);

    // Badge conteggio filtri attivi = 1
    expect(filtersBtn.textContent).toContain("1");
    expect(
      [...panel.querySelectorAll("[data-explore-id]")].map((el) =>
        el.getAttribute("data-explore-id"),
      ),
    ).toEqual(["yaca_preset_mecha"]);

    // Ricerca senza risultati -> stato vuoto filtrato con reset
    act(() => setInputValue(searchInput, "inesistente"));
    await flush(30);
    expect(panel.querySelector('[data-testid="film-explore-filtered-empty"]')).not.toBeNull();
    act(() => findButton(panel, "Azzera filtri")!.click());
    await flush(30);
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(3);
  });

  test("attivare da Esplora sposta in coda in Home; riordino in Home invia la permutazione esatta", async () => {
    installAutoIntersectionObserver();
    let activeIds = ["wl_movie", "yaca_r_1_movie"];
    const toggleCalls: Array<{ id: string; attivo: boolean }> = [];
    const orderCalls: Array<{ ids: string[] }> = [];
    let compileCalls = 0;

    const makeExplore = () => ({
      profiloId: "p1",
      tipo: "generale",
      configVersion: "v4",
      attivi: activeIds,
      gruppi: {
        suggerimenti: [
          {
            id: "yaca_r_1_movie",
            nome: "Sci-fi della sera",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "grafo",
            attivo: activeIds.includes("yaca_r_1_movie"),
            ordine: activeIds.includes("yaca_r_1_movie")
              ? activeIds.indexOf("yaca_r_1_movie")
              : null,
          },
        ],
        watchlist: [
          {
            id: "wl_movie",
            nome: "Watchlist Film",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "watchlist",
            attivo: activeIds.includes("wl_movie"),
            ordine: activeIds.includes("wl_movie")
              ? activeIds.indexOf("wl_movie")
              : null,
          },
        ],
        tutti: [
          {
            id: "yaca_preset_noir",
            nome: "Noir",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: activeIds.includes("yaca_preset_noir"),
            ordine: activeIds.includes("yaca_preset_noir")
              ? activeIds.indexOf("yaca_preset_noir")
              : null,
          },
        ],
      },
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (url.startsWith("/api/film/esplora?")) {
        return json(makeExplore());
      }
      return (
        baseHomeFetch(
          url,
          {
            onToggle: (payload) => {
              toggleCalls.push(payload);
              activeIds = payload.attivo
                ? [...activeIds.filter((id) => id !== payload.id), payload.id]
                : activeIds.filter((id) => id !== payload.id);
              return json({
                profiloId: "p1",
                tipo: "generale",
                id: payload.id,
                attivo: payload.attivo,
                attivi: activeIds,
                configVersion: "v5",
                manifestChanged: true,
              });
            },
            onOrder: (payload) => {
              orderCalls.push(payload);
              activeIds = payload.ids;
              return json({
                profiloId: "p1",
                tipo: "generale",
                attivi: activeIds,
                configVersion: "v6",
                manifestChanged: true,
              });
            },
            onCompile: () => {
              compileCalls += 1;
              return json({
                versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
                id: "ist_2",
                creataIl: "2026-12-23T19:00:00.000Z",
                durataMs: 1200,
                righe: [],
              });
            },
          },
          body,
        ) ?? json({}, 404)
      );
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    openEsplora(container);
    await flush(60);

    // In Esplora c'è solo Noir (non attivo)
    expect(container.querySelector('[data-explore-id="yaca_preset_noir"]')).not.toBeNull();
    expect(container.querySelector('[data-explore-id="wl_movie"]')).toBeNull();

    // Attiva Noir via "+ Attiva" → sparisce da Esplora
    expect(container.querySelectorAll('button[role="switch"]').length).toBe(0);
    const noirActivate = container.querySelector(
      'button[aria-label=\'Attiva catalogo "Noir"\']',
    ) as HTMLButtonElement;
    act(() => noirActivate.click());
    await flush(60);

    expect(toggleCalls).toEqual([{ id: "yaca_preset_noir", attivo: true }]);
    expect(compileCalls).toBe(0);
    expect(container.textContent).toContain("compilazione automatica tra poco");
    expect(container.querySelector('[data-explore-id="yaca_preset_noir"]')).toBeNull();
    expect(container.querySelector('[data-testid="film-explore-empty"]')).not.toBeNull();

    // Torna in Home: Noir è in coda (#3) e può essere spostato in su
    const homeTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Home"),
    ) as HTMLButtonElement;
    act(() => homeTab.click());
    await flush(60);

    expect(
      [...container.querySelectorAll("[data-catalog-id]")].map((el) =>
        el.getAttribute("data-catalog-id"),
      ),
    ).toEqual(["wl_movie", "yaca_r_1_movie", "yaca_preset_noir"]);

    const noirMenuTrigger = container.querySelector(
      'button[aria-label=\'Azioni catalogo "Noir"\']',
    ) as HTMLButtonElement;
    act(() => {
      noirMenuTrigger.focus();
      noirMenuTrigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    await flush(40);
    const noirMenu = document.body.querySelector('[role="menu"]') as HTMLElement;
    clickMenuItem(noirMenu, "Sposta su");
    await flush(60);

    expect(orderCalls).toEqual([
      { ids: ["wl_movie", "yaca_preset_noir", "yaca_r_1_movie"] },
    ]);
    expect(
      [...container.querySelectorAll("[data-catalog-id]")].map((el) =>
        el.getAttribute("data-catalog-id"),
      ),
    ).toEqual(["wl_movie", "yaca_preset_noir", "yaca_r_1_movie"]);

    // Dopo il debounce parte una sola compilazione
    await waitFor(() => compileCalls === 1, COMPILE_DEBOUNCE_MS + 1000);
    expect(compileCalls).toBe(1);
    await flush(80);
    expect(container.textContent).toContain("Compilazione completata");
  });

  test("anteprima poster parte in automatico, limita a 12, usa cache e isola gli errori con retry", async () => {
    installAutoIntersectionObserver();
    const previewCalls: Array<{ id: string; type: string }> = [];
    let errAttempts = 0;
    const fourteenCards = Array.from({ length: 14 }, (_, idx) => ({
      id: `tmdb:movie:${idx + 1}`,
      titolo: idx === 0 ? "Akira" : `Titolo ${idx + 1}`,
      anno: "1988",
      poster: `https://yaca.test/posters/${idx + 1}.jpg`,
      type: "movie" as const,
    }));

    const exploreData = {
      profiloId: "p1",
      tipo: "anime",
      configVersion: "v3",
      attivi: [],
      gruppi: {
        watchlist: [
          {
            id: "wl_anime",
            nome: "Watchlist Anime",
            tipo: "anime",
            media: null,
            stremioType: "anime",
            fonte: "watchlist",
            attivo: false,
            ordine: null,
          },
          {
            id: "wl_series",
            nome: "Watchlist Serie",
            tipo: "serie",
            media: "series",
            stremioType: "series",
            fonte: "watchlist",
            attivo: false,
            ordine: null,
          },
          {
            id: "yaca_preset_err",
            nome: "Catalogo guasto",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
        ],
        tutti: [
          {
            id: "yaca_preset_ok",
            nome: "Altro catalogo",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
        ],
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return (
        baseHomeFetch(
          url,
          {
            profileTipo: "anime",
            exploreData,
            onPreview: (payload) => {
              previewCalls.push(payload);
              if (payload.id === "wl_anime") {
                return json({
                  id: "wl_anime",
                  name: "Watchlist Anime",
                  type: "movie",
                  cards: fourteenCards,
                  diagnosi: { candidati: 16, entrati: 14, tagliati: {} },
                  total: 14,
                });
              }
              if (payload.id === "wl_series") {
                return json({
                  id: "wl_series",
                  name: "Watchlist Serie",
                  type: "series",
                  cards: [],
                  diagnosi: {
                    candidati: 10,
                    entrati: 0,
                    tagliati: { ita: 6, gia_visto: 4 },
                  },
                  total: 0,
                });
              }
              if (payload.id === "yaca_preset_err") {
                errAttempts += 1;
                if (errAttempts === 1) {
                  return json(
                    { code: "motore_giu", message: "Motore anteprima non raggiungibile." },
                    503,
                  );
                }
                return json({
                  id: "yaca_preset_err",
                  name: "Catalogo recuperato",
                  type: "movie",
                  cards: [
                    {
                      id: "tmdb:movie:99",
                      titolo: "Recuperato",
                      anno: "2024",
                      poster: null,
                      type: "movie",
                    },
                  ],
                  diagnosi: { candidati: 1, entrati: 1, tagliati: {} },
                  total: 1,
                });
              }
              return json({
                id: payload.id,
                name: "Altro",
                type: "movie",
                cards: [],
                diagnosi: { candidati: 0, entrati: 0, tagliati: {} },
                total: 0,
              });
            },
          },
          body,
        ) ?? json({}, 404)
      );
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    openEsplora(container);
    await flush(80);

    // Le 3 voci visibili nella tab Watchlist hanno caricato in automatico (senza click)
    expect(previewCalls).toEqual([
      { id: "wl_anime", type: "movie" },
      { id: "wl_series", type: "series" },
      { id: "yaca_preset_err", type: "movie" },
    ]);

    // Watchlist anime mostra massimo 12 poster anche se il server ne restituisce 14, niente anno né toggle anteprima
    const animeCard = container.querySelector('[data-explore-id="wl_anime"]') as HTMLElement;
    const akiraBtn = animeCard.querySelector('button[data-card-id="tmdb:movie:1"]') as HTMLElement;
    expect(akiraBtn.textContent).toContain("Akira");
    expect(akiraBtn.querySelector("img")?.getAttribute("src")).toBe(
      "https://yaca.test/posters/1.jpg",
    );
    expect(animeCard.querySelectorAll("img").length).toBe(12);
    expect(animeCard.textContent).not.toContain("1988");
    expect(animeCard.textContent).not.toContain("Nascondi anteprima");
    expect(animeCard.textContent).not.toContain("Mostra anteprima");
    expect(animeCard.textContent).not.toContain("Diagnosi");

    // Vuoto senza diagnosi tecnica
    const seriesCard = container.querySelector('[data-explore-id="wl_series"]') as HTMLElement;
    expect(seriesCard.textContent).toContain("Nessun titolo trovato");
    expect(seriesCard.textContent).not.toContain("10 candidati · 0 entrati");
    expect(seriesCard.textContent).not.toContain("Solo ITA: 6");
    expect(seriesCard.textContent).not.toContain("Già visto: 4");

    // Errore in una voce non rompe le altre; Riprova ricarica solo quella voce
    const errCard = container.querySelector('[data-explore-id="yaca_preset_err"]') as HTMLElement;
    expect(errCard.textContent).toContain("Motore anteprima non raggiungibile.");
    const retryBtn = findButton(errCard, "Riprova")!;
    act(() => retryBtn.click());
    await flush(60);
    expect(errCard.textContent).toContain("Recuperato");
    expect(errCard.querySelector('[data-card-id="tmdb:movie:99"]')?.textContent).toContain("R");

    // Cache per id sopravvive al cambio tab
    const callsBeforeSwitch = previewCalls.filter((c) => c.id === "wl_anime").length;
    act(() => findGroupTab(container, "Tutti").click());
    await flush(40);
    act(() => findGroupTab(container, "Watchlist").click());
    await flush(40);
    expect(previewCalls.filter((c) => c.id === "wl_anime").length).toBe(callsBeforeSwitch);
  });

  test("errore server su attiva ripristina lo stato ottimista e non avvia la compilazione", async () => {
    installAutoIntersectionObserver();
    let compileCalls = 0;
    const exploreData = {
      profiloId: "p1",
      tipo: "generale",
      configVersion: "v1",
      gruppi: {
        tutti: [
          {
            id: "yaca_preset_noir",
            nome: "Noir",
            tipo: "film",
            media: "movie",
            stremioType: "movie",
            fonte: "preset",
            attivo: false,
            ordine: null,
          },
        ],
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      return (
        baseHomeFetch(
          url,
          {
            exploreData,
            onToggle: () =>
              json({ code: "catalogo_non_servibile", message: "Catalogo non ammesso nel profilo." }, 400),
            onCompile: () => {
              compileCalls += 1;
              return json({});
            },
          },
          body,
        ) ?? json({}, 404)
      );
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    openEsplora(container);
    await flush(60);

    const noirActivate = container.querySelector(
      'button[aria-label=\'Attiva catalogo "Noir"\']',
    ) as HTMLButtonElement;
    act(() => noirActivate.click());
    await flush(80);

    expect(container.textContent).toContain("Catalogo non ammesso nel profilo.");
    expect(
      container.querySelector('[data-explore-id="yaca_preset_noir"]')?.getAttribute("data-explore-active"),
    ).toBe("false");
    expect(compileCalls).toBe(0);
  });
});

describe("FilmPanelView — gestione profili-persona (ticket 12)", () => {
  test("crea un nuovo profilo, mostra l'avviso senza home compilata e gestisce errore nome duplicato", async () => {
    let profiles = [
      { id: "p_gen", name: "Generale", tipo: "generale" as const, attivo: true },
    ];
    const createBodies: unknown[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles,
          activeProfileId: "p_gen",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?") && method === "GET") {
        return json({ profiles, activeProfileId: "p_gen" });
      }
      if (url.startsWith("/api/film/profili?") && method === "POST") {
        createBodies.push(body);
        if (body?.nome === "Generale") {
          return json(
            { code: "nome_duplicato", message: "Esiste già un profilo con questo nome." },
            409,
          );
        }
        const created = {
          id: "p_fam",
          name: body.nome,
          ...(body.emoji ? { emoji: body.emoji } : {}),
          tipo: "generale" as const,
          attivo: false,
        };
        profiles = [...profiles, created];
        return json(
          {
            profiles,
            activeProfileId: "p_gen",
            profilo: created,
            configVersion: "v2",
            manifestChanged: true,
          },
          201,
        );
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          versione: 0,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          istantanee: [],
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    await openSettingsTab(container);

    const openBtn = findButton(container, "Nuovo profilo");
    expect(openBtn).toBeDefined();
    act(() => openBtn!.click());
    await flush(40);

    const dialog = document.body.querySelector(
      '[data-testid="film-create-profile-dialog"]',
    ) as HTMLElement;
    expect(dialog).not.toBeNull();

    const nameInput = dialog.querySelector('input[name="profileName"]') as HTMLInputElement;
    const popcornBtn = dialog.querySelector(
      '[data-icon-key="popcorn"]',
    ) as HTMLButtonElement;
    expect(popcornBtn).not.toBeNull();

    // Errore 409 nome duplicato (icona default: house)
    act(() => setInputValue(nameInput, "Generale"));
    act(() => findButton(dialog, "Crea profilo")!.click());
    await flush(60);
    expect(dialog.textContent).toContain("Esiste già un profilo con questo nome.");

    // Creazione riuscita con icona selezionata dal picker (slug)
    act(() => setInputValue(nameInput, "Famiglia"));
    act(() => popcornBtn.click());
    act(() => findButton(dialog, "Crea profilo")!.click());
    await waitFor(() => container.textContent?.includes("Famiglia") ?? false);

    expect(createBodies).toEqual([
      { nome: "Generale", emoji: "house" },
      { nome: "Famiglia", emoji: "popcorn" },
    ]);
    expect(container.textContent).toContain("senza home compilata");
  });

  test("rinomina un profilo inviando solo nome e senza cambiare tipo", async () => {
    let profiles = [
      { id: "p_gen", name: "Generale", tipo: "generale" as const, attivo: true },
      { id: "p_ani", name: "Anime", tipo: "anime" as const, attivo: false },
    ];
    const patchCalls: Array<{ url: string; body: unknown }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles,
          activeProfileId: "p_gen",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?") && method === "GET") {
        return json({ profiles, activeProfileId: "p_gen" });
      }
      if (url.startsWith("/api/film/profili/p_ani?") && method === "PATCH") {
        patchCalls.push({ url, body });
        profiles = profiles.map((p) => (p.id === "p_ani" ? { ...p, name: body.nome } : p));
        return json({
          profiles,
          activeProfileId: "p_gen",
          profilo: profiles[1],
          configVersion: "v2",
          manifestChanged: false,
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          versione: 0,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          istantanee: [],
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    await openSettingsTab(container);

    const renameBtn = container.querySelector(
      'button[aria-label=\'Rinomina profilo "Anime"\']',
    ) as HTMLButtonElement;
    expect(renameBtn).not.toBeNull();
    act(() => renameBtn.click());
    await flush(40);

    const dialog = document.body.querySelector(
      '[data-testid="film-rename-profile-dialog"]',
    ) as HTMLElement;
    expect(dialog).not.toBeNull();
    const input = dialog.querySelector('input[name="renameProfileName"]') as HTMLInputElement;
    expect(input.value).toBe("Anime");

    act(() => setInputValue(input, "Animazione"));
    act(() => findButton(dialog, "Salva nome")!.click());
    await waitFor(() => container.textContent?.includes("Animazione") ?? false);

    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0]?.body).toEqual({ nome: "Animazione" });
  });

  test("elimina profilo apre conferma seria: annulla non chiama DELETE, conferma elimina e mostra errore ultimo profilo", async () => {
    let profiles = [
      { id: "p_gen", name: "Generale", tipo: "generale" as const, attivo: true },
      { id: "p_ani", name: "Anime", tipo: "anime" as const, attivo: false },
    ];
    const deleteCalls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles,
          activeProfileId: "p_gen",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?") && method === "GET") {
        return json({ profiles, activeProfileId: "p_gen" });
      }
      if (url.startsWith("/api/film/profili/") && method === "DELETE") {
        deleteCalls.push(url);
        if (profiles.length <= 1) {
          return json(
            {
              code: "richiesta_non_valida",
              message: "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
            },
            400,
          );
        }
        profiles = profiles.filter((p) => p.id !== "p_ani");
        return json({
          profiles,
          activeProfileId: "p_gen",
          profiloEliminato: "p_ani",
          configVersion: "v3",
          manifestChanged: true,
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          versione: 0,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          istantanee: [],
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    await openSettingsTab(container);

    // Apri e annulla
    act(() =>
      (
        container.querySelector(
          'button[aria-label=\'Elimina profilo "Anime"\']',
        ) as HTMLButtonElement
      ).click(),
    );
    await flush(40);
    let dialog = document.body.querySelector(
      '[data-testid="film-delete-profile-dialog"]',
    ) as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Cronologia");
    expect(dialog.textContent).toContain("Cura");
    expect(dialog.textContent).not.toContain("Istantanee");

    act(() => findButton(dialog, "Annulla")!.click());
    await flush(40);
    expect(deleteCalls).toHaveLength(0);

    // Apri e conferma
    act(() =>
      (
        container.querySelector(
          'button[aria-label=\'Elimina profilo "Anime"\']',
        ) as HTMLButtonElement
      ).click(),
    );
    await flush(40);
    dialog = document.body.querySelector(
      '[data-testid="film-delete-profile-dialog"]',
    ) as HTMLElement;
    act(() => findButton(dialog, "Elimina profilo")!.click());
    await waitFor(() => !container.querySelector('[data-profile-id="p_ani"]'));
    expect(deleteCalls).toHaveLength(1);

    // Prova a eliminare l'ultimo profilo → mostra errore leggibile nel dialogo
    act(() =>
      (
        container.querySelector(
          'button[aria-label=\'Elimina profilo "Generale"\']',
        ) as HTMLButtonElement
      ).click(),
    );
    await flush(40);
    dialog = document.body.querySelector(
      '[data-testid="film-delete-profile-dialog"]',
    ) as HTMLElement;
    act(() => findButton(dialog, "Elimina profilo")!.click());
    await waitFor(() => dialog.textContent?.includes("ultimo profilo") ?? false);
    expect(dialog.textContent).toContain("ultimo profilo");
  });
});

describe("FilmPanelView — struttura tre tab, scroll e header unico (ticket 07)", () => {
  test("nessun header doppio YACA · Cinema, radice scorrevole e tre tab con stato persistente", async () => {
    let exploreCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: "p1", nome: "Principale", tipo: "generale", attivo: true },
          semi: { totale: 2, loved: 1, liked: 1, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-20T10:00:00Z", durataMs: 500, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          totaleRighe: 0,
          troncato: false,
          righe: [],
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: "2026-12-20T10:00:00Z",
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({ profileId: "p1", istantanee: [] });
      }
      if (url.startsWith("/api/film/install?")) {
        return json({
          ready: true,
          manifestUrl: "https://yaca.test/usr_1/v1/manifest.json",
          userId: "usr_1",
          addonUuid: "uuid_1",
          configVersion: "v1",
          activeProfileId: "p1",
          hostUrl: "https://yaca.test",
          hostUrlSource: "configured",
          missing: [],
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        exploreCalls += 1;
        return json({ profiloId: "p1", tipo: "generale", gruppi: {}, attivi: [], configVersion: "v1" });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // Header doppio rimosso: il Core PanelHeader mostra già «YACA».
    expect(container.textContent).not.toContain("YACA · Cinema");
    expect(container.textContent).not.toContain("YACA · CINEMA");

    // Radice scorrevole allineata a Libri/Viaggi.
    const scrollRoot = container.querySelector(
      '[data-testid="film-panel-scroll"]',
    ) as HTMLElement | null;
    expect(scrollRoot).not.toBeNull();
    expect(scrollRoot!.className).toContain("scroll-slim");
    expect(scrollRoot!.className).toContain("min-h-0");
    expect(scrollRoot!.className).toContain("overflow-y-auto");

    // Tre tab visibili in ordine: Home / Esplora / Impostazioni.
    const tabs = [...container.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(tabs.map((el) => el.textContent?.trim())).toEqual([
      "Home",
      "Esplora",
      "Impostazioni",
    ]);
    // In v9 anche Home legge `/api/film/esplora` per mostrare tutti i cataloghi attivi in ordine.
    expect(exploreCalls >= 1).toBe(true);

    // Cambio tab pulito verso Esplora/Impostazioni/Home.
    act(() => tabs[1]!.click());
    await flush(60);
    expect(container.querySelector("#film-panel-esplora")).not.toBeNull();

    act(() => tabs[2]!.click());
    await flush(40);
    const settingsPanel = container.querySelector("#film-panel-impostazioni");
    expect(settingsPanel).not.toBeNull();
    expect(settingsPanel!.querySelector('[data-testid="film-connection-status"]')).not.toBeNull();
    expect(settingsPanel!.querySelector('[data-testid="film-snapshots-section"]')).toBeNull();

    // Tornando a Home il selettore profili a ventaglio e il pannello Home restano visibili.
    act(() => tabs[0]!.click());
    await flush(40);
    expect(container.querySelector("#film-panel-home")).not.toBeNull();
    expect(container.querySelector('[data-testid="film-profile-fan"]')).not.toBeNull();
  });
});

describe("FilmPanelView — Home minimale (ticket 08)", () => {
  test("selettore profili a ventaglio mostra icone SVG senza emoji, cambia profilo dopo 500ms e non espone Gestisci profili", async () => {
    const switchCalls: unknown[] = [];
    let activeProfileId = "p1";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [
            { id: "p1", name: "Cinema", emoji: "🍿", tipo: "generale", attivo: activeProfileId === "p1" },
            { id: "p2", name: "Anime", tipo: "anime", attivo: activeProfileId === "p2" },
          ],
          activeProfileId,
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?") && method === "GET") {
        return json({
          profiles: [
            { id: "p1", name: "Cinema", emoji: "🍿", tipo: "generale", attivo: activeProfileId === "p1" },
            { id: "p2", name: "Anime", tipo: "anime", attivo: activeProfileId === "p2" },
          ],
          activeProfileId,
        });
      }
      if (url.startsWith("/api/film/profili/attiva?") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { profileId: string };
        switchCalls.push(body);
        activeProfileId = body.profileId;
        return json({
          profiles: [
            { id: "p1", name: "Cinema", emoji: "🍿", tipo: "generale", attivo: activeProfileId === "p1" },
            { id: "p2", name: "Anime", tipo: "anime", attivo: activeProfileId === "p2" },
          ],
          activeProfileId,
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: activeProfileId, nome: "Cinema", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-20T10:00:00Z", durataMs: 500, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          totaleRighe: 0,
          troncato: false,
          righe: [],
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({ profileId: activeProfileId, versione: 1, operazioni: [], aggiornataIl: null });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json({ profiloId: activeProfileId, tipo: "generale", gruppi: {}, attivi: [], configVersion: "v1" });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({ profileId: activeProfileId, istantanee: [] });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    const fan = container.querySelector(
      '[data-testid="film-profile-fan"]',
    ) as HTMLElement;
    expect(fan).not.toBeNull();
    expect(fan.textContent).not.toContain("🍿");
    expect(fan.textContent).toContain("Cinema");
    expect(
      fan.querySelector('[data-profile-id="p1"] [data-profile-icon="popcorn"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-testid="film-profile-selector"]')).toBeNull();
    expect(fan.textContent).not.toContain("Gestisci profili");

    // Cambio profilo tramite pallino del ventaglio con settle 500ms
    const dotP2 = fan.querySelector('[data-dot-profile-id="p2"]') as HTMLButtonElement;
    expect(dotP2).not.toBeNull();
    act(() => dotP2.click());
    await flush(100);
    expect(dotP2.getAttribute("data-pending")).toBe("true");
    expect(switchCalls).toHaveLength(0);

    await waitForFanSettle();
    await waitFor(() => switchCalls.length >= 1);
    expect(switchCalls).toEqual([{ profileId: "p2" }]);
    expect(
      fan.querySelector('[data-profile-id="p2"]')?.getAttribute("data-active"),
    ).toBe("true");
    expect(
      fan.querySelector('[data-testid="film-profile-live"]')?.textContent,
    ).toContain("Anime");
  });

  test("riga minimale: tap target ≥44px su ⋯, niente chip Accesa/Motore, poster solo titolo, avviso solo quando serve", async () => {
    let lastCompileError: { message: string } | null = null;
    let segnaliDopo = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: "p1", nome: "Principale", tipo: "generale", attivo: true },
          semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 2, operazioni: 1, aggiornataIl: null },
          compilata: lastCompileError
            ? { il: "2026-12-20T10:00:00Z", durataMs: 500, esito: "errore", errore: lastCompileError }
            : { il: "2026-12-20T10:00:00Z", durataMs: 500, esito: "ok" },
          segnaliDopo,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          totaleRighe: 1,
          troncato: false,
          righe: [
            {
              rowId: "r_on",
              catalog_id: "yaca_r_on_movie",
              nome: "Riga attiva",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [],
              cardSorgente: "anteprima",
              card: [
                {
                  id: "tmdb:movie:1",
                  titolo: "Inception",
                  anno: 2010,
                  poster: "https://yaca.test/posters/inception.jpg",
                },
              ],
            },
          ],
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          attivi: ["yaca_r_on_movie"],
          gruppi: {
            suggerimenti: [
              {
                id: "yaca_r_on_movie",
                nome: "Riga attiva",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 0,
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({ profileId: "p1", versione: 2, operazioni: [], aggiornataIl: null });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({ profileId: "p1", istantanee: [] });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // Nessun avviso quando esito ok e segnaliDopo === 0
    expect(container.querySelector('[data-testid="film-home-alerts"]')).toBeNull();
    expect(container.querySelector('[data-testid="film-state-banner"]')).toBeNull();

    // Tap target ≥44px sul trigger ⋯ e niente chip Accesa/Motore
    const menuTrigger = container.querySelector(
      'button[aria-label=\'Azioni riga "Riga attiva"\']',
    ) as HTMLButtonElement;
    expect(menuTrigger).not.toBeNull();
    expect(menuTrigger.className).toContain("min-h-[44px]");
    expect(menuTrigger.className).toContain("min-w-[44px]");
    expect(container.textContent).not.toContain("Motore");
    expect(container.textContent).not.toContain("Accesa");

    // Poster: solo titolo, niente anno
    expect(container.textContent).toContain("Inception");
    expect(container.textContent).not.toContain("2010");

    // Smonta e rimonta con errore compilazione e segnali nuovi → avvisi eccezionali visibili
    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";
    lastCompileError = { message: "Motore non raggiungibile" };
    segnaliDopo = 1;

    const containerWithAlert = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await waitFor(
      () => containerWithAlert.querySelector('[data-testid="film-home-alerts"]') !== null,
    );
    const alerts = containerWithAlert.querySelector('[data-testid="film-home-alerts"]');
    expect(alerts).not.toBeNull();
    expect(alerts!.textContent).toContain("Motore non raggiungibile");
    expect(alerts!.textContent).toContain("1 nuovo segnale");
  });
});

describe("FilmPanelView — tab Impostazioni (ticket 10)", () => {
  test("mostra profili, collegamento con Aggiorna, compilazione/cura, Installa in Stremio (lazy) e Disconnetti", async () => {
    let statusCalls = 0;
    let statusFailNext = false;
    let installCalls = 0;
    let disconnectCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/film/status?")) {
        statusCalls += 1;
        if (statusFailNext) {
          return json({ message: "Timeout verifica stato YACA." }, 503);
        }
        return json({
          connected: true,
          status: "ok",
          profiles: [
            { id: "p_gen", name: "Principale", tipo: "generale", emoji: "🎬", attivo: true },
            { id: "p_ani", name: "Anime", tipo: "anime", attivo: false },
          ],
          activeProfileId: "p_gen",
          baseUrl: "https://yaca.example.test",
        });
      }
      if (url.startsWith("/api/film/profili?") && method === "GET") {
        return json({
          profiles: [
            { id: "p_gen", name: "Principale", tipo: "generale", emoji: "🎬", attivo: true },
            { id: "p_ani", name: "Anime", tipo: "anime", attivo: false },
          ],
          activeProfileId: "p_gen",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: "p_gen", nome: "Principale", tipo: "generale", attivo: true },
          semi: { totale: 4, loved: 2, liked: 2, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 3, operazioni: 2, aggiornataIl: "2026-12-20T10:00:00Z" },
          compilata: { il: "2026-12-20T10:05:00Z", durataMs: 1200, esito: "ok" },
          segnaliDopo: 2,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p_gen",
          versione: 3,
          operazioni: [],
          aggiornataIl: "2026-12-20T10:00:00Z",
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profileId: "p_gen",
          istantanee: [
            {
              id: "ist_1",
              creataIl: "2026-12-20T10:05:00Z",
              durataMs: 1200,
              esito: "ok",
              viva: true,
              righe: [],
            },
          ],
        });
      }
      if (url.startsWith("/api/film/install?")) {
        installCalls += 1;
        return json({
          ready: true,
          manifestUrl: "https://yaca.example.test/stremio/u1/manifest.json",
          userId: "u1",
          addonUuid: "uuid-1",
          configVersion: "v3",
          activeProfileId: "p_gen",
          hostUrl: "https://yaca.example.test",
          hostUrlSource: "yaca",
          missing: [],
        });
      }
      if (url.startsWith("/api/film/disconnect?") && method === "POST") {
        disconnectCalls += 1;
        return json({ revoked: true });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // In Home non devono apparire sezioni di Impostazioni né partire /install.
    expect(container.querySelector('[data-testid="film-connection-status"]')).toBeNull();
    expect(container.querySelector('[data-testid="film-state-banner"]')).toBeNull();
    expect(container.querySelector('[data-testid="film-snapshots-section"]')).toBeNull();
    expect(findButton(container, "Disconnetti")).not.toBeDefined();
    expect(installCalls).toBe(0);

    await openSettingsTab(container);
    const settings = container.querySelector("#film-panel-impostazioni") as HTMLElement;
    expect(settings).not.toBeNull();

    // Profili con icona SVG in scala di grigi (niente emoji), tipo sobrio e «Attivo».
    expect(settings.textContent).not.toContain("🎬");
    expect(
      settings.querySelector('[data-profile-id="p_gen"] [data-profile-icon="film"]'),
    ).not.toBeNull();
    expect(settings.textContent).toContain("Principale");
    expect(settings.textContent).toContain("generale");
    expect(settings.textContent).toContain("Attivo");
    expect(settings.textContent).toContain("Anime");
    expect(settings.textContent).toContain("anime");

    // Collegamento: stato, server e Aggiorna.
    const conn = settings.querySelector('[data-testid="film-connection-status"]') as HTMLElement;
    expect(conn.textContent).toContain("Collegato");
    expect(conn.textContent).toContain("https://yaca.example.test");
    const statusCallsBefore = statusCalls;
    statusFailNext = true;
    act(() => findButton(conn, "Aggiorna")!.click());
    await waitFor(() => conn.textContent?.includes("Timeout verifica stato YACA.") ?? false);
    expect(statusCalls > statusCallsBefore).toBe(true);
    expect(conn.textContent).toContain("Timeout verifica stato YACA.");

    // Stato home/compilazione (niente sezione istantanee profilo).
    const stateBanner = settings.querySelector('[data-testid="film-state-banner"]') as HTMLElement;
    expect(stateBanner.textContent).toContain("v3");
    expect(stateBanner.textContent).toContain("2 operazioni");
    expect(stateBanner.textContent).toContain("Segnali dopo: 2");
    expect(settings.querySelector('[data-testid="film-snapshots-section"]')).toBeNull();

    // Installa in Stremio: carica URL solo all'apertura.
    expect(installCalls).toBe(0);
    act(() => findButton(settings, "Installa in Stremio")!.click());
    await waitFor(
      () =>
        settings.textContent?.includes(
          "https://yaca.example.test/stremio/u1/manifest.json",
        ) ?? false,
    );
    expect(installCalls).toBe(1);
    expect(
      settings.querySelector('button[aria-label="Copia URL manifest Stremio"]'),
    ).not.toBeNull();

    // Disconnetti chiama POST /api/film/disconnect.
    act(() => findButton(settings, "Disconnetti")!.click());
    await flush(60);
    expect(disconnectCalls).toBe(1);
  });

  test("membro non titolare non vede Disconnetti in Impostazioni", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Famiglia", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.example.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Famiglia", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Famiglia", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 0,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({ profileId: "p1", istantanee: [] });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="member" />,
    );
    await flush(60);
    await openSettingsTab(container);

    expect(container.querySelector('[data-testid="film-connection-status"]')).not.toBeNull();
    expect(findButton(container, "Disconnetti")).not.toBeDefined();
  });

  test("riga spenta mostra nota pulita senza banner d'errore tecnico Catalogo sconosciuto", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 1, aggiornataIl: null },
          compilata: { il: "2026-12-25T10:00:00.000Z", durataMs: 500, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          totaleRighe: 3,
          troncato: false,
          righe: [
            {
              rowId: "r_accesa",
              catalog_id: "yaca_accesa",
              nome: "Sci-fi",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [603],
              cardSorgente: "anteprima",
              card: [
                {
                  id: "tt0133093",
                  titolo: "Matrix",
                  anno: "1999",
                  poster: "https://yaca.test/posters/matrix.jpg",
                  type: "movie",
                },
              ],
            },
            {
              rowId: "r_spenta_titoli",
              catalog_id: "yaca_spenta_1",
              nome: "Noir spenta",
              ordine: 2,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [27205],
              cardSorgente: "titoli",
              cardNota: "Riga spenta: titoli senza poster",
              card: [
                {
                  id: "movie:27205",
                  titolo: "Inception",
                  anno: "",
                  poster: null,
                  type: "movie",
                  tmdbId: 27205,
                },
              ],
            },
            {
              rowId: "r_spenta_vuota",
              catalog_id: "yaca_spenta_2",
              nome: "Western spenta",
              ordine: 3,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [],
              cardSorgente: "vuota",
              cardErrore: "Catalogo sconosciuto: yaca_spenta_2",
              card: [],
            },
          ],
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          attivi: ["yaca_accesa"],
          gruppi: {
            suggerimenti: [
              {
                id: "yaca_accesa",
                nome: "Sci-fi",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 0,
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // Home v12 mostra solo i cataloghi attivi: le righe spente restano fuori dalla Home.
    expect(container.querySelector('button[data-card-id="tt0133093"] img')).not.toBeNull();
    expect(container.textContent).not.toContain("Noir spenta");
    expect(container.textContent).not.toContain("Western spenta");
    expect(container.textContent).not.toContain("Catalogo sconosciuto");
  });
});

describe("FilmPanelView — Home attivi & Esplora non attivi (v9)", () => {
  test("Home mostra watchlist, preset (A24), righe e creazioni attive in ordine manifest; esclude fissi e nascoste", async () => {
    const prevIO = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.cb(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;

    const previewCalls: Array<{ id: string; type: string }> = [];
    const orderCalls: Array<{ ids: string[] }> = [];
    let activeIds = [
      "yaca_watchlist_movies",
      "yaca_preset_a24",
      "yaca_r_1_movie",
      "creazione_weekend",
    ];

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

        if (url.startsWith("/api/film/status?")) {
          return json({
            connected: true,
            status: "ok",
            profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
            baseUrl: "https://yaca.test",
          });
        }
        if (url.startsWith("/api/film/profili?")) {
          return json({
            profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
          });
        }
        if (url.startsWith("/api/film/state?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1" },
            profilo: { id: "p1", nome: "Principale", tipo: "generale", attivo: true },
            semi: { totale: 5, loved: 3, liked: 2, watched: 0, libreria: 0 },
            righe: [],
            cura: { versione: 1, operazioni: 0, aggiornataIl: null },
            compilata: { il: "2026-12-26T08:00:00.000Z", durataMs: 400, esito: "ok" },
            segnaliDopo: 0,
          });
        }
        if (url.startsWith("/api/film/rows?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1" },
            totaleRighe: 2,
            troncato: false,
            righe: [
              {
                rowId: "r_1",
                catalog_id: "yaca_r_1_movie",
                nome: "Sci-fi d'autore",
                ordine: 1,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [603],
                cardSorgente: "anteprima",
                card: [
                  {
                    id: "tt0133093",
                    titolo: "Matrix",
                    anno: "1999",
                    poster: "https://yaca.test/posters/matrix.jpg",
                    type: "movie",
                  },
                ],
              },
              {
                rowId: "r_hidden",
                catalog_id: "yaca_r_hidden_movie",
                nome: "Riga nascosta segreta",
                ordine: 2,
                origine: "motore",
                stato: "spenta",
                nascosta: true,
                medium: "movie",
                semi: [],
                cardSorgente: "vuota",
                card: [],
              },
            ],
          });
        }
        if (url.startsWith("/api/film/cure?")) {
          return json({
            versioni: { artefatto: "a1", ricetta: "r1" },
            profileId: "p1",
            versione: 1,
            operazioni: [],
            aggiornataIl: null,
          });
        }
        if (url.startsWith("/api/film/esplora/ordine?") && method === "POST") {
          orderCalls.push(body as { ids: string[] });
          activeIds = (body as { ids: string[] }).ids;
          return json({
            profiloId: "p1",
            tipo: "generale",
            attivi: activeIds,
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (url.startsWith("/api/film/esplora?")) {
          return json({
            profiloId: "p1",
            tipo: "generale",
            configVersion: "v1",
            // Include anche un fisso e una nascosta per verificare che vengano esclusi difensivamente.
            attivi: [
              "yaca_search_standard",
              ...activeIds,
              "yaca_r_hidden_movie",
            ],
            fissi: [
              { id: "yaca_search_standard", type: "movie", nome: "YACA: Ricerca" },
              { id: "yaca_search_standard", type: "series", nome: "YACA: Ricerca" },
            ],
            gruppi: {
              suggerimenti: [
                {
                  id: "yaca_r_1_movie",
                  nome: "Sci-fi d'autore",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "grafo",
                  attivo: activeIds.includes("yaca_r_1_movie"),
                  ordine: activeIds.indexOf("yaca_r_1_movie"),
                },
                {
                  id: "yaca_r_hidden_movie",
                  nome: "Riga nascosta segreta",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "grafo",
                  attivo: false,
                  ordine: null,
                },
                {
                  id: "yaca_r_off_movie",
                  nome: "Thriller notturno",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "grafo",
                  attivo: false,
                  ordine: null,
                },
              ],
              watchlist: [
                {
                  id: "yaca_watchlist_movies",
                  nome: "Watchlist Film",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "watchlist",
                  attivo: activeIds.includes("yaca_watchlist_movies"),
                  ordine: activeIds.indexOf("yaca_watchlist_movies"),
                },
              ],
              creazioni: [
                {
                  id: "creazione_weekend",
                  nome: "Weekend di pioggia",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "creazione",
                  attivo: activeIds.includes("creazione_weekend"),
                  ordine: activeIds.indexOf("creazione_weekend"),
                },
              ],
              tutti: [
                {
                  id: "yaca_preset_a24",
                  nome: "A24",
                  descrizione: "Cinema indipendente A24",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "preset",
                  attivo: activeIds.includes("yaca_preset_a24"),
                  ordine: activeIds.indexOf("yaca_preset_a24"),
                },
                {
                  id: "yaca_preset_horror",
                  nome: "Horror d'autore",
                  tipo: "film",
                  media: "movie",
                  stremioType: "movie",
                  fonte: "preset",
                  attivo: false,
                  ordine: null,
                },
              ],
            },
          });
        }
        if (url.startsWith("/api/film/anteprima?") && method === "POST") {
          const payload = body as { id: string; type: string };
          previewCalls.push(payload);
          return json({
            id: payload.id,
            name: payload.id,
            type: payload.type,
            cards: [
              {
                id: `${payload.id}_1`,
                titolo: payload.id === "yaca_preset_a24" ? "Past Lives" : "Titolo",
                anno: "2023",
                poster: "https://yaca.test/posters/past-lives.jpg",
                type: "movie",
              },
            ],
            diagnosi: { candidati: 1, entrati: 1, tagliati: {} },
            total: 1,
          });
        }
        return json({}, 404);
      }) as unknown as typeof fetch;

      const container = monta(
        <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
      );
      await flush(80);

      // Home contiene watchlist, A24, riga motore e creazione nell'ordine esatto del manifest.
      const homeIds = [...container.querySelectorAll("[data-catalog-id]")].map((el) =>
        el.getAttribute("data-catalog-id"),
      );
      expect(homeIds).toEqual([
        "yaca_watchlist_movies",
        "yaca_preset_a24",
        "yaca_r_1_movie",
        "creazione_weekend",
      ]);

      // Fissi e righe nascoste esclusi da Home
      expect(container.textContent).not.toContain("YACA: Ricerca");
      expect(container.textContent).not.toContain("Riga nascosta segreta");

      // Anteprima poster lazy caricata per i cataloghi non-riga (incluso A24), non per la riga idratata
      expect(container.textContent).toContain("Past Lives");
      expect(container.textContent).not.toContain("Cinema indipendente A24");
      expect(container.textContent).not.toContain("Preset");
      expect(container.textContent).not.toContain("Grafo");
      expect(container.textContent).toContain("Matrix");
      expect(previewCalls.map((c) => c.id).sort()).toEqual([
        "creazione_weekend",
        "yaca_preset_a24",
        "yaca_watchlist_movies",
      ]);

      // Sposta A24 in su (sopra watchlist) → invia permutazione completa (senza fissi né nascoste)
      const a24MenuBtn = container.querySelector(
        'button[aria-label=\'Azioni catalogo "A24"\']',
      ) as HTMLButtonElement;
      act(() => {
        a24MenuBtn.focus();
        a24MenuBtn.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      });
      await flush(40);
      const a24Menu = document.body.querySelector('[role="menu"]') as HTMLElement;
      clickMenuItem(a24Menu, "Sposta su");
      await flush(60);

      // Sposta A24 in su (sopra watchlist): permuta i due elementi e preserva eventuali id
      // non renderizzati ancora presenti in `attivi` per evitare `400 ordine_incompleto` su YACA.
      expect(orderCalls).toEqual([
        {
          ids: [
            "yaca_preset_a24",
            "yaca_watchlist_movies",
            "yaca_r_1_movie",
            "creazione_weekend",
            "yaca_r_hidden_movie",
          ],
        },
      ]);

      // Esplora mostra SOLO i non attivi, esclusi fissi e nascoste
      const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
        el.textContent?.includes("Esplora"),
      ) as HTMLButtonElement;
      act(() => esploraTab.click());
      await flush(60);

      const panel = container.querySelector("#film-panel-esplora") as HTMLElement;
      const groupTabs = [...panel.querySelectorAll('[role="tab"]')].map((el) =>
        el.textContent?.replace(/\s+/g, " ").trim(),
      );
      expect(groupTabs).toEqual([
        "Suggerimenti1",
        "Watchlist0",
        "Le mie creazioni0",
        "Tutti1",
      ]);
      expect(panel.textContent).toContain("Thriller notturno");
      expect(panel.textContent).not.toContain("Riga nascosta segreta");
      expect(panel.textContent).not.toContain("A24");
      expect(panel.textContent).not.toContain("Watchlist Film");
      expect(panel.textContent).not.toContain("YACA: Ricerca");
    } finally {
      globalThis.IntersectionObserver = prevIO;
    }
  });

  test("toggle Home↔Esplora coerente per riga e non-riga + Nascondi riga motore + empty state Home", async () => {
    const toggleCalls: Array<{ id: string; attivo: boolean }> = [];
    const curePuts: Array<{ operazioni: unknown[] }> = [];
    let activeIds = ["yaca_r_1_movie", "yaca_preset_a24"];
    let rowHidden = false;
    let exploreGetCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Principale", tipo: "generale", attivo: true },
          semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-26T08:00:00.000Z", durataMs: 400, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          totaleRighe: rowHidden ? 0 : 1,
          troncato: false,
          righe: rowHidden
            ? []
            : [
                {
                  rowId: "r_1",
                  catalog_id: "yaca_r_1_movie",
                  nome: "Sci-fi",
                  ordine: 1,
                  origine: "motore",
                  stato: "accesa",
                  medium: "movie",
                  semi: [603],
                  cardSorgente: "anteprima",
                  card: [],
                },
              ],
        });
      }
      if (url.startsWith("/api/film/cure?") && method === "GET") {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/cure?") && method === "PUT") {
        curePuts.push(body as { operazioni: unknown[] });
        rowHidden = true;
        activeIds = activeIds.filter((id) => id !== "yaca_r_1_movie");
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 2,
          operazioni: (body as { operazioni: unknown[] }).operazioni,
          aggiornataIl: "2026-12-26T08:05:00.000Z",
        });
      }
      if (url.startsWith("/api/film/esplora/attiva?") && method === "POST") {
        const payload = body as { id: string; attivo: boolean };
        toggleCalls.push(payload);
        activeIds = payload.attivo
          ? [...activeIds.filter((id) => id !== payload.id), payload.id]
          : activeIds.filter((id) => id !== payload.id);
        return json({
          profiloId: "p1",
          tipo: "generale",
          id: payload.id,
          attivo: payload.attivo,
          attivi: activeIds,
          configVersion: "v2",
          manifestChanged: true,
        });
      }
      if (url.startsWith("/api/film/esplora?")) {
        exploreGetCount += 1;
        return json({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          attivi: activeIds,
          gruppi: {
            suggerimenti: rowHidden
              ? []
              : [
                  {
                    id: "yaca_r_1_movie",
                    nome: "Sci-fi",
                    tipo: "film",
                    media: "movie",
                    stremioType: "movie",
                    fonte: "grafo",
                    attivo: activeIds.includes("yaca_r_1_movie"),
                    ordine: activeIds.includes("yaca_r_1_movie")
                      ? activeIds.indexOf("yaca_r_1_movie")
                      : null,
                  },
                ],
            tutti: [
              {
                id: "yaca_preset_a24",
                nome: "A24",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: activeIds.includes("yaca_preset_a24"),
                ordine: activeIds.includes("yaca_preset_a24")
                  ? activeIds.indexOf("yaca_preset_a24")
                  : null,
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/film/anteprima?")) {
        return json({
          id: (body as { id: string }).id,
          name: "Preview",
          type: "movie",
          cards: [],
          diagnosi: { candidati: 0, entrati: 0, tagliati: {} },
          total: 0,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(80);

    // 1) Disattiva la riga motore da Home via menu ⋯ → «Disattiva» (/api/film/esplora/attiva, NON riga.stato)
    const beforeExplore = exploreGetCount;
    const rowDeactivateMenu = await openRowMenu(container, "Sci-fi");
    clickMenuItem(rowDeactivateMenu, "Disattiva");
    await flush(60);

    expect(toggleCalls).toEqual([{ id: "yaca_r_1_movie", attivo: false }]);
    expect(curePuts).toHaveLength(0);
    expect(container.querySelector('[data-catalog-id="yaca_r_1_movie"]')).toBeNull();
    expect(exploreGetCount > beforeExplore).toBe(true);

    // 2) Disattiva il preset A24 da Home -> Home mostra empty state con CTA «Vai a Esplora»
    const a24Menu = await openCatalogMenu(container, "A24", "catalog");
    expect(a24Menu.textContent).not.toContain("Rinomina");
    expect(a24Menu.textContent).not.toContain("Nascondi");
    clickMenuItem(a24Menu, "Disattiva");
    await flush(60);

    expect(toggleCalls).toEqual([
      { id: "yaca_r_1_movie", attivo: false },
      { id: "yaca_preset_a24", attivo: false },
    ]);
    expect(container.querySelector('[data-testid="film-empty-snapshot"]')).not.toBeNull();
    expect(container.textContent).toContain("Nessun catalogo attivo");

    // 3) Click su «Vai a Esplora» -> vede sia la riga che A24 tra i non attivi
    act(() => findButton(container, "Vai a Esplora")!.click());
    await flush(60);
    expect(container.querySelector('[data-explore-id="yaca_r_1_movie"]')).not.toBeNull();

    // Riattiva la riga da Esplora via "+ Attiva" -> torna in Home
    const reactivateRow = container.querySelector(
      '[data-explore-id="yaca_r_1_movie"] button[aria-label=\'Attiva catalogo "Sci-fi"\']',
    ) as HTMLButtonElement;
    act(() => reactivateRow.click());
    await flush(60);
    expect(container.querySelector('[data-explore-id="yaca_r_1_movie"]')).toBeNull();

    const homeTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Home"),
    ) as HTMLButtonElement;
    act(() => homeTab.click());
    await flush(60);
    expect(container.querySelector('[data-catalog-id="yaca_r_1_movie"]')).not.toBeNull();

    // 4) Menu ⋯ → «Nascondi» su riga motore invia riga.stato(false) + riga.nascondi(true)
    const menu = await openRowMenu(container, "Sci-fi");
    clickMenuItem(menu, "Nascondi");
    await flush(60);

    expect(curePuts).toHaveLength(1);
    expect(curePuts[0]?.operazioni).toEqual([
      { op: "riga.stato", rowId: "r_1", acceso: false },
      { op: "riga.nascondi", rowId: "r_1", nascosto: true },
    ]);
    expect(container.querySelector('[data-catalog-id="yaca_r_1_movie"]')).toBeNull();
  });
});

describe("FilmPanelView — InstallCard stato YACA v6", () => {
  test("mostra aggiornamento disponibile e aggiorna YACA con esito in Impostazioni", async () => {
    let aggiornabile = true;
    let versioneInstallata = "1.4.0";
    let updateCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          baseUrl: "https://yaca.test",
          activeProfileId: "p1",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          activeProfileId: "p1",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 0,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/istantanee?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          istantanee: [],
        });
      }
      if (url.startsWith("/api/film/stremio/addon?")) {
        return json({
          addon: [
            {
              id: "org.yaca.addon",
              nome: "YACA",
              versione: versioneInstallata,
              host: "mate.hyena-alphard.ts.net",
              haConfig: true,
              abilitato: true,
              ordine: 0,
              flags: {},
            },
          ],
          yaca: {
            installato: true,
            versioneInstallata,
            versioneUltima: "1.5.0",
            aggiornabile,
          },
        });
      }
      if (
        url.startsWith("/api/film/stremio/yaca/aggiorna?") &&
        (init?.method ?? "GET") === "POST"
      ) {
        updateCalls += 1;
        aggiornabile = false;
        versioneInstallata = "1.5.0";
        return json({
          success: true,
          azione: "aggiornato",
          id: "org.yaca.addon",
          nome: "YACA",
          versionePrecedente: "1.4.0",
          versione: "1.5.0",
          snapshot: { id: "snap_1" },
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);
    await openSettingsTab(container);

    const card = container.querySelector('[data-testid="film-install-card"]') as HTMLElement;
    expect(card).not.toBeNull();
    await waitFor(
      () => card.textContent?.includes("Aggiornamento disponibile") ?? false,
    );
    expect(card.textContent).toContain("1.4.0");
    expect(card.textContent).toContain("1.5.0");

    const updateBtn = findButton(card, "Aggiorna");
    expect(updateBtn).toBeDefined();
    act(() => updateBtn!.click());

    await waitFor(
      () => card.textContent?.includes("Addon YACA aggiornato (1.4.0 → 1.5.0).") ?? false,
    );
    expect(updateCalls).toBe(1);
    await waitFor(() => card.textContent?.includes("Aggiornato") ?? false);
  });
});

describe("FilmPanelView — Esplora pillole categorie (ticket 04)", () => {
  const originalIntersectionObserver = globalThis.IntersectionObserver;

  function installAutoIntersectionObserver() {
    globalThis.IntersectionObserver = class AutoIO {
      constructor(private cb: IntersectionObserverCallback) {}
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

  afterEach(() => {
    globalThis.IntersectionObserver = originalIntersectionObserver;
  });

  function mockBaseFetch(opts: {
    getExplore: () => unknown;
    onToggle?: (body: { id: string; attivo: boolean }) => Response;
  }) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (url.startsWith("/api/film/status?")) {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
        });
      }
      if (url.startsWith("/api/film/profili?")) {
        return json({
          profiles: [{ id: "p1", name: "Principale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
        });
      }
      if (url.startsWith("/api/film/state?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Principale", tipo: "generale", attivo: true },
          semi: { totale: 2, loved: 1, liked: 1, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-26T08:00:00.000Z", durataMs: 400, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (url.startsWith("/api/film/rows?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        });
      }
      if (url.startsWith("/api/film/cure?")) {
        return json({
          versioni: { artefatto: "a1", ricetta: "r1" },
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (url.startsWith("/api/film/esplora/attiva?")) {
        return opts.onToggle
          ? opts.onToggle(body as { id: string; attivo: boolean })
          : json({}, 500);
      }
      if (url.startsWith("/api/film/esplora?")) {
        return json(opts.getExplore());
      }
      if (url.startsWith("/api/film/anteprima?")) {
        return json({
          id: (body as { id: string }).id,
          name: "Anteprima",
          type: (body as { type: string }).type,
          cards: [],
          diagnosi: { candidati: 0, entrati: 0, tagliati: {} },
          total: 0,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
  }

  test("ordine pillole YACA, split Film/Serie anime, conteggi, filtro, reset e fallback a Tutti", async () => {
    installAutoIntersectionObserver();
    let activeIds: string[] = [];

    const allTuttiEntries = [
      {
        id: "cat_libri",
        nome: "Dal romanzo allo schermo",
        tipo: "film" as const,
        media: "movie" as const,
        stremioType: "movie" as const,
        fonte: "preset" as const,
        categoria: "📚 Tratti da Libri",
      },
      {
        id: "cat_classici",
        nome: "Classici senza tempo",
        tipo: "film" as const,
        media: "movie" as const,
        stremioType: "movie" as const,
        fonte: "preset" as const,
        categoria: "🕰️ Classici Eterni",
      },
      {
        id: "cat_top",
        nome: "Top della settimana",
        tipo: "film" as const,
        media: "movie" as const,
        stremioType: "movie" as const,
        fonte: "preset" as const,
        categoria: "🔥 Top & Trend",
      },
      {
        id: "cat_anime_movie",
        nome: "Capolavori anime",
        tipo: "anime" as const,
        media: null,
        stremioType: "anime" as const,
        fonte: "preset" as const,
        categoria: "🏮 Solo Anime",
      },
      {
        id: "cat_anime_series",
        nome: "Shonen cult",
        tipo: "anime" as const,
        media: "series" as const,
        stremioType: "anime" as const,
        fonte: "preset" as const,
        categoria: "🏮 Solo Anime",
      },
      {
        id: "cat_unknown",
        nome: "Extra ignoto",
        tipo: "film" as const,
        media: "movie" as const,
        stremioType: "movie" as const,
        fonte: "preset" as const,
        categoria: "✨ Categoria Sconosciuta",
      },
    ];

    mockBaseFetch({
      getExplore: () => ({
        profiloId: "p1",
        tipo: "generale",
        configVersion: "v1",
        attivi: activeIds,
        gruppi: {
          suggerimenti: [
            {
              id: "sug_1",
              nome: "Suggerimento 1",
              tipo: "film",
              media: "movie",
              stremioType: "movie",
              fonte: "grafo",
              attivo: false,
              ordine: null,
            },
          ],
          watchlist: [],
          creazioni: [],
          tutti: allTuttiEntries.map((entry) => ({
            ...entry,
            attivo: activeIds.includes(entry.id),
            ordine: activeIds.includes(entry.id) ? activeIds.indexOf(entry.id) : null,
          })),
        },
      }),
      onToggle: (payload) => {
        activeIds = payload.attivo
          ? [...activeIds, payload.id]
          : activeIds.filter((id) => id !== payload.id);
        return json({
          profiloId: "p1",
          tipo: "generale",
          id: payload.id,
          attivo: payload.attivo,
          attivi: activeIds,
          configVersion: "v2",
          manifestChanged: true,
        });
      },
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => esploraTab.click());
    await flush(60);

    const panel = container.querySelector("#film-panel-esplora") as HTMLElement;

    // Su Suggerimenti NON ci sono pillole categorie
    expect(panel.querySelector('[data-testid="film-explore-category-pills"]')).toBeNull();

    // Passa a Tutti
    const tuttiTab = [...panel.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Tutti"),
    ) as HTMLButtonElement;
    act(() => tuttiTab.click());
    await flush(40);

    const pillRow = panel.querySelector('[data-testid="film-explore-category-pills"]') as HTMLElement;
    expect(pillRow).not.toBeNull();
    expect(pillRow.getAttribute("role")).toBe("group");
    expect(pillRow.getAttribute("aria-label")).toBe("Categorie cataloghi");

    const pills = [...pillRow.querySelectorAll("button[data-pill]")];
    expect(pills.map((p) => p.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Tutti6",
      "🔥 Top & Trend1",
      "Film anime1",
      "Serie anime1",
      "🕰️ Classici Eterni1",
      "📚 Tratti da Libri1",
    ]);
    expect(pillRow.textContent).not.toContain("Suggerimenti");
    expect(pillRow.textContent).not.toContain("Watchlist");
    expect(pillRow.textContent).not.toContain("Creazioni");
    expect(pillRow.textContent).not.toContain("Categoria Sconosciuta");

    // "Tutti" è attiva di default
    expect(pillRow.querySelector('[data-pill="all"]')?.getAttribute("aria-pressed")).toBe("true");

    // Click su "Film anime" filtra la lista
    act(() => (pillRow.querySelector('[data-pill="film_anime"]') as HTMLButtonElement).click());
    await flush(30);
    expect(pillRow.querySelector('[data-pill="film_anime"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(pillRow.querySelector('[data-pill="all"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(
      [...panel.querySelectorAll("[data-explore-id]")].map((el) =>
        el.getAttribute("data-explore-id"),
      ),
    ).toEqual(["cat_anime_movie"]);

    // Ricerca che svuota il filtro -> pillole restano visibili, "Azzera filtri" resetta anche la pillola
    const searchInput = panel.querySelector('input[aria-label="Cerca cataloghi"]') as HTMLInputElement;
    act(() => setInputValue(searchInput, "nessun-match"));
    await flush(30);
    expect(panel.querySelector('[data-testid="film-explore-category-pills"]')).not.toBeNull();
    expect(panel.querySelector('[data-testid="film-explore-filtered-empty"]')).not.toBeNull();
    act(() => findButton(panel, "Azzera filtri")!.click());
    await flush(30);
    expect(pillRow.querySelector('[data-pill="all"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(6);

    // Se la pillola attiva resta vuota dopo attivazione → fallback automatico a "Tutti"
    const updatedPillRow = () =>
      panel.querySelector('[data-testid="film-explore-category-pills"]') as HTMLElement;
    act(() =>
      (updatedPillRow().querySelector('[data-pill="serie_anime"]') as HTMLButtonElement).click(),
    );
    await flush(30);
    expect(
      [...panel.querySelectorAll("[data-explore-id]")].map((el) =>
        el.getAttribute("data-explore-id"),
      ),
    ).toEqual(["cat_anime_series"]);

    const activateSerie = panel.querySelector(
      'button[aria-label=\'Attiva catalogo "Shonen cult"\']',
    ) as HTMLButtonElement;
    act(() => activateSerie.click());
    await flush(60);

    expect(updatedPillRow().querySelector('[data-pill="serie_anime"]')).toBeNull();
    expect(updatedPillRow().querySelector('[data-pill="all"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(5);
  });

  test("nasconde la riga pillole quando nessuna entry in Tutti ha categoria", async () => {
    installAutoIntersectionObserver();
    mockBaseFetch({
      getExplore: () => ({
        profiloId: "p1",
        tipo: "generale",
        configVersion: "v1",
        attivi: [],
        gruppi: {
          tutti: [
            {
              id: "cat_1",
              nome: "Catalogo senza categoria",
              tipo: "film",
              media: "movie",
              stremioType: "movie",
              fonte: "preset",
              attivo: false,
              ordine: null,
            },
          ],
        },
      }),
    });

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => esploraTab.click());
    await flush(60);

    const panel = container.querySelector("#film-panel-esplora") as HTMLElement;
    expect(panel.querySelector('[data-testid="film-explore-category-pills"]')).toBeNull();
    expect(panel.querySelectorAll("[data-explore-id]").length).toBe(1);
  });
});

describe("FilmCatalogCard — prop onOpenDetail e menu agente", () => {
  test("click sul poster invoca onOpenDetail; riga agente mostra Rimuovi e fallback glyph", async () => {
    const { FilmCatalogCard } = await import("../FilmCatalogCard");
    const opened: string[] = [];
    let removed = false;

    const container = monta(
      <FilmCatalogCard
        id="yaca_r_agent"
        title="Scelte dell'agente"
        kind="row"
        variant="home"
        rowId="r_agent"
        rowKind="agent"
        rowState="accesa"
        canEdit
        canMove
        canToggleOff
        cards={[
          {
            id: "tmdb:movie:603",
            titolo: "Matrix",
            anno: "1999",
            poster: null,
            type: "movie",
          },
        ]}
        onMove={() => {}}
        onToggleOff={() => {}}
        onHide={() => {
          removed = true;
        }}
        onOpenDetail={(card) => opened.push(card.id)}
      />,
    );
    await flush(30);

    const posterBtn = container.querySelector('button[data-card-id="tmdb:movie:603"]') as HTMLButtonElement;
    expect(posterBtn.textContent).toContain("M");
    expect(posterBtn.textContent).toContain("Matrix");
    expect(posterBtn.textContent).not.toContain("1999");
    act(() => posterBtn.click());
    expect(opened).toEqual(["tmdb:movie:603"]);

    const menu = await openRowMenu(container, "Scelte dell'agente");
    expect(menu.textContent).toContain("Rinomina");
    expect(menu.textContent).toContain("Sposta su");
    expect(menu.textContent).toContain("Sposta giù");
    expect(menu.textContent).toContain("Disattiva");
    expect(menu.textContent).toContain("Rimuovi");
    expect(menu.textContent).not.toContain("Nascondi");
    clickMenuItem(menu, "Rimuovi");
    await flush(20);
    expect(removed).toBe(true);
  });
});
