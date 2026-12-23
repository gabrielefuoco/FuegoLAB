import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { LiveWorkoutView } from "../components/LiveWorkoutView";
import { todayIso } from "../fitnessUtils";

/**
 * Il banco di lavoro del Coach (mappa 12, ticket 232): apre su oggi (sessione in
 * `text-display` + «Avvia la sessione»), in sessione mostra l'esercizio corrente con la
 * prescrizione precompilata dal motore — tocco su un numero → stepper, RPE a 0,5 — e
 * «Serie fatta» registra in un tap; gli altri esercizi si aprono dalla riga delle voci;
 * «Interrompi» conferma prima di perdere le serie.
 */

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

interface Recorded {
  url: string;
  method: string;
  body: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockApi(
  handlers: Record<string, (url: string, method: string, body: unknown) => unknown>,
): Recorded[] {
  const calls: Recorded[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    for (const [pattern, reply] of Object.entries(handlers)) {
      if (url.includes(pattern)) return json(reply(url, method, body));
    }
    return json([]);
  }) as typeof fetch;
  return calls;
}

function monta(nodo: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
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

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function bottone(host: ParentNode, testo: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().includes(testo),
    ) ?? null
  );
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const EX_1 = {
  id: "we-1",
  workoutId: "w-1",
  exerciseId: "ex-1",
  exerciseName: "Squat bilanciere",
  primaryMuscle: "quads",
  secondaryMuscles: [],
  loadIncrementKg: 2.5,
  variantId: "var-1",
  variantName: "Bilanciere",
  leverageFactor: 1,
  orderIndex: 0,
  repMin: 6,
  repMax: 8,
  repTarget: 8,
  targetRpe: 8,
  restSeconds: 2,
  preExerciseFatigue: 0,
  sets: [],
};

const EX_2 = {
  ...EX_1,
  id: "we-2",
  exerciseId: "ex-2",
  exerciseName: "Panca piana bilanciere",
  orderIndex: 1,
  repMin: 6,
  repMax: 8,
  repTarget: 7,
};

function activeWorkout(exercises: unknown[]) {
  return {
    id: "w-1",
    templateId: null,
    title: "Full Body B",
    status: "active",
    scheduledFor: null,
    startedAt: "2026-12-23T18:00:00.000Z",
    endedAt: null,
    sessionRpe: null,
    notes: null,
    exercises,
  };
}

