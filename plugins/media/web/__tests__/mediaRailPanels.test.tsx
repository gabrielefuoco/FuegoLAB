import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
// Il DOM prima di React (vedi `dom.ts`).
import "../../../../web/src/core/ui/__tests__/dom";

/**
 * I pannelli di Media seguono l'agente attivo (ticket 200, scenario 6 del ticket 201):
 * dentro il **guscio vero** (`AppWorkspace`), con il **manifest vero** di Media
 * (`mediaManifest`: gli agenti `musica` e `video` con i loro `panel`), cambiando agente nel
 * rail il pannello passa da **Musica** (raccolte + coda delle proposte) a **Video** (canali
 * + video) e viceversa, e lo slug dell'URL segue l'agente.
 *
 * Come `web/src/core/layout/__tests__/agentPanel.test.tsx`: il guscio è quello vero, i dati
 * arrivano da un fetch finto sulle rotte `/api/media/*`. Le due viste (`MusicaPanelView`,
 * `VideoPanelView`) sono quelle vere, legate all'istanza esplicita: la risoluzione
 * dell'istanza dal guscio (`useActiveMediaInstance`) è la stessa regola del guscio e non ha
 * bisogno di una sessione per essere provata (come per Briefing e Viaggi).
 */

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation } = await import("react-router-dom");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider, TooltipProvider } = await import("@/core/ui");
const { AppWorkspace } = await import("@/core/layout/AppWorkspace");
const { MusicaPanelView } = await import("../MusicaPanel");
const { VideoPanelView } = await import("../VideoPanel");
const { SessionPanel } = await import("../SessionPanel");
const { mediaManifest } = await import("../manifest");

let radice: Root | null = null;
let percorsoCorrente = "";
const fetchOriginale = globalThis.fetch;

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

const NOW = "2026-12-17T10:00:00.000Z";
const INSTANCE = "inst-media-a";

function itemMusicale(
  videoId: string,
  title: string,
  artists: string[],
  ms: number,
) {
  return {
    id: `item-${videoId}`,
    instanceId: INSTANCE,
    videoId,
    kind: "music",
    title,
    artists,
    album: null,
    durationMs: ms,
    channelTitle: null,
    thumbnailUrl: null,
    firstSeenAt: NOW,
  };
}

/** Le rotte finte: le stesse che chiamano i pannelli. */
function installaFetchFinto() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = raw.replace(/^https?:\/\/[^/]+/, "");

    // ── Musica: raccolte, brani, coda delle proposte, sessione ───────────────────
    if (url.startsWith("/api/media/collections?")) {
      return rispostaJson([
        {
          id: "col-1",
          instanceId: INSTANCE,
          name: "Serate",
          description: null,
          remotePlaylistId: "PL-123",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ]);
    }
    if (url.startsWith("/api/media/collections/col-1/items?")) {
      return rispostaJson([
        {
          id: "ci-1",
          instanceId: INSTANCE,
          collectionId: "col-1",
          videoId: "vid-1",
          position: 0,
          addedAt: NOW,
        },
        {
          id: "ci-2",
          instanceId: INSTANCE,
          collectionId: "col-1",
          videoId: "vid-2",
          position: 1,
          addedAt: NOW,
        },
      ]);
    }
    if (url.startsWith("/api/media/items?")) {
      return rispostaJson([
        itemMusicale("vid-1", "La canzone del sole", ["Lucio Battisti"], 205_000),
        itemMusicale("vid-2", "Altro brano", ["Artista Due"], 65_000),
      ]);
    }
    if (url.startsWith("/api/media/proposals?")) {
      return rispostaJson({
        proposals: [
          {
            id: "prop-1",
            chatId: "chat-9",
            actionType: "media.collection",
            payload: { operation: "create", name: "Estate" },
            createdAt: NOW,
          },
        ],
      });
    }
    if (url.startsWith("/api/media/ytm/status?")) {
      return rispostaJson({
        state: "viva",
        live: true,
        updatedAt: NOW,
        checkedAt: NOW,
        command: `bun run ytm-login -- --instance ${INSTANCE}`,
      });
    }

    // ── Video: canali seguiti e video del catalogo ───────────────────────────────
    if (url.startsWith("/api/media/channels?")) {
      return rispostaJson([
        {
          id: "ch-1",
          instanceId: INSTANCE,
          name: "Canale Uno",
          channelId: "UC-uno",
          url: null,
          active: true,
          addedAt: NOW,
        },
        {
          id: "ch-2",
          instanceId: INSTANCE,
          name: "Canale Due",
          channelId: "UC-due",
          url: null,
          active: false,
          addedAt: NOW,
        },
      ]);
    }
    if (url.startsWith("/api/media/videos?")) {
      return rispostaJson({
        videos: [
          {
            id: "v-1",
            instanceId: INSTANCE,
            videoId: "vid-trascritto",
            kind: "video",
            title: "Video trascritto",
            artists: [],
            album: null,
            durationMs: null,
            channelTitle: "Canale Uno",
            thumbnailUrl: null,
            firstSeenAt: NOW,
            transcribed: true,
          },
        ],
      });
    }

    // ── Il resto della cornice (chat, artefatti, istanze) ────────────────────────
    if (url.includes("/chats")) return rispostaJson([]);
    if (url.includes("/artifacts")) return rispostaJson([]);
    if (url.includes("/instances")) return rispostaJson({ instances: [] });
    return rispostaJson(null);
  }) as unknown as typeof fetch;
}

