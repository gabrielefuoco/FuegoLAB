import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  VbtCaptureDetailResponseDto,
  VbtCaptureDto,
  VbtStatusResponseDto,
  ReanalyzeVbtCaptureResponse,
  LogSetResponse,
} from "@fuegolab/shared/fitness";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { errorHandler, jsonError } from "@core/http/errors";
import {
  buildVbtNotes,
  countCsvDataRows,
  createFitnessBackendApp,
  createFitnessService,
  createGymService,
  createVbtService,
  type FitnessDatabase,
  type VbtScheduler,
  type VbtTimerHandle,
} from "../index";
import * as fitnessSchema from "../schema";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const BRIDGE_URL = "http://bridge.internal.secret:8765";
const BRIDGE_TOKEN = "BRIDGE_SECRET_TOKEN_XYZ_123";
const ANALYZER_URL = "http://analyzer.internal.secret:8766";
const ANALYZER_TOKEN = "ANALYZER_SECRET_TOKEN_ABC_987";

const SAMPLE_CSV = [
  "ts_ns,wx,wy,wz,gx,gy,gz,linx,liny,linz,t_host",
  ...Array.from({ length: 25 }, (_, i) =>
    `${1_000_000_000 + i * 10_000_000},0,0,0,0,0,9.81,0,0,${(i % 2) * 0.5},${i * 0.01}`,
  ),
].join("\n") + "\n";

const EMPTY_CSV = "ts_ns,wx,wy,wz,gx,gy,gz,linx,liny,linz,t_host\n";

function sampleAnalysis(overrides: Record<string, unknown> = {}) {
  return {
    file: "/tmp/analyzer-secret-temp-12345.csv",
    summary: {
      reps: 10,
      reps_complete: 10,
      mcv_best_ms: 0.56,
      mcv_last_ms: 0.42,
      velocity_loss_mcv_pct: -25.0,
      v_peak_best_ms: 0.91,
      v_peak_last_ms: 0.72,
      rom_cm: [34, 33, 32],
      est_rpe: 9.0,
      ...(overrides.summary as Record<string, unknown> | undefined),
    },
    reps: (overrides.reps as unknown[]) ?? [
      {
        i: 1,
        t0: 1.0,
        t1: 2.5,
        dur_s: 1.5,
        ecc_s: 0.8,
        con_s: 0.7,
        rom_cm: 34.0,
        rom_pct: 100.0,
        v_peak_ms: 0.91,
        mcv_ms: 0.56,
        rom_deg: 22.0,
        mcv_deg_s: 30.0,
        rom_deg_pct: null,
        mean_power_w: 220,
        peak_power_w: 350,
      },
      {
        i: 2,
        t0: 2.5,
        t1: 4.1,
        dur_s: 1.6,
        ecc_s: 0.8,
        con_s: 0.8,
        rom_cm: 31.4,
        rom_pct: 92.4,
        v_peak_ms: 0.72,
        mcv_ms: 0.44,
        rom_deg: 20.5,
        mcv_deg_s: 26.0,
        rom_deg_pct: null,
        mean_power_w: 173,
        peak_power_w: 282,
      },
    ],
    quality: {
      mode: "continuous",
      rom_source: "displacement_3d_extent",
      rom_reliable: true,
      rom_fallback: null,
      fs_hz: 150.2,
      duration_s: 25.0,
      moving_s: 18.0,
      samples: 3750,
      gaps_gt_50ms: 0,
      max_gap_ms: 0,
      reps_with_gap: 0,
      gravity_coherence: 0.98,
      axis_explained: 0.82,
      saturation_gyro: false,
      saturation_accel: false,
      events: [{ t: 0, event: "start" }],
      ...(overrides.quality as Record<string, unknown> | undefined),
    },
  };
}

class FakeClock implements VbtScheduler {
  nowMs = Date.parse("2026-12-27T12:00:00.000Z");
  private nextId = 1;
  private timers = new Map<number, { fireAt: number; fn: () => void }>();

  now = () => new Date(this.nowMs);

  setTimeout(fn: () => void, ms: number): VbtTimerHandle {
    const id = this.nextId++;
    this.timers.set(id, { fireAt: this.nowMs + ms, fn });
    return {
      cancel: () => {
        this.timers.delete(id);
      },
    };
  }

