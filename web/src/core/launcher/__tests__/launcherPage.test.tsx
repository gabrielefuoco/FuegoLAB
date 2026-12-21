import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { NotificationDto } from "@fuegolab/shared/notifications";
import type { RecentChatSummary } from "@/core/chat/chatListApi";

// Stesso accorgimento di `notificationsPopup.test.tsx` per Radix Dialog sotto Bun.
const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { AuthProvider, authClient } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider, TooltipProvider } = await import("@/core/ui");
const { UnreadBadgesContext, computeUnreadBadges } = await import(
  "@/core/notifications"
);
const { onOpenCommandPalette } = await import("@/core/command/bus");
const { LauncherPage } = await import("../LauncherPage");
const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;
const originalWindowFetch = window.fetch;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function attendi(ms = 35) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** Attende una condizione della UI invece di scommettere su un ritardo fisso. */
async function attendiFinche(condizione: () => boolean, timeoutMs = 3000) {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await attendi(20);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function mountLauncher(notifications: NotificationDto[] = []) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const badges = computeUnreadBadges(notifications);
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);

  act(() =>
    radice!.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <AuthProvider>
            <UnreadBadgesContext.Provider value={badges}>
              <ThemeProvider>
                <ToastProvider>
                  <TooltipProvider>
                    <Routes>
                      <Route path="/" element={<LauncherPage />} />
                      <Route path="/books" element={<p>destinazione-libri</p>} />
                      <Route
                        path="/books/i/:instanceId/chat/:chatId"
                        element={<p>destinazione-chat-libri</p>}
                      />
                    </Routes>
                  </TooltipProvider>
                </ToastProvider>
              </ThemeProvider>
            </UnreadBadgesContext.Provider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  return { host };
}

interface MockServerOptions {
  initialPins?: string[];
  notifications?: NotificationDto[];
  recentChats?: RecentChatSummary[];
}

function mockSessionFetch(options: MockServerOptions = {}) {
  let pins = [...(options.initialPins ?? [])];
  let notifications = [...(options.notifications ?? [])];
  const recentChats = [...(options.recentChats ?? [])];
  const calls: { method: string; url: string }[] = [];

  const mocked = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url });

    if (url.includes("/get-session")) {
      return jsonResponse(200, {
        session: { id: "s-1", userId: "u-1" },
        user: {
          id: "u-1",
          name: "Gabriele Fuoco",
          email: "gabriele@fuegolab.local",
          accentColor: "fuego",
        },
      });
    }
    if (url.includes("/api/me/pins/")) {
      const appId = decodeURIComponent(url.split("/api/me/pins/")[1] ?? "");
      if (method === "PUT") {
        if (!pins.includes(appId)) pins.push(appId);
        return jsonResponse(200, pins);
      }
      if (method === "DELETE") {
        pins = pins.filter((id) => id !== appId);
        return jsonResponse(200, pins);
      }
    }
    if (url.includes("/api/me/pins")) {
      return jsonResponse(200, pins);
    }
    if (url.includes("/api/chats/recent")) {
      return jsonResponse(200, recentChats);
    }
    if (url.includes("/api/notifications/pending-hitl")) {
      return jsonResponse(200, {
        hitl: [],
        routineRuns: [],
        counts: { hitl: 0, routineRuns: 0 },
        page: { limit: 50, hitlOffset: 0, routineRunsOffset: 0 },
      });
    }
    if (url.includes("/api/notifications/") && url.endsWith("/read") && method === "POST") {
      const id = decodeURIComponent(
        url.split("/api/notifications/")[1]?.replace(/\/read$/, "") ?? "",
      );
      const readAt = new Date().toISOString();
      let updated: NotificationDto | undefined;
      notifications = notifications.map((n) => {
        if (n.id === id) {
          updated = { ...n, readAt };
          return updated;
        }
        return n;
      });
      const unreadCount = notifications.filter((n) => !n.readAt).length;
      return jsonResponse(200, {
        notification: updated ?? {
          id,
          instanceId: "inst-1",
          recipientId: "u-1",
          type: "artifact",
          title: "",
          link: { kind: "app", appId: "books" },
          actorId: null,
          createdAt: readAt,
          readAt,
        },
        unreadCount,
      });
    }
    if (url.includes("/api/notifications")) {
      const unreadCount = notifications.filter((n) => !n.readAt).length;
      return jsonResponse(200, { notifications, unreadCount });
    }
    return jsonResponse(200, {});
  }) as typeof fetch;

  globalThis.fetch = mocked;
  (window as unknown as { fetch: typeof fetch }).fetch = mocked;
  const sessionAtom = (
    authClient as unknown as {
      $store?: { atoms?: { session?: { set: (v: unknown) => void } } };
    }
  ).$store?.atoms?.session;
  sessionAtom?.set({
    data: {
      session: { id: "s-1", userId: "u-1" },
      user: {
        id: "u-1",
        name: "Gabriele Fuoco",
        email: "gabriele@fuegolab.local",
        accentColor: "fuego",
      },
    },
    error: null,
    isPending: false,
    isRefetching: false,
  });

  return { calls };
}

