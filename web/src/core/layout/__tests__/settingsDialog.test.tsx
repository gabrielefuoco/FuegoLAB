import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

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

const { SettingsDialog } = await import("../SettingsDialog");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme");
const { ToastProvider } = await import("@/core/ui");
const { MemoryRouter } = await import("react-router-dom");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { ANON_USER, instancesKeys } = await import("@/core/data");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function risposta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(
  nodo: React.ReactNode,
  client?: InstanceType<typeof QueryClient>,
) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>{nodo}</ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

async function attendi(ms = 25) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function bottonePerTesto(radiceEl: Element, testo: string): HTMLButtonElement {
  const trovato = [...radiceEl.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone "${testo}" non trovato`);
  return trovato;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const PREFS = {
  preferences: [
    { type: "mention", enabled: true },
    { type: "artifact", enabled: true },
    { type: "hitl", enabled: true },
    { type: "member", enabled: true },
    { type: "agent", enabled: true },
  ],
};

describe("SettingsDialog", () => {
  test("distingue le righe navigabili (chevron) da quelle informative (senza chevron né opacity-60)", async () => {
    globalThis.fetch = (async () =>
      risposta(200, PREFS)) as unknown as typeof fetch;
    let openedFiles = 0;
    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Coach"
        agentHasWorkspace
        archivedCount={2}
        onOpenFiles={() => {
          openedFiles += 1;
        }}
      />,
    );
    await attendi(30);

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.innerHTML).not.toContain("opacity-60");
    expect(dialog.textContent).not.toContain("In arrivo");

    // La riga «File, skill e artefatti» è un bottone con chevron e richiama onOpenFiles.
    const rowButtons = [...dialog.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("File, skill e artefatti"),
    );
    expect(rowButtons).toHaveLength(1);
    const navButton = rowButtons[0]!;
    expect(navButton.querySelector("svg.lucide-chevron-right")).not.toBeNull();

    // Le righe informative sono div senza chevron (cronologia e i quattro
    // interruttori delle notifiche), e ogni scheda sopprime il bordo sull'ultima riga.
    const infoRows = [...dialog.querySelectorAll("div.border-b")];
    expect(infoRows.length >= 3).toBe(true);
    for (const row of infoRows) {
      expect(row.querySelector("svg.lucide-chevron-right")).toBeNull();
    }
    const cards = [...dialog.querySelectorAll("div.rounded-card.bg-canvas")];
    expect(cards.length >= 3).toBe(true);
    for (const card of cards) {
      expect(card.className).toContain("[&>*:last-child]:border-b-0");
    }

    // La riga «Aspetto» è navigabile e apre il pannello Aspetto.
    const appearanceBtn = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Aspetto"),
    );
    expect(appearanceBtn).toBeDefined();
    expect(appearanceBtn!.querySelector("svg.lucide-chevron-right")).not.toBeNull();

    act(() => {
      navButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(openedFiles).toBe(1);
  });

  test("senza workspace dell'agente la riga «File, skill e artefatti» non esiste", async () => {
    globalThis.fetch = (async () =>
      risposta(200, PREFS)) as unknown as typeof fetch;
    let openedFiles = 0;
    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Voce"
        agentHasWorkspace={false}
        archivedCount={0}
        onOpenFiles={() => {
          openedFiles += 1;
        }}
      />,
    );
    await attendi(30);

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain("File, skill e artefatti");
    // Il resto del gruppo dell'agente c'è comunque: routine e cronologia.
    expect(dialog.textContent).toContain("Routine");
    expect(dialog.textContent).toContain("Cronologia");
    expect(openedFiles).toBe(0);
  });

  test("il pannello Notifiche legge le preferenze e le salva con PUT", async () => {
    const chiamate: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push({ url, method: init?.method ?? "GET", body: String(init?.body ?? "") });
      if (url === "/api/notifications/preferences") return risposta(200, PREFS);
      if (url === "/api/notifications/preferences/mention") {
        return risposta(200, {
          preferences: PREFS.preferences.map((p) =>
            p.type === "mention" ? { ...p, enabled: false } : p,
          ),
        });
      }
      return risposta(404, {});
    }) as typeof fetch;

    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Coach"
        archivedCount={0}
        onOpenFiles={() => {}}
      />,
    );
    await attendi(40);

    expect(chiamate.some((c) => c.url === "/api/notifications/preferences")).toBe(true);
    const switches = [
      ...document.body.querySelectorAll<HTMLElement>('[role="dialog"] button[role="switch"]'),
    ];
    // I cinque tipi + l'interruttore del Web Push su questo dispositivo (ticket 193).
    expect(switches).toHaveLength(6);
    expect(
      switches.some(
        (s) => s.getAttribute("aria-label") === "Notifiche push su questo dispositivo",
      ),
    ).toBe(true);
    const menzioni = switches.find((s) => s.getAttribute("aria-label") === "Menzioni")!;
    expect(menzioni).not.toBeNull();

    act(() => {
      menzioni.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(40);

    const put = chiamate.find((c) => c.url === "/api/notifications/preferences/mention");
    expect(put?.method).toBe("PUT");
    expect(JSON.parse(put!.body!)).toEqual({ enabled: false });
  });

  test("la voce Routine apre l'elenco globale dentro le impostazioni", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push(url);
      if (url === "/api/notifications/preferences") return risposta(200, PREFS);
      if (url.startsWith("/api/routines")) {
        return risposta(200, {
          routines: [
            {
              id: "r-1",
              appId: "books",
              agentId: "librarian",
              name: "Feedback settimanale",
              instruction: "Chiedi i feedback",
              triggerKind: "schedule",
              cron: "0 9 * * 0",
              timezone: "Europe/Rome",
              nextRunAt: null,
              lastRunAt: null,
              limitPolicy: "wait",
              paused: false,
              hasWebhookSecret: false,
              createdAt: "",
              updatedAt: "",
              lastRun: null,
            },
          ],
        });
      }
      return risposta(404, {});
    }) as typeof fetch;

    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Coach"
        archivedCount={0}
        onOpenFiles={() => {}}
      />,
    );
    await attendi(30);

    const dialog = document.body.querySelector('[role="dialog"]')!;
    const routineRow = bottonePerTesto(dialog, "Tutte le routine, con agente e storico dei run");
    act(() => {
      routineRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(50);

    expect(chiamate).toContain("/api/routines");
    // L'elenco è globale e dice a quale agente appartiene la routine.
    const testo = document.body.textContent ?? "";
    expect(testo).toContain("Feedback settimanale");
    expect(testo).toContain("Libri · Libraio");
    expect(testo).toContain("Nuova routine");
  });

  test("la voce Istanza apre il pannello dell'istanza attiva, e si torna indietro", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/notifications/preferences") return risposta(200, PREFS);
      return risposta(404, {});
    }) as typeof fetch;

    const istanza = {
      id: "inst-1",
      appId: "fitness",
      name: "Palestra",
      role: "member" as const,
      agents: [{ agentId: "gym-coach", name: null, sort: 0 }],
      createdAt: "2026-12-16T10:00:00.000Z",
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(instancesKeys.byApp(ANON_USER, "fitness"), [istanza]);
    client.setQueryData(instancesKeys.members(ANON_USER, "inst-1"), [
      { userId: "u-anna", name: "Anna", email: "anna@example.it", role: "owner" },
    ]);

    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Coach"
        archivedCount={0}
        onOpenFiles={() => {}}
        instanceSettings={{
          instance: istanza,
          agents: [{ id: "gym-coach", name: "Coach" }],
          onDeleted: () => {},
        }}
      />,
      client,
    );
    await attendi(30);

    // Il gruppo Istanza mostra il nome e, per un membro, che è in sola lettura.
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const riga = bottonePerTesto(dialog, "Palestra");
    expect(riga.textContent).toContain("Sola lettura: chi c'è e quali agenti");
    act(() => {
      riga.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(50);

    expect(document.body.textContent).toContain("Membri");
    expect(document.body.textContent).toContain("anna@example.it");
    expect(document.body.textContent).not.toContain("Cancella istanza");

    // Il bottone indietro riporta alle impostazioni.
    const indietro = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Torna alle impostazioni"]',
    )!;
    expect(indietro).not.toBeNull();
    act(() => {
      indietro.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(30);
    expect(document.body.textContent).toContain("Notifiche");
    expect(document.body.textContent).not.toContain("anna@example.it");
  });
});
