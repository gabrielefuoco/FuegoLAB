import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { MusicaPanelView } from "../MusicaPanel";
import { SessionPanel } from "../SessionPanel";
import { VideoPanelView } from "../VideoPanel";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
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
      <MemoryRouter initialEntries={["/media/i/inst-media-a"]}>
        <QueryClientProvider client={qc}>
          <ToastProvider>
            {nodo}
            <LocationProbe />
          </ToastProvider>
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

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("pannello Musica", () => {
  test("raccolte con brani, coda delle proposte cliccabile, sessione morta in avviso", async () => {
    const now = "2026-12-17T10:00:00.000Z";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/collections?")) {
        return json([
          {
            id: "col-1",
            instanceId: "inst-media-a",
            name: "Serate",
            description: null,
            remotePlaylistId: "PL-123",
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "col-2",
            instanceId: "inst-media-a",
            name: "Locali",
            description: null,
            remotePlaylistId: null,
            createdAt: now,
            updatedAt: now,
          },
        ]);
      }
      if (url.startsWith("/api/media/collections/col-1/items?")) {
        return json([
          {
            id: "ci-1",
            instanceId: "inst-media-a",
            collectionId: "col-1",
            videoId: "vid-1",
            position: 0,
            addedAt: now,
          },
          {
            id: "ci-2",
            instanceId: "inst-media-a",
            collectionId: "col-1",
            videoId: "vid-2",
            position: 1,
            addedAt: now,
          },
        ]);
      }
      if (url.startsWith("/api/media/collections/col-2/items?")) {
        return json([]);
      }
      if (url.startsWith("/api/media/items?")) {
        return json([
          {
            id: "i-1",
            instanceId: "inst-media-a",
            videoId: "vid-1",
            kind: "music",
            title: "La canzone del sole",
            artists: ["Lucio Battisti"],
            album: null,
            durationMs: 205_000,
            channelTitle: null,
            thumbnailUrl: null,
            firstSeenAt: now,
          },
          {
            id: "i-2",
            instanceId: "inst-media-a",
            videoId: "vid-2",
            kind: "music",
            title: "Altro brano",
            artists: ["Artista Due"],
            album: null,
            durationMs: 65_000,
            channelTitle: null,
            thumbnailUrl: null,
            firstSeenAt: now,
          },
        ]);
      }
      if (url.startsWith("/api/media/proposals?")) {
        return json({
          proposals: [
            {
              id: "prop-1",
              chatId: "chat-9",
              actionType: "media.collection",
              payload: { operation: "create", name: "Estate" },
              createdAt: now,
            },
          ],
        });
      }
      if (url.startsWith("/api/media/ytm/status?")) {
        return json({
          state: "morta",
          live: false,
          updatedAt: null,
          checkedAt: now,
          command: "bun run ytm-login -- --instance inst-media-a",
          message: "Sessione scaduta",
        });
      }
      return json({});
    }) as typeof fetch;

    const host = monta(
      <MusicaPanelView
        instanceId="inst-media-a"
        instanceName="I miei media"
        role="owner"
      />,
    );
    await flush();

    // Il pannello si apre sul Catalogo: si passa alle Raccolte.
    const collectionsTab = [...host.querySelectorAll('button[role="tab"]')].find(
      (b) => b.textContent?.includes("Raccolte"),
    )!;
    act(() => (collectionsTab as HTMLButtonElement).click());
    await flush();

    // Raccolte: nome, numero di brani, id remoto quando c'è.
    expect(host.textContent).toContain("Serate");
    expect(host.textContent).toContain("2 brani");
    expect(host.textContent).toContain("PL-123");
    expect(host.textContent).toContain("Locali");
    expect(host.textContent).toContain("0 brani");

    // Sessione morta: avviso chiaro in cima (role=alert).
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Sessione YouTube Music scaduta");

    // La raccolta si espande e si leggono i brani: titolo, artista, durata.
    const serate = [...host.querySelectorAll("button[aria-expanded]")].find((b) =>
      b.textContent?.includes("Serate"),
    )!;
    expect(serate.getAttribute("aria-expanded")).toBe("false");
    act(() => (serate as HTMLButtonElement).click());
    await flush();
    expect(host.textContent).toContain("La canzone del sole");
    expect(host.textContent).toContain("Lucio Battisti");
    expect(host.textContent).toContain("3:25");
    expect(host.textContent).toContain("Altro brano");
    expect(host.textContent).toContain("1:05");

    // Coda delle proposte: la stessa riga della card HITL, cliccabile → chat.
    const queueTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("In coda"),
    )!;
    act(() => (queueTab as HTMLButtonElement).click());
    await flush();
    expect(host.textContent).toContain("Nuova raccolta");
    expect(host.textContent).toContain("Estate");
    const proposalRow = [...host.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("Nuova raccolta"),
    )!;
    act(() => proposalRow.click());
    await flush();
    expect(host.querySelector('[data-testid="location"]')!.textContent).toBe(
      "/media/i/inst-media-a/chat/chat-9",
    );

    // Scheda Sessione (impostazioni): stato e comando per rinnovarla.
    const sessionTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Sessione"),
    )!;
    act(() => (sessionTab as HTMLButtonElement).click());
    await flush();
    expect(host.textContent).toContain("Sessione YouTube Music");
    expect(host.textContent).toContain("morta");
    expect(host.textContent).toContain("bun run ytm-login -- --instance inst-media-a");
  });

  test("nella Coda entra anche lo spunto del video, e la riga apre la chat del video", async () => {
    const now = "2026-12-17T10:00:00.000Z";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/proposals?")) {
        return json({
          proposals: [
            {
              id: "spunto-1",
              chatId: "chat-video-7",
              actionType: "media.music_proposal",
              payload: {
                origin: "video",
                videoId: "vidCiao001",
                videoTitle: "Ciao dal canale",
                artists: ["Lucio Battisti"],
                tracks: [
                  { artist: "Lucio Battisti", title: "La canzone del sole" },
                ],
                note: "Nominato nella trascrizione del video",
              },
              createdAt: now,
              originAgent: "video",
            },
          ],
        });
      }
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <MusicaPanelView
        instanceId="inst-media-a"
        instanceName="I miei media"
        role="owner"
      />,
    );
    await flush();

    const queueTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("In coda"),
    )!;
    // Lo spunto conta nel badge della coda come le altre proposte.
    expect(queueTab.textContent).toContain("1");
    act(() => (queueTab as HTMLButtonElement).click());
    await flush();

    // L'etichetta dice da dove viene: uno spunto del video, non una modifica del musica.
    expect(host.textContent).toContain("Spunto dal video");
    expect(host.textContent).toContain("Ciao dal canale");
    expect(host.textContent).toContain("Lucio Battisti");

    const spuntoRow = [...host.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("Spunto dal video"),
    )!;
    expect(spuntoRow.getAttribute("aria-label")).toContain("Ciao dal canale");
    expect(spuntoRow.getAttribute("aria-label")).toContain("Apri la chat");
    act(() => (spuntoRow as HTMLButtonElement).click());
    await flush();
    // La chat è quella che ha scritto la proposta (del video): l'URL non nomina l'agente,
    // il guscio lo ricava da `chat.agentId`.
    expect(host.querySelector('[data-testid="location"]')!.textContent).toBe(
      "/media/i/inst-media-a/chat/chat-video-7",
    );
  });

  test("il membro non titolare non vede l'avviso di sessione e nella scheda Sessione legge il limite", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/ytm/status?")) {
        return json({ message: "Solo il titolare" }, 403);
      }
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <MusicaPanelView
        instanceId="inst-media-a"
        instanceName="Condivisa"
        role="member"
      />,
    );
    await flush();
    expect(host.querySelector('[role="alert"]')).toBeNull();

    const sessionTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Sessione"),
    )!;
    act(() => (sessionTab as HTMLButtonElement).click());
    await flush();
    expect(host.textContent).toContain("Solo il titolare");
    expect(host.textContent).toContain("Condivisa");
  });
});

