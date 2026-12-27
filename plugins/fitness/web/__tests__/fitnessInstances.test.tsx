import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import "../../../../web/src/core/ui/__tests__/dom";

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation } = await import("react-router-dom");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { AuthProvider, authClient } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider, TooltipProvider } = await import("@/core/ui");
const { AppWorkspace } = await import("@/core/layout/AppWorkspace");
const { fitnessManifest } = await import("../manifest");
const { fitnessHitlRenderers } = await import("../hitl/fitnessHitlRenderers");
const { fitnessQueryKeys, withInstance } = await import("../fitnessApi");
const { todayIso } = await import("../fitnessUtils");

const NOW = "2026-12-27T10:00:00.000Z";
const USER_ID = "u-fitness-1";
const INST_A = "inst-palestra-a";
const INST_B = "inst-palestra-b";

const INSTANCES = [
  {
    id: INST_A,
    appId: "fitness",
    name: "Palestra Alpha",
    role: "owner" as const,
    agents: [
      { agentId: "gym-coach", name: null, sort: 0 },
      { agentId: "dietitian", name: null, sort: 1 },
    ],
    createdAt: NOW,
  },
  {
    id: INST_B,
    appId: "fitness",
    name: "Palestra Beta",
    role: "owner" as const,
    agents: [
      { agentId: "gym-coach", name: null, sort: 0 },
      { agentId: "dietitian", name: null, sort: 1 },
    ],
    createdAt: NOW,
  },
];

interface RecordedCall {
  url: string;
  pathname: string;
  instance: string | null;
  method: string;
}

let radice: Root | null = null;
let percorsoCorrente = "";
const fetchOriginale = globalThis.fetch;
const windowFetchOriginale = window.fetch;

function setMockSession(userId: string | null) {
  const sessionAtom = (
    authClient as unknown as {
      $store?: { atoms?: { session?: { set: (v: unknown) => void } } };
    }
  ).$store?.atoms?.session;
  sessionAtom?.set(
    userId
      ? {
          data: {
            session: { id: "sess-1", userId },
            user: {
              id: userId,
              name: "Gabri",
              email: "gabri@example.com",
              accentColor: null,
              appearance: null,
            },
          },
          error: null,
          isPending: false,
          isRefetching: false,
        }
      : {
          data: null,
          error: null,
          isPending: false,
          isRefetching: false,
        },
  );
}

