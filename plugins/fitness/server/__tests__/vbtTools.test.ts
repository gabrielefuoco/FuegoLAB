import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { VBT_PROFILE_KEYS } from "@fuegolab/shared/fitness";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import type { HitlDatabase } from "@core/hitl/propose";
import { AppError } from "@core/http/errors";
import type { ToolContext } from "@core/registry/types";
import {
  GYM_TOOL_LABELS,
  VBT_ROM_MODES,
  createDietService,
  createFitnessBackendApp,
  createGymCoachTools,
  createGymService,
  createVbtService,
  type FitnessDatabase,
  type VbtCaptureReportDetail,
  type VbtService,
} from "../index";
import * as fitnessSchema from "../schema";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const SECRET_ANALYZER_URL = "http://analyzer.internal.secret:8766";
const SECRET_ANALYZER_TOKEN = "ANALYZER_SECRET_TOKEN_TOOL_TEST";
const SAMPLE_CSV =
  [
    "ts_ns,wx,wy,wz,gx,gy,gz,linx,liny,linz,t_host",
    ...Array.from(
      { length: 20 },
      (_, i) =>
        `${1_000_000_000 + i * 10_000_000},0,0,0,0,0,9.81,0,0,${(i % 2) * 0.5},${i * 0.01}`,
    ),
  ].join("\n") + "\n";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-vbt-tools-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createHarness() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date("2026-12-27T10:00:00.000Z");
  (db as any)
    .insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
  (db as any)
    .insert(coreSchema.instances)
    .values([
      { id: "inst-a", appId: "fitness", name: "Palestra A", createdAt: now },
      { id: "inst-b", appId: "fitness", name: "Palestra B", createdAt: now },
    ])
    .run();
  (db as any)
    .insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "inst-a", userId: "user-a", role: "owner" },
      { instanceId: "inst-b", userId: "user-b", role: "owner" },
    ])
    .run();

  cleanups.push(() => sqlite.close());
  return { sqlite, db, hitlDb: db as unknown as HitlDatabase };
}

function makeToolContext(instanceId: string): ToolContext {
  return {
    userId: instanceId === "inst-a" ? "user-a" : "user-b",
    instanceId,
    appId: "fitness",
    agentId: "gym-coach",
    chatId: "chat-vbt-1",
    turnId: "turn-vbt-1",
    emitHitlProposed: () => {},
  };
}

async function execTool(
  tool: { execute: (...args: any[]) => Promise<any> },
  params: Record<string, unknown>,
) {
  return tool.execute("tc-vbt", params, undefined, undefined, undefined);
}

function parseToolJson(res: { content: Array<{ type: string; text?: string }> }) {
  const first = res.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") {
    throw new Error("Expected text tool result");
  }
  return { raw: first.text, data: JSON.parse(first.text) };
}

function makeReps(count: number, romReliable = true) {
  return Array.from({ length: count }, (_, idx) => ({
    i: idx + 1,
    t0: idx * 1.5,
    t1: (idx + 1) * 1.5,
    dur_s: 1.5,
    ecc_s: 0.8,
    con_s: 0.7,
    rom_cm: romReliable ? 32.0 + (idx % 3) * 0.5 : 32.0,
    rom_pct: romReliable ? 100 - idx : null,
    v_peak_ms: Number((0.92 - idx * 0.01).toFixed(2)),
    mcv_ms: Number((0.55 - idx * 0.008).toFixed(3)),
    rom_deg: 20,
    mcv_deg_s: 28,
    rom_deg_pct: null,
    mean_power_w: 200,
    peak_power_w: 320,
  }));
}

