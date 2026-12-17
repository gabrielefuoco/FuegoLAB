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
const { ToastProvider } = await import("@/core/ui");
const { MemoryRouter } = await import("react-router-dom");
const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function risposta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <ToastProvider>{nodo}</ToastProvider>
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

    // La riga «File, skill e artefatti» è un bottone con chevron e richiama onOpenFiles.
    const rowButtons = [...dialog.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("File, skill e artefatti"),
    );
    expect(rowButtons).toHaveLength(1);
    const navButton = rowButtons[0]!;
    expect(navButton.querySelector("svg.lucide-chevron-right")).not.toBeNull();

    // Le righe informative sono div senza chevron (profilo, cronologia e i quattro
    // interruttori delle notifiche).
    const infoRows = [...dialog.querySelectorAll("div.border-b")];
    expect(infoRows.length >= 3).toBe(true);
    for (const row of infoRows) {
      expect(row.querySelector("svg.lucide-chevron-right")).toBeNull();
    }

    act(() => {
      navButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(openedFiles).toBe(1);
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
    expect(switches).toHaveLength(4);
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
});