function SondaPercorso() {
  percorsoCorrente = useLocation().pathname;
  return null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function dataset(instanceId: string) {
  const isB = instanceId === INST_B;
  const tag = isB ? "Beta" : "Alpha";
  const today = todayIso();
  return {
    profile: {
      profile: {
        userId: USER_ID,
        sex: isB ? "f" : "m",
        birthYear: isB ? 1996 : 1990,
        heightCm: isB ? 165 : 182,
        currentWeightKg: isB ? 61 : 88,
        estimatedBfPct: isB ? 22 : 15,
        targetBfPct: null,
        targetWeightKg: null,
        avgDailySteps: 9000,
        workActivity: "light",
        weeklyWorkouts: 4,
        avgWorkoutMinutes: 60,
        estimatedTdeeKcal: isB ? 2050 : 2850,
        goalType: isB ? "cut" : "bulk",
        updatedAt: NOW,
      },
      completeness: {
        hasProfile: true,
        complete: true,
        missingRequired: [],
        missingRecommended: [],
        nextFieldToAsk: null,
        canEstimateTdee: true,
        tdeeFormulaAvailable: "katch_mcardle",
        summary: "",
      },
      tdeeEstimate: {
        ok: true,
        formula: "katch_mcardle",
        lbmKg: isB ? 47.6 : 74.8,
        bmrKcal: isB ? 1390 : 1980,
        workNeatKcal: 180,
        stepsNeatKcal: 200,
        workoutAvgDailyKcal: 250,
        tefKcal: 200,
        tdeeKcal: isB ? 2050 : 2850,
      },
    },
    checkins: [
      {
        id: `ci-${tag}`,
        date: today,
        weightKg: isB ? 61 : 88,
        bfPct: isB ? 22 : 15,
        waistCm: null,
        energyLevel: 4,
        notes: `Checkin ${tag}`,
        createdAt: NOW,
      },
    ],
    planned: [
      {
        id: `wp-${tag}`,
        templateId: null,
        title: `Allenamento Oggi ${tag}`,
        status: "planned",
        scheduledFor: today,
        startedAt: null,
        endedAt: null,
        sessionRpe: null,
        notes: null,
        exerciseCount: 3,
        totalWorkingSets: 0,
        muscles: ["quads"],
      },
    ],
    completed: [
      {
        id: `wc-${tag}`,
        templateId: null,
        title: `Sessione Fatta ${tag}`,
        status: "completed",
        scheduledFor: null,
        startedAt: NOW,
        endedAt: NOW,
        sessionRpe: isB ? 7 : 9,
        notes: null,
        exerciseCount: 4,
        totalWorkingSets: 12,
        muscles: ["chest"],
      },
    ],
    metrics: {
      windowDays: 42,
      muscleGroups: [
        {
          muscle: "chest",
          acuteLoad7d: isB ? 8 : 16,
          chronicWeeklyLoad28d: isB ? 8 : 14,
          acwr: isB ? 1.0 : 1.14,
          status: "optimal",
        },
      ],
      exercises: [
        {
          exerciseId: `ex-${tag}`,
          exerciseName: `Panca ${tag}`,
          variantId: `var-${tag}`,
          variantName: "Bilanciere",
          primaryMuscle: "chest",
          latestE1rmKg: isB ? 52 : 112,
          progressionPctPer30Days: isB ? 2.5 : 1.2,
          stalled: false,
          stallSeverity: null,
          stallReason: null,
          rmTable: { 1: isB ? 52 : 112 },
        },
      ],
    },
    nutritionState: {
      date: today,
      isTrainingDay: true,
      todayTargets: {
        kcal: isB ? 1800 : 3000,
        proteinG: isB ? 130 : 190,
        carbsG: isB ? 190 : 370,
        fatG: isB ? 55 : 85,
      },
      todayConsumed: { kcal: 500, proteinG: 35, carbsG: 50, fatG: 15 },
      todayRemaining: {
        kcal: isB ? 1300 : 2500,
        proteinG: isB ? 95 : 155,
        carbsG: isB ? 140 : 320,
        fatG: isB ? 40 : 70,
      },
      activePlan: { id: `plan-${tag}`, name: `Piano ${tag}` },
      todayLogs: [
        {
          id: `log-${tag}`,
          date: today,
          mealSlot: "breakfast",
          recipeId: null,
          description: `Colazione ${tag}`,
          adherence: "on_plan",
          kcal: 500,
          proteinG: 35,
          carbsG: 50,
          fatG: 15,
          createdAt: NOW,
        },
      ],
      recentCheckins: [],
      latestWeightKg: isB ? 61 : 88,
      latestBfPct: isB ? 22 : 15,
      weightTrend14dKg: null,
      deficitWeeksEstimate: null,
      recentCheats7d: 0,
    },
    activePlan: {
      id: `plan-${tag}`,
      name: `Piano ${tag}`,
      active: true,
      trainingDayTargets: {
        kcal: isB ? 1800 : 3000,
        proteinG: isB ? 130 : 190,
        carbsG: isB ? 190 : 370,
        fatG: isB ? 55 : 85,
      },
      restDayTargets: {
        kcal: isB ? 1650 : 2750,
        proteinG: isB ? 130 : 190,
        carbsG: isB ? 150 : 310,
        fatG: isB ? 55 : 85,
      },
      cheatConfig: { mealsPerWeek: 1, bufferKcalPerMeal: 500 },
      weeklyTemplate: {},
      createdAt: NOW,
      updatedAt: NOW,
    },
    recipes: [
      {
        id: `rec-${tag}`,
        name: `Ricetta ${tag}`,
        mealSlot: "lunch",
        ingredients: [],
        instructions: null,
        totalKcal: isB ? 420 : 760,
        proteinG: 35,
        carbsG: 50,
        fatG: 12,
        prepMinutes: 15,
        tags: [],
        updatedAt: NOW,
      },
    ],
  };
}

function installaFetch(instancesList = INSTANCES, delayInstancesMs = 0) {
  const fitnessCalls: RecordedCall[] = [];
  const mocked = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const parsed = new URL(raw, "http://localhost:5173");
    const method = (init?.method ?? "GET").toUpperCase();

    if (parsed.pathname === "/api/auth/get-session") {
      return json({
        user: {
          id: USER_ID,
          name: "Gabri",
          email: "gabri@example.com",
          emailVerified: true,
          accentColor: null,
          appearance: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        session: {
          id: "sess-1",
          userId: USER_ID,
          token: "tok-1",
          expiresAt: "2027-12-27T10:00:00.000Z",
          createdAt: NOW,
          updatedAt: NOW,
        },
      });
    }

    if (parsed.pathname === "/api/v1/instances") {
      if (delayInstancesMs > 0) {
        await new Promise((r) => setTimeout(r, delayInstancesMs));
      }
      return json({ instances: instancesList });
    }

    if (parsed.pathname.startsWith("/api/fitness/")) {
      const instance = parsed.searchParams.get("instance");
      fitnessCalls.push({
        url: `${parsed.pathname}${parsed.search}`,
        pathname: parsed.pathname,
        instance,
        method,
      });
      const data = dataset(instance ?? INST_A);

      if (parsed.pathname === "/api/fitness/workouts/active") return json(null);
      if (
        parsed.pathname === "/api/fitness/workouts" &&
        method === "GET" &&
        parsed.searchParams.get("status") === "planned"
      ) {
        return json(data.planned);
      }
      if (
        parsed.pathname === "/api/fitness/workouts" &&
        method === "GET" &&
        parsed.searchParams.get("status") === "completed"
      ) {
        return json(data.completed);
      }
      if (
        parsed.pathname.endsWith("/start") &&
        method === "POST"
      ) {
        return json({
          id: "started-w",
          templateId: null,
          title: "Avviata",
          status: "active",
          scheduledFor: null,
          startedAt: NOW,
          endedAt: null,
          sessionRpe: null,
          notes: null,
          exercises: [],
        });
      }
      if (parsed.pathname === "/api/fitness/templates") return json([]);
      if (parsed.pathname === "/api/fitness/exercises") return json([]);
      if (parsed.pathname === "/api/fitness/metrics") return json(data.metrics);
      if (parsed.pathname === "/api/fitness/profile/completeness") {
        return json(data.profile);
      }
      if (parsed.pathname === "/api/fitness/checkins") return json(data.checkins);
      if (parsed.pathname === "/api/fitness/nutrition-state") {
        return json(data.nutritionState);
      }
      if (parsed.pathname === "/api/fitness/plans/active") {
        return json(data.activePlan);
      }
      if (parsed.pathname === "/api/fitness/recipes") return json(data.recipes);
      return json(null);
    }

    if (parsed.pathname.includes("/chats")) return json([]);
    if (parsed.pathname.includes("/artifacts")) return json([]);
    if (parsed.pathname.includes("/notifications")) return json([]);
    return json(null);
  }) as unknown as typeof fetch;
  globalThis.fetch = mocked;
  (window as unknown as { fetch: typeof fetch }).fetch = mocked;
  setMockSession(USER_ID);
  return fitnessCalls;
}

