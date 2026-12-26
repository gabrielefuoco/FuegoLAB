import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ANON_USER } from "@/core/data";
import { FilmPanelView, invalidateFilmQueries } from "../FilmPanel";
import { filmKeys } from "../api";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(qc: QueryClient, nodo: React.ReactNode) {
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

function setVisibilityState(value: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => value,
  });
}

afterEach(() => {
  if (radice) {
    act(() => radice!.unmount());
    radice = null;
  }
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  setVisibilityState("visible");
});

function createConnectedFetchMock() {
  const counts = new Map<string, number>();
  const bump = (path: string) => counts.set(path, (counts.get(path) ?? 0) + 1);

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const path = url.split("?")[0] ?? url;
    const method = init?.method ?? "GET";
    bump(`${method} ${path}`);

    if (path === "/api/film/status") {
      return json({
        connected: true,
        status: "ok",
        profiles: [
          { id: "p1", name: "Generale", tipo: "generale", attivo: true },
          { id: "p2", name: "Anime", tipo: "anime", attivo: false },
        ],
        activeProfileId: "p1",
        baseUrl: "https://yaca.test",
      });
    }
    if (path === "/api/film/profili") {
      return json({
        profiles: [
          { id: "p1", name: "Generale", tipo: "generale", attivo: true },
          { id: "p2", name: "Anime", tipo: "anime", attivo: false },
        ],
        activeProfileId: "p1",
      });
    }
    if (path === "/api/film/state") {
      return json({
        versioni: { artefatto: "v1", ricetta: "r1" },
        profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
        semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
        righe: [],
        cura: { versione: 1, operazioni: 0, aggiornataIl: null },
        compilazione: null,
        segnaliDopo: 0,
      });
    }
    if (path === "/api/film/rows") {
      return json({ righe: [] });
    }
    if (path === "/api/film/cure") {
      return json({ versione: 1, operazioni: [], aggiornataIl: null });
    }
    if (path === "/api/film/esplora") {
      return json({ profiloId: "p1", tipo: "generale", gruppi: {}, attivi: [], configVersion: "c1" });
    }
    if (path === "/api/film/stremio/profili") {
      return json({
        supportati: false,
        premium: false,
        profiloCorrente: null,
        profili: [],
        collegamenti: [],
      });
    }
    if (path === "/api/film/stremio/addon") {
      return json({
        yaca: { installato: true, versione: "1.0.0", aggiornamentoDisponibile: true, versioneDisponibile: "1.1.0" },
        addon: [],
      });
    }
    if (path === "/api/film/stremio/addon/yaca/aggiorna" && method === "POST") {
      return json({
        azione: "aggiornato",
        versionePrecedente: "1.0.0",
        versione: "1.1.0",
      });
    }
    if (path === "/api/film/profili/attiva" && method === "POST") {
      return json({
        profiles: [
          { id: "p1", name: "Generale", tipo: "generale", attivo: false },
          { id: "p2", name: "Anime", tipo: "anime", attivo: true },
        ],
        activeProfileId: "p2",
      });
    }
    return json({ error: `Unmocked ${method} ${url}` }, 404);
  }) as typeof fetch;

  return counts;
}

