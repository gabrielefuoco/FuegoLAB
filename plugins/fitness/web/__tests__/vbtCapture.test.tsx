import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type {
  VbtAnalysisDto,
  VbtCaptureDetailResponseDto,
  VbtCaptureDto,
  VbtStatusResponseDto,
  WorkoutDto,
} from "@fuegolab/shared/fitness";
import { ToastProvider } from "@/core/ui";
import { LiveWorkoutView } from "../components/LiveWorkoutView";
import { VbtCaptureView } from "../components/VbtCaptureView";
import { WorkoutHistoryView } from "../components/WorkoutHistoryView";
import { fitnessQueryKeys } from "../fitnessApi";
import { formatVbtLedgerSummary } from "../vbtFormat";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

interface Recorded {
  url: string;
  pathname: string;
  instance: string | null;
  method: string;
  body: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function installFetch(
  handler: (req: Recorded) => Response | Promise<Response>,
): Recorded[] {
  const calls: Recorded[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const parsed = new URL(raw, "http://localhost:5173");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const rec: Recorded = {
      url: `${parsed.pathname}${parsed.search}`,
      pathname: parsed.pathname,
      instance: parsed.searchParams.get("instance"),
      method,
      body,
    };
    calls.push(rec);
    return handler(rec);
  }) as typeof fetch;
  return calls;
}

function monta(nodo: React.ReactNode, initialEntry = "/fitness/i/inst-1/a/gym-coach/palestra") {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <QueryClientProvider client={qc}>
          <ToastProvider>{nodo}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return { host: contenitore, qc };
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 5500) {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush(30);
  }
  throw new Error("Timeout in attesa della condizione UI");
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

const WORKOUT_EX = {
  id: "we-1",
  workoutId: "w-1",
  exerciseId: "ex-1",
  exerciseName: "Military press bilanciere",
  primaryMuscle: "shoulders",
  secondaryMuscles: [],
  loadIncrementKg: 2.5,
  variantId: "var-1",
  variantName: "Bilanciere",
  leverageFactor: 1,
  vbtProfile: "overhead_press" as const,
  orderIndex: 0,
  repMin: 8,
  repMax: 10,
  repTarget: 10,
  targetRpe: 8,
  restSeconds: 90,
  preExerciseFatigue: 0,
  sets: [],
};

function makeWorkout(sets: WorkoutDto["exercises"][number]["sets"] = []): WorkoutDto {
  return {
    id: "w-1",
    templateId: null,
    title: "Upper A",
    status: "active",
    scheduledFor: null,
    startedAt: "2026-12-27T15:00:00.000Z",
    endedAt: null,
    sessionRpe: null,
    notes: null,
    autoClosed: false,
    sessionRpeEstimated: false,
    exercises: [{ ...WORKOUT_EX, sets }],
  };
}

function makeStatus(
  overrides: Partial<VbtStatusResponseDto> = {},
): VbtStatusResponseDto {
  return {
    available: true,
    bridge: { deviceConnected: true },
    exercise: {
      vbtProfile: "overhead_press",
      exerciseId: "ex-1",
      variantId: "var-1",
      exerciseName: "Military press bilanciere",
    },
    heightCm: 180,
    activeCapture: null,
    ...overrides,
  };
}

function makeAnalysis(overrides: Partial<VbtAnalysisDto> = {}): VbtAnalysisDto {
  return {
    analysisId: "an-1",
    captureId: "cap-1",
    source: "capture",
    params: {
      exercise: "overhead_press",
      heightCm: 180,
      loadKg: 40,
      romMode: "auto",
      smoothHz: 2.5,
    },
    systemReps: 10,
    rpeBase: 9.0,
    rpePersonal: 8.5,
    romAvgCm: 32.7,
    romReliable: true,
    romFallback: null,
    romSource: "displacement_3d_extent",
    mcvAvgMs: 0.5,
    vlPct: -24.6,
    reps: [
      {
        i: 1,
        t0: 0,
        t1: 1,
        durS: 1,
        eccS: 0.5,
        conS: 0.5,
        romCm: 34,
        romPct: 100,
        vPeakMs: 0.74,
        mcvMs: 0.57,
        romDeg: null,
        mcvDegS: null,
        romDegPct: null,
        meanPowerW: null,
        peakPowerW: null,
      },
      {
        i: 2,
        t0: 1.5,
        t1: 2.5,
        durS: 1,
        eccS: 0.5,
        conS: 0.5,
        romCm: 31,
        romPct: 91,
        vPeakMs: 0.56,
        mcvMs: 0.43,
        romDeg: null,
        mcvDegS: null,
        romDegPct: null,
        meanPowerW: null,
        peakPowerW: null,
      },
    ],
    notes: [
      {
        code: "velocity_loss",
        message: "Perdita di velocità moderata (−24,6 %): buono stimolo allenante.",
        severity: "info",
      },
    ],
    quality: {
      romSource: "displacement_3d_extent",
      romReliable: true,
      romFallback: null,
      fsHz: 152,
    },
    createdAt: "2026-12-27T15:10:00.000Z",
    ...overrides,
  };
}

