import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { NotificationDto } from "@fuegolab/shared/notifications";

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

async function attendi(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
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

function mockSessionFetch() {
  const mocked = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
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
    if (url.includes("/api/notifications/pending-hitl")) {
      return jsonResponse(200, {
        hitl: [],
        routineRuns: [],
        counts: { hitl: 0, routineRuns: 0 },
        page: { limit: 50, hitlOffset: 0, routineRunsOffset: 0 },
      });
    }
    if (url.includes("/api/notifications")) {
      return jsonResponse(200, { notifications: [], unreadCount: 0 });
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
  test("mostra brand FuegoLAB, saluto utente, tutte le app e naviga al click", async () => {
    mockSessionFetch();
    const { host } = mountLauncher();
    await attendi(40);

    expect(host.textContent).toContain("FuegoLAB");
    expect(host.textContent).toContain("Ciao, Gabriele");
    expect(host.textContent).toContain("Libri");
    expect(host.textContent).toContain("Viaggi");

    const booksBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Libri"),
    );
    expect(booksBtn).toBeDefined();
    click(booksBtn!);
    await attendi(15);

    expect(host.textContent).toContain("destinazione-libri");
  });

  test("apre la palette dei comandi, mostra i pallini non letti per app e apre impostazioni/notifiche", async () => {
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
      await attendi(40);

      // Pallino non lette sulla card dell'app interessata e sul bottone notifiche
      const booksBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Libri"),
      )!;
      expect(booksBtn.textContent).toContain("1 non letta");

      // Trigger palette comandi
      const paletteBtn = host.querySelector('button[aria-label="Palette dei comandi"]')!;
      click(paletteBtn);
      expect(paletteCalls).toBe(1);

      // Dialogo impostazioni: voce «Aspetto» senza i 3 modi né i 6 swatch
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
      expect(settingsDialog?.querySelector('[data-accent]')).toBeNull();

      // Cliccando «Aspetto» si apre il pannello Aspetto
      const aspectBtn = [...settingsDialog!.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Aspetto"),
      )!;
      click(aspectBtn);
      await attendi(20);
      const aspectSheet = document.body.querySelector('[role="dialog"]');
      expect(aspectSheet?.textContent).toContain("Segui il sistema");
      expect(aspectSheet?.textContent).toContain("Scala dei toni");

      // Chiudi pannello Aspetto con Esc, poi apri notifiche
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