  async advance(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    while (true) {
      let earliest: { id: number; fireAt: number; fn: () => void } | null = null;
      for (const [id, t] of this.timers.entries()) {
        if (t.fireAt <= target && (!earliest || t.fireAt < earliest.fireAt)) {
          earliest = { id, ...t };
        }
      }
      if (!earliest) break;
      this.timers.delete(earliest.id);
      this.nowMs = earliest.fireAt;
      earliest.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    this.nowMs = target;
    await Promise.resolve();
  }

  pendingCount(): number {
    return this.timers.size;
  }
}

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

function createFakeUpstream() {
  const requests: RecordedRequest[] = [];
  const state = {
    bridgeStatusCode: 200,
    bridgeDeviceConnected: true,
    bridgeActive: null as null | { id: string },
    bridgeStartStatus: 200,
    bridgeStartBody: null as Record<string, unknown> | null,
    bridgeSessionId: "20261227_120000_timer",
    bridgeSessionStatus: "streaming" as "requested" | "streaming" | "done",
    bridgeSessionEndReason: undefined as string | undefined,
    bridgeSessionRows: 0,
    bridgeSessionEvents: [] as Array<{ kind: string; detail?: string }>,
    bridgeCsv: SAMPLE_CSV,
    bridgeCsvStatus: 200,
    bridgeStopStatus: 200,
    bridgeThrow: null as Error | null,
    bridgeAutoCloseOnStop: true,

    analyzerLiveStatus: 200,
    analyzerLiveState: {
      state: "waiting" as "waiting" | "streaming",
      reps: 0,
      hz: 0,
      rows: 0,
      updated_at: "2026-12-27T12:00:01.000Z",
    },
    analyzerMarkStatus: 200,
    analyzerAnalyzeStatus: 200,
    analyzerAnalyzeOutput: sampleAnalysis(),
    analyzerAnalyzeThrow: null as Error | null,
    analyzerDeleteCalls: 0,
  };

  const jsonResp = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchImpl = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k.toLowerCase()] = v;
      }
    }
    const body = typeof init?.body === "string" ? init.body : null;
    requests.push({ url, method, headers, body });

    // --- Bridge ---
    if (url.startsWith(BRIDGE_URL)) {
      if (state.bridgeThrow) throw state.bridgeThrow;
      const p = url.slice(BRIDGE_URL.length);
      if (method === "GET" && p === "/status") {
        if (state.bridgeStatusCode !== 200) {
          return jsonResp({ ok: false, error: "secret internal err" }, state.bridgeStatusCode);
        }
        return jsonResp({
          device_connected: state.bridgeDeviceConnected,
          active: state.bridgeActive,
        });
      }
      if (method === "POST" && p === "/command") {
        const parsed = body ? (JSON.parse(body) as { action?: string }) : {};
        if (parsed.action === "stream_start") {
          if (state.bridgeStartStatus !== 200) {
            return jsonResp(
              state.bridgeStartBody ?? { ok: false, error: "stream already active", id: "other-sid" },
              state.bridgeStartStatus,
            );
          }
          state.bridgeActive = { id: state.bridgeSessionId };
          state.bridgeSessionStatus = "streaming";
          return jsonResp({
            ok: true,
            id: state.bridgeSessionId,
            mode: "timer",
            seconds: 120,
          });
        }
        if (parsed.action === "stream_stop") {
          if (state.bridgeStopStatus !== 200) {
            return jsonResp({ ok: false, error: "no device connected" }, state.bridgeStopStatus);
          }
          if (state.bridgeAutoCloseOnStop) {
            state.bridgeSessionStatus = "done";
            state.bridgeSessionEndReason = "stop";
            state.bridgeActive = null;
          }
          return jsonResp({ ok: true, active: state.bridgeSessionId });
        }
      }
      if (method === "GET" && p.endsWith(".json") && p.startsWith("/sessions/")) {
        return jsonResp({
          id: state.bridgeSessionId,
          status: state.bridgeSessionStatus,
          end_reason: state.bridgeSessionEndReason,
          rows: state.bridgeSessionRows,
          events: state.bridgeSessionEvents,
        });
      }
      if (method === "GET" && p.endsWith(".csv") && p.startsWith("/sessions/")) {
        if (state.bridgeCsvStatus !== 200) {
          return jsonResp({ ok: false, error: "csv missing" }, state.bridgeCsvStatus);
        }
        return new Response(state.bridgeCsv, {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      }
      return jsonResp({ ok: false, error: "unhandled bridge route" }, 404);
    }

    // --- Analyzer ---
    if (url.startsWith(ANALYZER_URL)) {
      const p = url.slice(ANALYZER_URL.length);
      if (method === "POST" && p === "/v1/live") {
        if (state.analyzerLiveStatus !== 200) {
          return jsonResp(
            { ok: false, error: { code: "ANALYSIS_FAILED", message: "boom secret" } },
            state.analyzerLiveStatus,
          );
        }
        const parsed = body ? (JSON.parse(body) as { session_id?: string }) : {};
        return jsonResp({ ok: true, session_id: parsed.session_id });
      }
      if (method === "GET" && p.startsWith("/v1/live/")) {
        if (state.analyzerLiveStatus !== 200) {
          return jsonResp({ ok: false, error: { code: "NOT_FOUND", message: "nope" } }, state.analyzerLiveStatus);
        }
        return jsonResp({
          ok: true,
          session_id: state.bridgeSessionId,
          ...state.analyzerLiveState,
        });
      }
      if (method === "POST" && p.endsWith("/mark")) {
        if (state.analyzerMarkStatus !== 200) {
          return jsonResp({ ok: false, error: { code: "ANALYSIS_FAILED", message: "mark fail" } }, state.analyzerMarkStatus);
        }
        return jsonResp({
          ok: true,
          session_id: state.bridgeSessionId,
          ts_ns: 1_234_567_890,
        });
      }
      if (method === "DELETE" && p.startsWith("/v1/live/")) {
        state.analyzerDeleteCalls++;
        return jsonResp({ ok: true });
      }
      if (method === "POST" && p === "/v1/analyze") {
        if (state.analyzerAnalyzeThrow) throw state.analyzerAnalyzeThrow;
        if (state.analyzerAnalyzeStatus !== 200) {
          return jsonResp(
            {
              ok: false,
              error: {
                code: "ANALYSIS_FAILED",
                message: `secret internal failure at ${ANALYZER_URL}`,
              },
            },
            state.analyzerAnalyzeStatus,
          );
        }
        const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : {};
        return jsonResp({
          ok: true,
          analysis: state.analyzerAnalyzeOutput,
          params: {
            exercise: parsed.exercise ?? null,
            height_cm: parsed.height_cm ?? null,
            load_kg: parsed.load_kg ?? null,
            rom_mode: parsed.rom_mode ?? "auto",
            smooth_hz: parsed.smooth_hz ?? 2.5,
          },
        });
      }
      return jsonResp({ ok: false, error: { code: "NOT_FOUND", message: "unknown" } }, 404);
    }

    throw new Error(`Unexpected real network URL in test: ${url}`);
  };

  return { state, requests, fetchImpl };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function assertNoSecrets(text: string) {
  expect(text).not.toContain(BRIDGE_TOKEN);
  expect(text).not.toContain(ANALYZER_TOKEN);
  expect(text).not.toContain(BRIDGE_URL);
  expect(text).not.toContain(ANALYZER_URL);
  expect(text).not.toContain("analyzer-secret-temp");
}

function createHarness(configOverrides: Record<string, unknown> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vbt-svc-test-"));
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });

  cleanups.push(() => {
    try {
      sqlite.close();
    } catch {
      // already closed
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  const clock = new FakeClock();
  const upstream = createFakeUpstream();

  const seedTime = clock.now();
  (db as any)
    .insert(coreSchema.user)
    .values([
      { id: "user-a", name: "Alice", email: "a@example.com", emailVerified: true, createdAt: seedTime, updatedAt: seedTime },
      { id: "user-b", name: "Bob", email: "b@example.com", emailVerified: true, createdAt: seedTime, updatedAt: seedTime },
    ])
    .run();
  db.insert(coreSchema.instances)
    .values([
      { id: "inst-a", appId: "fitness", name: "Palestra A", createdAt: seedTime },
      { id: "inst-b", appId: "fitness", name: "Palestra B", createdAt: seedTime },
    ])
    .run();

  const gymSvc = createGymService({ db, now: clock.now });
  const fitnessSvc = createFitnessService({ db, now: clock.now });
  const vbtSvc = createVbtService({
    db,
    now: clock.now,
    fetchImpl: upstream.fetchImpl,
    scheduler: clock,
    config: {
      bridgeUrl: BRIDGE_URL,
      bridgeToken: BRIDGE_TOKEN,
      analyzerUrl: ANALYZER_URL,
      analyzerToken: ANALYZER_TOKEN,
      dataDir,
      tailDelayMs: 2_000,
      maxCaptureMs: 120_000,
      bridgeFinalizeWaitMs: 10_000,
      bridgePollIntervalMs: 500,
      minReadyRows: 20,
      ...configOverrides,
    },
  });

  const fitnessApp = createFitnessBackendApp({
    db,
    now: clock.now,
    fetchImpl: upstream.fetchImpl,
    vbtService: vbtSvc,
    resolveInstance: ({ userId }) => (userId === "user-b" ? "inst-b" : "inst-a"),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    const t = clock.now();
    c.set("user", {
      id: userId,
      name: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      image: null,
      accentColor: "blue",
      createdAt: t,
      updatedAt: t,
    } as SessionUser);
    return next();
  });
  fitnessApp.mountRoutes(api);
  app.route("/api", api);

  // Fixtures base
  fitnessSvc.upsertProfile("inst-a", { heightCm: 180 });
  fitnessSvc.upsertProfile("inst-b", { heightCm: 175 });

  const exA = gymSvc.createExercise("inst-a", {
    name: "Military Press",
    primaryMuscle: "shoulders",
    vbtProfile: "overhead_press",
  });
  const exANoProfile = gymSvc.createExercise("inst-a", {
    name: "Squat Libero",
    primaryMuscle: "quads",
    vbtProfile: null,
  });
  const woA = gymSvc.startOrCreateWorkout("inst-a", { title: "Push A", status: "active" });
  const weA = gymSvc.addExerciseToWorkout("inst-a", woA.id, { exerciseId: exA.id }).workoutExercise;
  const weANoProfile = gymSvc.addExerciseToWorkout("inst-a", woA.id, { exerciseId: exANoProfile.id }).workoutExercise;

  const exB = gymSvc.createExercise("inst-b", {
    name: "Military Press B",
    primaryMuscle: "shoulders",
    vbtProfile: "overhead_press",
  });
  const woB = gymSvc.startOrCreateWorkout("inst-b", { title: "Push B", status: "active" });
  const weB = gymSvc.addExerciseToWorkout("inst-b", woB.id, { exerciseId: exB.id }).workoutExercise;

  const authA = { "x-test-user": "user-a", "Content-Type": "application/json" };
  const authB = { "x-test-user": "user-b", "Content-Type": "application/json" };

  return {
    dataDir,
    db,
    clock,
    upstream,
    gymSvc,
    fitnessSvc,
    vbtSvc,
    app,
    authA,
    authB,
    exA,
    exB,
    woA,
    woB,
    weA,
    weANoProfile,
    weB,
  };
}

describe("buildVbtNotes & countCsvDataRows", () => {
  test("countCsvDataRows salta header, righe vuote e timestamp non validi", () => {
    expect(countCsvDataRows(EMPTY_CSV)).toBe(0);
    expect(countCsvDataRows(SAMPLE_CSV)).toBe(25);
    expect(countCsvDataRows("ts_ns,wx\n\n123,0\ninvalid,0\n456,1\n")).toBe(2);
  });

  test("buildVbtNotes produce note deterministiche in italiano su ROM, VL, RPE, anomalie e timeout", () => {
    const clean = buildVbtNotes(sampleAnalysis());
    expect(clean.some((n) => n.severity === "warning")).toBe(false);
    expect(clean.find((n) => n.code === "velocity_loss")?.message).toContain("-25,0 %");
    expect(clean.find((n) => n.code === "est_rpe")?.message).toContain("9,0");

    const bad = buildVbtNotes(
      sampleAnalysis({
        summary: {
          reps: 2,
          reps_complete: 0,
          velocity_loss_mcv_pct: -35.4,
          est_rpe: 9.5,
          rom_shortfall: { rep: 2, side: "stretch" },
        },
        reps: [
          { i: 1, anomalous: true, mcv_ms: 0.4 },
          { i: 2, partial: true, mcv_ms: 0.3 },
        ],
        quality: {
          rom_reliable: false,
          rom_fallback: "missing_height_cm",
          rom_source: "displacement_3d_extent",
          sensor_slip: true,
          gaps_gt_50ms: 2,
          max_gap_ms: 140,
          reps_with_gap: 1,
          saturation_gyro: true,
          fs_hz: 42,
          gravity_coherence: 0.72,
          set_reason: "no_set_detected",
        },
      }),
      { timedOut: true },
    );

    const codes = bad.map((n) => n.code);
    expect(codes).toContain("timed_out");
    expect(codes).toContain("no_reps");
    expect(codes).toContain("no_set_detected");
    expect(codes).toContain("rom_unreliable");
    expect(codes).toContain("sensor_slip");
    expect(codes).toContain("signal_gaps");
    expect(codes).toContain("sensor_saturation");
    expect(codes).toContain("low_sample_rate");
    expect(codes).toContain("low_gravity_coherence");
    expect(codes).toContain("anomalous_reps");
    expect(codes).toContain("rom_shortfall");
    expect(bad.find((n) => n.code === "rom_unreliable")?.message).toContain(
      "altezza mancante",
    );
    expect(bad.find((n) => n.code === "timed_out")?.message).toContain("120 s");
  });
});

describe("VBT status & disponibilità", () => {
  test("GET /api/fitness/vbt/status restituisce tutti i motivi tipizzati", async () => {
    const h = createHarness();

    // OK
    const okRes = await h.app.request(
      `/api/fitness/vbt/status?workoutExerciseId=${h.weA.id}`,
      { headers: h.authA },
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as VbtStatusResponseDto;
    expect(okJson.available).toBe(true);
    expect(okJson.bridge.deviceConnected).toBe(true);
    expect(okJson.exercise?.vbtProfile).toBe("overhead_press");
    expect(okJson.heightCm).toBe(180);

    // bad_workout_exercise (anche se appartiene a un'altra istanza)
    const badRes = await h.app.request(
      `/api/fitness/vbt/status?workoutExerciseId=${h.weB.id}`,
      { headers: h.authA },
    );
    expect(((await badRes.json()) as VbtStatusResponseDto).reason).toBe(
      "bad_workout_exercise",
    );

    // missing_profile
    const noProfRes = await h.app.request(
      `/api/fitness/vbt/status?workoutExerciseId=${h.weANoProfile.id}`,
      { headers: h.authA },
    );
    expect(((await noProfRes.json()) as VbtStatusResponseDto).reason).toBe(
      "missing_profile",
    );

    // missing_height
    h.fitnessSvc.upsertProfile("inst-a", { heightCm: null });
    const noHeightRes = await h.app.request(
      `/api/fitness/vbt/status?workoutExerciseId=${h.weA.id}`,
      { headers: h.authA },
    );
    expect(((await noHeightRes.json()) as VbtStatusResponseDto).reason).toBe(
      "missing_height",
    );

    // bridge_offline
    h.fitnessSvc.upsertProfile("inst-a", { heightCm: 180 });
    h.upstream.state.bridgeDeviceConnected = false;
    const offRes = await h.app.request(
      `/api/fitness/vbt/status?workoutExerciseId=${h.weA.id}`,
      { headers: h.authA },
    );
    const offJson = (await offRes.json()) as VbtStatusResponseDto;
    expect(offJson.available).toBe(false);
    expect(offJson.reason).toBe("bridge_offline");
    assertNoSecrets(JSON.stringify(offJson));
  });
});

describe("VBT ciclo completo, archivio CSV, rianalisi e logSet", () => {
  test("connecting → ready → start(mark) → live → terminate(coda 2s) → result → logSet → reanalyze", async () => {
    const h = createHarness();

    // 1. Create capture
    const createRes = await h.app.request("/api/fitness/vbt/captures", {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({ workoutExerciseId: h.weA.id, loadKg: 40 }),
    });
    expect(createRes.status).toBe(201);
    const createdText = await createRes.text();
    assertNoSecrets(createdText);
    const { capture } = JSON.parse(createdText) as { capture: VbtCaptureDto };
    expect(capture.phase).toBe("connecting");
    expect(capture.bridgeSessionId).toBe("20261227_120000_timer");

    // Verifica auth Bearer e Content-Length verso bridge e analyzer
    const startReq = h.upstream.requests.find((r) => r.url.endsWith("/command"));
    expect(startReq?.headers.authorization).toBe(`Bearer ${BRIDGE_TOKEN}`);
    expect(JSON.parse(startReq?.body ?? "{}")).toEqual({
      action: "stream_start",
      mode: "timer",
      seconds: 120,
    });
    const liveReq = h.upstream.requests.find((r) => r.url.endsWith("/v1/live"));
    expect(liveReq?.headers.authorization).toBe(`Bearer ${ANALYZER_TOKEN}`);
    expect(liveReq?.headers["content-length"]).toBeDefined();

    // 2. Status segnala capture_active alla stessa istanza (con id) e all'altra (senza id)
    const stA = (await (
      await h.app.request(`/api/fitness/vbt/status?workoutExerciseId=${h.weA.id}`, { headers: h.authA })
    ).json()) as VbtStatusResponseDto;
    expect(stA.reason).toBe("capture_active");
    expect(stA.activeCapture?.id).toBe(capture.id);

    const stB = (await (
      await h.app.request(`/api/fitness/vbt/status?workoutExerciseId=${h.weB.id}`, { headers: h.authB })
    ).json()) as VbtStatusResponseDto;
    expect(stB.reason).toBe("capture_active");
    expect(stB.activeCapture).toBeNull();

    // 3. Poche righe → resta connecting
    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 0,
      hz: 120.5,
      rows: 5,
      updated_at: "2026-12-27T12:00:01.000Z",
    };
    const poll1 = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(poll1.capture.phase).toBe("connecting");
    expect(poll1.live.rows).toBe(5);

    // 4. Start prima di ready → 409
    const earlyStart = await h.app.request(`/api/fitness/vbt/captures/${capture.id}/start`, {
      method: "POST",
      headers: h.authA,
    });
    expect(earlyStart.status).toBe(409);

    // 5. Terminate prima di ready → 409
    const earlyTerm = await h.app.request(`/api/fitness/vbt/captures/${capture.id}/terminate`, {
      method: "POST",
      headers: h.authA,
    });
    expect(earlyTerm.status).toBe(409);

    // 6. Almeno 20 righe → avanza a ready
    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 0,
      hz: 151.3,
      rows: 25,
      updated_at: "2026-12-27T12:00:02.000Z",
    };
    const poll2 = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(poll2.capture.phase).toBe("ready");

    // 7. Start (marker VAI) → live, idempotente
    const startRes1 = await h.app.request(`/api/fitness/vbt/captures/${capture.id}/start`, {
      method: "POST",
      headers: h.authA,
    });
    expect(startRes1.status).toBe(200);
    expect(((await startRes1.json()) as VbtCaptureDetailResponseDto).capture.phase).toBe("live");
    const markCountAfterFirst = h.upstream.requests.filter((r) => r.url.endsWith("/mark")).length;
    expect(markCountAfterFirst).toBe(1);

    const startRes2 = await h.app.request(`/api/fitness/vbt/captures/${capture.id}/start`, {
      method: "POST",
      headers: h.authA,
    });
    expect(startRes2.status).toBe(200);
    expect(h.upstream.requests.filter((r) => r.url.endsWith("/mark")).length).toBe(1);

    // 8. Live polling espone rep/hz
    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 4,
      hz: 153.2,
      rows: 600,
      updated_at: "2026-12-27T12:00:10.000Z",
    };
    const pollLive = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(pollLive.live.reps).toBe(4);
    expect(pollLive.live.hz).toBe(153.2);

    // 9. Terminate → closing con codaRemainingS = 2, non bloccante, idempotente
    const term1 = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}/terminate`, {
        method: "POST",
        headers: h.authA,
      })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(term1.capture.phase).toBe("closing");
    expect(term1.codaRemainingS).toBe(2);

    // Ripetuto dopo 1 s: non duplica timer né stop
    await h.clock.advance(1_000);
    const term2 = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}/terminate`, {
        method: "POST",
        headers: h.authA,
      })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(term2.capture.phase).toBe("closing");
    expect(term2.codaRemainingS).toBe(1);
    expect(
      h.upstream.requests.filter((r) => r.body?.includes("stream_stop")).length,
    ).toBe(0);

    // 10. Scade coda 2 s → stop → download CSV → archive → analyze → result
    await h.clock.advance(1_000);
    await h.vbtSvc.waitForActiveFinalize();

    const finalRes = await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, {
      headers: h.authA,
    });
    const finalText = await finalRes.text();
    assertNoSecrets(finalText);
    const finalDto = JSON.parse(finalText) as VbtCaptureDetailResponseDto;
    expect(finalDto.capture.phase).toBe("result");
    expect(finalDto.capture.csvPath).toBe(`inst-a/${capture.id}.csv`);
    expect(h.vbtSvc.hasActiveLock()).toBe(false);
    expect(h.upstream.state.analyzerDeleteCalls).toBe(1);

    // Verifica stop non duplicato e parametri analyzer esatti
    expect(
      h.upstream.requests.filter((r) => r.body?.includes("stream_stop")).length,
    ).toBe(1);
    const analyzeReq = h.upstream.requests.find((r) => r.url.endsWith("/v1/analyze"));
    expect(analyzeReq?.headers.authorization).toBe(`Bearer ${ANALYZER_TOKEN}`);
    const analyzeBody = JSON.parse(analyzeReq?.body ?? "{}") as Record<string, unknown>;
    expect(analyzeBody.exercise).toBe("overhead_press");
    expect(analyzeBody.height_cm).toBe(180);
    expect(analyzeBody.load_kg).toBe(40);
    expect(analyzeBody.rom_mode).toBe("auto");
    expect(analyzeBody.smooth_hz).toBe(2.5);
    expect(analyzeBody.csv).toBe(SAMPLE_CSV);

    // Verifica CSV archiviato su disco
    const archivedPath = path.join(h.dataDir, "inst-a", `${capture.id}.csv`);
    expect(fs.existsSync(archivedPath)).toBe(true);
    expect(fs.readFileSync(archivedPath, "utf8")).toBe(SAMPLE_CSV);

    // Verifica DTO analisi
    const analysis = finalDto.capture.latestAnalysis!;
    expect(analysis.source).toBe("capture");
    expect(analysis.systemReps).toBe(10);
    expect(analysis.rpeBase).toBe(9.0);
    expect(analysis.rpePersonal).toBeNull();
    expect(analysis.romReliable).toBe(true);
    expect(analysis.romAvgCm).toBe(32.7);
    expect(analysis.mcvAvgMs).toBe(0.5);
    expect(analysis.vlPct).toBe(-25.0);
    expect(analysis.reps).toHaveLength(2);
    expect(analysis.notes.length).toBeGreaterThan(0);

    // Terminate su result → idempotente
    const termAfter = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}/terminate`, {
        method: "POST",
        headers: h.authA,
      })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(termAfter.capture.phase).toBe("result");
    expect(h.upstream.requests.filter((r) => r.url.endsWith("/v1/analyze")).length).toBe(1);

    // 11. logSet con valori utente diversi dal sistema: entrambi conservati
    const logRes = await h.app.request(`/api/fitness/workouts/${h.woA.id}/sets`, {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({
        workoutExerciseId: h.weA.id,
        weightKg: 42.5,
        reps: 9,
        rpe: 8.0,
        vbtCaptureId: capture.id,
      }),
    });
    expect(logRes.status).toBe(201);
    const logged = (await logRes.json()) as LogSetResponse;
    expect(logged.set.weightKg).toBe(42.5);
    expect(logged.set.reps).toBe(9);
    expect(logged.set.rpe).toBe(8.0);
    expect(logged.set.vbt?.analysisId).toBe(analysis.analysisId);
    expect(logged.set.vbt?.systemReps).toBe(10);
    expect(logged.set.vbt?.rpeBase).toBe(9.0);
    expect(logged.set.vbt?.romAvgCm).toBe(32.7);

    // 12. Reanalyze con altezza null → nuova snapshot immutabile, capture/serie invariati
    h.upstream.state.analyzerAnalyzeOutput = sampleAnalysis({
      summary: { reps: 9, reps_complete: 9, est_rpe: 8.5, velocity_loss_mcv_pct: -20.0 },
      quality: { rom_reliable: false, rom_fallback: "missing_height_cm", rom_source: "displacement_3d_extent" },
    });
    const reRes = await h.app.request(`/api/fitness/vbt/captures/${capture.id}/reanalyze`, {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({ heightCm: null, romMode: "gyro", smoothHz: 3.0 }),
    });
    expect(reRes.status).toBe(201);
    const reData = (await reRes.json()) as ReanalyzeVbtCaptureResponse;
    expect(reData.analysisId).not.toBe(analysis.analysisId);
    expect(reData.analysis.source).toBe("reanalyze");
    expect(reData.analysis.romReliable).toBe(false);
    expect(reData.analysis.romAvgCm).toBeNull();
    expect(reData.analysis.reps[0]?.romCm).toBeNull();
    expect(reData.analysis.notes.some((n) => n.code === "rom_unreliable")).toBe(true);

    // Serie salvata mostra ANCORA la snapshot `capture`, non `reanalyze`!
    const workout = h.gymSvc.getWorkout("inst-a", h.woA.id);
    expect(workout.exercises[0]?.sets[0]?.vbt?.analysisId).toBe(analysis.analysisId);
    expect(workout.exercises[0]?.sets[0]?.vbt?.systemReps).toBe(10);
    expect(workout.exercises[0]?.sets[0]?.vbt?.romReliable).toBe(true);

    // Snapshot nel DB sono 2 righe distinte
    const rows = h.db
      .select()
      .from(fitnessSchema.vbtAnalyses)
      .where(eq(fitnessSchema.vbtAnalyses.captureId, capture.id))
      .all();
    expect(rows).toHaveLength(2);
  });
});

describe("VBT timeout 120 s, disconnessione, errori, cancel, riconciliazione e isolamento", () => {
  test("watchdog 120 s con dati produce result con timedOut e nota deterministica", async () => {
    const h = createHarness();
    const { capture } = (await (
      await h.app.request("/api/fitness/vbt/captures", {
        method: "POST",
        headers: h.authA,
        body: JSON.stringify({ workoutExerciseId: h.weA.id, loadKg: 40 }),
      })
    ).json()) as { capture: VbtCaptureDto };

    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 3,
      hz: 150,
      rows: 100,
      updated_at: "2026-12-27T12:00:05.000Z",
    };
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA });
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}/start`, {
      method: "POST",
      headers: h.authA,
    });

    await h.clock.advance(120_000);
    await h.vbtSvc.waitForActiveFinalize();

    const res = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(res.capture.phase).toBe("result");
    expect(res.capture.timedOut).toBe(true);
    expect(res.capture.latestAnalysis?.quality.timedOut).toBe(true);
    expect(
      res.capture.latestAnalysis?.notes.some((n) => n.code === "timed_out"),
    ).toBe(true);
    expect(h.vbtSvc.hasActiveLock()).toBe(false);
  });

  test("watchdog 120 s in connecting senza righe archivia CSV vuoto e va in error", async () => {
    const h = createHarness();
    h.upstream.state.bridgeCsv = EMPTY_CSV;

    const { capture } = (await (
      await h.app.request("/api/fitness/vbt/captures", {
        method: "POST",
        headers: h.authA,
        body: JSON.stringify({ workoutExerciseId: h.weA.id }),
      })
    ).json()) as { capture: VbtCaptureDto };

    await h.clock.advance(120_000);
    await h.vbtSvc.waitForActiveFinalize();

    const res = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(res.capture.phase).toBe("error");
    expect(res.capture.timedOut).toBe(true);
    expect(res.capture.error).toContain("120 s");
    expect(fs.existsSync(path.join(h.dataDir, "inst-a", `${capture.id}.csv`))).toBe(true);
    expect(h.vbtSvc.hasActiveLock()).toBe(false);
  });

  test("bridge chiude con end_reason: timer → result legittimo con timedOut", async () => {
    const h = createHarness();
    const { capture } = (await (
      await h.app.request("/api/fitness/vbt/captures", {
        method: "POST",
        headers: h.authA,
        body: JSON.stringify({ workoutExerciseId: h.weA.id, loadKg: 40 }),
      })
    ).json()) as { capture: VbtCaptureDto };

    h.upstream.state.bridgeSessionStatus = "done";
    h.upstream.state.bridgeSessionEndReason = "timer";
    h.upstream.state.bridgeSessionRows = 25;

    await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA });
    await h.vbtSvc.waitForActiveFinalize();

    const res = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(res.capture.phase).toBe("result");
    expect(res.capture.timedOut).toBe(true);
    expect(
      res.capture.latestAnalysis?.notes.some((n) => n.code === "timed_out"),
    ).toBe(true);
  });

  test("disconnessione device non attende 90 s: dopo ~10 s analizza CSV parziale", async () => {
    const h = createHarness();
    const { capture } = (await (
      await h.app.request("/api/fitness/vbt/captures", {
        method: "POST",
        headers: h.authA,
        body: JSON.stringify({ workoutExerciseId: h.weA.id, loadKg: 40 }),
      })
    ).json()) as { capture: VbtCaptureDto };

    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 2,
      hz: 150,
      rows: 100,
      updated_at: "2026-12-27T12:00:02.000Z",
    };
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA });
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}/start`, {
      method: "POST",
      headers: h.authA,
    });

    // Disconnessione WS sul bridge (la sessione resta streaming)
    h.upstream.state.bridgeSessionEvents = [{ kind: "ws_disconnected" }];
    h.upstream.state.bridgeAutoCloseOnStop = false;
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA });
    expect(h.vbtSvc.hasActiveLock()).toBe(true);

    // Dopo 10 s (non 90 s!) finalizza col CSV già flush-ato
    await h.clock.advance(10_000);
    await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA });
    await h.vbtSvc.waitForActiveFinalize();

    const res = (await (
      await h.app.request(`/api/fitness/vbt/captures/${capture.id}`, { headers: h.authA })
    ).json()) as VbtCaptureDetailResponseDto;
    expect(res.capture.phase).toBe("result");
    expect(
      res.capture.latestAnalysis?.notes.some((n) => n.code === "disconnected"),
    ).toBe(true);
    expect(h.vbtSvc.hasActiveLock()).toBe(false);
  });

  test("errori bridge 409, analyzer 500, doppio capture globale, cancel e isolamento istanza", async () => {
    const h = createHarness();

    // Bridge 409 stream already active
    h.upstream.state.bridgeStartStatus = 409;
    const c409 = await h.app.request("/api/fitness/vbt/captures", {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({ workoutExerciseId: h.weA.id }),
    });
    expect(c409.status).toBe(409);
    assertNoSecrets(await c409.text());
    expect(h.vbtSvc.hasActiveLock()).toBe(false);

    // Avvio riuscito + doppio capture rifiutato (stessa e altra istanza)
    h.upstream.state.bridgeStartStatus = 200;
    const c1Res = await h.app.request("/api/fitness/vbt/captures", {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({ workoutExerciseId: h.weA.id }),
    });
    expect(c1Res.status).toBe(201);
    const { capture: c1 } = (await c1Res.json()) as { capture: VbtCaptureDto };

    const dupA = await h.app.request("/api/fitness/vbt/captures", {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({ workoutExerciseId: h.weA.id }),
    });
    expect(dupA.status).toBe(409);
    const dupAJson = (await dupA.json()) as { id?: string; phase?: string };
    expect(dupAJson.id).toBe(c1.id);
    expect(dupAJson.phase).toBe("connecting");

    const dupB = await h.app.request("/api/fitness/vbt/captures", {
      method: "POST",
      headers: h.authB,
      body: JSON.stringify({ workoutExerciseId: h.weB.id }),
    });
    expect(dupB.status).toBe(409);
    const dupBJson = (await dupB.json()) as { id?: string };
    expect(dupBJson.id).toBeUndefined();

    // Isolamento su tutte le rotte
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}`, { headers: h.authB })).status).toBe(404);
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}/start`, { method: "POST", headers: h.authB })).status).toBe(404);
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}/terminate`, { method: "POST", headers: h.authB })).status).toBe(404);
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}/cancel`, { method: "POST", headers: h.authB })).status).toBe(404);
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}`, { method: "DELETE", headers: h.authB })).status).toBe(404);
    expect((await h.app.request(`/api/fitness/vbt/captures/${c1.id}/reanalyze`, { method: "POST", headers: h.authB, body: "{}" })).status).toBe(404);

    // Cancel idempotente libera lock
    const cancel1 = await h.app.request(`/api/fitness/vbt/captures/${c1.id}`, {
      method: "DELETE",
      headers: h.authA,
    });
    expect(cancel1.status).toBe(200);
    expect(((await cancel1.json()) as { capture: VbtCaptureDto }).capture.phase).toBe("cancelled");
    expect(h.vbtSvc.hasActiveLock()).toBe(false);

    const cancel2 = await h.app.request(`/api/fitness/vbt/captures/${c1.id}/cancel`, {
      method: "POST",
      headers: h.authA,
    });
    expect(cancel2.status).toBe(200);

    // Analyzer 500 durante analyze → error pulito senza URL/token, CSV comunque archiviato!
    h.upstream.state.bridgeSessionId = "20261227_120100_timer";
    h.upstream.state.analyzerAnalyzeStatus = 500;
    const { capture: c2 } = (await (
      await h.app.request("/api/fitness/vbt/captures", {
        method: "POST",
        headers: h.authA,
        body: JSON.stringify({ workoutExerciseId: h.weA.id }),
      })
    ).json()) as { capture: VbtCaptureDto };

    h.upstream.state.analyzerLiveState = {
      state: "streaming",
      reps: 1,
      hz: 140,
      rows: 30,
      updated_at: "2026-12-27T12:01:02.000Z",
    };
    await h.app.request(`/api/fitness/vbt/captures/${c2.id}`, { headers: h.authA });
    await h.app.request(`/api/fitness/vbt/captures/${c2.id}/terminate`, {
      method: "POST",
      headers: h.authA,
    });
    await h.clock.advance(2_000);
    await h.vbtSvc.waitForActiveFinalize();

    const c2Text = await (
      await h.app.request(`/api/fitness/vbt/captures/${c2.id}`, { headers: h.authA })
    ).text();
    assertNoSecrets(c2Text);
    const c2Dto = JSON.parse(c2Text) as VbtCaptureDetailResponseDto;
    expect(c2Dto.capture.phase).toBe("error");
    expect(c2Dto.capture.csvPath).toBe(`inst-a/${c2.id}.csv`);
    expect(h.vbtSvc.hasActiveLock()).toBe(false);

    // Rianalisi successiva sul CSV salvato funziona!
    h.upstream.state.analyzerAnalyzeStatus = 200;
    const reOk = await h.app.request(`/api/fitness/vbt/captures/${c2.id}/reanalyze`, {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({}),
    });
    expect(reOk.status).toBe(201);

    // logSet rifiuta capture non in result e di altro workoutExercise
    const logNotResult = await h.app.request(`/api/fitness/workouts/${h.woA.id}/sets`, {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({
        workoutExerciseId: h.weA.id,
        weightKg: 40,
        reps: 5,
        vbtCaptureId: c2.id,
      }),
    });
    expect(logNotResult.status).toBe(409);

    // logSet rifiuta capture di altro workoutExercise dello stesso workout
    h.db
      .insert(fitnessSchema.vbtCaptures)
      .values({
        id: "cap-other-we",
        instanceId: "inst-a",
        workoutId: h.woA.id,
        workoutExerciseId: h.weANoProfile.id,
        exerciseId: h.weANoProfile.exerciseId,
        variantId: h.weANoProfile.variantId,
        vbtProfile: "overhead_press",
        phase: "result",
        createdAt: h.clock.now(),
      })
      .run();
    const logWrongWe = await h.app.request(`/api/fitness/workouts/${h.woA.id}/sets`, {
      method: "POST",
      headers: h.authA,
      body: JSON.stringify({
        workoutExerciseId: h.weA.id,
        weightKg: 40,
        reps: 5,
        vbtCaptureId: "cap-other-we",
      }),
    });
    expect(logWrongWe.status).toBe(400);
  });

  test("reconcileStaleCaptures chiude le catture rimaste attive dopo un restart", () => {
    const h = createHarness();
    h.db
      .insert(fitnessSchema.vbtCaptures)
      .values({
        id: "cap-orphan",
        instanceId: "inst-a",
        workoutId: h.woA.id,
        workoutExerciseId: h.weA.id,
        exerciseId: h.exA.id,
        variantId: h.weA.variantId,
        vbtProfile: "overhead_press",
        phase: "live",
        createdAt: h.clock.now(),
      })
      .run();

    const freshSvc = createVbtService({
      db: h.db,
      now: h.clock.now,
      fetchImpl: h.upstream.fetchImpl,
      scheduler: h.clock,
      config: { dataDir: h.dataDir },
    });
    expect(freshSvc.reconcileStaleCaptures()).toBe(1);
    const updated = h.db
      .select()
      .from(fitnessSchema.vbtCaptures)
      .where(eq(fitnessSchema.vbtCaptures.id, "cap-orphan"))
      .get();
    expect(updated?.phase).toBe("error");
    expect(updated?.error).toContain("riavvio");
    expect(freshSvc.hasActiveLock()).toBe(false);
  });
});
