import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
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
});