/**
 * Il manifest di Media con i due pannelli legati all'istanza: etichette e regole sono quelle
 * vere (`mediaManifest`), i componenti sono le viste vere (`MusicaPanelView`,
 * `VideoPanelView`) invece dei gusci che risolvono l'istanza dalla sessione.
 */
function manifestConPannelliLegati() {
  return {
    ...mediaManifest,
    agents: mediaManifest.agents.map((agent) => {
      if (agent.id === "musica" && agent.panel) {
        const Etichetta = agent.panel.label;
        const Pannello = () => (
          <MusicaPanelView
            instanceId={INSTANCE}
            instanceName="I miei media"
            role="owner"
          />
        );
        Pannello.displayName = `Pannello${Etichetta}`;
        return { ...agent, panel: { label: Etichetta, component: Pannello } };
      }
      if (agent.id === "video" && agent.panel) {
        const Etichetta = agent.panel.label;
        const Pannello = () => (
          <VideoPanelView instanceId={INSTANCE} instanceName="I miei media" />
        );
        Pannello.displayName = `Pannello${Etichetta}`;
        return { ...agent, panel: { label: Etichetta, component: Pannello } };
      }
      return agent;
    }),
  };
}

function monta(nodo: ReactNode, percorso = `/media/a/musica`): HTMLElement {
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

function clicca(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** La striscia del rail (desktop): i bottoni con cui si cambia agente. */
function bottoneAgente(host: HTMLElement, nome: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `aside button[aria-label="Parla con ${nome}"]`,
  );
}

/** Il bottone della pillola delle superfici con quell'etichetta. */
function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

/** Le linguette interne a un pannello (`role=tablist` con l'etichetta del pannello). */
function linguettaPannello(
  host: HTMLElement,
  pannello: string,
  etichetta: string,
): HTMLButtonElement | null {
  const tablist = host.querySelector(`[role="tablist"][aria-label="${pannello}"]`);
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim().startsWith(etichetta) === true,
    ) ?? null
  );
}