function seedCapture(opts: {
  db: FitnessDatabase;
  dataDir: string;
  instanceId: string;
  exerciseName?: string;
  workoutTitle?: string;
  vbtProfile?: string;
  phase?: "result" | "error" | "cancelled";
  withCsv?: boolean;
  withCaptureAnalysis?: boolean;
  withLinkedSet?: { weightKg: number; reps: number; rpe: number | null };
  repsCount?: number;
  romReliable?: boolean;
  rpeBase?: number | null;
  rpePersonal?: number | null;
  romAvgCm?: number | null;
  mcvAvgMs?: number | null;
  vlPct?: number | null;
  createdAt?: Date;
}) {
  const gym = createGymService({ db: opts.db });
  const ex = gym.createExercise(opts.instanceId, {
    name: opts.exerciseName ?? "Military press",
    primaryMuscle: "shoulders",
    vbtProfile: (opts.vbtProfile as any) ?? "overhead_press",
  });
  const wo = gym.startOrCreateWorkout(opts.instanceId, {
    title: opts.workoutTitle ?? "Upper A",
    status: "active",
  });
  const added = gym.addExerciseToWorkout(opts.instanceId, wo.id, {
    exerciseId: ex.id,
  });

  const captureId = crypto.randomUUID();
  const createdAt = opts.createdAt ?? new Date("2026-12-27T10:00:00.000Z");
  let csvPath: string | null = null;
  if (opts.withCsv !== false) {
    csvPath = `${opts.instanceId}/${captureId}.csv`;
    const abs = path.join(opts.dataDir, csvPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, SAMPLE_CSV, "utf8");
  }

  (opts.db as any)
    .insert(fitnessSchema.vbtCaptures)
    .values({
      id: captureId,
      instanceId: opts.instanceId,
      workoutId: wo.id,
      workoutExerciseId: added.workoutExercise.id,
      exerciseId: ex.id,
      variantId: added.workoutExercise.variantId,
      vbtProfile: opts.vbtProfile ?? "overhead_press",
      heightCm: 180,
      loadKg: 40,
      bridgeSessionId: `bridge-secret-${captureId.slice(0, 8)}`,
      phase: opts.phase ?? "result",
      csvPath,
      startedAt: createdAt,
      endedAt: createdAt,
      error: null,
      createdAt,
    })
    .run();

  let captureAnalysisId: string | null = null;
  if (opts.withCaptureAnalysis !== false) {
    captureAnalysisId = crypto.randomUUID();
    const romReliable = opts.romReliable ?? true;
    const reps = makeReps(opts.repsCount ?? 10, romReliable);
    const analysisJson = {
      file: "/tmp/analyzer-secret-temp-9999.csv",
      summary: {
        reps_complete: opts.repsCount ?? 10,
        est_rpe: opts.rpeBase === undefined ? 9.0 : opts.rpeBase,
        velocity_loss_mcv_pct: opts.vlPct === undefined ? -24.6 : opts.vlPct,
      },
      reps,
      quality: {
        rom_reliable: romReliable,
        rom_source: romReliable ? "displacement_3d_extent" : "gyro_verticale",
        rom_fallback: romReliable ? null : "low_axis",
        fs_hz: 150,
      },
      huge_debug_field: "SHOULD_NEVER_APPEAR_IN_TOOL_OUTPUT",
    };

    (opts.db as any)
      .insert(fitnessSchema.vbtAnalyses)
      .values({
        id: captureAnalysisId,
        captureId,
        instanceId: opts.instanceId,
        source: "capture",
        paramsJson: JSON.stringify({
          exercise: opts.vbtProfile ?? "overhead_press",
          height_cm: 180,
          load_kg: 40,
          rom_mode: "auto",
          smooth_hz: 2.5,
        }),
        analysisJson: JSON.stringify(analysisJson),
        systemReps: opts.repsCount ?? 10,
        rpeBase: opts.rpeBase === undefined ? 9.0 : opts.rpeBase,
        rpePersonal: opts.rpePersonal ?? null,
        romAvgCm: opts.romAvgCm === undefined ? (romReliable ? 32.7 : null) : opts.romAvgCm,
        mcvAvgMs: opts.mcvAvgMs === undefined ? 0.5 : opts.mcvAvgMs,
        vlPct: opts.vlPct === undefined ? -24.6 : opts.vlPct,
        notesJson: JSON.stringify([
          {
            code: "est_rpe",
            severity: "info",
            message:
              "RPE stimato dal sistema: 9,0 (stima euristica dalla perdita di velocità).",
          },
          ...(!romReliable
            ? [
                {
                  code: "rom_unreliable",
                  severity: "warning",
                  message:
                    "ROM non affidabile, mostrati solo velocità e perdita di velocità.",
                },
              ]
            : []),
        ]),
        createdAt,
      })
      .run();
  }

  let linkedSetId: string | null = null;
  if (opts.withLinkedSet) {
    const logged = gym.logSet(opts.instanceId, {
      workoutId: wo.id,
      workoutExerciseId: added.workoutExercise.id,
      weightKg: opts.withLinkedSet.weightKg,
      reps: opts.withLinkedSet.reps,
      rpe: opts.withLinkedSet.rpe,
      vbtCaptureId: captureId,
    });
    linkedSetId = logged.set.id;
  }

  return {
    captureId,
    captureAnalysisId,
    exerciseId: ex.id,
    workoutId: wo.id,
    workoutExerciseId: added.workoutExercise.id,
    linkedSetId,
    csvPath,
  };
}