function makeChat(i: number): RecentChatSummary {
  return {
    id: `c-${i}`,
    appId: "books",
    agentId: "librarian",
    instanceId: "inst-books",
    title: `Conversazione #${String(i).padStart(2, "0")}`,
    archived: false,
    lastContextTokens: null,
    pendingCount: i === 1 ? 1 : 0,
    updatedAt: new Date(Date.UTC(2026, 11, 21, 10, 60 - i)).toISOString(),
  };
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  (window as unknown as { fetch: typeof fetch }).fetch = originalWindowFetch;
  const sessionAtom = (
    authClient as unknown as {
      $store?: { atoms?: { session?: { set: (v: unknown) => void } } };
    }
  ).$store?.atoms?.session;
  sessionAtom?.set({
    data: null,
    error: null,
    isPending: false,
    isRefetching: false,
  });
});

describe("LauncherPage", () => {
  test("mostra brand FuegoLAB, saluto utente, stato vuoto Fissati e naviga dalla directory", async () => {
    mockSessionFetch();
    const { host } = mountLauncher();
    await attendiFinche(() => host.textContent?.includes("Ciao, Gabriele") ?? false);

    expect(host.textContent).toContain("FuegoLAB");
    expect(host.textContent).toContain("Ciao, Gabriele");
    expect(host.textContent).toContain("Fissati · 0");
    expect(host.textContent).toContain("Nessuna app fissata: usa il pin nella lista qui sotto");
    expect(host.textContent).toContain("Libri");
    expect(host.textContent).toContain("Viaggi");

    // Header senza riquadri (nessun bg-surface / ring-1 / shadow-soft sui bottoni header)
    const headerButtons = [...host.querySelectorAll("header button")];
    expect(headerButtons.length).toBe(3);
    for (const btn of headerButtons) {
      expect(btn.className).not.toContain("bg-surface");
      expect(btn.className).not.toContain("ring-1");
      expect(btn.className).not.toContain("shadow-soft");
    }

    const booksBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Libri"),
    );
    expect(booksBtn).toBeDefined();
    click(booksBtn!);
    await attendi(15);

    expect(host.textContent).toContain("destinazione-libri");
  });

  test("banner Ultimo completato: mostra solo artifact non letta, × segna letta, Apri naviga", async () => {
    const notifications: NotificationDto[] = [
      {
        id: "n-mention",
        instanceId: "inst-books",
        recipientId: "u-1",
        type: "mention",
        title: "Menzione da ignorare nel banner",
        link: { kind: "app", appId: "books" },
        actorId: "u-2",
        createdAt: "2026-12-21T12:00:00.000Z",
        readAt: null,
      },
      {
        id: "n-art-old",
        instanceId: "inst-books",
        recipientId: "u-1",
        type: "artifact",
        title: "Artefatto precedente",
        link: { kind: "app", appId: "books" },
        actorId: null,
        createdAt: "2026-12-21T09:00:00.000Z",
        readAt: null,
      },
      {
        id: "n-art-new",
        instanceId: "inst-books",
        recipientId: "u-1",
        type: "artifact",
        title: "Rassegna del giorno pronta",
        link: { kind: "app", appId: "books" },
        actorId: null,
        createdAt: "2026-12-21T11:00:00.000Z",
        readAt: null,
      },
    ];
    const { calls } = mockSessionFetch({ notifications });
    const { host } = mountLauncher(notifications);
    await attendiFinche(() => (host.textContent ?? "").includes("Ultimo completato"));

    expect(host.textContent).toContain("Ultimo completato");
    expect(host.textContent).toContain("Rassegna del giorno pronta");
    expect(host.textContent).not.toContain("Menzione da ignorare nel banner");

    // × segna letta la più recente -> spunta la precedente
    const dismissBtn = host.querySelector('button[aria-label="Segna come letta e chiudi"]')!;
    click(dismissBtn);
    await attendi(400);
    expect(
      calls.some((c) => c.method === "POST" && c.url.includes("/api/notifications/n-art-new/read")),
    ).toBe(true);
    expect(host.textContent).toContain("Artefatto precedente");

    // Apri -> segna letta e naviga
    const banner = host.querySelector('section[aria-label="Ultimo completato"]')!;
    const openBtn = [...banner.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Apri"),
    )!;
    click(openBtn);
    await attendiFinche(() => (host.textContent ?? "").includes("destinazione-libri"));
    expect(
      calls.some((c) => c.method === "POST" && c.url.includes("/api/notifications/n-art-old/read")),
    ).toBe(true);
    expect(host.textContent).toContain("destinazione-libri");
  });

  test("pin/unpin sincronizzati fra directory e Fissati (modalità Modifica)", async () => {
    const { calls } = mockSessionFetch({ initialPins: ["briefing"] });
    const { host } = mountLauncher();
    await attendi(45);

    expect(host.textContent).toContain("Fissati · 1");

    // Fissa Libri dalla directory
    const pinBooksBtn = host.querySelector('button[aria-label="Fissa Libri"]')!;
    expect(pinBooksBtn.getAttribute("aria-pressed")).toBe("false");
    click(pinBooksBtn);
    await attendi(40);

    expect(
      calls.some((c) => c.method === "PUT" && c.url.includes("/api/me/pins/books")),
    ).toBe(true);
    expect(host.textContent).toContain("Fissati · 2");
    expect(
      host.querySelector('button[aria-label="Togli Libri dai fissati"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Attiva modalità Modifica e togli Libri dalla tile
    const editBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Modifica",
    )!;
    click(editBtn);
    await attendi(15);

    const pinnedSection = host.querySelector('section[aria-label="Fissati · 2"]')!;
    const tileUnpinBtn = pinnedSection.querySelector('button[aria-label="Togli Libri dai fissati"]')!;
    click(tileUnpinBtn);
    await attendi(40);

    expect(
      calls.some((c) => c.method === "DELETE" && c.url.includes("/api/me/pins/books")),
    ).toBe(true);
    expect(host.textContent).toContain("Fissati · 1");
    expect(host.querySelector('button[aria-label="Fissa Libri"]')?.getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  test("chat recenti: 4 visibili, Tutte espande in linea fino a 10 e click naviga", async () => {
    const recentChats = Array.from({ length: 12 }, (_, idx) => makeChat(idx + 1));
    mockSessionFetch({ recentChats });
    const { host } = mountLauncher();
    await attendi(45);

    const section = host.querySelector('section[aria-label="Chat recenti"]')!;
    expect(section.querySelectorAll("li").length).toBe(4);
    expect(section.textContent).toContain("Conversazione #01");
    expect(section.textContent).not.toContain("Conversazione #05");

    const showAllBtn = [...section.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Tutte",
    )!;
    click(showAllBtn);
    await attendi(15);

    expect(section.querySelectorAll("li").length).toBe(10);
    expect(section.textContent).toContain("Conversazione #10");
    expect(section.textContent).not.toContain("Conversazione #11");

    const firstChatBtn = section.querySelector("li button")!;
    click(firstChatBtn);
    await attendi(15);
    expect(host.textContent).toContain("destinazione-chat-libri");
  });

  test("filtra la directory App con UnderlineTabs categorie", async () => {
    mockSessionFetch();
    const { host } = mountLauncher();
    await attendi(45);

    const tablist = host.querySelector('[role="tablist"][aria-label="Categorie app"]')!;
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.replace(/\d+/g, "").trim())).toEqual([
      "Tutti",
      "Quotidiano",
      "Conoscenza",
      "Vita",
      "Strumenti",
    ]);

    const conoscenzaTab = tabs.find((tab) => tab.textContent?.includes("Conoscenza"))!;
    click(conoscenzaTab);
    await attendi(15);

    expect(conoscenzaTab.getAttribute("aria-selected")).toBe("true");
  });

  test("apre la palette dei comandi, mostra i pallini non letti e apre impostazioni/Aspetto/notifiche", async () => {
    mockSessionFetch();
    let paletteCalls = 0;
    const unsub = onOpenCommandPalette(() => {
      paletteCalls += 1;
    });

    try {
      const notifications: NotificationDto[] = [
        {
          id: "n-1",
          instanceId: "inst-books",
          recipientId: "u-1",
          type: "mention",
          title: "Nuovo libro consigliato",
          link: { kind: "app", appId: "books" },
          actorId: null,
          createdAt: "2026-12-20T10:00:00.000Z",
          readAt: null,
        },
        {
          id: "n-2",
          instanceId: "inst-briefing",
          recipientId: "u-1",
          type: "artifact",
          title: "Briefing pronto",
          link: { kind: "app", appId: "briefing" },
          actorId: null,
          createdAt: "2026-12-20T10:01:00.000Z",
          readAt: null,
        },
      ];

      const { host } = mountLauncher(notifications);
      await attendi(45);

      const booksBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Libri"),
      )!;
      expect(booksBtn.textContent).toContain("1 non letta");

      const paletteBtn = host.querySelector('button[aria-label="Palette dei comandi"]')!;
      click(paletteBtn);
      expect(paletteCalls).toBe(1);

      const settingsBtn = host.querySelector('button[aria-label="Impostazioni"]')!;
      click(settingsBtn);
      await attendi(20);
      const settingsDialog = document.body.querySelector('[role="dialog"]');
      expect(settingsDialog?.textContent).toContain("Gabriele Fuoco · gabriele@fuegolab.local");
      expect(settingsDialog?.textContent).toContain("Aspetto");
      expect(settingsDialog?.textContent).not.toContain("Tema");
      expect(settingsDialog?.textContent).not.toContain("Fuego");
      expect(settingsDialog?.textContent).not.toContain("Verde");
      expect(settingsDialog?.textContent).not.toContain("Sistema");
      expect(settingsDialog?.querySelector("[data-accent]")).toBeNull();

      const aspectBtn = [...settingsDialog!.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Aspetto"),
      )!;
      click(aspectBtn);
      await attendi(20);
      const aspectSheet = document.body.querySelector('[role="dialog"]');
      expect(aspectSheet?.textContent).not.toContain("Segui il sistema");
      expect(aspectSheet?.textContent).toContain("Scala dei toni");

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      await attendi(15);

      const notifBtn = host.querySelector('button[aria-label="Notifiche, 2 non lette"]')!;
      click(notifBtn);
      await attendi(20);
      const notifDialog = document.body.querySelector('[role="dialog"]');
      expect(notifDialog?.textContent).toContain("Notifiche");
    } finally {
      unsub();
    }
  });
});