beforeEach(() => {
  percorsoCorrente = "";
  installaFetchFinto();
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
  globalThis.fetch = fetchOriginale;
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

describe("pannelli di Media nel guscio: il pannello segue l'agente attivo (200, 201)", () => {
  test("il rail porta da Musica (raccolte + coda delle proposte) a Video (canali + video)", async () => {
    const manifest = manifestConPannelliLegati();
    // Il manifest vero dichiara due pannelli distinti, con le etichette dei due agenti.
    const byId = new Map(mediaManifest.agents.map((agent) => [agent.id, agent]));
    expect(byId.get("musica")!.panel?.label).toBe("Musica");
    expect(byId.get("video")!.panel?.label).toBe("Video");
    expect(byId.get("musica")!.panel?.component).not.toBe(
      byId.get("video")!.panel?.component,
    );

    const host = monta(
      <AppWorkspace
        manifest={manifest}
        hitlRenderers={{}}
        panel={{
          label: "Sessione",
          content: (
            <SessionPanel
              instanceId={INSTANCE}
              instanceName="I miei media"
              role="owner"
            />
          ),
        }}
      />,
    );
    await attendi(() => bottoneAgente(host, "Musica") !== null);
    await attendi(() => bottoneAgente(host, "Video") !== null);

    // ── Con `musica` attivo: il pannello è quello di Musica ────────────────────
    clicca(bottoneAgente(host, "Musica")!);
    await attendi(() => tabSuperficie(host, "Musica") !== null);
    expect(tabSuperficie(host, "Video")).toBeNull();
    clicca(tabSuperficie(host, "Musica")!);

    // La prima scheda è il Catalogo: si passa alle Raccolte.
    clicca(linguettaPannello(host, "Musica", "Raccolte")!);
    await attendi(() => host.textContent?.includes("Serate") ?? false);
    // Raccolte: nome, numero di brani, playlist remota.
    expect(host.textContent).toContain("Serate");
    expect(host.textContent).toContain("2 brani");
    expect(host.textContent).toContain("PL-123");
    // La raccolta si apre e legge i brani dal catalogo.
    const serate = [...host.querySelectorAll("button[aria-expanded]")].find((b) =>
      b.textContent?.includes("Serate"),
    ) as HTMLButtonElement;
    clicca(serate);
    await attendi(() => host.textContent?.includes("La canzone del sole") ?? false);
    expect(host.textContent).toContain("Lucio Battisti");

    // Coda delle proposte: la stessa riga della card HITL.
    clicca(linguettaPannello(host, "Musica", "In coda")!);
    await attendi(() => host.textContent?.includes("Estate") ?? false);
    expect(host.textContent).toContain("Nuova raccolta");
    // …e niente del pannello Video.
    expect(host.textContent).not.toContain("Canale Uno");
    expect(host.textContent).not.toContain("Nessun canale seguito");

    // ── Cambiando agente nel rail: il pannello diventa quello di Video ────────
    clicca(bottoneAgente(host, "Video")!);
    await attendi(() => tabSuperficie(host, "Video") !== null);
    expect(tabSuperficie(host, "Musica")).toBeNull();
    clicca(tabSuperficie(host, "Video")!);

    await attendi(() => host.textContent?.includes("Canale Uno") ?? false);
    expect(host.textContent).toContain("Canale Due");
    expect(host.textContent).toContain("Seguito");
    expect(host.textContent).toContain("Spento");
    // …e niente del pannello Musica (le raccolte non ci sono più).
    expect(host.textContent).not.toContain("Serate");
    expect(host.textContent).not.toContain("In coda");

    // Scheda Video: i video del catalogo con «trascritto».
    clicca(linguettaPannello(host, "Video", "Video")!);
    await attendi(() => host.textContent?.includes("Video trascritto") ?? false);
    expect(host.textContent).toContain("trascritto");
    expect(host.textContent).toContain("Canale Uno");

    // L'URL porta l'agente attivo e il suo pannello: `/media/a/video/video`.
    await attendi(() => percorsoCorrente === "/media/a/video/video");
    expect(percorsoCorrente).toBe("/media/a/video/video");

    // ── E si torna indietro: Musica riprende il suo pannello ────────────────────
    clicca(bottoneAgente(host, "Musica")!);
    await attendi(() => tabSuperficie(host, "Musica") !== null);
    expect(tabSuperficie(host, "Video")).toBeNull();
    clicca(tabSuperficie(host, "Musica")!);
    clicca(linguettaPannello(host, "Musica", "Raccolte")!);
    await attendi(() => host.textContent?.includes("Serate") ?? false);
    expect(host.textContent).toContain("2 brani");
    expect(host.textContent).not.toContain("Canale Uno");
    // Lo slug dell'URL torna quello di Musica.
    await attendi(() => percorsoCorrente === "/media/a/musica/musica");
    expect(percorsoCorrente).toBe("/media/a/musica/musica");
  });
});