describe("pannello Video", () => {
  test("canali: aggiungi con URL/handle, attiva/spegni, rimuovi; video con «trascritto»", async () => {
    const now = "2026-12-15T09:00:00.000Z";
    let channels: Array<{
      id: string;
      instanceId: string;
      name: string;
      channelId: string;
      url: string | null;
      active: boolean;
      addedAt: string;
    }> = [
      {
        id: "ch-1",
        instanceId: "inst-media-a",
        name: "Canale Uno",
        channelId: "UC-uno",
        url: null,
        active: true,
        addedAt: now,
      },
      {
        id: "ch-2",
        instanceId: "inst-media-a",
        name: "Canale Due",
        channelId: "UC-due",
        url: null,
        active: false,
        addedAt: now,
      },
    ];
    const calls: Array<{ method: string; url: string; body: unknown }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ method, url, body });
      if (url.startsWith("/api/media/channels?") && method === "GET") {
        return json(channels);
      }
      if (url.startsWith("/api/media/channels?") && method === "POST") {
        const created = {
          id: "ch-3",
          instanceId: "inst-media-a",
          name: "Canale Risolto",
          channelId: "UC-tre",
          url: "https://www.youtube.com/channel/UC-tre",
          active: true,
          addedAt: now,
        };
        channels = [...channels, created];
        return json(created, 201);
      }
      if (url.startsWith("/api/media/channels/ch-1") && method === "PATCH") {
        channels = channels.map((c) =>
          c.id === "ch-1" ? { ...c, active: Boolean(body?.active) } : c,
        );
        return json(channels.find((c) => c.id === "ch-1"));
      }
      if (url.startsWith("/api/media/channels/ch-2") && method === "DELETE") {
        channels = channels.filter((c) => c.id !== "ch-2");
        return json({ ok: true });
      }
      if (url.startsWith("/api/media/videos?")) {
        return json({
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
              firstSeenAt: now,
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
              firstSeenAt: now,
              transcribed: false,
            },
          ],
        });
      }
      return json({});
    }) as typeof fetch;

    const host = monta(
      <VideoPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush();

    expect(host.textContent).toContain("Canale Uno");
    expect(host.textContent).toContain("Seguito");
    expect(host.textContent).toContain("Canale Due");
    expect(host.textContent).toContain("Spento");

    // Aggiungi un canale con URL o handle.
    const input = host.querySelector(
      'input[aria-label="URL o handle del canale"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    act(() => setInputValue(input, "@canale"));
    await flush(5);
    const form = input.closest("form")!;
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ url: "@canale" });
    expect(host.textContent).toContain("Canale Risolto");

    // Spegni «Canale Uno»: PATCH con active false e la riga si aggiorna.
    const toggle = host.querySelector(
      'button[aria-label="Attiva o spegni Canale Uno"]',
    ) as HTMLButtonElement;
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toEqual({ active: false });
    expect(
      host
        .querySelector('button[aria-label="Attiva o spegni Canale Uno"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("false");

    // Rimuovi «Canale Due»: due tocchi (cestino → conferma).
    const remove = host.querySelector(
      'button[aria-label="Rimuovi il canale Canale Due"]',
    ) as HTMLButtonElement;
    act(() => remove.click());
    await flush(5);
    const confirm = [...host.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("Conferma eliminazione"),
    );
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm!.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(host.textContent).not.toContain("Canale Due");

    // Scheda Video: titolo, canale, data, «trascritto» sì/no.
    const videosTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Video"),
    )!;
    await act(async () => {
      (videosTab as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(host.textContent).toContain("Video trascritto");
    expect(host.textContent).toContain("Video nuovo");
    expect(host.textContent).toContain("trascritto");
    expect(host.textContent).toContain("non trascritto");
    expect(host.textContent).toContain("Canale Uno");
    expect(host.textContent).toContain("2026");
  });
});

