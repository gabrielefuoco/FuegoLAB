import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act, lazy, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FlaskConical } from "lucide-react";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import type { FrontendAppManifest } from "@/core/registry/types";

// Dinamici **dopo** `dom.ts`: un import statico di `react-dom/client` può catturare i
// globali prima che `document` esista, e allora gli eventi `input` non arrivano a
// `onChange` negli altri file di test caricati nello stesso processo (verificato).
const { createRoot } = await import("react-dom/client");
const { AppWorkspace } = await import("../AppWorkspace");

/**
 * Il pannello per agente (ticket 195): cambiando agente nel rail, il pannello mostra quello
 * dell'agente attivo; il pannello **condiviso** del plugin (`panel` del `RootComponent`) è
 * l'eccezione, e senza nessuno dei due il pannello non c'è.
 *
 * Si monta la cornice vera (`AppWorkspace`) perché la regola è un comportamento: il pannello
 * giusto, con l'etichetta giusta, e lo slug giusto nell'URL. Le regole pure stanno in
 * `shell.test.ts`.
 */

const PANNELLO_A = () => <div data-testid="panel-a">Contenuto del pannello A</div>;
const PANNELLO_B = lazy(() =>
  Promise.resolve({
    default: () => <div data-testid="panel-b">Contenuto del pannello B</div>,
  }),
);

const fetchOriginale = globalThis.fetch;
let radice: Root | null = null;
/** L'URL vivo della cornice: lo slug del pannello deve seguire l'agente attivo. */
let percorsoCorrente = "";

function SondaPercorso() {
  percorsoCorrente = useLocation().pathname;
  return null;
}

function rispostaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function manifest(overrides: Partial<FrontendAppManifest> = {}): FrontendAppManifest {
  return {
    id: "prova",
    name: "Prova",
    tagline: "App di prova",
    basePath: "/prova",
    icon: FlaskConical,
    accent: "fuego",
    layout: "focus",
    frame: "core",
    hasPanel: true,
    defaultInstanceName: "Loft",
    capabilities: { tablePrefix: "prova_", routePrefix: "/prova", ui: false },
    agents: [],
    RootComponent: () => null,
    ...overrides,
  } as FrontendAppManifest;
}

function monta(
  nodo: ReactNode,
  percorso = "/prova",
): HTMLElement {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(
      <MemoryRouter initialEntries={[percorso]}>
        <SondaPercorso />
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <TooltipProvider>{nodo}</TooltipProvider>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return contenitore;
}

async function flush(ms = 25): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 5000): Promise<void> {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush();
  }
  throw new Error("Timeout in attesa della condizione UI");
}

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

/** Il bottone della pillola delle superfici per un'etichetta (anche se mostra solo l'icona). */
function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

/** La striscia del rail (desktop): i bottoni con cui si cambia agente. */
function bottoneAgente(host: HTMLElement, nome: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `aside button[aria-label="Parla con ${nome}"]`,
  );
}

beforeEach(() => {
  percorsoCorrente = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/chats")) return rispostaJson([]);
    if (url.includes("/artifacts")) return rispostaJson([]);
    if (url.includes("/instances")) return rispostaJson([]);
    return rispostaJson(null);
  }) as unknown as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = fetchOriginale;
  await act(async () => {
    radice?.unmount();
  });
  radice = null;
  document.body.innerHTML = "";
});

