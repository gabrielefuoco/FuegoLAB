import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { DietDashboardView } from "../components/DietDashboardView";
import { LiveWorkoutView } from "../components/LiveWorkoutView";
import { WorkoutHistoryView } from "../components/WorkoutHistoryView";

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

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

interface Recorded {
  url: string;
  method: string;
}

function mockApi(handlers: {
  [key: string]: (url: string, method: string) => unknown;
}): Recorded[] {
  const calls: Recorded[] = [];
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    for (const [pattern, reply] of Object.entries(handlers)) {
      if (url.includes(pattern)) return json(reply(url, method));
    }
    return json([]);
  }) as typeof fetch;
  return calls;
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

const TEMPLATE = {
  id: "tpl-1",
  name: "Petto e spalle",
  notes: null,
  updatedAt: "2026-12-18T09:00:00.000Z",
  items: [
    {
      exerciseId: "ex-1",
      exerciseName: "Panca piana",
      variantId: "var-1",
      variantName: "Bilanciere",
      orderIndex: 0,
      repMin: 6,
      repMax: 10,
      repTarget: 8,
      targetRpe: 8,
      targetSets: 3,
    },
  ],
};

describe("Fitness CRUD web: cestini a due tempi e eliminazione schede", () => {
  test("Live: la scheda ha il cestino a due tap e chiama DELETE /fitness/templates/:id solo alla conferma", async () => {
    const calls = mockApi({
      "workouts/active": () => null,
      "workouts?status=planned": () => [],
      "workouts?status=completed": () => [],
      "fitness/exercises": () => [],
      "fitness/templates": (_url, method) =>
        method === "DELETE" ? { ok: true } : [TEMPLATE],
    });

    const host = monta(<LiveWorkoutView />);
    await flush();

    // Il template c'è, con il singolare giusto («1 esercizio», non «1 esercizi»).
    expect(host.textContent).toContain("Petto e spalle");
    expect(host.textContent).toContain("1 esercizio");
    expect(host.textContent).not.toContain("1 esercizi ");

    const trash = host.querySelector(
      'button[aria-label="Elimina scheda Petto e spalle"]',
    ) as HTMLButtonElement | null;
    expect(trash).not.toBeNull();

    // Primo tap: il cestino diventa «Elimina?» e NON chiama l'API.
    await act(async () => {
      trash!.click();
    });
    const confirm = host.querySelector(
      'button[aria-label="Conferma eliminazione"]',
    ) as HTMLButtonElement | null;
    expect(confirm).not.toBeNull();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    // Secondo tap: parte la DELETE sulla scheda giusta.
    await act(async () => {
      confirm!.click();
    });
    await flush();
    expect(
      calls.some(
        (c) => c.method === "DELETE" && c.url.includes("/api/fitness/templates/tpl-1"),
      ),
    ).toBe(true);
  });

  test("Live: sessione attiva con 1 esercizio e 1 serie mostra i singolari", async () => {
    mockApi({
      "workouts/active": () => ({
        id: "w-1",
        templateId: null,
        title: "Push A",
        status: "active",
        scheduledFor: null,
        startedAt: "2026-12-18T09:00:00.000Z",
        endedAt: null,
        sessionRpe: null,
        notes: null,
        exercises: [
          {
            id: "we-1",
            workoutId: "w-1",
            exerciseId: "ex-1",
            exerciseName: "Panca piana",
            primaryMuscle: "chest",
            secondaryMuscles: [],
            loadIncrementKg: 2.5,
            variantId: "var-1",
            variantName: "Bilanciere",
            leverageFactor: 1,
            orderIndex: 0,
            repMin: 6,
            repMax: 10,
            repTarget: 8,
            targetRpe: 8,
            preExerciseFatigue: 0,
            sets: [
              {
                id: "s-1",
                workoutExerciseId: "we-1",
                setNumber: 1,
                setType: "working",
                weightKg: 60,
                reps: 8,
                rpe: 8,
                e1rmKg: 76,
                createdAt: "2026-12-18T09:05:00.000Z",
              },
            ],
          },
        ],
      }),
      "fitness/exercises": () => [],
    });

    const host = monta(<LiveWorkoutView />);
    await flush();

    expect(host.textContent).toContain("1 esercizio · 1 serie");
    expect(host.textContent).not.toContain("1 esercizi ");
    expect(host.textContent).not.toContain("1 serie registrate");
  });

  test("Live: il workout programmato si elimina solo al secondo tap", async () => {
    const calls = mockApi({
      "workouts/active": () => null,
      "workouts?status=planned": () => [
        {
          id: "w-planned",
          templateId: null,
          title: "Push A",
          status: "planned",
          scheduledFor: "2026-12-19",
          startedAt: null,
          endedAt: null,
          sessionRpe: null,
          notes: null,
          exerciseCount: 1,
          totalWorkingSets: 0,
          muscles: ["chest"],
        },
      ],
      "workouts?status=completed": () => [],
      "fitness/exercises": () => [],
      "fitness/templates": () => [],
    });

    const host = monta(<LiveWorkoutView />);
    await flush();

    const trash = host.querySelector(
      'button[aria-label="Elimina Push A"]',
    ) as HTMLButtonElement;
    expect(trash).not.toBeNull();
    await act(async () => {
      trash.click();
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    const confirm = host.querySelector(
      'button[aria-label="Conferma eliminazione"]',
    ) as HTMLButtonElement;
    expect(confirm).not.toBeNull();
    await act(async () => {
      confirm.click();
    });
    await flush();
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" && c.url.includes("/api/fitness/workouts/w-planned"),
      ),
    ).toBe(true);
  });

  test("Storico: il workout completato si elimina con due tap", async () => {
    const calls = mockApi({
      "workouts?status=planned": () => [],
      "workouts?status=completed": () => [
        {
          id: "w-done",
          templateId: null,
          title: "Lower completata",
          status: "completed",
          scheduledFor: null,
          startedAt: "2026-12-17T18:00:00.000Z",
          endedAt: "2026-12-17T19:00:00.000Z",
          sessionRpe: 8,
          notes: null,
          exerciseCount: 1,
          totalWorkingSets: 1,
          muscles: ["quads"],
        },
      ],
      "fitness/workouts/": (_url, method) =>
        method === "DELETE" ? { ok: true } : null,
    });

    const host = monta(<WorkoutHistoryView onOpenLive={() => {}} />);
    await flush();

    expect(host.textContent).toContain("Lower completata");
    expect(host.textContent).toContain("1 es. · 1 serie");
    expect(host.textContent).not.toContain("1 esercizi ");

    const trash = host.querySelector(
      'button[aria-label="Elimina Lower completata"]',
    ) as HTMLButtonElement;
    expect(trash).not.toBeNull();
    await act(async () => {
      trash.click();
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    const confirm = host.querySelector(
      'button[aria-label="Conferma eliminazione"]',
    ) as HTMLButtonElement;
    expect(confirm).not.toBeNull();
    await act(async () => {
      confirm.click();
    });
    await flush();
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" && c.url.includes("/api/fitness/workouts/w-done"),
      ),
    ).toBe(true);
  });

  test("Dieta: il cestino del pasto chiede conferma prima di cancellare", async () => {
    const calls = mockApi({
      "profile/completeness": () => ({
        profile: null,
        completeness: {
          complete: true,
          missingRequired: [],
          missingRecommended: [],
        },
        tdeeEstimate: { ok: false },
      }),
      "nutrition-state": () => ({
        isTrainingDay: true,
        todayTargets: { kcal: 2400, proteinG: 180, carbsG: 260, fatG: 70 },
        todayConsumed: { kcal: 600, proteinG: 45, carbsG: 60, fatG: 18 },
        activePlan: null,
        todayLogs: [
          {
            id: "log-1",
            date: "2026-12-18",
            mealSlot: "lunch",
            recipeId: null,
            description: "Pranzo di oggi",
            adherence: "on_plan",
            kcal: 600,
            proteinG: 45,
            carbsG: 60,
            fatG: 18,
            createdAt: "2026-12-18T12:30:00.000Z",
          },
        ],
        recentCheckins: [],
        latestWeightKg: null,
        latestBfPct: null,
        weightTrend14dKg: null,
        recentCheats7d: 0,
      }),
      "plans/active": () => null,
      "fitness/recipes": () => [],
      "fitness/foods": () => [],
      "fitness/logs/": (_url, method) =>
        method === "DELETE" ? { ok: true } : [],
    });

    const host = monta(<DietDashboardView onOpenChatDraft={() => {}} />);
    await flush();

    expect(host.textContent).toContain("Pranzo di oggi");
    const trash = host.querySelector(
      'button[aria-label="Elimina Pranzo di oggi"]',
    ) as HTMLButtonElement;
    expect(trash).not.toBeNull();
    await act(async () => {
      trash.click();
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    const confirm = host.querySelector(
      'button[aria-label="Conferma eliminazione"]',
    ) as HTMLButtonElement;
    expect(confirm).not.toBeNull();
    await act(async () => {
      confirm.click();
    });
    await flush();
    expect(
      calls.some(
        (c) => c.method === "DELETE" && c.url.includes("/api/fitness/logs/log-1"),
      ),
    ).toBe(true);
  });
});