describe("invalidateFilmQueries e refresh pannello (ticket 12)", () => {
  test("invalida tutte le chiavi di filmKeys", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keys = filmKeys(ANON_USER, "inst-film-1");
    const allKeyEntries = Object.entries(keys);

    for (const [, queryKey] of allKeyEntries) {
      qc.setQueryData(queryKey, { ok: true });
    }

    await invalidateFilmQueries(qc, keys);

    for (const [name, queryKey] of allKeyEntries) {
      const state = qc.getQueryState(queryKey);
      expect({ name, isInvalidated: state?.isInvalidated }).toEqual({
        name,
        isInvalidated: true,
      });
    }
  });

  test("cambio profilo invalida tutte le query del plugin in cache", async () => {
    const counts = createConnectedFetchMock();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keys = filmKeys(ANON_USER, "inst-film-1");

    // Pre-popola anche le chiavi delle tab non aperte per verificare che vengano invalidate.
    qc.setQueryData(keys.explore, { gruppi: [], configVersion: "c1" });
    qc.setQueryData(keys.install, { url: "https://yaca.test/manifest.json" });
    qc.setQueryData(keys.stremioProfiles, {
      supportati: false,
      premium: false,
      profiloCorrente: null,
      profili: [],
      collegamenti: [],
    });
    qc.setQueryData(keys.stremioAddons, { yaca: null, addon: [] });

    const container = monta(qc, <FilmPanelView instanceId="inst-film-1" role="owner" />);
    await waitFor(() => (counts.get("GET /api/film/state") ?? 0) >= 1);

    const trigger = container.querySelector(
      '[data-testid="film-profile-selector"]',
    ) as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    act(() => trigger!.click());
    await flush(40);

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).not.toBeNull();
    const animeBtn = [...dialog!.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Anime"),
    );
    expect(animeBtn).toBeDefined();
    act(() => animeBtn!.click());

    await waitFor(
      () =>
        (counts.get("POST /api/film/profili/attiva") ?? 0) >= 1 &&
        (counts.get("GET /api/film/status") ?? 0) >= 2,
    );

    for (const [name, queryKey] of Object.entries(keys)) {
      if (name === "all") continue;
      const state = qc.getQueryState(queryKey);
      if (
        name === "install" ||
        name === "stremioProfiles" ||
        name === "stremioAddons"
      ) {
        expect({ name, isInvalidated: state?.isInvalidated }).toEqual({
          name,
          isInvalidated: true,
        });
      } else {
        const path =
          name === "profiles"
            ? "profili"
            : name === "explore"
              ? "esplora"
              : name;
        const count = counts.get(`GET /api/film/${path}`) ?? 0;
        expect({ name, refetched: count >= 2 }).toEqual({
          name,
          refetched: true,
        });
      }
    }
  });

  test("cambio tab e visibilitychange visible rifanno il fetch delle query attive", async () => {
    const counts = createConnectedFetchMock();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = monta(qc, <FilmPanelView instanceId="inst-film-1" role="owner" />);
    await waitFor(
      () =>
        (counts.get("GET /api/film/state") ?? 0) >= 1 &&
        (counts.get("GET /api/film/rows") ?? 0) >= 1 &&
        (counts.get("GET /api/film/esplora") ?? 0) >= 1,
    );

    const stateBeforeTab = counts.get("GET /api/film/state") ?? 0;
    const rowsBeforeTab = counts.get("GET /api/film/rows") ?? 0;
    const exploreBeforeTab = counts.get("GET /api/film/esplora") ?? 0;

    // Cambio tab verso Esplora: deve invalidare/rifare fetch anche delle query attive.
    const esploraTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Esplora"),
    ) as HTMLButtonElement | undefined;
    expect(esploraTab).toBeDefined();
    act(() => esploraTab!.click());

    await waitFor(
      () =>
        (counts.get("GET /api/film/esplora") ?? 0) > exploreBeforeTab &&
        (counts.get("GET /api/film/state") ?? 0) > stateBeforeTab,
    );
    expect((counts.get("GET /api/film/rows") ?? 0) > rowsBeforeTab).toBe(true);

    // visibilitychange -> hidden non deve rifare fetch.
    const stateBeforeHidden = counts.get("GET /api/film/state") ?? 0;
    setVisibilityState("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush(60);
    expect(counts.get("GET /api/film/state") ?? 0).toBe(stateBeforeHidden);

    // visibilitychange -> visible deve invalidare e rifare fetch delle query attive.
    setVisibilityState("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => (counts.get("GET /api/film/state") ?? 0) > stateBeforeHidden);
    expect((counts.get("GET /api/film/state") ?? 0) > stateBeforeHidden).toBe(true);
  });
});
