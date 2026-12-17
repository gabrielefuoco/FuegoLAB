import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { RoutinesPage } from "../RoutinesPage";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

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

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("RoutinesPage", () => {
  test("scroll-slim, trigger neutro, stato vuoto coerente e bottone disabilitato ad alto contrasto", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/routines/preview")) {
        return new Response(JSON.stringify({ nextRunAt: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ routines: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const host = monta(<RoutinesPage />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const scrollRoot = host.querySelector(".overflow-y-auto")!;
    expect(scrollRoot.className).toContain("scroll-slim");

    // Stato vuoto coerente col modulo che sta sopra.
    expect(host.textContent).toContain("Nessuna routine. Creane una qui sopra.");
    expect(host.textContent).not.toContain("qui sotto");

    // Un solo elemento bg-accent (Crea routine) e trigger neutro via SegmentedControl.
    const redButtons = [...host.querySelectorAll("button")].filter((b) =>
      b.className.includes("bg-accent"),
    );
    expect(redButtons).toHaveLength(1);
    expect(redButtons[0]!.textContent).toContain("Crea routine");
    expect(redButtons[0]!.disabled).toBe(true);
    expect(redButtons[0]!.className).toContain("disabled:opacity-100");
    expect(redButtons[0]!.className).toContain("disabled:bg-elevated");
    expect(redButtons[0]!.className).toContain("disabled:text-secondary");

    // Il selettore Trigger usa aria-pressed (segmento neutro), non bg-accent.
    const scheduleBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("A orario"),
    )!;
    expect(scheduleBtn.getAttribute("aria-pressed")).toBe("true");
    expect(scheduleBtn.className).not.toContain("bg-accent");
  });

  test("dentro le impostazioni: senza intestazione di pagina, elenco globale con app · agente e storico dei run", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push(url);
      if (url.includes("/api/routines/preview")) {
        return new Response(JSON.stringify({ nextRunAt: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/runs")) {
        return new Response(
          JSON.stringify({
            runs: [
              {
                id: "run-1",
                routineId: "r-1",
                status: "failed",
                source: "schedule",
                payload: null,
                scheduledFor: null,
                queueItemId: null,
                turnId: null,
                attempt: 1,
                errorCode: "PROCESS_RESTART",
                errorMessage: null,
                createdAt: "2026-12-16T09:00:00.000Z",
                startedAt: null,
                endedAt: "2026-12-16T09:00:05.000Z",
                durationMs: 5000,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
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
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const host = monta(<RoutinesPage embedded />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // Embedded: niente freccia «Torna alla home», ma l'elenco è globale e dice l'agente.
    expect(host.querySelector('button[aria-label="Torna alla home"]')).toBeNull();
    expect(host.textContent).toContain("Libri · Libraio");

    const storico = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Storico run"),
    )!;
    expect(storico).not.toBeNull();
    act(() => {
      storico.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(chiamate.some((url) => url.includes("/api/routines/r-1/runs"))).toBe(true);
    expect(host.textContent).toContain("fallito");
    expect(host.textContent).toContain("PROCESS_RESTART");
  });
});