function makeCapture(
  phase: VbtCaptureDto["phase"],
  overrides: Partial<VbtCaptureDto> = {},
): VbtCaptureDto {
  return {
    id: "cap-1",
    workoutId: "w-1",
    workoutExerciseId: "we-1",
    exerciseId: "ex-1",
    exerciseName: "Military press bilanciere",
    variantId: "var-1",
    vbtProfile: "overhead_press",
    heightCm: 180,
    loadKg: 40,
    bridgeSessionId: "sess-1",
    phase,
    csvPath: phase === "result" ? "inst-1/cap-1.csv" : null,
    startedAt: "2026-12-27T15:09:00.000Z",
    endedAt: phase === "result" ? "2026-12-27T15:10:00.000Z" : null,
    error: null,
    createdAt: "2026-12-27T15:09:00.000Z",
    latestAnalysis: phase === "result" ? makeAnalysis() : null,
    ...overrides,
  };
}

function makeDetail(
  phase: VbtCaptureDto["phase"],
  overrides?: {
    capture?: Partial<VbtCaptureDto>;
    live?: Partial<VbtCaptureDetailResponseDto["live"]>;
    codaRemainingS?: number;
  },
): VbtCaptureDetailResponseDto {
  return {
    capture: makeCapture(phase, overrides?.capture),
    live: {
      reps: overrides?.live?.reps ?? 0,
      hz: overrides?.live?.hz ?? 152,
      rows: overrides?.live?.rows ?? 100,
      updatedAt: "2026-12-27T15:09:10.000Z",
    },
    ...(overrides?.codaRemainingS !== undefined
      ? { codaRemainingS: overrides.codaRemainingS }
      : {}),
  };
}