function monta(nodo: ReactNode, percorso: string): HTMLElement {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(
      <MemoryRouter initialEntries={[percorso]}>
        <SondaPercorso />
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <TooltipProvider>{nodo}</TooltipProvider>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return contenitore;
}

async function flush(ms = 25): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 5000): Promise<void> {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush();
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function clicca(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

function linguettaPannello(
  host: HTMLElement,
  pannello: string,
  etichetta: string,
): HTMLButtonElement | null {
  const tablist = host.querySelector(`[role="tablist"][aria-label="${pannello}"]`);
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim().startsWith(etichetta) === true,
    ) ?? null
  );
}

function bottoneAgente(host: HTMLElement, nome: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `aside button[aria-label="Parla con ${nome}"]`,
  );
}

function bottoneIstanza(host: HTMLElement, nome: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll<HTMLButtonElement>("aside button")].find((b) => {
      const label = b.getAttribute("aria-label") ?? "";
      return label === nome || label.includes(nome);
    }) ?? null
  );
}

beforeEach(() => {
  percorsoCorrente = "";
  window.localStorage?.clear();
  if (typeof HTMLElement.prototype.scrollTo !== "function") {
    HTMLElement.prototype.scrollTo = () => {};
  }
  if (typeof Element !== "undefined") {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
    if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
    if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
    if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
  }
});