describe("pannello Sessione", () => {
  test("«Controlla ora» avvia una sola GET /api/media/ytm/status anche su click ravvicinati", async () => {
    let statusCalls = 0;
    const pending: Array<(res: Response) => void> = [];
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/ytm/status?")) {
        statusCalls += 1;
        if (statusCalls === 1) {
          return Promise.resolve(
            json({
              state: "viva",
              live: true,
              updatedAt: "2026-12-17T10:00:00.000Z",
              checkedAt: "2026-12-17T10:05:00.000Z",
              command: "bun run ytm-login -- --instance inst-media-a",
            }),
          );
        }
        return new Promise<Response>((resolve) => {
          pending.push(resolve);
        });
      }
      return Promise.resolve(json([]));
    }) as unknown as typeof fetch;

    const host = monta(
      <SessionPanel
        instanceId="inst-media-a"
        instanceName="I miei media"
        role="owner"
      />,
    );
    await flush();
    expect(statusCalls).toBe(1);

    const button = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Controlla ora"),
    )!;
    act(() => {
      button.click();
      button.click();
    });
    await flush();
    expect(statusCalls).toBe(2);

    pending.shift()?.(
      json({
        state: "viva",
        live: true,
        updatedAt: "2026-12-17T10:00:00.000Z",
        checkedAt: "2026-12-17T10:06:00.000Z",
        command: "bun run ytm-login -- --instance inst-media-a",
      }),
    );
    await flush();
    expect(statusCalls).toBe(2);
  });
});

describe("stati di caricamento senza flash vuoto", () => {
  test("Canali e Raccolte mostrano lo skeleton mentre caricano", async () => {
    globalThis.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;

    const videoHost = monta(
      <VideoPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush(10);
    expect(videoHost.querySelector('[role="status"]')).not.toBeNull();
    expect(videoHost.textContent).not.toContain("Nessun canale");

    act(() => radice?.unmount());
    radice = null;

    const musicHost = monta(
      <MusicaPanelView
        instanceId="inst-media-a"
        instanceName="I miei media"
        role="owner"
      />,
    );
    const tablist = musicHost.querySelector('[role="tablist"]')!;
    expect(tablist.className).toContain("[&>button]:flex-auto");
    expect(tablist.className).toContain("gap-px");
    expect(tablist.className).toContain("[&>button]:px-1.5");
    const collectionsTab = [
      ...musicHost.querySelectorAll('button[role="tab"]'),
    ].find((b) => b.textContent?.includes("Raccolte")) as HTMLButtonElement;
    act(() => collectionsTab.click());
    await flush(10);
    expect(musicHost.querySelector('[role="status"]')).not.toBeNull();
    expect(musicHost.textContent).not.toContain("Nessuna raccolta");
  });
});
