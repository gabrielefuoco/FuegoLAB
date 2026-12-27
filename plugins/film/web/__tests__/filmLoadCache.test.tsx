import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FilmPanelView } from "../FilmPanel";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(nodo: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flush(20);
  }
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("caricamento pannello film — Fase A", () => {
  test("non chiama /film/profili e rimanda /film/state dopo righe ed Esplora", async () => {
    const counts: Record<string, number> = {};
    const hits = (key: string) => {
      counts[key] = (counts[key] ?? 0) + 1;
    };
    let resolveRows!: (res: Response) => void;
    let resolveExplore!: (res: Response) => void;
    const rowsPromise = new Promise<Response>((resolve) => {
      resolveRows = resolve;
    });
    const explorePromise = new Promise<Response>((resolve) => {
      resolveExplore = resolve;
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const path = url.split("?")[0] ?? url;
      if (path === "/api/film/status") {
        hits("status");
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
        hits("profili");
        return json({
          profiles: [
            { id: "p1", name: "Generale", tipo: "generale", attivo: true },
          ],
          activeProfileId: "p1",
        });
      }
      if (path === "/api/film/cure") {
        hits("cure");
        return json({
          versioni: { artefatto: "v1", ricetta: "r1" },
          profileId: "p1",
          versione: 1,
          operazioni: [],
          aggiornataIl: null,
        });
      }
      if (path === "/api/film/rows") {
        hits("rows");
        return rowsPromise;
      }
      if (path === "/api/film/esplora") {
        hits("esplora");
        return explorePromise;
      }
      if (path === "/api/film/state") {
        hits("state");
        return json({
          versioni: { artefatto: "v1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-20T10:00:00.000Z", durataMs: 100, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );

    await waitFor(
      () => (counts.rows ?? 0) >= 1 && (counts.esplora ?? 0) >= 1,
    );
    await flush(60);

    // Profili arrivano da /film/status: nessuna seconda chiamata a /film/profili.
    expect(counts.profili ?? 0).toBe(0);
    // Finché righe/Esplora sono in volo, /film/state non parte.
    expect(counts.state ?? 0).toBe(0);
    expect(container.textContent).toContain("Generale");

    act(() => {
      resolveRows(
        json({
          versioni: { artefatto: "v1", ricetta: "r1" },
          righe: [],
          totaleRighe: 0,
          troncato: false,
        }),
      );
      resolveExplore(
        json({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          attivi: [],
          gruppi: {},
        }),
      );
    });

    await waitFor(() => (counts.state ?? 0) === 1);
    expect(counts.state).toBe(1);
    expect(counts.profili ?? 0).toBe(0);
  });

  test("aprendo Impostazioni /film/state parte subito", async () => {
    const counts: Record<string, number> = {};
    const hits = (key: string) => {
      counts[key] = (counts[key] ?? 0) + 1;
    };
    let resolveRows!: (res: Response) => void;
    let resolveExplore!: (res: Response) => void;
    const rowsPromise = new Promise<Response>((resolve) => {
      resolveRows = resolve;
    });
    const explorePromise = new Promise<Response>((resolve) => {
      resolveExplore = resolve;
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const path = url.split("?")[0] ?? url;
      if (path === "/api/film/status") {
        return json({
          connected: true,
          status: "ok",
          profiles: [{ id: "p1", name: "Generale", tipo: "generale", attivo: true }],
          activeProfileId: "p1",
          baseUrl: "https://yaca.test",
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
      if (path === "/api/film/rows") return rowsPromise;
      if (path === "/api/film/esplora") return explorePromise;
      if (path === "/api/film/state") {
        hits("state");
        return json({
          versioni: { artefatto: "v1", ricetta: "r1" },
          profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 1, operazioni: 0, aggiornataIl: null },
          compilata: { il: "2026-12-20T10:00:00.000Z", durataMs: 100, esito: "ok" },
          segnaliDopo: 0,
        });
      }
      if (path === "/api/film/stremio/addon" || path === "/api/film/stremio/profili") {
        return json({ supportati: false, premium: false, profiloCorrente: null, profili: [], collegamenti: [], yaca: null, addon: [] });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const container = monta(
      <FilmPanelView instanceId="inst-film-1" role="owner" />,
    );
    await waitFor(
      () =>
        [...container.querySelectorAll('[role="tab"]')].some((el) =>
          el.textContent?.includes("Impostazioni"),
        ),
    );
    expect(counts.state ?? 0).toBe(0);
    const settingsTab = [...container.querySelectorAll('[role="tab"]')].find(
      (el) => el.textContent?.includes("Impostazioni"),
    ) as HTMLButtonElement;
    expect(settingsTab).toBeDefined();
    act(() => settingsTab.click());
    await waitFor(() => (counts.state ?? 0) >= 1);
    expect(counts.state).toBe(1);
  });
});