describe("gym-coach VBT tools (ticket 256)", () => {
  test("registrazione tool, label italiane, schema whitelist e assenza di start/stop da chat", () => {
    const app = createFitnessBackendApp({ db: undefined as never });
    const coach = app.agents["gym-coach"] as { toolNames?: string[] };
    expect(coach.toolNames).toContain("gym_vbt_list_captures");
    expect(coach.toolNames).toContain("gym_vbt_get_analysis");
    expect(coach.toolNames).toContain("gym_vbt_reanalyze");
    expect(
      coach.toolNames?.some((n) => n.includes("start") || n.includes("stop")),
    ).toBe(false);

    expect(GYM_TOOL_LABELS.gym_vbt_list_captures).toBeTruthy();
    expect(GYM_TOOL_LABELS.gym_vbt_get_analysis).toBeTruthy();
    expect(GYM_TOOL_LABELS.gym_vbt_reanalyze).toBeTruthy();

    const h = createHarness();
    const tools = createGymCoachTools(makeToolContext("inst-a"), {
      gymService: createGymService({ db: h.db }),
      dietService: createDietService({ db: h.db }),
      database: h.hitlDb,
    });
    const reanalyzeTool = tools.find((t) => t.name === "gym_vbt_reanalyze")!;
    expect(reanalyzeTool.parameters.additionalProperties).toBe(false);
    expect(
      Value.Check(reanalyzeTool.parameters, {
        captureId: "cap-1",
        heightCm: 180,
        loadKg: 40,
        romMode: "gyro",
        smoothHz: 3.0,
        exercise: "overhead_press",
      }),
    ).toBe(true);
    // Parametro fuori whitelist rifiutato.
    expect(
      Value.Check(reanalyzeTool.parameters, {
        captureId: "cap-1",
        debugFlag: true,
      }),
    ).toBe(false);
    // Profilo non ammesso rifiutato.
    expect(
      Value.Check(reanalyzeTool.parameters, {
        captureId: "cap-1",
        exercise: "squat_invalido",
      }),
    ).toBe(false);
    // romMode verifica esatta contro il contratto analyzer.
    expect(VBT_ROM_MODES).toEqual([
      "auto",
      "displacement",
      "projection",
      "gyro",
    ]);
    expect(VBT_PROFILE_KEYS).toHaveLength(6);
  });

  test("gym_vbt_list_captures filtra per istanza, esercizio e workout senza leak di path/altre istanze", async () => {
    const h = createHarness();
    const dataDir = createTempDir();
    const vbtSvc = createVbtService({
      db: h.db,
      config: { dataDir },
      fetchImpl: async () => {
        throw new Error("Analyzer/bridge NON devono essere chiamati");
      },
    });

    const a1 = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      exerciseName: "Military press",
      workoutTitle: "Upper A",
      withLinkedSet: { weightKg: 40, reps: 9, rpe: 8.5 },
      rpeBase: 9.0,
      rpePersonal: 8.5,
      createdAt: new Date("2026-12-27T10:00:00.000Z"),
    });
    const a2 = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      exerciseName: "Curl bilanciere",
      workoutTitle: "Arms B",
      vbtProfile: "curl",
      withCsv: false,
      createdAt: new Date("2026-12-27T11:00:00.000Z"),
    });
    // Cattura di un'altra istanza: non deve mai apparire.
    seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-b",
      exerciseName: "Segreto Bob",
      workoutTitle: "Segreto",
    });

    // Aggiunge una snapshot reanalyze più recente su a1: list deve comunque mostrare `capture`.
    (h.db as any)
      .insert(fitnessSchema.vbtAnalyses)
      .values({
        id: crypto.randomUUID(),
        captureId: a1.captureId,
        instanceId: "inst-a",
        source: "reanalyze",
        paramsJson: JSON.stringify({}),
        analysisJson: JSON.stringify({}),
        systemReps: 7,
        rpeBase: 7.5,
        rpePersonal: null,
        romAvgCm: 29,
        mcvAvgMs: 0.6,
        vlPct: -12,
        notesJson: "[]",
        createdAt: new Date("2026-12-27T12:00:00.000Z"),
      })
      .run();

    const tools = createGymCoachTools(makeToolContext("inst-a"), {
      gymService: createGymService({ db: h.db }),
      dietService: createDietService({ db: h.db }),
      vbtService: vbtSvc,
      database: h.hitlDb,
    });
    const listTool = tools.find((t) => t.name === "gym_vbt_list_captures")!;

    const all = parseToolJson(await execTool(listTool, {}));
    expect(all.data.total).toBe(2);
    expect(all.raw).not.toContain("Segreto Bob");
    expect(all.raw).not.toContain(".csv");
    expect(all.raw).not.toContain("bridge-secret");
    expect(all.data.captures[0].captureId).toBe(a2.captureId);
    expect(all.data.captures[0].hasCsv).toBe(false);
    expect(all.data.captures[1]).toMatchObject({
      captureId: a1.captureId,
      exerciseName: "Military press",
      systemReps: 10, // dalla snapshot `capture`, non dalla `reanalyze` (7)
      rpeBase: 9.0,
      rpePersonal: 8.5,
      hasCsv: true,
      userSet: { weightKg: 40, reps: 9, rpe: 8.5 },
    });

    const byExercise = parseToolJson(
      await execTool(listTool, { exerciseId: a1.exerciseId }),
    );
    expect(byExercise.data.total).toBe(1);
    expect(byExercise.data.captures[0].captureId).toBe(a1.captureId);

    const byWorkout = parseToolJson(
      await execTool(listTool, { workoutId: a2.workoutId }),
    );
    expect(byWorkout.data.total).toBe(1);
    expect(byWorkout.data.captures[0].captureId).toBe(a2.captureId);

    const limited = parseToolJson(await execTool(listTool, { limit: 1 }));
    expect(limited.data.total).toBe(1);
  });

  test("gym_vbt_get_analysis legge snapshot capture + serie utente senza chiamare analyzer, tronca >30 rep e nasconde ROM non affidabile", async () => {
    const h = createHarness();
    const dataDir = createTempDir();
    let fetchCalls = 0;
    const vbtSvc = createVbtService({
      db: h.db,
      config: {
        dataDir,
        analyzerUrl: SECRET_ANALYZER_URL,
        analyzerToken: SECRET_ANALYZER_TOKEN,
      },
      fetchImpl: async () => {
        fetchCalls++;
        throw new Error("Analyzer NON deve essere chiamato da get_analysis");
      },
    });

    const cap = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      repsCount: 10,
      rpeBase: 9.0,
      rpePersonal: 8.5,
      romAvgCm: 32.7,
      mcvAvgMs: 0.5,
      vlPct: -24.6,
      withLinkedSet: { weightKg: 40, reps: 8, rpe: 8.0 },
    });

    const manyReps = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      repsCount: 36,
      romReliable: false,
      romAvgCm: 32.7,
    });

    const noAnalysis = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      phase: "error",
      withCaptureAnalysis: false,
    });

    const otherInstance = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-b",
    });

    const tools = createGymCoachTools(makeToolContext("inst-a"), {
      gymService: createGymService({ db: h.db }),
      dietService: createDietService({ db: h.db }),
      vbtService: vbtSvc,
      database: h.hitlDb,
    });
    const getTool = tools.find((t) => t.name === "gym_vbt_get_analysis")!;

    const res = parseToolJson(await execTool(getTool, { captureId: cap.captureId }));
    expect(fetchCalls).toBe(0);
    expect(res.data).toMatchObject({
      captureId: cap.captureId,
      source: "capture",
      systemReps: 10,
      rpeBase: 9.0,
      rpePersonal: 8.5,
      romAvgCm: 32.7,
      romReliable: true,
      mcvAvgMs: 0.5,
      vlPct: -24.6,
      repsTotal: 10,
      repsTruncated: false,
      userSet: { weightKg: 40, reps: 8, rpe: 8.0 },
      diff: { repsDiff: -2, rpeDiff: -0.5, rpeReferenceSource: "personal" },
    });
    expect(res.data.reps).toHaveLength(10);
    expect(res.data.notes.length).toBeGreaterThan(0);
    // Mai dump di analysis_json, path temporanei, token o URL interni.
    expect(res.raw).not.toContain("SHOULD_NEVER_APPEAR_IN_TOOL_OUTPUT");
    expect(res.raw).not.toContain("analyzer-secret-temp");
    expect(res.raw).not.toContain(SECRET_ANALYZER_TOKEN);
    expect(res.raw).not.toContain(SECRET_ANALYZER_URL);
    expect(res.raw).not.toContain("bridge-secret");
    expect(res.raw).not.toContain(".csv");

    // includeReps: false omette la tabella.
    const noReps = parseToolJson(
      await execTool(getTool, { captureId: cap.captureId, includeReps: false }),
    );
    expect(noReps.data.reps).toBeUndefined();

    // >30 rep: troncata a 15 + 15 con nota; ROM non affidabile -> null ovunque.
    const trunc = parseToolJson(
      await execTool(getTool, { captureId: manyReps.captureId }),
    );
    expect(trunc.data.romReliable).toBe(false);
    expect(trunc.data.romAvgCm).toBeNull();
    expect(trunc.data.repsTotal).toBe(36);
    expect(trunc.data.repsTruncated).toBe(true);
    expect(trunc.data.reps).toHaveLength(30);
    expect(trunc.data.reps[0].i).toBe(1);
    expect(trunc.data.reps[29].i).toBe(36);
    expect(trunc.data.reps.every((r: { romCm: number | null }) => r.romCm === null)).toBe(true);
    expect(trunc.data.repsNote).toContain("prime 15 e ultime 15");

    // Errori 404 chiari: senza analisi, altra istanza, inesistente.
    const errNoAnalysis = parseToolJson(
      await execTool(getTool, { captureId: noAnalysis.captureId }),
    );
    expect(errNoAnalysis.data).toMatchObject({
      status: "error",
      code: "NOT_FOUND",
      httpStatus: 404,
    });

    const errOther = parseToolJson(
      await execTool(getTool, { captureId: otherInstance.captureId }),
    );
    expect(errOther.data).toMatchObject({
      status: "error",
      code: "NOT_FOUND",
      httpStatus: 404,
    });

    const errMissing = parseToolJson(
      await execTool(getTool, { captureId: "non-esiste" }),
    );
    expect(errMissing.data).toMatchObject({
      status: "error",
      code: "NOT_FOUND",
      httpStatus: 404,
    });
    expect(fetchCalls).toBe(0);
  });

  test("gym_vbt_reanalyze crea nuova snapshot reanalyze senza toccare workout_sets, capture o CSV, e traduce errori analyzer", async () => {
    const h = createHarness();
    const dataDir = createTempDir();
    const sentPayloads: Array<Record<string, unknown>> = [];
    let analyzerMode: "ok" | "error500" = "ok";

    const vbtSvc = createVbtService({
      db: h.db,
      config: {
        dataDir,
        analyzerUrl: SECRET_ANALYZER_URL,
        analyzerToken: SECRET_ANALYZER_TOKEN,
      },
      fetchImpl: async (url, init) => {
        expect(String(url)).toBe(`${SECRET_ANALYZER_URL}/v1/analyze`);
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        sentPayloads.push(body);
        if (analyzerMode === "error500") {
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: "ANALYSIS_FAILED", message: "boom interno" },
            }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            params: {
              exercise: body.exercise,
              height_cm: body.height_cm,
              load_kg: body.load_kg,
              rom_mode: body.rom_mode,
              smooth_hz: body.smooth_hz,
            },
            analysis: {
              file: "/tmp/analyzer-secret-reanalyze.csv",
              summary: {
                reps_complete: 9,
                velocity_loss_mcv_pct: -20.0,
                est_rpe: 8.5,
              },
              reps: makeReps(9, true).map((r) => ({ ...r, rom_cm: 35.0, mcv_ms: 0.54 })),
              quality: {
                rom_reliable: true,
                rom_source: "gyro_verticale",
                rom_fallback: null,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const cap = seedCapture({
      db: h.db,
      dataDir,
      instanceId: "inst-a",
      repsCount: 10,
      rpeBase: 9.0,
      romAvgCm: 32.7,
      mcvAvgMs: 0.5,
      vlPct: -24.6,
      withLinkedSet: { weightKg: 40, reps: 8, rpe: 8.0 },
    });

    const tools = createGymCoachTools(makeToolContext("inst-a"), {
      gymService: createGymService({ db: h.db }),
      dietService: createDietService({ db: h.db }),
      vbtService: vbtSvc,
      database: h.hitlDb,
    });
    const reanalyzeTool = tools.find((t) => t.name === "gym_vbt_reanalyze")!;

    const ok = parseToolJson(
      await execTool(reanalyzeTool, {
        captureId: cap.captureId,
        heightCm: 185,
        loadKg: 42.5,
        romMode: "gyro",
        smoothHz: 3.0,
        exercise: "pushdown",
        extraForbiddenParam: "ignored",
      }),
    );

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.csv).toBe(SAMPLE_CSV);
    expect(sentPayloads[0]!.height_cm).toBe(185);
    expect(sentPayloads[0]!.load_kg).toBe(42.5);
    expect(sentPayloads[0]!.rom_mode).toBe("gyro");
    expect(sentPayloads[0]!.smooth_hz).toBe(3.0);
    expect(sentPayloads[0]!.exercise).toBe("pushdown");
    expect("extraForbiddenParam" in sentPayloads[0]!).toBe(false);

    expect(ok.data.status).toBe("reanalyzed");
    expect(ok.data.source).toBe("reanalyze");
    expect(ok.data.analysisId).toBeTruthy();
    expect(ok.data.analysisId).not.toBe(cap.captureAnalysisId);
    expect(ok.data.summary).toMatchObject({
      systemReps: 9,
      rpeBase: 8.5,
      romAvgCm: 35.0,
      mcvAvgMs: 0.54,
      vlPct: -20.0,
    });
    expect(ok.data.diffVsCapture).toEqual({
      systemReps: -1,
      romAvgCm: 2.3,
      mcvAvgMs: 0.04,
      vlPct: 4.6,
      rpeBase: -0.5,
    });
    expect(ok.raw).not.toContain(SECRET_ANALYZER_TOKEN);
    expect(ok.raw).not.toContain(SECRET_ANALYZER_URL);
    expect(ok.raw).not.toContain("analyzer-secret-reanalyze");

    // DB: 2 snapshot distinte (capture immutata + reanalyze), serie e CSV invariati.
    const analyses = (h.db as any)
      .select()
      .from(fitnessSchema.vbtAnalyses)
      .where(eq(fitnessSchema.vbtAnalyses.captureId, cap.captureId))
      .all();
    expect(analyses).toHaveLength(2);
    const captureSnap = analyses.find((a: any) => a.source === "capture");
    expect(captureSnap.systemReps).toBe(10);
    expect(captureSnap.rpeBase).toBe(9.0);

    const setRow = (h.db as any)
      .select()
      .from(fitnessSchema.workoutSets)
      .where(eq(fitnessSchema.workoutSets.id, cap.linkedSetId!))
      .get();
    expect(setRow.reps).toBe(8);
    expect(setRow.rpe).toBe(8.0);
    expect(setRow.weightKg).toBe(40);
    expect(fs.readFileSync(path.join(dataDir, cap.csvPath!), "utf8")).toBe(
      SAMPLE_CSV,
    );

    // Errore analyzer -> messaggio pulito in italiano senza token/URL.
    analyzerMode = "error500";
    const errRes = parseToolJson(
      await execTool(reanalyzeTool, {
        captureId: cap.captureId,
        romMode: "auto",
      }),
    );
    expect(errRes.data.status).toBe("error");
    expect(errRes.data.message).toBe("Analisi VBT non riuscita.");
    expect(errRes.raw).not.toContain(SECRET_ANALYZER_TOKEN);
    expect(errRes.raw).not.toContain(SECRET_ANALYZER_URL);
    expect(errRes.raw).not.toContain("boom interno");
  });

  test("delega pulita con vbtService fake", async () => {
    const h = createHarness();
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const fakeReport: VbtCaptureReportDetail = {
      capture: {
        captureId: "cap-fake-1",
        createdAt: "2026-12-27T10:00:00.000Z",
        startedAt: null,
        endedAt: null,
        workoutId: "wo-1",
        workoutExerciseId: "we-1",
        exerciseId: "ex-1",
        exerciseName: "Military press",
        variantId: "var-1",
        vbtProfile: "overhead_press",
        heightCm: 180,
        loadKg: 40,
        phase: "result",
        hasCsv: true,
        error: null,
      },
      captureAnalysis: {
        analysisId: "an-cap-1",
        captureId: "cap-fake-1",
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
        rpePersonal: null,
        romAvgCm: 32.7,
        romReliable: true,
        romFallback: null,
        romSource: "displacement_3d_extent",
        mcvAvgMs: 0.5,
        vlPct: -24.6,
        reps: [],
        notes: [],
        quality: {
          romReliable: true,
          romFallback: null,
          romSource: "displacement_3d_extent",
        },
        createdAt: "2026-12-27T10:00:00.000Z",
      },
      reanalyzeCount: 0,
      linkedSet: null,
    };

    const fakeVbt = {
      listCaptureReports: (instanceId: string, opts: unknown) => {
        calls.push({ method: "listCaptureReports", args: [instanceId, opts] });
        return [];
      },
      getCaptureReport: (instanceId: string, captureId: string) => {
        calls.push({
          method: "getCaptureReport",
          args: [instanceId, captureId],
        });
        if (captureId !== "cap-fake-1") {
          throw new AppError("NOT_FOUND", "Cattura VBT non trovata", 404);
        }
        return fakeReport;
      },
      reanalyzeCapture: async (
        instanceId: string,
        captureId: string,
        input: unknown,
      ) => {
        calls.push({
          method: "reanalyzeCapture",
          args: [instanceId, captureId, input],
        });
        return {
          analysisId: "an-re-1",
          analysis: {
            ...fakeReport.captureAnalysis!,
            analysisId: "an-re-1",
            source: "reanalyze" as const,
            systemReps: 10,
            rpeBase: 8.5,
          },
        };
      },
    } as unknown as VbtService;

    const tools = createGymCoachTools(makeToolContext("inst-a"), {
      gymService: createGymService({ db: h.db }),
      dietService: createDietService({ db: h.db }),
      vbtService: fakeVbt,
      database: h.hitlDb,
    });

    await execTool(tools.find((t) => t.name === "gym_vbt_get_analysis")!, {
      captureId: "cap-fake-1",
    });
    const re = parseToolJson(
      await execTool(tools.find((t) => t.name === "gym_vbt_reanalyze")!, {
        captureId: "cap-fake-1",
        loadKg: 45,
        romMode: "projection",
      }),
    );
    expect(re.data.analysisId).toBe("an-re-1");
    expect(re.data.diffVsCapture.rpeBase).toBe(-0.5);
    expect(calls.map((c) => c.method)).toEqual([
      "getCaptureReport",
      "getCaptureReport",
      "reanalyzeCapture",
    ]);
    expect(calls[2]!.args).toEqual([
      "inst-a",
      "cap-fake-1",
      { loadKg: 45, romMode: "projection" },
    ]);
  });
});