describe("pannello per agente (ticket 195)", () => {
  test("due agenti con due pannelli: cambiando agente cambia il pannello mostrato", async () => {
    const app = manifest({
      agents: [
        {
          id: "alpha",
          name: "Alfa",
          description: "Il primo agente",
          panel: { label: "Pannello Alfa", component: PANNELLO_A },
        },
        {
          id: "beta",
          name: "Beta",
          description: "Il secondo agente",
          panel: { label: "Pannello Beta", component: PANNELLO_B },
        },
      ],
    });
    const host = monta(<AppWorkspace manifest={app} hitlRenderers={{}} />);
    await attendi(() => bottoneAgente(host, "Beta") !== null);
    // Nessun chip decorativo col nome dell'agente nell'header sopra la chat.
    const topBar = host.querySelector("div.flex.h-14.md\\:h-12");
    expect(topBar).not.toBeNull();
    expect(topBar?.textContent).not.toContain("Alfa");

    // Si apre il pannello dell'agente attivo (il primo: Alfa).
    const tabAlfa = tabSuperficie(host, "Pannello Alfa");
    expect(tabAlfa).not.toBeNull();
    clicca(tabAlfa!);
    await attendi(() => host.querySelector('[data-testid="panel-a"]') !== null);
    expect(host.textContent).toContain("Contenuto del pannello A");
    expect(host.querySelector('[data-testid="panel-b"]')).toBeNull();
    // Lo slug nell'URL è quello del pannello dell'agente attivo.
    expect(percorsoCorrente).toBe("/prova/a/alpha/pannello-alfa");

    // Cambiando agente nel rail, il pannello è quello di Beta (lazy: si attende il chunk).
    clicca(bottoneAgente(host, "Beta")!);
    await flush();
    // Il cambio agente torna alla chat; la pillola ora porta il pannello di Beta.
    const tabBeta = await (async () => {
      await attendi(() => tabSuperficie(host, "Pannello Beta") !== null);
      return tabSuperficie(host, "Pannello Beta");
    })();
    expect(tabBeta).not.toBeNull();
    expect(tabSuperficie(host, "Pannello Alfa")).toBeNull();
    clicca(tabBeta!);
    await attendi(() => host.querySelector('[data-testid="panel-b"]') !== null);
    expect(host.textContent).toContain("Contenuto del pannello B");
    expect(host.querySelector('[data-testid="panel-a"]')).toBeNull();
    expect(percorsoCorrente).toBe("/prova/a/beta/pannello-beta");
  });

  test("un solo pannello condiviso: si comporta come oggi, con qualunque agente", async () => {
    const app = manifest({
      agents: [
        { id: "gym-coach", name: "Coach", description: "Allena" },
        { id: "dietitian", name: "Nutrizionista", description: "Nutre" },
      ],
    });
    const host = monta(
      <AppWorkspace
        manifest={app}
        hitlRenderers={{}}
        panel={{
          label: "Allenamento",
          tabs: [{ id: "live", label: "Oggi" }],
          activeTab: "live",
          content: <div data-testid="shared-panel">Pannello condiviso</div>,
        }}
      />,
    );
    await attendi(() => bottoneAgente(host, "Nutrizionista") !== null);
    const tab = tabSuperficie(host, "Allenamento");
    expect(tab).not.toBeNull();
    clicca(tab!);
    await attendi(() => host.querySelector('[data-testid="shared-panel"]') !== null);
    expect(host.textContent).toContain("Pannello condiviso");

    // Cambiando agente il pannello condiviso resta lo stesso (etichetta compresa).
    clicca(bottoneAgente(host, "Nutrizionista")!);
    await flush();
    expect(tabSuperficie(host, "Allenamento")).not.toBeNull();
    clicca(tabSuperficie(host, "Allenamento")!);
    await attendi(() => host.querySelector('[data-testid="shared-panel"]') !== null);
  });

  test("senza pannello dell'agente né condiviso: niente pannello", async () => {
    const app = manifest({
      agents: [{ id: "curator", name: "Curatore", description: "Ordina" }],
    });
    const host = monta(<AppWorkspace manifest={app} hitlRenderers={{}} />);
    await flush();
    const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
    expect(tablist).not.toBeNull();
    // Solo Chat e File: nessuna voce pannello.
    expect(tablist!.querySelectorAll('button[role="tab"]')).toHaveLength(2);
    expect(tabSuperficie(host, "Pannello")).toBeNull();
  });

  test("su mobile il pannello prende l'intera larghezza e vincola l'altezza con flex-col per lo scorrimento", async () => {
    const matchOrig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    try {
      const app = manifest({
        agents: [{ id: "planner", name: "Pianificatore", description: "Viaggi" }],
      });
      const host = monta(
        <AppWorkspace
          manifest={app}
          hitlRenderers={{}}
          panel={{
            label: "Itinerario",
            content: <div data-testid="trips-scroll" className="min-h-0 flex-1 overflow-y-auto">Contenuto</div>,
          }}
        />,
        "/prova/itinerario",
      );
      await attendi(() => host.querySelector('[data-testid="trips-scroll"]') !== null);

      const shellRoot = host.firstElementChild as HTMLElement;
      expect(shellRoot.className).toContain("min-h-0");
      expect(shellRoot.className).not.toContain("min-h-[100svh]");

      const panelSection = host.querySelector('section[aria-label="Itinerario"]') as HTMLElement;
      expect(panelSection).not.toBeNull();
      expect(panelSection.className).toContain("min-w-0");
      expect(panelSection.className).toContain("flex-1");

      const contentHost = host.querySelector('[data-testid="trips-scroll"]')!.parentElement as HTMLElement;
      expect(contentHost.className).toContain("flex");
      expect(contentHost.className).toContain("flex-col");
      expect(contentHost.className).toContain("min-h-0");
      expect(contentHost.className).toContain("flex-1");
    } finally {
      window.matchMedia = matchOrig;
    }
  });

  test("tutto schermo su desktop: min-w-0, toggle con F ed uscita con Escape anche se un listener ferma la fase bubble", async () => {
    const matchOrig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    const bloccaEscapeBubble = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // Simula un overlay che ferma Escape su `document` prima della fase bubble su `window`.
    document.addEventListener("keydown", bloccaEscapeBubble);

    try {
      const app = manifest({
        agents: [{ id: "yaca", name: "YACA", description: "Film" }],
      });
      const host = monta(
        <AppWorkspace
          manifest={app}
          hitlRenderers={{}}
          panel={{
            label: "YACA",
            content: <div data-testid="yaca-panel">Contenuto</div>,
          }}
        />,
        "/prova/yaca",
      );
      await attendi(() => host.querySelector('[data-testid="yaca-panel"]') !== null);

      const panelSection = host.querySelector('section[aria-label="YACA"]') as HTMLElement;
      expect(panelSection).not.toBeNull();

      // Entra in tutto schermo con F.
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
      });
      await attendi(() => host.querySelector('button[aria-label="Riduci"]') !== null);
      expect(panelSection.className).toContain("min-w-0");
      expect(panelSection.className).toContain("flex-1");

      // Con un dialogo aperto Escape NON deve chiudere il tutto schermo.
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      expect(host.querySelector('button[aria-label="Riduci"]')).not.toBeNull();
      dialog.remove();

      // Senza dialoghi, Escape esce dal tutto schermo anche se `document` chiama stopPropagation().
      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      await attendi(() => host.querySelector('button[aria-label="Tutto schermo"]') !== null);
      expect(host.querySelector('button[aria-label="Riduci"]')).toBeNull();
    } finally {
      document.removeEventListener("keydown", bloccaEscapeBubble);
      window.matchMedia = matchOrig;
    }
  });
});
