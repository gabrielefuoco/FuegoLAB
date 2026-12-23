import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { validatePlugin } from "@fuegolab/shared/plugin-validation";
import { FilmPanelView } from "../FilmPanel";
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
    expect(validatePlugin(filmManifest)).toEqual([]);
  });
});

describe("FilmPanelView", () => {
  test("non collegato (titolare): mostra form e salva il token con putInstanceSecret", async () => {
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
        return json({
          connected: true,
          token: "tok-nuovo-yaca",
          profiles: [
            { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
            { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
          ],
          activeProfileId: "p_ani",
        });
      }
      if (url === "/api/v1/instances/inst-film-1/secrets/token" && method === "PUT") {
        connected = true;
        return json({
          secret: {
            key: "token",
            label: "Token API YACA",
            set: true,
            updatedAt: "2026-12-23T19:00:00.000Z",
          },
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

    const putReq = requests.find(
      (req) =>
        req.method === "PUT" &&
        req.url === "/api/v1/instances/inst-film-1/secrets/token",
    );
    expect(putReq?.body).toEqual({ value: "tok-nuovo-yaca" });

    expect(container.textContent).toContain("Collegato");
    expect(container.textContent).toContain("Generale");
    expect(container.textContent).toContain("Anime");
    expect(container.textContent).toContain("anime");
    expect(container.querySelector('[data-profile-id="p_ani"]')?.getAttribute("data-active")).toBe(
      "true",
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

  test("collegato: elenca profili con tipo, segna l'attivo e Disconnetti rimuove il segreto anche se YACA è giù", async () => {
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
        return json({
          revoked: false,
          warning:
            "YACA non è raggiungibile per revocare il token remoto: il segreto locale è stato comunque rimosso.",
        });
      }
      if (
        url === "/api/v1/instances/inst-film-1/secrets/token" &&
        method === "DELETE"
      ) {
        disconnected = true;
        return json({
          secret: {
            key: "token",
            label: "Token API YACA",
            set: false,
            updatedAt: null,
          },
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.textContent).toContain("Principale");
    expect(container.textContent).toContain("generale");
    expect(container.textContent).toContain("Piccoli");
    expect(container.textContent).toContain("bambini");
    expect(container.textContent).toContain("Attivo");
    expect(container.querySelector('[data-profile-id="p1"]')?.getAttribute("data-active")).toBe(
      "false",
    );
    expect(container.querySelector('[data-profile-id="p2"]')?.getAttribute("data-active")).toBe(
      "true",
    );

    const btn = findButton(container, "Disconnetti");
    expect(btn).toBeDefined();
    act(() => btn!.click());
    await flush(60);

    expect(
      calls.some((c) => c.method === "POST" && c.url.startsWith("/api/film/disconnect?")),
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" &&
          c.url === "/api/v1/instances/inst-film-1/secrets/token",
      ),
    ).toBe(true);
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
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush();

    expect(container.querySelector('[data-testid="film-empty-snapshot"]')).not.toBeNull();
    expect(container.textContent).toContain("Nessuna istantanea viva");
    expect(container.textContent).toContain("Mai compilata");
    expect(container.textContent).toContain("Cura v0");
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
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" instanceName="Cinema" role="owner" />,
    );
    await flush(60);

    // Banner stato con versione cura, esito e avviso segnaliDopo
    expect(container.textContent).toContain("Cura v3");
    expect(container.textContent).toContain("ok");
    expect(container.textContent).toContain("Segnali dopo: 2");
    expect(container.textContent).toContain("2 nuovi segnali");

    // Righe ordinate con poster, fallback errore singola riga e fallback catalog_id null
    const rowNodes = [...container.querySelectorAll("[data-row-id]")];
    expect(rowNodes.map((n) => n.getAttribute("data-row-id"))).toEqual([
      "r_1",
      "r_2",
      "r_3",
    ]);
    const posterImg = container.querySelector('img[alt="Matrix"]') as HTMLImageElement | null;
    expect(posterImg?.getAttribute("src")).toBe("https://yaca.test/posters/matrix.jpg");
    expect(container.textContent).toContain("1999");
    expect(container.textContent).toContain("Timeout anteprima");
    expect(container.textContent).toContain("TMDB 604");

    // Installa in Stremio mostra URL del manifest
    const installBtn = findButton(container, "Installa in Stremio");
    expect(installBtn).toBeDefined();
    act(() => installBtn!.click());
    await flush(60);
    expect(container.textContent).toContain("https://yaca.test/usr_1/v2/manifest.json");

    // Switch profilo chiama POST /api/film/profili/attiva e ricarica Home
    const prevStateCalls = stateFetchCount;
    const prevRowsCalls = rowsFetchCount;
    const animeBtn = container.querySelector('[data-profile-id="p2"] button') as HTMLButtonElement;
    act(() => animeBtn.click());
    await flush(80);

    expect(switchCalls).toHaveLength(1);
    expect(switchCalls[0]?.body).toEqual({ profileId: "p2" });
    expect(stateFetchCount > prevStateCalls).toBe(true);
    expect(rowsFetchCount > prevRowsCalls).toBe(true);
    expect(container.querySelector('[data-profile-id="p2"]')?.getAttribute("data-active")).toBe(
      "true",
    );
    expect(container.textContent).toContain("Anime della sera");
    expect(container.textContent).toContain("La città incantata");
    expect(container.textContent).toContain("Cura v5");

    // Tab Esplora segnaposto
    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement;
    act(() => esploraTab.click());
    await flush(20);
    expect(container.textContent).toContain("Esplora in arrivo");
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
});
