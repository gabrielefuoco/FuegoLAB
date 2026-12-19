import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { MusicaPanelView } from "../MusicaPanel";
import { VideoPanelView } from "../VideoPanel";
import { transcriptBody } from "../VideoDetail";

const { createRoot } = await import("react-dom/client");

/**
 * Catalogo Musica (tab con ricerca, debounce, stati vuoti) e dettaglio Video (riga
 * cliccabile, trascrizione resa in markdown, pulsante «Trascrivi» che chiama la rotta e
 * aggiorna il video). Fetch finto: nessuna rete.
 */

let radice: Root | null = null;
const originalFetch = globalThis.fetch;
const NOW = "2026-12-17T10:00:00.000Z";

function monta(nodo: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter initialEntries={["/media/i/inst-media-a"]}>
        <QueryClientProvider client={qc}>
          <ToastProvider>{nodo}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

async function flush(ms = 30) {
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

function text(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/markdown; charset=utf-8" },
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

function item(overrides: Record<string, unknown>) {
  return {
    id: "i-x",
    instanceId: "inst-media-a",
    videoId: "vid-x",
    kind: "music",
    title: "Brano",
    artists: [],
    album: null,
    durationMs: null,
    channelTitle: null,
    thumbnailUrl: null,
    firstSeenAt: NOW,
    ...overrides,
  };
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("pannello Musica · Catalogo", () => {
  test("Account è la prima tab, poi Catalogo elenca i brani e la ricerca chiama l'API dopo il debounce", async () => {
    const itemCalls: string[] = [];
    const catalogo = [
      item({
        id: "i-1",
        videoId: "vid-1",
        title: "La canzone del sole",
        artists: ["Lucio Battisti"],
        album: "Umanamente uomo",
        durationMs: 205_000,
      }),
      item({
        id: "i-2",
        videoId: "vid-2",
        title: "Altro brano",
        artists: ["Artista Due"],
        durationMs: 65_000,
      }),
    ];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/items?")) {
        itemCalls.push(url);
        const q = new URL(url, "http://localhost").searchParams.get("q");
        if (q) {
          const needle = q.toLowerCase();
          return json(
            catalogo.filter((entry) =>
              `${entry.title} ${entry.artists.join(" ")} ${entry.album ?? ""}`
                .toLowerCase()
                .includes(needle),
            ),
          );
        }
        return json(catalogo);
      }
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <MusicaPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush();

    // La prima tab è Account; si passa a Catalogo.
    const tabs = [...host.querySelectorAll('button[role="tab"]')];
    expect(tabs[0]?.textContent).toContain("Account");
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    const catalogTab = tabs.find((b) => b.textContent?.includes("Catalogo"))!;
    act(() => (catalogTab as HTMLButtonElement).click());
    await flush();

    // Prima chiamata di CatalogTab: solo brani music del catalogo, nessun filtro testo.
    const catalogCalls = itemCalls.filter((url) => url.includes("kind=music"));
    expect(catalogCalls.length >= 1).toBe(true);
    const first = new URL(catalogCalls[0]!, "http://localhost");
    expect(first.searchParams.get("kind")).toBe("music");
    expect(first.searchParams.get("q")).toBeNull();
    expect(first.searchParams.get("instance")).toBe("inst-media-a");

    // La riga rende titolo, artisti, album e durata.
    expect(host.textContent).toContain("La canzone del sole");
    expect(host.textContent).toContain("Lucio Battisti");
    expect(host.textContent).toContain("Umanamente uomo");
    expect(host.textContent).toContain("3:25");
    expect(host.textContent).toContain("Altro brano");
    expect(host.textContent).toContain("1:05");

    // La ricerca: nessuna chiamata a ogni tasto, una sola dopo il debounce (~250 ms).
    const search = host.querySelector(
      'input[aria-label="Cerca brani nel catalogo"]',
    ) as HTMLInputElement;
    expect(search).not.toBeNull();
    const callsBefore = itemCalls.length;
    act(() => setInputValue(search, "battisti"));
    await flush(80);
    expect(itemCalls.length).toBe(callsBefore);
    await flush(320);
    await flush(40);
    const searched = itemCalls.slice(callsBefore);
    expect(searched.length).toBe(1);
    const params = new URL(searched[0]!, "http://localhost").searchParams;
    expect(params.get("q")).toBe("battisti");
    expect(params.get("kind")).toBe("music");
    expect(host.textContent).toContain("La canzone del sole");
    expect(host.textContent).not.toContain("Altro brano");

    // Ricerca senza risultati: stato vuoto dedicato con il testo cercato.
    act(() => setInputValue(search, "zzz"));
    await flush(420);
    await flush(40);
    expect(host.textContent).toContain('Nessun risultato per "zzz".');
  });

  test("catalogo vuoto: stato vuoto dedicato", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/items?")) return json([]);
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <MusicaPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush();
    const catalogTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Catalogo"),
    )!;
    act(() => (catalogTab as HTMLButtonElement).click());
    await flush();
    expect(host.textContent).toContain("Nessun brano nel catalogo.");
  });
});

describe("pannello Video · dettaglio e trascrizione", () => {
  test("la riga apre il dettaglio con link, trascrizione resa; «Trascrivi» aggiorna il video", async () => {
    let nuovoTrascritto = false;
    const calls: Array<{ method: string; url: string }> = [];
    const videos = () => ({
      videos: [
        {
          id: "v-1",
          instanceId: "inst-media-a",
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
        {
          id: "v-2",
          instanceId: "inst-media-a",
          videoId: "vid-nuovo",
          kind: "video",
          title: "Video nuovo",
          artists: [],
          album: null,
          durationMs: null,
          channelTitle: "Canale Uno",
          thumbnailUrl: null,
          firstSeenAt: NOW,
          transcribed: nuovoTrascritto,
        },
      ],
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      if (url.startsWith("/api/media/videos?")) return json(videos());
      if (
        url.startsWith("/api/media/videos/vid-nuovo/transcribe?") &&
        method === "POST"
      ) {
        nuovoTrascritto = true;
        return json({
          transcript: {
            path: "out/transcripts/vid-nuovo.md",
            language: "it",
            lines: 2,
            chars: 42,
          },
        });
      }
      if (url.startsWith("/api/workspace/file?")) {
        const target = new URL(url, "http://localhost");
        expect(target.searchParams.get("appId")).toBe("media");
        expect(target.searchParams.get("agentId")).toBe("video");
        expect(target.searchParams.get("instanceId")).toBe("inst-media-a");
        const path = target.searchParams.get("path");
        if (path === "out/transcripts/vid-trascritto.md") {
          return text(
            "# Video trascritto\n\n- Video: https://youtu.be/vid-trascritto\n- Canale: Canale Uno\n- Lingua: it\n\n## Trascrizione\n\nCiao a tutti dal video.",
          );
        }
        if (path === "out/transcripts/vid-nuovo.md" && nuovoTrascritto) {
          return text("# Trascrizione nuova\n\nNuovo parlato trascritto.");
        }
        return json({ message: "File non trovato" }, 404);
      }
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <VideoPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush();

    // Scheda Video: le righe sono cliccabili (button).
    const videosTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Video"),
    )!;
    act(() => (videosTab as HTMLButtonElement).click());
    await flush();

    const riga = (titolo: string) =>
      [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(titolo),
      ) as HTMLButtonElement;
    expect(riga("Video trascritto").tagName).toBe("BUTTON");

    // Dettaglio del video già trascritto.
    act(() => riga("Video trascritto").click());
    await flush();

    expect(host.textContent).toContain("Torna ai video");
    expect(host.textContent).toContain("Video trascritto");
    expect(host.textContent).toContain("Canale Uno");
    expect(host.textContent).toContain("trascritto");
    expect(host.textContent).toContain("2026");
    const link = host.querySelector(
      'a[href="https://www.youtube.com/watch?v=vid-trascritto"]',
    ) as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");

    // La trascrizione è letta dal workspace e resa in markdown.
    expect(host.textContent).toContain("Trascrizione");
    expect(host.textContent).toContain("Ciao a tutti dal video.");
    // Una sola intestazione «Trascrizione»: quella della sezione. L'intestazione del
    // documento (`## Trascrizione`) e il preambolo (titolo/link/canale) sono già in cima.
    expect(host.textContent?.match(/Trascrizione/g)).toHaveLength(1);
    expect(host.querySelectorAll("h1").length).toBe(0);
    expect(host.textContent).not.toContain("Lingua: it");
    expect(
      calls.some(
        (c) =>
          c.url.startsWith("/api/workspace/file?") &&
          c.url.includes("vid-trascritto.md"),
      ),
    ).toBe(true);

    // «Torna ai video» riporta all'elenco.
    const back = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Torna ai video"),
    ) as HTMLButtonElement;
    act(() => back.click());
    await flush();
    expect(host.textContent).toContain("Video nuovo");

    // Video non trascritto: niente trascrizione, c'è «Trascrivi».
    act(() => riga("Video nuovo").click());
    await flush();
    expect(host.textContent).toContain("non trascritto");
    expect(host.textContent).not.toContain("Ciao a tutti dal video.");
    const trascrivi = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Trascrivi"),
    ) as HTMLButtonElement;
    expect(trascrivi).toBeDefined();
    expect(calls.some((c) => c.url.includes("/transcribe"))).toBe(false);

    // Click: POST alla rotta, poi il video torna trascritto e la trascrizione compare.
    await act(async () => {
      trascrivi.click();
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe(
      "/api/media/videos/vid-nuovo/transcribe?instance=inst-media-a",
    );
    await flush(60);
    expect(host.textContent).toContain("trascritto");
    expect(host.textContent).toContain("Nuovo parlato trascritto.");
    expect(
      [...host.querySelectorAll("button")].some((b) =>
        b.textContent?.includes("Trascrivi"),
      ),
    ).toBe(false);
  });
});

describe("transcriptBody", () => {
  test("toglie preambolo e intestazione del documento: resta il parlato", () => {
    const doc = [
      "# Titolo del video",
      "",
      "- Video: https://youtu.be/abc",
      "- Canale: Canale Uno",
      "- Lingua: it",
      "",
      "## Trascrizione",
      "",
      "Prima battuta.",
      "Seconda battuta.",
    ].join("\n");
    expect(transcriptBody(doc)).toBe("Prima battuta.\nSeconda battuta.");
  });

  test("senza intestazione «## Trascrizione» il documento resta com'è", () => {
    const doc = "# Trascrizione vecchia\n\nCiao a tutti dal video.";
    expect(transcriptBody(doc)).toBe(doc);
  });
});