describe("Allenamento: banco di lavoro (ticket 232)", () => {
  test("home: la sessione di oggi in display con «Avvia la sessione» e l'elenco esercizi", async () => {
    const calls = mockApi({
      "workouts/active": () => null,
      "workouts?status=planned": () => [
        {
          id: "w-today",
          templateId: "tpl-1",
          title: "Full Body B",
          status: "planned",
          scheduledFor: todayIso(),
          startedAt: null,
          endedAt: null,
          sessionRpe: null,
          notes: null,
          exerciseCount: 2,
          totalWorkingSets: 0,
          muscles: ["quads"],
        },
      ],
      "workouts?status=completed": () => [],
      "fitness/templates": () => [
        {
          id: "tpl-1",
          name: "Full Body B",
          notes: null,
          updatedAt: "2026-12-18T09:00:00.000Z",
          items: [
            {
              exerciseId: "ex-1",
              exerciseName: "Squat bilanciere",
              repMin: 6,
              repMax: 8,
              repTarget: 8,
              targetRpe: 8,
              targetSets: 4,
            },
            {
              exerciseId: "ex-2",
              exerciseName: "Panca piana bilanciere",
              repMin: 6,
              repMax: 8,
              repTarget: 7,
              targetRpe: 8,
              targetSets: 3,
            },
          ],
        },
      ],
      "fitness/exercises": () => [],
    });

    const host = monta(<LiveWorkoutView />);
    await flush();

    expect(host.textContent).toContain("Oggi ·");
    expect(host.textContent).toContain("Full Body B");
    expect(host.textContent).toContain("2 esercizi");
    // Elenco esercizi con target: 4 × 6–8 rep · RPE 8.
    expect(host.textContent).toContain("Squat bilanciere");
    expect(host.textContent).toContain("4 × 6–8 rep · RPE 8");

    const avvia = bottone(host, "Avvia la sessione")!;
    expect(avvia).not.toBeNull();
    clicca(avvia);
    await flush();
    expect(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.includes("/api/fitness/workouts/w-today/start"),
      ),
    ).toBe(true);
  });

  test("in sessione: prescrizione dal motore, tocco su un numero → stepper, RPE a 0,5, «Serie fatta» registra", async () => {
    const calls = mockApi({
      "workouts/active": () => activeWorkout([EX_1, EX_2]),
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 92.5,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: ["Prima rilevazione"],
      }),
      "api/fitness/workouts/w-1/sets": (_url, _method, body) => ({
        set: {
          id: "set-1",
          workoutExerciseId: "we-1",
          setNumber: 1,
          setType: "working",
          weightKg: (body as { weightKg: number }).weightKg,
          reps: (body as { reps: number }).reps,
          rpe: (body as { rpe: number }).rpe,
          e1rmKg: 115,
          createdAt: "2026-12-23T18:05:00.000Z",
        },
        workoutExerciseId: "we-1",
        nextSetSuggestion: {
          suggestedWeightKg: 95,
          deltaKg: 2.5,
          reason: "RPE in target",
        },
      }),
    });

    const host = monta(<LiveWorkoutView />);
    await flush();

    // L'esercizio corrente, grande, con la prescrizione del motore: 92.5 kg × 8 @ 8.
    expect(host.textContent).toContain("1 di 2 · 0 serie");
    expect(host.textContent).toContain("Squat bilanciere");
    expect(host.textContent).toContain("6–8 rep · RPE 8");
    expect(host.textContent).toContain("Prossima serie");
    expect(host.textContent).toContain("92.5");
    expect(host.textContent).toContain("Nessuna serie ancora.");
    expect(host.textContent).toContain("Suggerito dal motore · Prima rilevazione");

    // Tocco sul carico → compare lo stepper (e si può correggere).
    expect(host.querySelector('[aria-label^="Aumenta"]')).toBeNull();
    clicca(bottone(host, "92.5")!);
    const piuCarico = host.querySelector(
      '[aria-label^="Aumenta"]',
    ) as HTMLButtonElement | null;
    expect(piuCarico).not.toBeNull();

    // Tocco sull'RPE → stepper a passi di 0,5: dal valore 8 si passa a 8.5.
    clicca(bottone(host, "@ 8")!);
    await flush();
    const rpeStepper = host.querySelector(
      '[role="group"][aria-label="RPE Squat bilanciere"]',
    );
    expect(rpeStepper).not.toBeNull();
    const piuRpe = rpeStepper!.querySelector(
      '[aria-label="Aumenta RPE Squat bilanciere"]',
    ) as HTMLButtonElement;
    expect(piuRpe).not.toBeNull();
    clicca(piuRpe);
    await flush();
    expect(rpeStepper!.textContent).toContain("8.5");

    // «Serie fatta» registra i valori mostrati (92.5 × 8 @ 8).
    const serieFatta = bottone(host, "Serie fatta")!;
    expect(serieFatta).not.toBeNull();
    clicca(serieFatta);
    await flush();
    const logged = calls.find(
      (c) => c.method === "POST" && c.url.includes("/api/fitness/workouts/w-1/sets"),
    );
    expect(logged).toBeDefined();
    expect(logged!.body).toEqual({
      workoutExerciseId: "we-1",
      setType: "working",
      weightKg: 92.5,
      reps: 8,
      rpe: 8.5,
    });
  });

  test("dopo «Serie fatta» parte il recupero dell'esercizio: «Salta» lo chiude, a fine tempo sparisce", async () => {
    mockApi({
      "workouts/active": () => activeWorkout([EX_1]),
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 92.5,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: [],
      }),
      "api/fitness/workouts/w-1/sets": () => ({
        set: {
          id: "set-1",
          workoutExerciseId: "we-1",
          setNumber: 1,
          setType: "working",
          weightKg: 92.5,
          reps: 8,
          rpe: 8,
          e1rmKg: 115,
          createdAt: "2026-12-23T18:05:00.000Z",
        },
        workoutExerciseId: "we-1",
        nextSetSuggestion: null,
      }),
    });
    const host = monta(<LiveWorkoutView />);
    await flush();

    expect(host.textContent).not.toContain("Recupero");
    clicca(bottone(host, "Serie fatta")!);
    await flush();

    // La barra del recupero compare con il tempo dell'esercizio (2 s → 0:02) e «Salta».
    expect(host.textContent).toContain("Recupero");
    expect(/0:0[12]/.test(host.textContent ?? "")).toBe(true);
    clicca(bottone(host, "Salta")!);
    await flush();
    expect(host.textContent).not.toContain("Recupero");

    // Un'altra serie: il recupero parte di nuovo e a fine tempo sparisce da solo.
    clicca(bottone(host, "Serie fatta")!);
    await flush();
    expect(host.textContent).toContain("Recupero");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2300));
    });
    expect(host.textContent).not.toContain("Recupero");
  });

  test("«Completa sessione» apre il foglio col riepilogo e salva RPE e nota", async () => {
    const calls = mockApi({
      "workouts/active": () =>
        activeWorkout([
          {
            ...EX_1,
            sets: [
              {
                id: "s-1",
                workoutExerciseId: "we-1",
                setNumber: 1,
                setType: "working",
                weightKg: 90,
                reps: 8,
                rpe: 8,
                e1rmKg: 114,
                createdAt: "2026-12-23T18:05:00.000Z",
              },
            ],
          },
        ]),
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 90,
        lastWeightKg: 90,
        deltaKg: 0,
        reasons: [],
      }),
      "api/fitness/workouts/w-1/complete": () => activeWorkout([EX_1]),
    });
    const host = monta(<LiveWorkoutView />);
    await flush();

    clicca(bottone(host, "Completa sessione")!);
    await flush();
    // Riepilogo: durata, serie, volume (90 × 8 = 720 kg), esercizi.
    expect(document.body.textContent).toContain("Riepilogo");
    expect(document.body.textContent).toContain("720 kg");
    expect(document.body.textContent).toContain("Durata");

    clicca(bottone(document.body, "Salva e chiudi sessione")!);
    await flush();
    const saved = calls.find(
      (c) =>
        c.method === "POST" &&
        c.url.includes("/api/fitness/workouts/w-1/complete"),
    );
    expect(saved).toBeDefined();
    expect(saved!.body).toEqual({ sessionRpe: 8, notes: null });
  });

  test("dopo l'ultima serie prevista il foglio di fine sessione si propone da solo, una volta", async () => {
    mockApi({
      "workouts/active": () => ({
        ...activeWorkout([{ ...EX_1, sets: [] }]),
        templateId: "tpl-1",
      }),
      "fitness/templates": () => [
        {
          id: "tpl-1",
          name: "Full Body B",
          notes: null,
          updatedAt: "2026-12-18T09:00:00.000Z",
          items: [
            {
              exerciseId: "ex-1",
              exerciseName: "Squat bilanciere",
              repMin: 6,
              repMax: 8,
              repTarget: 8,
              targetRpe: 8,
              targetSets: 1,
            },
          ],
        },
      ],
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 92.5,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: [],
      }),
      "api/fitness/workouts/w-1/sets": () => ({
        set: {
          id: "set-1",
          workoutExerciseId: "we-1",
          setNumber: 1,
          setType: "working",
          weightKg: 92.5,
          reps: 8,
          rpe: 8,
          e1rmKg: 115,
          createdAt: "2026-12-23T18:05:00.000Z",
        },
        workoutExerciseId: "we-1",
        nextSetSuggestion: null,
      }),
    });
    const host = monta(<LiveWorkoutView />);
    await flush();

    // Prima della serie: nessun foglio.
    expect(host.textContent).not.toContain("Riepilogo");
    clicca(bottone(host, "Serie fatta")!);
    await flush();

    // Registrata l'ultima serie prevista: il foglio si apre da solo.
    expect(document.body.textContent).toContain("Riepilogo");

    // Chi lo chiude torna alla sessione e non si riapre da solo.
    const chiudi = document.body.querySelector(
      'button[aria-label="Chiudi"]',
    ) as HTMLButtonElement | null;
    expect(chiudi).not.toBeNull();
    clicca(chiudi!);
    await flush();
    expect(host.textContent).not.toContain("Riepilogo");
  });

  test("la riga degli esercizi apre l'altro esercizio", async () => {
    mockApi({
      "workouts/active": () => activeWorkout([EX_1, EX_2]),
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 60,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: [],
      }),
    });
    const host = monta(<LiveWorkoutView />);
    await flush();

    expect(host.textContent).toContain("6–8 rep · RPE 8");
    const voce = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Panca piana bilanciere"),
    )!;
    expect(voce).toBeDefined();
    clicca(voce);
    await flush();
    // Ora al centro c'è il secondo esercizio (indice 2 di 2, target suo: 7 reps).
    expect(host.textContent).toContain("2 di 2 · 0 serie");
    expect(host.textContent).toContain("6–8 rep · RPE 8");
    const h2 = host.querySelector("h2")!;
    expect(h2.textContent).toBe("Panca piana bilanciere");
  });

  test("«Interrompi» chiede conferma e annulla la sessione solo dopo", async () => {
    const calls = mockApi({
      "workouts/active": () => activeWorkout([EX_1]),
      "fitness/suggest-load": () => ({
        suggestedWeightKg: 92.5,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: [],
      }),
      "api/fitness/workouts/w-1": (_url, method) =>
        method === "DELETE" ? { ok: true } : null,
    });
    const host = monta(<LiveWorkoutView />);
    await flush();

    clicca(bottone(host, "Interrompi")!);
    await flush();
    expect(document.body.textContent).toContain("Annulla la sessione?");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    clicca(bottone(document.body, "Annulla la sessione")!);
    await flush();
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" && c.url.includes("/api/fitness/workouts/w-1"),
      ),
    ).toBe(true);
  });
});
