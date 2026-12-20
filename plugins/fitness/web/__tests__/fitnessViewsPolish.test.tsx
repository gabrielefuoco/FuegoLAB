import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { DietDashboardView } from "../components/DietDashboardView";
import { LiveWorkoutView } from "../components/LiveWorkoutView";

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
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <ToastProvider>{nodo}</ToastProvider>
        </QueryClientProvider>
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

describe("Fitness polish", () => {
  test("DietDashboardView: nessuna testata fissa in alto, sotto-viste in basso e un solo rosso pieno", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("profile/completeness")) {
        return new Response(
          JSON.stringify({
            profile: null,
            completeness: {
              complete: false,
              missingRequired: ["sex"],
              missingRecommended: [],
            },
            tdeeEstimate: { ok: false },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("nutrition-state")) {
        return new Response(
          JSON.stringify({
            isTrainingDay: true,
            todayTargets: { kcal: 2400, proteinG: 180, carbsG: 260, fatG: 70 },
            todayConsumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            activePlan: null,
            todayLogs: [],
            recentCheckins: [],
            latestWeightKg: null,
            latestBfPct: null,
            weightTrend14dKg: null,
            recentCheats7d: 0,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("plans/active")) {
        return new Response(JSON.stringify(null), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const host = monta(<DietDashboardView onOpenChatDraft={() => {}} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // Nessuna testata impilata sopra lo scroll: le sotto-viste stanno nel nav in basso.
    expect(host.querySelector("header")).toBeNull();
    const bottomNav = host.querySelector('nav[aria-label="Sezioni nutrizione"]');
    expect(bottomNav).not.toBeNull();
    expect(host.firstElementChild!.lastElementChild).toBe(bottomNav);

    // Un solo bottone primario rosso pieno (+ Pasto); il badge Allenamento usa accent-soft.
    const redButtons = [...host.querySelectorAll("button")].filter((b) =>
      b.className.split(/\s+/).includes("bg-accent"),
    );
    expect(redButtons).toHaveLength(1);
    expect(redButtons[0]!.textContent).toContain("Pasto");

    const dayBadge = [...host.querySelectorAll("span")].find(
      (s) => s.textContent === "Allenamento",
    )!;
    expect(dayBadge.className.split(/\s+/)).toContain("bg-accent-soft");
    expect(dayBadge.className.split(/\s+/)).not.toContain("bg-accent");
  });

  test("LiveWorkoutView: placeholder corto, scroll-slim e un solo bottone primario sulla home", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("workouts/active")) {
        return new Response(JSON.stringify(null), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("workouts?status=planned")) {
        return new Response(
          JSON.stringify([
            {
              id: "w1",
              title: "Push A",
              status: "planned",
              scheduledFor: "2026-12-17",
              exerciseCount: 4,
              totalWorkingSets: 0,
              muscles: ["chest"],
              startedAt: "2026-12-17",
              endedAt: null,
              sessionRpe: null,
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

    const host = monta(<LiveWorkoutView />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const titleInput = host.querySelector(
      'input[aria-label="Titolo nuova sessione"]',
    ) as HTMLInputElement;
    expect(titleInput.placeholder).toBe("Titolo (es. Push A)");
    expect(titleInput.placeholder.length <= 22).toBe(true);

    const scrollAreas = [...host.querySelectorAll(".overflow-y-auto")];
    expect(scrollAreas.length > 0).toBe(true);
    for (const area of scrollAreas) {
      expect(area.className).toContain("scroll-slim");
    }

    // Solo "Nuovo" porta bg-accent; "Avvia" sul programmato è soft (bg-accent-soft).
    const redButtons = [...host.querySelectorAll("button")].filter((b) =>
      b.className.split(/\s+/).includes("bg-accent"),
    );
    expect(redButtons).toHaveLength(1);
    expect(redButtons[0]!.textContent).toContain("Nuovo");
    // Nessuna testata ridondante che ripeta il nome della tab sopra la home.
    expect(host.querySelector("header")).toBeNull();
  });

  test("LiveWorkoutView senza workout/template mostra guida vuota sotto Nuovo", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("workouts/active")) {
        return new Response(JSON.stringify(null), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const host = monta(<LiveWorkoutView />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(host.textContent).toContain("Nessun allenamento programmato o salvato.");
  });

  test("LiveWorkoutView e DietDashboardView mostrano stato errore con Riprova invece di schermate vuote", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: "Errore server" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const liveHost = monta(<LiveWorkoutView />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(liveHost.querySelector('[role="alert"]')?.textContent).toContain(
      "Impossibile caricare la sessione",
    );
    expect(liveHost.textContent).toContain("Riprova");

    act(() => radice?.unmount());
    radice = null;

    const dietHost = monta(<DietDashboardView onOpenChatDraft={() => {}} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(dietHost.querySelector('[role="alert"]')?.textContent).toContain(
      "Impossibile caricare i dati nutrizionali",
    );
    expect(dietHost.textContent).toContain("Riprova");
  });
});
