import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { WorkoutHistoryView } from "../components/WorkoutHistoryView";

/** Lo storico (ticket 235): una sessione chiusa in automatico porta il chip e l'RPE (stimato). */

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("Storico: sessione chiusa in automatico (ticket 235)", () => {
  test("chip «chiusa in automatico» e «RPE 8 (stimato)»", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("status=planned")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("status=completed")) {
        return new Response(
          JSON.stringify([
            {
              id: "w-auto",
              templateId: null,
              title: "Full Body B",
              status: "completed",
              scheduledFor: null,
              startedAt: "2026-12-22T18:00:00.000Z",
              endedAt: "2026-12-22T18:50:00.000Z",
              sessionRpe: 8,
              notes:
                "Chiusa in automatico dopo 4 ore · stimato dall'agente",
              autoClosed: true,
              sessionRpeEstimated: true,
              exerciseCount: 7,
              totalWorkingSets: 21,
              muscles: ["quads"],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const host = document.createElement("div");
    document.body.appendChild(host);
    radice = createRoot(host);
    act(() =>
      radice!.render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <ToastProvider>
              <WorkoutHistoryView onOpenLive={() => {}} />
            </ToastProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      ),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(host.textContent).toContain("Full Body B");
    expect(host.textContent).toContain("chiusa in automatico");
    expect(host.textContent).toContain("RPE 8 (stimato)");
  });
});
