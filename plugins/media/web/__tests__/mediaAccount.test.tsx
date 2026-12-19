import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  clearArtifactDraft,
  getArtifactDraft,
} from "@/core/artifacts/chatDraft";
import { ToastProvider } from "@/core/ui";
import { MusicaPanelView } from "../MusicaPanel";
import { VideoPanelView } from "../VideoPanel";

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
      <MemoryRouter initialEntries={["/media/i/inst-media-a"]}>
        <QueryClientProvider client={qc}>
          <ToastProvider>{nodo}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

async function flush(ms = 35) {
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

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  clearArtifactDraft();
});

describe("Media · Account tab (Musica)", () => {
  test("mostra stato account, piaciuti, playlist 2x2 con menu azioni via bozza, iscritti e cronologia", async () => {
    const writes: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (method !== "GET") writes.push({ method, url });

      if (url.startsWith("/api/media/account/playlists?")) {
        return json({
          playlists: [
            {
              id: "PL-jazz",
              title: "Jazz QA",
              description: "Solo jazz",
              privacy: "PUBLIC",
              itemCount: 3,
              thumbnails: [
                "https://img.example/1.jpg",
                "https://img.example/2.jpg",
                "https://img.example/3.jpg",
                "https://img.example/4.jpg",
              ],
              editable: true,
            },
            {
              id: "PL-priv",
              title: "Notturni",
              description: null,
              privacy: "PRIVATE",
              itemCount: 1,
              thumbnails: [],
              editable: true,
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/liked-songs?")) {
        return json({
          items: [
            {
              videoId: "song-1",
              title: "So What",
              artists: ["Miles Davis"],
              album: "Kind of Blue",
              thumbUrl: "https://img.example/so-what.jpg",
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/subscriptions?")) {
        return json({
          items: [
            {
              channelId: "UC-ted",
              name: "TED-Ed",
              thumbUrl: "https://img.example/ted.jpg",
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/history?")) {
        return json({
          items: [
            {
              videoId: "hist-1",
              title: "Blue in Green",
              artists: ["Bill Evans"],
              album: "Kind of Blue",
              thumbUrl: null,
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account?")) {
        return json({
          music: { connected: true, state: "viva", accountName: "Gabriele" },
          video: { connected: true, state: "viva" },
        });
      }
      if (url.startsWith("/api/media/ytm/status?")) {
        return json({
          state: "viva",
          live: true,
          updatedAt: null,
          checkedAt: "2026-12-19T08:00:00.000Z",
          command: "bun run ytm-login -- --instance inst-media-a",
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

    // Card account
    expect(host.textContent).toContain("Gabriele");
    expect(host.textContent).toContain("YouTube Music attivo · YouTube collegato");

    // Piaciuti, playlist, iscritti, cronologia
    expect(host.textContent).toContain("So What");
    expect(host.textContent).toContain("Miles Davis");
    expect(host.textContent).toContain("Jazz QA");
    expect(host.textContent).toContain("3 brani");
    expect(host.textContent).toContain("Pubblica");
    expect(host.textContent).toContain("Notturni");
    expect(host.textContent).toContain("1 brano");
    expect(host.textContent).toContain("Privata");
    expect(host.textContent).toContain("TED-Ed");
    expect(host.textContent).toContain("Blue in Green");
    expect(host.textContent).toContain("Bill Evans");

    // Mosaico 2x2: 4 immagini sulla prima playlist
    const imgs = [...host.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(imgs).toContain("https://img.example/1.jpg");
    expect(imgs).toContain("https://img.example/4.jpg");

    // Card dashed "+ Crea una playlist" riempie la bozza senza scritture dirette
    const createCard = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Crea una playlist"),
    ) as HTMLButtonElement;
    expect(createCard).toBeDefined();
    act(() => createCard.click());
    expect(getArtifactDraft()?.text).toContain("Crea una nuova playlist privata");

    // Menu kebab sulla playlist Jazz QA → Rinomina riempie la bozza
    const menuBtn = host.querySelector(
      'button[aria-label="Azioni per la playlist Jazz QA"]',
    ) as HTMLButtonElement;
    expect(menuBtn).not.toBeNull();
    act(() => menuBtn.click());
    await flush(10);
    const renameBtn = [...host.querySelectorAll('[role="menuitem"]')].find((b) =>
      b.textContent?.includes("Rinomina"),
    ) as HTMLButtonElement;
    expect(renameBtn).toBeDefined();
    act(() => renameBtn.click());
    expect(getArtifactDraft()?.text).toContain("Rinomina la playlist «Jazz QA»");
    expect(writes).toEqual([]);

    // «Gestisci» porta alla tab Sessione
    const manageBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Gestisci"),
    ) as HTMLButtonElement;
    act(() => manageBtn.click());
    await flush();
    expect(host.textContent).toContain("Sessione YouTube Music");
  });

  test("errore sessione 409/503 mostra stato chiaro con CTA «Rinnova la sessione»", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/account/playlists?")) {
        return json({ message: "Sessione YouTube Music assente" }, 409);
      }
      if (url.startsWith("/api/media/account/liked-songs?")) {
        return json({ message: "Sessione YouTube Music assente" }, 409);
      }
      if (url.startsWith("/api/media/account?")) {
        return json({
          music: { connected: false, state: "assente", accountName: null },
          video: { connected: false, state: "assente" },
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

    expect(host.textContent).toContain("Sessione YouTube Music assente");
    expect(host.textContent).toContain("bun run ytm-login -- --instance inst-media-a");
    const renewBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rinnova la sessione"),
    ) as HTMLButtonElement;
    expect(renewBtn).toBeDefined();
    act(() => renewBtn.click());
    await flush();
    expect(host.textContent).toContain("Sessione YouTube Music");
  });

  test("stato vuoto playlist mostra «Nessuna playlist nell'account»", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/account?")) {
        return json({
          music: { connected: true, state: "viva", accountName: "Gabriele" },
          video: { connected: true, state: "viva" },
        });
      }
      if (url.startsWith("/api/media/account/playlists?")) {
        return json({ playlists: [] });
      }
      if (url.startsWith("/api/media/account/")) {
        return json({ items: [] });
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
    expect(host.textContent).toContain("Nessuna playlist nell'account");
  });

  test("B2/B6/B7/B8: menu overlay mantiene absolute, tap-target, stato account non troncato e mosaico senza riquadri finti", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/account?")) {
        return json({
          music: { connected: true, state: "viva", accountName: "Gabriele" },
          video: { connected: true, state: "viva" },
        });
      }
      if (url.startsWith("/api/media/account/playlists?")) {
        return json({
          playlists: [
            {
              id: "PL-one",
              title: "Solo Una",
              description: null,
              privacy: null,
              itemCount: 5,
              thumbnails: ["https://img.example/only-one.jpg"],
              editable: true,
            },
            {
              id: "PL-two",
              title: "Due Cover",
              description: null,
              privacy: null,
              itemCount: 2,
              thumbnails: [
                "https://img.example/two-a.jpg",
                "https://img.example/two-b.jpg",
              ],
              editable: false,
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/liked-songs?")) {
        return json({
          items: [
            {
              videoId: "song-1",
              title: "So What",
              artists: ["Miles Davis"],
              album: null,
              thumbUrl: "https://img.example/so-what.jpg",
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/")) {
        return json({ items: [] });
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

    // B2: il wrapper del bottone overlay ha `absolute` e NON `relative` (che vincerebbe nel CSS)
    const playlistMenuBtn = host.querySelector(
      'button[aria-label="Azioni per la playlist Solo Una"]',
    ) as HTMLButtonElement;
    expect(playlistMenuBtn).not.toBeNull();
    const playlistMenuWrapper = playlistMenuBtn.parentElement!;
    expect(playlistMenuWrapper.className.split(/\s+/)).toContain("absolute");
    expect(playlistMenuWrapper.className.split(/\s+/)).not.toContain("relative");

    const trackMenuBtn = host.querySelector(
      'button[aria-label="Azioni per So What"]',
    ) as HTMLButtonElement;
    expect(trackMenuBtn).not.toBeNull();
    const trackMenuWrapper = trackMenuBtn.parentElement!;
    expect(trackMenuWrapper.className.split(/\s+/)).toContain("absolute");
    expect(trackMenuWrapper.className.split(/\s+/)).not.toContain("relative");

    // B7: i bottoni menu hanno `tap-target` e `tap-target-square` (44px touch via ::after)
    expect(playlistMenuBtn.className).toContain("tap-target");
    expect(playlistMenuBtn.className).toContain("tap-target-square");
    expect(trackMenuBtn.className).toContain("tap-target");
    expect(trackMenuBtn.className).toContain("tap-target-square");

    // B6: stato account leggibile senza `truncate`
    const statusText = [...host.querySelectorAll("span")].find((el) =>
      el.textContent?.includes("YouTube Music attivo"),
    );
    expect(statusText).toBeDefined();
    expect(statusText!.className).not.toContain("truncate");

    // B8: mosaico con 1 thumbnail non crea celle segnaposto finte; 2 thumbnails usa griglia 2x1
    const cards = [...host.querySelectorAll("article")];
    const oneCard = cards.find((c) => c.textContent?.includes("Solo Una"))!;
    const oneMosaic = oneCard.querySelector(".aspect-square")!;
    expect(oneMosaic.querySelectorAll("img").length).toBe(1);
    expect(oneMosaic.querySelectorAll('[aria-hidden="true"]').length).toBe(0);

    const twoCard = cards.find((c) => c.textContent?.includes("Due Cover"))!;
    const twoMosaic = twoCard.querySelector(".aspect-square")!;
    expect(twoMosaic.querySelectorAll("img").length).toBe(2);
    expect(twoMosaic.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
  });
});

describe("Media · Account tab (Video)", () => {
  test("mostra Piaciuti nei video e Guarda dopo con azioni bozza, nasconde cronologia se 404", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/media/account/video/liked?")) {
        return json({
          items: [
            {
              videoId: "yt-1",
              title: "How to walk correctly",
              thumbUrl: "https://img.example/yt-1.jpg",
              channelTitle: "TED-Ed",
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/video/watch-later?")) {
        return json({
          items: [
            {
              videoId: "yt-2",
              title: "Why does a microphone go eee",
              thumbUrl: "https://img.example/yt-2.jpg",
              channelTitle: "TED-Ed",
            },
          ],
        });
      }
      if (url.startsWith("/api/media/account/video/history?")) {
        return json({ message: "Not found" }, 404);
      }
      if (url.startsWith("/api/media/account?")) {
        return json({
          music: { connected: true, state: "viva" },
          video: { connected: true, state: "viva" },
        });
      }
      return json([]);
    }) as typeof fetch;

    const host = monta(
      <VideoPanelView instanceId="inst-media-a" instanceName="I miei media" />,
    );
    await flush();

    const accountTab = [...host.querySelectorAll('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Account"),
    ) as HTMLButtonElement;
    expect(accountTab).toBeDefined();
    act(() => accountTab.click());
    await flush();

    expect(host.textContent).toContain("Piaciuti nei video");
    expect(host.textContent).toContain("How to walk correctly");
    expect(host.textContent).toContain("Guarda dopo");
    expect(host.textContent).toContain("Why does a microphone go eee");
    // Rotta cronologia video 404 -> sezione nascosta
    expect(host.textContent).not.toContain("Cronologia di YouTube");

    const menuBtn = host.querySelector(
      'button[aria-label="Azioni per Why does a microphone go eee"]',
    ) as HTMLButtonElement;
    act(() => menuBtn.click());
    await flush(10);
    const removeWatchLater = [...host.querySelectorAll('[role="menuitem"]')].find((b) =>
      b.textContent?.includes("Togli da Guarda dopo"),
    ) as HTMLButtonElement;
    expect(removeWatchLater).toBeDefined();
    act(() => removeWatchLater.click());
    expect(getArtifactDraft()?.text).toContain(
      "Togli «Why does a microphone go eee» da Guarda dopo",
    );
  });
});