describe("VBT Misura (ticket 255)", () => {
  test("chiavi query VBT sono separate per istanza sotto lo stesso utente", () => {
    const a = fitnessQueryKeys("u-1", "inst-a");
    const b = fitnessQueryKeys("u-1", "inst-b");
    expect(a.vbtStatus("we-1")).not.toEqual(b.vbtStatus("we-1"));
    expect(a.vbtCapture("cap-1")).not.toEqual(b.vbtCapture("cap-1"));
    expect(a.vbtStatus("we-1").slice(0, 4)).toEqual([
      "fitness",
      "u-1",
      "instance",
      "inst-a",
    ]);
  });

  test("Misura disabilitato mostra motivo leggibile per ogni reason", async () => {
    const cases: Array<[VbtStatusResponseDto["reason"], string]> = [
      ["missing_profile", "Manca il profilo movimento"],
      ["missing_height", "Completa l'altezza nel profilo"],
      ["bridge_offline", "AirPods non collegate"],
      ["capture_active", "Misura già in corso"],
      ["bad_workout_exercise", "Esercizio non disponibile per la misura"],
    ];

    for (const [reason, expected] of cases) {
      installFetch((req) => {
        if (req.pathname === "/api/fitness/workouts/active") return json(makeWorkout());
        if (req.pathname === "/api/fitness/suggest-load") {
          return json({
            suggestedWeightKg: 40,
            lastWeightKg: null,
            deltaKg: 0,
            reasons: [],
          });
        }
        if (req.pathname === "/api/fitness/vbt/status") {
          return json(
            makeStatus({
              available: false,
              reason,
              message: "fallback",
            }),
          );
        }
        return json([]);
      });

      const { host } = monta(<LiveWorkoutView />);
      await attendi(() => host.textContent?.includes(expected) ?? false);
      const misuraBtn = bottone(host, "Misura")!;
      expect(misuraBtn).not.toBeNull();
      expect(misuraBtn.disabled).toBe(true);
      expect(host.textContent).toContain(expected);
      act(() => radice?.unmount());
      radice = null;
      document.body.innerHTML = "";
    }
  });

  test("flusso completo: Misura -> connecting -> ready (countdown automatico) -> start -> live -> Termina -> closing -> result -> modifica reps/RPE -> Registra serie", async () => {
    let phase: VbtCaptureDto["phase"] = "connecting";
    let pollCount = 0;

    const calls = installFetch((req) => {
      if (req.pathname === "/api/fitness/workouts/active") return json(makeWorkout());
      if (req.pathname === "/api/fitness/suggest-load") {
        return json({
          suggestedWeightKg: 40,
          lastWeightKg: null,
          deltaKg: 0,
          reasons: [],
        });
      }
      if (req.pathname === "/api/fitness/vbt/status") return json(makeStatus());
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json({ capture: makeCapture("connecting") }, 201);
      }
      if (req.pathname === "/api/fitness/vbt/captures/cap-1" && req.method === "GET") {
        pollCount += 1;
        if (phase === "connecting" && pollCount >= 1) {
          phase = "ready";
        }
        return json(
          makeDetail(phase, {
            live: {
              reps: phase === "live" ? 6 : 0,
              hz: phase === "live" ? 152 : 120,
              rows: 100,
            },
            codaRemainingS: phase === "closing" ? 1.8 : undefined,
          }),
        );
      }
      if (
        req.pathname === "/api/fitness/vbt/captures/cap-1/start" &&
        req.method === "POST"
      ) {
        phase = "live";
        return json(makeDetail("live", { live: { reps: 0, hz: 152 } }));
      }
      if (
        req.pathname === "/api/fitness/vbt/captures/cap-1/terminate" &&
        req.method === "POST"
      ) {
        phase = "closing";
        setTimeout(() => {
          phase = "result";
        }, 420);
        return json(makeDetail("closing", { codaRemainingS: 2.0 }));
      }
      if (
        req.pathname === "/api/fitness/workouts/w-1/sets" &&
        req.method === "POST"
      ) {
        const b = req.body as { weightKg: number; reps: number; rpe: number | null };
        return json({
          set: {
            id: "set-1",
            workoutExerciseId: "we-1",
            setNumber: 1,
            setType: "working",
            weightKg: b.weightKg,
            reps: b.reps,
            rpe: b.rpe,
            e1rmKg: 53,
            createdAt: "2026-12-27T15:11:00.000Z",
          },
          workoutExerciseId: "we-1",
          nextSetSuggestion: null,
        });
      }
      return json([]);
    });

    const { host } = monta(<LiveWorkoutView />);
    await attendi(() => {
      const b = bottone(host, "Misura");
      return b !== null && !b.disabled;
    });

    clicca(bottone(host, "Misura")!);

    // Connecting: 3 righe piatte e pulsante disabilitato
    await attendi(() => host.textContent?.includes("Preparo gli AirPods") ?? false);
    expect(host.textContent).toContain("Telefono pronto");
    expect(host.textContent).toContain("AirPods collegate");
    expect(host.textContent).toContain("Cerco il movimento…");
    expect(bottone(host, "Attendo il segnale…")?.disabled).toBe(true);

    // Ready: countdown automatico 3-2-1 -> VAI -> start chiamato automaticamente
    await attendi(() => host.textContent?.includes("Pronti") ?? false);
    expect(host.querySelector('[data-testid="vbt-countdown"]')?.textContent).toBe("3");

    await attendi(
      () =>
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.pathname === "/api/fitness/vbt/captures/cap-1/start",
        ),
      5000,
    );

    // Live: rep e Hz visibili
    await attendi(() => host.querySelector('[data-testid="vbt-live-reps"]') !== null);
    await attendi(() => host.textContent?.includes("152 Hz") ?? false);
    await attendi(
      () => host.querySelector('[data-testid="vbt-live-reps"]')?.textContent === "06",
    );

    // Termina -> closing con coda -> result
    clicca(bottone(host, "Termina serie")!);
    await attendi(() => host.textContent?.includes("Chiudo la serie") ?? false);
    expect(host.querySelector('[data-testid="vbt-tail-remaining"]')).not.toBeNull();

    // Referto piatto
    await attendi(() => host.textContent?.includes("10 rep rilevate") ?? false);
    expect(host.textContent).toContain("32,7");
    expect(host.textContent).toContain("0,50");
    expect(host.textContent).toContain("VL −24,6 %");
    expect(host.textContent).toContain("personale 8,5");
    expect(host.textContent).toContain("Perdita di velocità moderata");

    // Modifica reps (10 -> 9) e RPE (default personale 8,5 -> 8,0)
    const minusReps = host.querySelector(
      'button[aria-label="Diminuisci Rep fatte"]',
    ) as HTMLButtonElement;
    const minusRpe = host.querySelector(
      'button[aria-label="Diminuisci RPE dichiarato"]',
    ) as HTMLButtonElement;
    expect(minusReps).not.toBeNull();
    expect(minusRpe).not.toBeNull();
    clicca(minusReps);
    clicca(minusRpe);
    await flush();

    expect(host.textContent).toContain("tu: 9");
    expect(host.textContent).toContain("Valori diversi dal sistema");

    // Registra serie
    clicca(bottone(host, "Registra serie")!);
    await attendi(() =>
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.pathname === "/api/fitness/workouts/w-1/sets",
      ),
    );

    const logCall = calls.find(
      (c) =>
        c.method === "POST" &&
        c.pathname === "/api/fitness/workouts/w-1/sets",
    )!;
    expect(logCall.body).toEqual({
      workoutExerciseId: "we-1",
      setType: "working",
      weightKg: 40,
      reps: 9,
      rpe: 8,
      vbtCaptureId: "cap-1",
    });

    await attendi(() =>
      document.body.textContent?.includes("Serie 1 registrata · sistema e utente salvati") ?? false,
    );

    // Nessuna chiamata diretta a bridge/analyzer dal browser: solo /api/fitness/*
    expect(calls.every((c) => c.pathname.startsWith("/api/fitness/"))).toBe(true);
  });

  test("ROM non affidabile: nessun cm nello strip, colonna ROM nascosta, nota deterministica visibile", async () => {
    const analysis = makeAnalysis({
      romReliable: false,
      romAvgCm: null,
      romFallback: "missing_lever_frac",
      romSource: "gyro_verticale",
      reps: [
        {
          i: 1,
          t0: 0,
          t1: 1,
          durS: 1,
          eccS: 0.5,
          conS: 0.5,
          romCm: null,
          romPct: null,
          vPeakMs: 0.72,
          mcvMs: 0.51,
          romDeg: null,
          mcvDegS: null,
          romDegPct: null,
          meanPowerW: null,
          peakPowerW: null,
        },
      ],
      notes: [
        {
          code: "rom_unreliable",
          message:
            "ROM non affidabile, mostrati solo velocità e perdita di velocità (braccio non disponibile per questo esercizio; sorgente: giroscopio).",
          severity: "warning",
        },
      ],
    });

    installFetch((req) => {
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json(
          { capture: makeCapture("result", { latestAnalysis: analysis }) },
          201,
        );
      }
      return json({});
    });

    const { host } = monta(
      <VbtCaptureView
        workoutExercise={WORKOUT_EX}
        setNumber={1}
        weightKg={40}
        instanceId="inst-1"
        onRegister={async () => {}}
        onClose={() => {}}
      />,
    );

    await attendi(() => host.textContent?.includes("10 rep rilevate") ?? false);
    expect(host.textContent).toContain("ROM non affidabile");
    expect(host.textContent).not.toContain("ROM cm");
    expect(host.textContent).not.toContain("32,7 cm");
  });

  test("errore rete su Termina serie mostra errore italiano con Riprova e si riprende", async () => {
    let terminateAttempts = 0;

    installFetch((req) => {
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json({ capture: makeCapture("live") }, 201);
      }
      if (req.pathname === "/api/fitness/vbt/captures/cap-1" && req.method === "GET") {
        return json(makeDetail("live", { live: { reps: 4, hz: 148 } }));
      }
      if (
        req.pathname === "/api/fitness/vbt/captures/cap-1/terminate" &&
        req.method === "POST"
      ) {
        terminateAttempts += 1;
        if (terminateAttempts === 1) {
          return json({ message: "Rete non disponibile" }, 503);
        }
        return json(makeDetail("result"));
      }
      return json({});
    });

    const { host } = monta(
      <VbtCaptureView
        workoutExercise={WORKOUT_EX}
        setNumber={1}
        weightKg={40}
        instanceId="inst-1"
        onRegister={async () => {}}
        onClose={() => {}}
      />,
    );

    await attendi(() => host.querySelector('[data-testid="vbt-live-reps"]') !== null);
    clicca(bottone(host, "Termina serie")!);

    await attendi(() => host.textContent?.includes("Rete non disponibile") ?? false);
    expect(bottone(host, "Riprova")).not.toBeNull();

    clicca(bottone(host, "Riprova")!);
    await attendi(() => host.textContent?.includes("10 rep rilevate") ?? false);
    expect(terminateAttempts).toBe(2);
  });

  test("uscita dal referto senza registrare chiede conferma e non elimina la cattura", async () => {
    let closed = false;
    const calls = installFetch((req) => {
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json({ capture: makeCapture("result") }, 201);
      }
      return json({});
    });

    const { host } = monta(
      <VbtCaptureView
        workoutExercise={WORKOUT_EX}
        setNumber={3}
        weightKg={40}
        instanceId="inst-1"
        onRegister={async () => {}}
        onClose={() => {
          closed = true;
        }}
      />,
    );

    await attendi(() => host.textContent?.includes("Referto serie 3") ?? false);
    const backBtn = host.querySelector(
      'button[aria-label="Torna all\'allenamento"]',
    ) as HTMLButtonElement;
    clicca(backBtn);

    await attendi(() => document.body.textContent?.includes("Esci senza registrare?") ?? false);
    expect(closed).toBe(false);

    clicca(bottone(document.body, "Esci senza registrare")!);
    await flush();
    expect(closed).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" ||
          c.pathname.endsWith("/cancel"),
      ),
    ).toBe(false);
  });

  test("back durante il countdown annulla la cattura e blocca il marker start", async () => {
    let closed = false;
    const calls = installFetch((req) => {
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json({ capture: makeCapture("ready") }, 201);
      }
      if (req.pathname === "/api/fitness/vbt/captures/cap-1/cancel") {
        return json({ ok: true, capture: makeCapture("cancelled") });
      }
      return json({});
    });

    const { host } = monta(
      <VbtCaptureView
        workoutExercise={WORKOUT_EX}
        setNumber={1}
        weightKg={40}
        instanceId="inst-1"
        onRegister={async () => {}}
        onClose={() => {
          closed = true;
        }}
      />,
    );

    await attendi(() => host.querySelector('[data-testid="vbt-countdown"]') !== null);
    const backBtn = host.querySelector(
      'button[aria-label="Torna all\'allenamento"]',
    ) as HTMLButtonElement;
    clicca(backBtn);
    await flush(80);

    expect(closed).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.pathname === "/api/fitness/vbt/captures/cap-1/cancel",
      ),
    ).toBe(true);
    expect(calls.some((c) => c.pathname.endsWith("/start"))).toBe(false);
  });

  test("unmount ferma il polling senza ulteriori richieste", async () => {
    const calls = installFetch((req) => {
      if (req.pathname === "/api/fitness/vbt/captures" && req.method === "POST") {
        return json({ capture: makeCapture("live") }, 201);
      }
      if (req.pathname === "/api/fitness/vbt/captures/cap-1" && req.method === "GET") {
        return json(makeDetail("live", { live: { reps: 2, hz: 150 } }));
      }
      return json({});
    });

    const { host } = monta(
      <VbtCaptureView
        workoutExercise={WORKOUT_EX}
        setNumber={1}
        weightKg={40}
        instanceId="inst-1"
        onRegister={async () => {}}
        onClose={() => {}}
      />,
    );

    await attendi(() => host.querySelector('[data-testid="vbt-live-reps"]') !== null);
    const countBeforeUnmount = calls.length;
    act(() => radice?.unmount());
    radice = null;
    await flush(500);
    expect(calls.length).toBe(countBeforeUnmount);
  });

  test("ledger formatVbtLedgerSummary e resa in LiveWorkoutView e WorkoutHistoryView", async () => {
    const modified = formatVbtLedgerSummary(
      {
        captureId: "cap-1",
        analysisId: "an-1",
        vbtProfile: "overhead_press",
        systemReps: 10,
        rpeBase: 9.0,
        rpePersonal: 8.5,
        romAvgCm: 32.7,
        romReliable: true,
        romSource: "displacement_3d_extent",
        mcvAvgMs: 0.5,
        vlPct: -24.6,
      },
      9,
      8.0,
    );
    expect(modified.metricsLine).toBe(
      "Misurata con AirPods · MCV 0,50 m/s · VL −24,6 % · ROM 32,7 cm",
    );
    expect(modified.systemLine).toBe("Sistema: 10 rep · RPE 8,5");

    const unchangedNoRom = formatVbtLedgerSummary(
      {
        captureId: "cap-2",
        analysisId: "an-2",
        vbtProfile: "lateral_raise",
        systemReps: 12,
        rpeBase: 8.0,
        rpePersonal: null,
        romAvgCm: null,
        romReliable: false,
        romSource: "gyro_verticale",
        mcvAvgMs: 0.45,
        vlPct: -18.2,
      },
      12,
      8.0,
    );
    expect(unchangedNoRom.metricsLine).toBe(
      "Misurata con AirPods · MCV 0,45 m/s · VL −18,2 % · ROM —",
    );
    expect(unchangedNoRom.systemLine).toBeNull();

    const vbtSet = {
      id: "set-vbt",
      workoutExerciseId: "we-1",
      setNumber: 1,
      setType: "working" as const,
      weightKg: 40,
      reps: 9,
      rpe: 8,
      e1rmKg: 53,
      vbt: {
        captureId: "cap-1",
        analysisId: "an-1",
        vbtProfile: "overhead_press" as const,
        systemReps: 10,
        rpeBase: 9.0,
        rpePersonal: 8.5,
        romAvgCm: 32.7,
        romReliable: true,
        romSource: "displacement_3d_extent",
        mcvAvgMs: 0.5,
        vlPct: -24.6,
      },
      createdAt: "2026-12-27T15:10:00.000Z",
    };

    installFetch((req) => {
      if (req.pathname === "/api/fitness/workouts/active") return json(makeWorkout([vbtSet]));
      if (req.pathname === "/api/fitness/vbt/status") return json(makeStatus());
      if (req.pathname === "/api/fitness/workouts" && req.url.includes("completed")) {
        return json([
          {
            id: "w-1",
            templateId: null,
            title: "Upper A",
            status: "completed",
            scheduledFor: null,
            startedAt: "2026-12-27T15:00:00.000Z",
            endedAt: "2026-12-27T16:00:00.000Z",
            sessionRpe: 8,
            notes: null,
            autoClosed: false,
            sessionRpeEstimated: false,
            exerciseCount: 1,
            totalWorkingSets: 1,
            muscles: ["shoulders"],
          },
        ]);
      }
      if (req.pathname === "/api/fitness/workouts/w-1") {
        return json({ ...makeWorkout([vbtSet]), status: "completed" });
      }
      return json([]);
    });

    // LiveWorkoutView ledger
    const { host } = monta(<LiveWorkoutView />);
    await attendi(() =>
      host.textContent?.includes("Misurata con AirPods · MCV 0,50 m/s · VL −24,6 % · ROM 32,7 cm") ?? false,
    );
    expect(host.textContent).toContain("Sistema: 10 rep · RPE 8,5");

    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";

    // WorkoutHistoryView detail ledger
    const { host: histHost } = monta(<WorkoutHistoryView onOpenLive={() => {}} />);
    await attendi(() => histHost.textContent?.includes("Upper A") ?? false);
    clicca(bottone(histHost, "Upper A")!);
    await attendi(() =>
      document.body.textContent?.includes("Misurata con AirPods · MCV 0,50 m/s · VL −24,6 % · ROM 32,7 cm") ?? false,
    );
    expect(document.body.textContent).toContain("Sistema: 10 rep · RPE 8,5");
  });
});