afterEach(() => {
  globalThis.fetch = fetchOriginale;
  (window as unknown as { fetch: typeof fetch }).fetch = windowFetchOriginale;
  act(() => {
    setMockSession(null);
    radice?.unmount();
  });
  radice = null;
  document.body.innerHTML = "";
  window.localStorage?.clear();
});

describe("Fitness client multi-istanza (ticket 242)", () => {
  test("withInstance compone correttamente la query string", () => {
    expect(withInstance("/api/fitness/exercises", INST_B)).toBe(
      `/api/fitness/exercises?instance=${INST_B}`,
    );
    expect(withInstance("/api/fitness/workouts?status=planned&limit=20", INST_B)).toBe(
      `/api/fitness/workouts?status=planned&limit=20&instance=${INST_B}`,
    );
    expect(withInstance("/api/fitness/metrics?windowDays=42", "a b&c")).toBe(
      "/api/fitness/metrics?windowDays=42&instance=a%20b%26c",
    );
    expect(withInstance("/api/fitness/exercises", null)).toBe("/api/fitness/exercises");
    expect(withInstance("/api/fitness/exercises", undefined)).toBe("/api/fitness/exercises");
    expect(withInstance("/api/fitness/exercises", "   ")).toBe("/api/fitness/exercises");
  });

  test("fitnessQueryKeys produce chiavi separate per istanza sotto lo stesso utente", () => {
    const keysA = fitnessQueryKeys(USER_ID, INST_A);
    const keysB = fitnessQueryKeys(USER_ID, INST_B);
    expect(keysA.activeWorkout).not.toEqual(keysB.activeWorkout);
    expect(keysA.nutritionState).not.toEqual(keysB.nutritionState);
    expect(keysA.checkins).not.toEqual(keysB.checkins);
    expect(keysA.root).not.toEqual(keysB.root);
    expect(keysA.root.slice(0, 2)).toEqual(["fitness", USER_ID]);
    expect(keysB.root.slice(0, 2)).toEqual(["fitness", USER_ID]);
  });

  test("istanza B mostra solo i dati di B in tutte le 7 viste e passa ?instance= anche alle mutazioni", async () => {
    const calls = installaFetch(INSTANCES, 40);
    const host = monta(
      <AppWorkspace
        manifest={fitnessManifest}
        hitlRenderers={fitnessHitlRenderers}
      />,
      `/fitness/i/${INST_B}/a/gym-coach/palestra`,
    );

    // ── Allenamento (istanza B) ──────────────────────────────────────────────
    await attendi(() => host.textContent?.includes("Allenamento Oggi Beta") ?? false);
    expect(host.textContent).not.toContain("Alpha");
    // Nessuna chiamata iniziale nuda verso la Palestra di default mentre le istanze caricavano.
    expect(calls.length > 0).toBe(true);
    expect(calls.every((c) => c.instance === INST_B)).toBe(true);

    // ── Storico (istanza B) ──────────────────────────────────────────────────
    clicca(linguettaPannello(host, "Palestra", "Storico")!);
    await attendi(() => host.textContent?.includes("Sessione Fatta Beta") ?? false);
    expect(host.textContent).not.toContain("Alpha");

    // ── Metriche (istanza B) ─────────────────────────────────────────────────
    clicca(linguettaPannello(host, "Palestra", "Metriche")!);
    await attendi(() => host.textContent?.includes("Panca Beta") ?? false);
    expect(host.textContent).not.toContain("Alpha");

    // ── Corpo (istanza B) ────────────────────────────────────────────────────
    clicca(linguettaPannello(host, "Palestra", "Corpo")!);
    await attendi(() => host.textContent?.includes("Checkin Beta") ?? false);
    expect(host.textContent).toContain("165 cm");
    expect(host.textContent).not.toContain("182 cm");
    expect(host.textContent).not.toContain("Alpha");

    // ── Nutrizione: Oggi, Piano, Ricette (istanza B) ─────────────────────────
    clicca(bottoneAgente(host, "Nutrizionista")!);
    await attendi(() => tabSuperficie(host, "Nutrizione") !== null);
    clicca(tabSuperficie(host, "Nutrizione")!);

    await attendi(() => host.textContent?.includes("Colazione Beta") ?? false);
    expect(host.textContent).toContain("Piano Beta");
    expect(host.textContent).not.toContain("Alpha");

    clicca(linguettaPannello(host, "Nutrizione", "Piano")!);
    await attendi(() => host.textContent?.includes("1800 kcal") ?? false);
    expect(host.textContent).not.toContain("3000 kcal");

    clicca(linguettaPannello(host, "Nutrizione", "Ricette")!);
    await attendi(() => host.textContent?.includes("Ricetta Beta") ?? false);
    expect(host.textContent).not.toContain("Alpha");

    // ── Mutazione su Allenamento: passa ?instance=inst-palestra-b ────────────
    clicca(bottoneAgente(host, "Coach")!);
    await attendi(() => tabSuperficie(host, "Palestra") !== null);
    clicca(tabSuperficie(host, "Palestra")!);
    await attendi(() => host.textContent?.includes("Avvia la sessione") ?? false);
    const avvia = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Avvia la sessione"),
    )!;
    clicca(avvia);
    await attendi(() =>
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.pathname === "/api/fitness/workouts/wp-Beta/start" &&
          c.instance === INST_B,
      ),
    );

    // Ogni singola chiamata /api/fitness/* porta ?instance=inst-palestra-b.
    expect(calls.every((c) => c.instance === INST_B)).toBe(true);
    expect(percorsoCorrente).toBe(`/fitness/i/${INST_B}/a/gym-coach/palestra`);
  });

  test("cambiare istanza da Alpha a Beta sostituisce subito i dati e isola la cache", async () => {
    const calls = installaFetch(INSTANCES);
    const host = monta(
      <AppWorkspace
        manifest={fitnessManifest}
        hitlRenderers={fitnessHitlRenderers}
      />,
      `/fitness/i/${INST_A}/a/gym-coach/palestra`,
    );

    await attendi(() => host.textContent?.includes("Allenamento Oggi Alpha") ?? false);
    expect(calls.every((c) => c.instance === INST_A)).toBe(true);

    // Passa all'istanza Beta dal rail.
    await attendi(() => bottoneIstanza(host, "Palestra Beta") !== null);
    clicca(bottoneIstanza(host, "Palestra Beta")!);
    await attendi(() => percorsoCorrente.includes(`/fitness/i/${INST_B}`));

    // Apre il pannello Palestra di Beta.
    await attendi(() => tabSuperficie(host, "Palestra") !== null);
    clicca(tabSuperficie(host, "Palestra")!);
    await attendi(() => host.textContent?.includes("Allenamento Oggi Beta") ?? false);
    expect(host.textContent).not.toContain("Allenamento Oggi Alpha");
    expect(
      calls.some(
        (c) =>
          c.pathname === "/api/fitness/workouts/active" &&
          c.instance === INST_B,
      ),
    ).toBe(true);
  });

  test("con lista istanze vuota (default Palestra non ancora materializzata) carica senza regressioni", async () => {
    const calls = installaFetch([]);
    const host = monta(
      <AppWorkspace
        manifest={fitnessManifest}
        hitlRenderers={fitnessHitlRenderers}
      />,
      "/fitness/a/gym-coach/palestra",
    );

    await attendi(() => host.textContent?.includes("Allenamento Oggi Alpha") ?? false);
    expect(calls.length > 0).toBe(true);
    expect(calls.every((c) => c.instance === null)).toBe(true);
  });
});
