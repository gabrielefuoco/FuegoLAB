import fs from "node:fs";
import path from "node:path";
import {
  VBT_PROFILE_KEYS,
  type VbtAnalysisDto,
  type VbtAnalysisNoteDto,
  type VbtAnalysisParamsDto,
  type VbtAnalysisSource,
  type VbtCaptureDetailResponseDto,
  type VbtCaptureDto,
  type VbtCaptureLiveDto,
  type VbtCapturePhase,
  type VbtProfile,
  type VbtQualityDto,
  type VbtRepDto,
  type VbtRomMode,
  type VbtStatusReason,
  type VbtStatusResponseDto,
  type ReanalyzeVbtCaptureRequest,
  type ReanalyzeVbtCaptureResponse,
} from "@fuegolab/shared/fitness";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { AppError } from "@core/http/errors";
import type { FetchLike } from "./foodSources";
import { resolveEffectiveVbtProfile, type FitnessDatabase } from "./gymService";
import {
  exerciseVariants,
  exercises,
  fitnessProfiles,
  vbtAnalyses,
  vbtCaptures,
  workoutExercises,
  workoutSets,
  workouts,
} from "./schema";

// ============================================================================
// Tipi di configurazione, scheduler e errori
// ============================================================================

export const VBT_ROM_MODES = [
  "auto",
  "displacement",
  "projection",
  "gyro",
] as const;

const VALID_VBT_PROFILES = new Set<string>(VBT_PROFILE_KEYS);
const VALID_ROM_MODES = new Set<string>(VBT_ROM_MODES);
const ACTIVE_PHASES: readonly VbtCapturePhase[] = [
  "connecting",
  "ready",
  "live",
  "closing",
  "analyzing",
];
const ACTIVE_PHASE_SET = new Set<string>(ACTIVE_PHASES);
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_.-]{1,200}$/;
const SAFE_PATH_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,200}$/;

const MSG_TIMEOUT_NO_SIGNAL = "Nessun segnale entro 120 s. Riprova.";
const MSG_RESTART_INTERRUPTED =
  "Cattura interrotta dal riavvio del server. Riprova.";
const MSG_TIMED_OUT_NOTE =
  "Cattura interrotta al limite di 120 s: referto calcolato sui dati ricevuti.";
const MSG_DISCONNECTED_NOTE =
  "Connessione con le AirPods interrotta prima della chiusura: referto calcolato sui dati ricevuti.";

export interface VbtConfig {
  bridgeUrl: string | null;
  bridgeToken: string | null;
  analyzerUrl: string | null;
  analyzerToken: string | null;
  dataDir: string;
  bridgeTimeoutMs: number;
  bridgeCsvTimeoutMs: number;
  analyzerLiveTimeoutMs: number;
  analyzerTimeoutMs: number;
  tailDelayMs: number;
  maxCaptureMs: number;
  bridgeFinalizeWaitMs: number;
  bridgePollIntervalMs: number;
  minReadyRows: number;
}

export interface VbtCaptureLinkedSet {
  setId: string;
  setNumber: number;
  setType: "warmup" | "working" | "backoff" | "amrap";
  weightKg: number;
  reps: number;
  rpe: number | null;
}

export interface VbtCaptureReportSummary {
  captureId: string;
  createdAt: string;
  workoutId: string;
  workoutExerciseId: string;
  exerciseId: string;
  exerciseName: string | null;
  vbtProfile: VbtProfile;
  phase: VbtCapturePhase;
  hasCsv: boolean;
  systemReps: number | null;
  rpeBase: number | null;
  rpePersonal: number | null;
  romAvgCm: number | null;
  romReliable: boolean | null;
  mcvAvgMs: number | null;
  vlPct: number | null;
  linkedSet: VbtCaptureLinkedSet | null;
}

export interface VbtCaptureReportDetail {
  capture: {
    captureId: string;
    createdAt: string;
    startedAt: string | null;
    endedAt: string | null;
    workoutId: string;
    workoutExerciseId: string;
    exerciseId: string;
    exerciseName: string | null;
    variantId: string | null;
    vbtProfile: VbtProfile;
    heightCm: number | null;
    loadKg: number | null;
    phase: VbtCapturePhase;
    hasCsv: boolean;
    error: string | null;
  };
  captureAnalysis: VbtAnalysisDto | null;
  reanalyzeCount: number;
  linkedSet: VbtCaptureLinkedSet | null;
}

export interface VbtTimerHandle {
  cancel(): void;
}

export interface VbtScheduler {
  setTimeout(fn: () => void, ms: number): VbtTimerHandle;
}

export interface VbtServiceDeps {
  db?: FitnessDatabase;
  now?: () => Date;
  fetchImpl?: FetchLike;
  scheduler?: VbtScheduler;
  config?: Partial<VbtConfig>;
  env?: Record<string, string | undefined>;
}

/** Conflitto 409 specifico di VBT (include id/fase solo per la stessa istanza). */
export class VbtConflictError extends AppError {
  readonly conflictCode = "CAPTURE_ACTIVE" as const;
  readonly captureId?: string;
  readonly phase?: VbtCapturePhase;

  constructor(
    message: string,
    options?: { captureId?: string; phase?: VbtCapturePhase },
  ) {
    super("CHAT_BUSY", message, 409);
    this.name = "VbtConflictError";
    this.captureId = options?.captureId;
    this.phase = options?.phase;
  }
}

type UpstreamTarget = "bridge" | "analyzer";

class VbtUpstreamError extends Error {
  readonly target: UpstreamTarget;
  readonly code:
    | "UNCONFIGURED"
    | "TIMEOUT"
    | "NETWORK"
    | "UNAUTHORIZED"
    | "NOT_FOUND"
    | "CONFLICT"
    | "UNAVAILABLE"
    | "TOO_LARGE"
    | "VALIDATION"
    | "UNKNOWN_EXERCISE"
    | "FAILED";
  readonly status?: number;
  readonly activeSessionId?: string;

  constructor(
    target: UpstreamTarget,
    code: VbtUpstreamError["code"],
    message: string,
    options?: { status?: number; activeSessionId?: string },
  ) {
    super(message);
    this.name = "VbtUpstreamError";
    this.target = target;
    this.code = code;
    this.status = options?.status;
    this.activeSessionId = options?.activeSessionId;
  }
}

function defaultScheduler(): VbtScheduler {
  return {
    setTimeout(fn, ms) {
      const handle = setTimeout(fn, ms);
      if (typeof handle === "object" && typeof handle.unref === "function") {
        handle.unref();
      }
      return {
        cancel() {
          clearTimeout(handle);
        },
      };
    },
  };
}

function normalizeBaseUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function loadVbtConfig(
  source: Record<string, string | undefined> = process.env,
  overrides: Partial<VbtConfig> = {},
): VbtConfig {
  const defaultDataDir = path.resolve(
    import.meta.dir,
    "..",
    "..",
    "..",
    "data",
  );
  const baseDataDir = source.DATA_DIR?.trim() || defaultDataDir;
  const dataDir =
    overrides.dataDir ??
    (source.VBT_DATA_DIR?.trim() || path.join(baseDataDir, "vbt"));

  return {
    bridgeUrl:
      overrides.bridgeUrl !== undefined
        ? normalizeBaseUrl(overrides.bridgeUrl ?? undefined)
        : normalizeBaseUrl(source.AIRPODS_BRIDGE_URL),
    bridgeToken:
      overrides.bridgeToken !== undefined
        ? overrides.bridgeToken?.trim() || null
        : source.AIRPODS_BRIDGE_TOKEN?.trim() || null,
    analyzerUrl:
      overrides.analyzerUrl !== undefined
        ? normalizeBaseUrl(overrides.analyzerUrl ?? undefined)
        : normalizeBaseUrl(source.VBT_ANALYZER_URL),
    analyzerToken:
      overrides.analyzerToken !== undefined
        ? overrides.analyzerToken?.trim() || null
        : source.VBT_ANALYZER_TOKEN?.trim() || null,
    dataDir,
    bridgeTimeoutMs: overrides.bridgeTimeoutMs ?? 4_000,
    bridgeCsvTimeoutMs: overrides.bridgeCsvTimeoutMs ?? 10_000,
    analyzerLiveTimeoutMs: overrides.analyzerLiveTimeoutMs ?? 4_000,
    analyzerTimeoutMs: overrides.analyzerTimeoutMs ?? 15_000,
    tailDelayMs: overrides.tailDelayMs ?? 2_000,
    maxCaptureMs: overrides.maxCaptureMs ?? 120_000,
    bridgeFinalizeWaitMs: overrides.bridgeFinalizeWaitMs ?? 10_000,
    bridgePollIntervalMs: overrides.bridgePollIntervalMs ?? 250,
    minReadyRows: overrides.minReadyRows ?? 20,
  };
}

// ============================================================================
// Helper puri: validazione, CSV, note deterministiche, mapping DTO
// ============================================================================

function asVbtProfile(value: string | null | undefined): VbtProfile | null {
  if (!value) return null;
  return VALID_VBT_PROFILES.has(value) ? (value as VbtProfile) : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function formatIt(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(".", ",");
}

function isSafeSessionId(sid: string): boolean {
  if (!SAFE_SESSION_ID_RE.test(sid)) return false;
  if (sid === "." || sid === ".." || sid.includes("..")) return false;
  if (sid.startsWith(".") || sid.endsWith(".")) return false;
  return true;
}

function isSafePathSegment(segment: string): boolean {
  if (!SAFE_PATH_SEGMENT_RE.test(segment)) return false;
  if (segment === "." || segment === ".." || segment.includes("..")) {
    return false;
  }
  return true;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function countCsvDataRows(csv: string): number {
  if (!csv) return 0;
  let count = 0;
  for (const rawLine of csv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("ts_ns")) continue;
    const first = line.split(",", 1)[0] ?? "";
    const ts = Number(first);
    if (Number.isFinite(ts) && ts > 0) count++;
  }
  return count;
}

function sanitizeRawAnalysis(
  analysis: Record<string, unknown>,
  options?: { timedOut?: boolean },
): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...analysis };
  // Non conservare mai il percorso temporaneo lato analyzer nel DB.
  delete copy.file;
  const rawQuality =
    copy.quality && typeof copy.quality === "object"
      ? { ...(copy.quality as Record<string, unknown>) }
      : {};
  delete rawQuality.events;
  if (options?.timedOut) {
    rawQuality.timed_out = true;
  }
  copy.quality = rawQuality;
  return copy;
}

const ROM_FALLBACK_LABELS: Record<string, string> = {
  missing_height_cm: "altezza mancante nel profilo",
  missing_lever_frac: "braccio non disponibile per questo esercizio",
  low_gyro_axis: "asse di rotazione poco definito",
  low_axis: "asse di movimento poco definito",
};

const ROM_SOURCE_LABELS: Record<string, string> = {
  displacement_3d_extent: "spostamento 3D",
  projection_axis_pca_set: "proiezione su asse",
  gyro_verticale: "giroscopio",
};

export interface BuildVbtNotesOptions {
  timedOut?: boolean;
  disconnected?: boolean;
}

/**
 * Costruisce note deterministiche in italiano dal JSON di `vbt analyze`.
 * Nessuna LLM: solo regole riproducibili su summary, quality e reps.
 */
export function buildVbtNotes(
  analysis: Record<string, unknown>,
  options: BuildVbtNotesOptions = {},
): VbtAnalysisNoteDto[] {
  const notes: VbtAnalysisNoteDto[] = [];
  const summary =
    analysis.summary && typeof analysis.summary === "object"
      ? (analysis.summary as Record<string, unknown>)
      : {};
  const quality =
    analysis.quality && typeof analysis.quality === "object"
      ? (analysis.quality as Record<string, unknown>)
      : {};
  const reps = Array.isArray(analysis.reps)
    ? (analysis.reps as Array<Record<string, unknown>>)
    : [];

  const timedOut = options.timedOut === true || quality.timed_out === true;
  if (timedOut) {
    notes.push({
      code: "timed_out",
      message: MSG_TIMED_OUT_NOTE,
      severity: "warning",
    });
  } else if (options.disconnected === true) {
    notes.push({
      code: "disconnected",
      message: MSG_DISCONNECTED_NOTE,
      severity: "warning",
    });
  }

  const systemReps =
    asFiniteNumber(summary.reps_complete) ??
    asFiniteNumber(summary.reps) ??
    reps.length;

  if (systemReps === 0) {
    notes.push({
      code: "no_reps",
      message: "Nessuna ripetizione completa rilevata nella cattura.",
      severity: "warning",
    });
  }

  if (quality.set_reason === "no_set_detected") {
    notes.push({
      code: "no_set_detected",
      message: "Nessuna serie periodica chiara individuata nel segnale.",
      severity: "warning",
    });
  }

  const romReliable = quality.rom_reliable === true;
  if (!romReliable) {
    const fallbackRaw = asStringOrNull(quality.rom_fallback);
    const sourceRaw = asStringOrNull(quality.rom_source);
    const parts: string[] = [];
    if (fallbackRaw) {
      parts.push(ROM_FALLBACK_LABELS[fallbackRaw] ?? fallbackRaw);
    }
    if (sourceRaw) {
      parts.push(`sorgente: ${ROM_SOURCE_LABELS[sourceRaw] ?? sourceRaw}`);
    }
    const suffix = parts.length > 0 ? ` (${parts.join("; ")})` : "";
    notes.push({
      code: "rom_unreliable",
      message: `ROM non affidabile, mostrati solo velocità e perdita di velocità${suffix}.`,
      severity: "warning",
    });
  }

  if (quality.sensor_slip === true) {
    notes.push({
      code: "sensor_slip",
      message: "Rilevato possibile scivolamento del sensore durante la serie.",
      severity: "warning",
    });
  }

  const gapsGt50 = asFiniteNumber(quality.gaps_gt_50ms) ?? 0;
  const maxGapMs = asFiniteNumber(quality.max_gap_ms) ?? 0;
  const repsWithGap = asFiniteNumber(quality.reps_with_gap) ?? 0;
  if (gapsGt50 > 0 || repsWithGap > 0) {
    const gapPart = maxGapMs > 0 ? ` (max ${Math.round(maxGapMs)} ms)` : "";
    const repPart = repsWithGap > 0 ? ` su ${Math.round(repsWithGap)} rep` : "";
    notes.push({
      code: "signal_gaps",
      message: `Buchi di segnale rilevati${gapPart}${repPart}.`,
      severity: "warning",
    });
  }

  if (quality.saturation_gyro === true || quality.saturation_accel === true) {
    notes.push({
      code: "sensor_saturation",
      message:
        "Segnale sensore saturato su almeno un campione: verificare i picchi di velocità.",
      severity: "warning",
    });
  }

  const fsHz = asFiniteNumber(quality.fs_hz);
  if (fsHz !== null && fsHz > 0 && fsHz < 60) {
    notes.push({
      code: "low_sample_rate",
      message: `Frequenza di campionamento bassa (${Math.round(fsHz)} Hz): qualità potenzialmente ridotta.`,
      severity: "warning",
    });
  }

  const gravCoh = asFiniteNumber(quality.gravity_coherence);
  if (gravCoh !== null && gravCoh < 0.85) {
    notes.push({
      code: "low_gravity_coherence",
      message: `Orientamento sensore instabile (coerenza gravità ${formatIt(gravCoh, 2)}).`,
      severity: "warning",
    });
  }

  const anomalousCount = reps.filter(
    (r) =>
      r.anomalous === true ||
      r.partial === true ||
      typeof r.truncated === "string",
  ).length;
  if (anomalousCount > 0) {
    notes.push({
      code: "anomalous_reps",
      message:
        anomalousCount === 1
          ? "1 rep parziale o anomala esclusa dalle medie principali."
          : `${anomalousCount} rep parziali o anomale escluse dalle medie principali.`,
      severity: "warning",
    });
  }

  const shortfall =
    summary.rom_shortfall && typeof summary.rom_shortfall === "object"
      ? (summary.rom_shortfall as Record<string, unknown>)
      : null;
  if (shortfall && asFiniteNumber(shortfall.rep) !== null) {
    const repIdx = Math.round(shortfall.rep as number);
    const side =
      shortfall.side === "stretch"
        ? "estensione"
        : shortfall.side === "shortening"
          ? "accorciamento"
          : null;
    notes.push({
      code: "rom_shortfall",
      message: side
        ? `ROM ridotto sulla rep ${repIdx} (lato ${side}).`
        : `ROM ridotto sulla rep ${repIdx}.`,
      severity: "info",
    });
  }

  const vlPct = asFiniteNumber(summary.velocity_loss_mcv_pct);
  if (vlPct !== null) {
    const vlText = formatIt(vlPct, 1);
    if (vlPct <= -30) {
      notes.push({
        code: "velocity_loss",
        message: `Perdita di velocità elevata (${vlText} %): serie portata molto vicina al cedimento.`,
        severity: "info",
      });
    } else if (vlPct <= -20) {
      notes.push({
        code: "velocity_loss",
        message: `Perdita di velocità moderata (${vlText} %): buono stimolo allenante.`,
        severity: "info",
      });
    } else if (vlPct <= -10) {
      notes.push({
        code: "velocity_loss",
        message: `Perdita di velocità contenuta (${vlText} %): margine tecnico preservato.`,
        severity: "info",
      });
    } else {
      notes.push({
        code: "velocity_loss",
        message: `Perdita di velocità minima (${vlText} %): serie lontana dal cedimento.`,
        severity: "info",
      });
    }
  }

  const estRpe = asFiniteNumber(summary.est_rpe);
  if (estRpe !== null) {
    notes.push({
      code: "est_rpe",
      message: `RPE stimato dal sistema: ${formatIt(estRpe, 1)} (stima euristica dalla perdita di velocità).`,
      severity: "info",
    });
  }

  return notes;
}

function mapRepDto(
  raw: Record<string, unknown>,
  index: number,
  romReliable: boolean,
): VbtRepDto {
  const cutRaw = raw.cut;
  const cut = cutRaw === "start" || cutRaw === "end" ? cutRaw : null;
  return {
    i: Math.round(asFiniteNumber(raw.i) ?? index + 1),
    t0: asFiniteNumber(raw.t0) ?? 0,
    t1: asFiniteNumber(raw.t1) ?? 0,
    durS: asFiniteNumber(raw.dur_s) ?? 0,
    eccS: asFiniteNumber(raw.ecc_s) ?? 0,
    conS: asFiniteNumber(raw.con_s) ?? 0,
    romCm: romReliable ? asFiniteNumber(raw.rom_cm) : null,
    romPct: romReliable ? asFiniteNumber(raw.rom_pct) : null,
    vPeakMs: asFiniteNumber(raw.v_peak_ms) ?? 0,
    mcvMs: asFiniteNumber(raw.mcv_ms) ?? 0,
    romDeg: asFiniteNumber(raw.rom_deg),
    mcvDegS: asFiniteNumber(raw.mcv_deg_s),
    romDegPct: asFiniteNumber(raw.rom_deg_pct),
    meanPowerW: asFiniteNumber(raw.mean_power_w),
    peakPowerW: asFiniteNumber(raw.peak_power_w),
    ...(raw.partial === true ? { partial: true } : {}),
    ...(typeof raw.truncated === "string"
      ? { truncated: raw.truncated }
      : {}),
    ...(cut ? { cut } : {}),
    ...(raw.anomalous === true ? { anomalous: true } : {}),
    ...(raw.con_s_estimated === true ? { conSEstimated: true } : {}),
    ...(raw.v_peak_estimated === true ? { vPeakEstimated: true } : {}),
    ...(asFiniteNumber(raw.gap_ms) !== null
      ? { gapMs: asFiniteNumber(raw.gap_ms) }
      : {}),
    ...(raw.out_of_ear === true ? { outOfEar: true } : {}),
    ...(raw.rearm === true ? { rearm: true } : {}),
    ...(asFiniteNumber(raw.confidence) !== null
      ? { confidence: asFiniteNumber(raw.confidence) }
      : {}),
    ...(asStringOrNull(raw.anomaly_reason) !== null
      ? { anomalyReason: asStringOrNull(raw.anomaly_reason) }
      : {}),
    ...(asFiniteNumber(raw.vel_closure_err_ms) !== null
      ? { velClosureErrMs: asFiniteNumber(raw.vel_closure_err_ms) }
      : {}),
    ...(asFiniteNumber(raw.short_stretch_cm) !== null
      ? { shortStretchCm: asFiniteNumber(raw.short_stretch_cm) }
      : {}),
    ...(asFiniteNumber(raw.short_shortening_cm) !== null
      ? { shortShorteningCm: asFiniteNumber(raw.short_shortening_cm) }
      : {}),
  };
}

function mapQualityDto(rawQuality: Record<string, unknown>): VbtQualityDto {
  const modeRaw = rawQuality.mode;
  const mode =
    modeRaw === "pause" || modeRaw === "continuous" ? modeRaw : null;
  const romReliable = rawQuality.rom_reliable === true;
  return {
    mode,
    romSource: asStringOrNull(rawQuality.rom_source),
    romReliable,
    romFallback: asStringOrNull(rawQuality.rom_fallback),
    leverCm: asFiniteNumber(rawQuality.lever_cm),
    rotationalGesture:
      typeof rawQuality.rotational_gesture === "boolean"
        ? rawQuality.rotational_gesture
        : null,
    gyroAxisExplained: asFiniteNumber(rawQuality.gyro_axis_explained),
    gyroRomDeg: asFiniteNumber(rawQuality.gyro_rom_deg),
    fsHz: asFiniteNumber(rawQuality.fs_hz),
    durationS: asFiniteNumber(rawQuality.duration_s),
    movingS: asFiniteNumber(rawQuality.moving_s),
    samples: asFiniteNumber(rawQuality.samples),
    gapsGt50ms: asFiniteNumber(rawQuality.gaps_gt_50ms),
    maxGapMs: asFiniteNumber(rawQuality.max_gap_ms),
    repsWithGap: asFiniteNumber(rawQuality.reps_with_gap),
    gravityCoherence: asFiniteNumber(rawQuality.gravity_coherence),
    axisExplained: asFiniteNumber(rawQuality.axis_explained),
    saturationGyro:
      typeof rawQuality.saturation_gyro === "boolean"
        ? rawQuality.saturation_gyro
        : null,
    saturationAccel:
      typeof rawQuality.saturation_accel === "boolean"
        ? rawQuality.saturation_accel
        : null,
    setDetected:
      typeof rawQuality.set_detected === "boolean"
        ? rawQuality.set_detected
        : null,
    setReason: asStringOrNull(rawQuality.set_reason),
    setConfidence: asFiniteNumber(rawQuality.set_confidence),
    positionEstimator: asStringOrNull(rawQuality.position_estimator),
    slowBranch:
      typeof rawQuality.slow_branch === "boolean"
        ? rawQuality.slow_branch
        : null,
    edgeBranch:
      typeof rawQuality.edge_branch === "boolean"
        ? rawQuality.edge_branch
        : null,
    sensorSlip:
      typeof rawQuality.sensor_slip === "boolean"
        ? rawQuality.sensor_slip
        : null,
    timedOut:
      rawQuality.timed_out === true || rawQuality.timedOut === true
        ? true
        : null,
  };
}

function summarizeRawAnalysis(raw: Record<string, unknown>) {
  const summary =
    raw.summary && typeof raw.summary === "object"
      ? (raw.summary as Record<string, unknown>)
      : {};
  const quality =
    raw.quality && typeof raw.quality === "object"
      ? (raw.quality as Record<string, unknown>)
      : {};
  const reps = Array.isArray(raw.reps)
    ? (raw.reps as Array<Record<string, unknown>>)
    : [];
  const romReliable = quality.rom_reliable === true;

  const cleanReps = reps.filter(
    (r) =>
      r.partial !== true &&
      r.anomalous !== true &&
      typeof r.truncated !== "string",
  );
  const basis = cleanReps.length > 0 ? cleanReps : reps;

  const systemReps = Math.max(
    0,
    Math.round(
      asFiniteNumber(summary.reps_complete) ??
        asFiniteNumber(summary.reps) ??
        cleanReps.length,
    ),
  );

  const rpeBase = asFiniteNumber(summary.est_rpe);
  const vlRaw = asFiniteNumber(summary.velocity_loss_mcv_pct);
  const vlPct = vlRaw !== null ? roundTo(vlRaw, 1) : null;

  let mcvAvgMs: number | null = null;
  const mcvVals = basis
    .map((r) => asFiniteNumber(r.mcv_ms))
    .filter((v): v is number => v !== null);
  if (mcvVals.length > 0) {
    mcvAvgMs = roundTo(
      mcvVals.reduce((a, b) => a + b, 0) / mcvVals.length,
      3,
    );
  } else {
    const best = asFiniteNumber(summary.mcv_best_ms);
    const last = asFiniteNumber(summary.mcv_last_ms);
    if (best !== null && last !== null) {
      mcvAvgMs = roundTo((best + last) / 2, 3);
    }
  }

  let romAvgCm: number | null = null;
  if (romReliable) {
    const romVals = basis
      .map((r) => asFiniteNumber(r.rom_cm))
      .filter((v): v is number => v !== null);
    if (romVals.length > 0) {
      romAvgCm = roundTo(
        romVals.reduce((a, b) => a + b, 0) / romVals.length,
        1,
      );
    } else if (Array.isArray(summary.rom_cm)) {
      const sVals = summary.rom_cm
        .map((v) => asFiniteNumber(v))
        .filter((v): v is number => v !== null);
      if (sVals.length > 0) {
        romAvgCm = roundTo(sVals.reduce((a, b) => a + b, 0) / sVals.length, 1);
      }
    }
  }

  return {
    systemReps,
    rpeBase,
    rpePersonal: null as number | null,
    romAvgCm,
    mcvAvgMs,
    vlPct,
    romReliable,
  };
}

function mapParamsDto(raw: Record<string, unknown>): VbtAnalysisParamsDto {
  const romModeRaw = raw.rom_mode ?? raw.romMode;
  const romMode: VbtRomMode =
    typeof romModeRaw === "string" && VALID_ROM_MODES.has(romModeRaw)
      ? (romModeRaw as VbtRomMode)
      : "auto";
  const smoothRaw = asFiniteNumber(raw.smooth_hz ?? raw.smoothHz);
  return {
    exercise: asVbtProfile(
      asStringOrNull(raw.exercise) ?? undefined,
    ),
    heightCm: asFiniteNumber(raw.height_cm ?? raw.heightCm),
    loadKg: asFiniteNumber(raw.load_kg ?? raw.loadKg),
    romMode,
    smoothHz: smoothRaw && smoothRaw > 0 ? smoothRaw : 2.5,
  };
}

type CaptureRow = typeof vbtCaptures.$inferSelect;
type AnalysisRow = typeof vbtAnalyses.$inferSelect;

function toAnalysisDto(row: AnalysisRow): VbtAnalysisDto {
  const rawParams = parseJson<Record<string, unknown>>(row.paramsJson, {});
  const rawAnalysis = parseJson<Record<string, unknown>>(row.analysisJson, {});
  const rawQuality =
    rawAnalysis.quality && typeof rawAnalysis.quality === "object"
      ? (rawAnalysis.quality as Record<string, unknown>)
      : {};
  const quality = mapQualityDto(rawQuality);
  const rawReps = Array.isArray(rawAnalysis.reps)
    ? (rawAnalysis.reps as Array<Record<string, unknown>>)
    : [];
  const notes = parseJson<VbtAnalysisNoteDto[]>(row.notesJson, []);

  return {
    analysisId: row.id,
    captureId: row.captureId,
    source: row.source as VbtAnalysisSource,
    params: mapParamsDto(rawParams),
    systemReps: row.systemReps,
    rpeBase: row.rpeBase ?? null,
    rpePersonal: row.rpePersonal ?? null,
    romAvgCm: quality.romReliable ? (row.romAvgCm ?? null) : null,
    romReliable: quality.romReliable,
    romFallback: quality.romFallback,
    romSource: quality.romSource,
    mcvAvgMs: row.mcvAvgMs ?? null,
    vlPct: row.vlPct ?? null,
    reps: rawReps.map((r, i) => mapRepDto(r, i, quality.romReliable)),
    notes,
    quality,
    createdAt: row.createdAt.toISOString(),
  };
}

function toCaptureDto(
  row: CaptureRow,
  options?: {
    exerciseName?: string | null;
    latestAnalysis?: VbtAnalysisDto | null;
    timedOut?: boolean;
  },
): VbtCaptureDto {
  const timedOut =
    options?.timedOut === true ||
    options?.latestAnalysis?.quality.timedOut === true ||
    row.error === MSG_TIMED_OUT_NOTE ||
    row.error === MSG_TIMEOUT_NO_SIGNAL;

  return {
    id: row.id,
    workoutId: row.workoutId,
    workoutExerciseId: row.workoutExerciseId,
    exerciseId: row.exerciseId,
    ...(options?.exerciseName !== undefined
      ? { exerciseName: options.exerciseName }
      : {}),
    variantId: row.variantId ?? null,
    vbtProfile: asVbtProfile(row.vbtProfile) ?? "overhead_press",
    heightCm: row.heightCm ?? null,
    loadKg: row.loadKg ?? null,
    bridgeSessionId: row.bridgeSessionId ?? null,
    phase: row.phase,
    csvPath: row.csvPath ?? null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    error: row.error ?? null,
    ...(timedOut ? { timedOut: true } : {}),
    createdAt: row.createdAt.toISOString(),
    ...(options?.latestAnalysis !== undefined
      ? { latestAnalysis: options.latestAnalysis }
      : {}),
  };
}

// ============================================================================
// Tipi upstream bridge & analyzer
// ============================================================================

interface BridgeStatusResponse {
  device_connected?: boolean;
  active?: {
    id?: string;
    rows?: number;
    mode?: string;
    seconds?: number;
  } | null;
}

interface BridgeStartResponse {
  ok?: boolean;
  id?: string;
  mode?: string;
  seconds?: number;
}

interface BridgeSessionEvent {
  at?: string;
  src?: string;
  level?: string;
  kind?: string;
  detail?: string;
}

interface BridgeSessionMeta {
  id?: string;
  status?: string;
  end_reason?: string;
  rows?: number;
  events?: BridgeSessionEvent[];
}

interface AnalyzerLiveStartResponse {
  ok?: boolean;
  session_id?: string;
}

interface AnalyzerLiveStateResponse {
  ok?: boolean;
  session_id?: string;
  state?: "waiting" | "streaming";
  reps?: number;
  hz?: number;
  rows?: number;
  updated_at?: string;
}

interface AnalyzerMarkResponse {
  ok?: boolean;
  session_id?: string;
  ts_ns?: number | null;
}

interface AnalyzerAnalyzeResponse {
  ok?: boolean;
  analysis?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

function hasActiveDisconnectEvent(events: BridgeSessionEvent[] | undefined): boolean {
  if (!Array.isArray(events) || events.length === 0) return false;
  let disconnected = false;
  for (const ev of events) {
    if (ev.kind === "ws_disconnected") disconnected = true;
    else if (ev.kind === "ws_reconnected") disconnected = false;
  }
  return disconnected;
}

// ============================================================================
// Service factory
// ============================================================================

interface ActiveCaptureRuntime {
  captureId: string;
  instanceId: string;
  bridgeSessionId: string;
  phase: VbtCapturePhase;
  vbtProfile: VbtProfile;
  heightCm: number | null;
  loadKg: number | null;
  closingStartedAtMs: number | null;
  closingEndsAtMs: number | null;
  timedOut: boolean;
  disconnected: boolean;
  disconnectDetectedAtMs: number | null;
  liveReps: number;
  liveHz: number;
  liveRows: number;
  liveUpdatedAt: string | null;
  markSent: boolean;
  tailTimer: VbtTimerHandle | null;
  watchdogTimer: VbtTimerHandle | null;
  finalizePromise: Promise<void> | null;
  cancelled: boolean;
}

export function createVbtService(deps: VbtServiceDeps = {}) {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const fetchImpl: FetchLike = deps.fetchImpl ?? globalThis.fetch;
  const scheduler = deps.scheduler ?? defaultScheduler();
  const config = loadVbtConfig(deps.env ?? process.env, deps.config);

  let reconciled = false;
  let active: ActiveCaptureRuntime | null = null;
  let starting = false;

  // --- Riconciliazione all'avvio (niente lock infinito dopo restart) ---
  function reconcileStaleCaptures(): number {
    reconciled = true;
    const rows = db
      .select({ id: vbtCaptures.id })
      .from(vbtCaptures)
      .where(inArray(vbtCaptures.phase, [...ACTIVE_PHASES]))
      .all();

    const activeId = active?.captureId ?? null;
    const staleIds = rows.map((r) => r.id).filter((id) => id !== activeId);
    if (staleIds.length === 0) return 0;

    const endedAt = now();
    db.update(vbtCaptures)
      .set({
        phase: "error",
        endedAt,
        error: MSG_RESTART_INTERRUPTED,
      })
      .where(inArray(vbtCaptures.id, staleIds))
      .run();

    return staleIds.length;
  }

  function ensureReconciled(): void {
    if (!reconciled) reconcileStaleCaptures();
  }

  // --- HTTP helpers (mai token/URL/stack nei messaggi o nei log) ---
  async function requestJson<T>(
    target: UpstreamTarget,
    baseUrl: string | null,
    token: string | null,
    method: "GET" | "POST" | "DELETE",
    urlPath: string,
    timeoutMs: number,
    body?: unknown,
  ): Promise<T> {
    if (!baseUrl) {
      throw new VbtUpstreamError(
        target,
        "UNCONFIGURED",
        target === "bridge"
          ? "Servizio sensore AirPods non configurato."
          : "Servizio analisi VBT non configurato.",
      );
    }

    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let serialized: string | undefined;
    if (body !== undefined) {
      serialized = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
      // L'analyzer HTTP/1.0 richiede sempre Content-Length esplicito.
      headers["Content-Length"] = String(Buffer.byteLength(serialized, "utf8"));
    } else if (method === "POST") {
      headers["Content-Length"] = "0";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer === "object" && typeof timer.unref === "function") {
      timer.unref();
    }

    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: serialized,
        signal: controller.signal,
      });
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError");
      if (isAbort) {
        throw new VbtUpstreamError(
          target,
          "TIMEOUT",
          target === "bridge"
            ? "Timeout di comunicazione con il sensore AirPods."
            : "Timeout durante la comunicazione con l'analizzatore VBT.",
        );
      }
      throw new VbtUpstreamError(
        target,
        "NETWORK",
        target === "bridge"
          ? "Bridge AirPods non raggiungibile."
          : "Servizio di analisi VBT non raggiungibile.",
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    if (text) {
      try {
        const raw = JSON.parse(text) as unknown;
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      if (res.status === 401) {
        throw new VbtUpstreamError(
          target,
          "UNAUTHORIZED",
          target === "bridge"
            ? "Autenticazione bridge AirPods rifiutata."
            : "Autenticazione servizio analisi VBT rifiutata.",
          { status: res.status },
        );
      }
      if (res.status === 404) {
        throw new VbtUpstreamError(
          target,
          "NOT_FOUND",
          target === "bridge"
            ? "Sessione non trovata sul bridge AirPods."
            : "Sessione live non trovata sull'analizzatore VBT.",
          { status: res.status },
        );
      }
      if (res.status === 409) {
        throw new VbtUpstreamError(
          target,
          "CONFLICT",
          "Uno stream AirPods è già attivo sul bridge.",
          {
            status: res.status,
            activeSessionId: asStringOrNull(parsed?.id) ?? undefined,
          },
        );
      }
      if (res.status === 413) {
        throw new VbtUpstreamError(
          target,
          "TOO_LARGE",
          "File dati della serie troppo grande per l'analisi.",
          { status: res.status },
        );
      }
      if (res.status === 422) {
        throw new VbtUpstreamError(
          target,
          "UNKNOWN_EXERCISE",
          "Profilo esercizio non supportato dall'analizzatore VBT.",
          { status: res.status },
        );
      }
      if (res.status === 503) {
        throw new VbtUpstreamError(
          target,
          "UNAVAILABLE",
          target === "bridge"
            ? "Telefono o AirPods non collegati al bridge."
            : "Servizio analisi VBT temporaneamente non disponibile.",
          { status: res.status },
        );
      }
      if (res.status === 400) {
        throw new VbtUpstreamError(
          target,
          "VALIDATION",
          target === "bridge"
            ? "Richiesta rifiutata dal bridge AirPods."
            : "Parametri o dati non validi per l'analisi VBT.",
          { status: res.status },
        );
      }
      throw new VbtUpstreamError(
        target,
        "FAILED",
        target === "bridge"
          ? "Errore del bridge AirPods."
          : "Analisi VBT non riuscita.",
        { status: res.status },
      );
    }

    return (parsed ?? {}) as T;
  }

  async function requestBridgeCsv(sid: string): Promise<string> {
    if (!config.bridgeUrl) {
      throw new VbtUpstreamError(
        "bridge",
        "UNCONFIGURED",
        "Servizio sensore AirPods non configurato.",
      );
    }
    if (!isSafeSessionId(sid)) {
      throw new VbtUpstreamError(
        "bridge",
        "VALIDATION",
        "Identificativo sessione bridge non valido.",
      );
    }

    const headers: Record<string, string> = {};
    if (config.bridgeToken) {
      headers.Authorization = `Bearer ${config.bridgeToken}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.bridgeCsvTimeoutMs);
    if (typeof timer === "object" && typeof timer.unref === "function") {
      timer.unref();
    }

    let res: Response;
    try {
      res = await fetchImpl(
        `${config.bridgeUrl}/sessions/${encodeURIComponent(sid)}.csv`,
        {
          method: "GET",
          headers,
          signal: controller.signal,
        },
      );
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError");
      throw new VbtUpstreamError(
        "bridge",
        isAbort ? "TIMEOUT" : "NETWORK",
        isAbort
          ? "Timeout durante il download dei dati dal bridge."
          : "Impossibile scaricare i dati dal bridge AirPods.",
      );
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      throw new VbtUpstreamError(
        "bridge",
        res.status === 404 ? "NOT_FOUND" : "FAILED",
        res.status === 404
          ? "File dati della cattura non trovato sul bridge."
          : "Errore nel download dei dati dal bridge.",
        { status: res.status },
      );
    }
    return await res.text();
  }

  // Client methods
  const bridge = {
    getStatus: () =>
      requestJson<BridgeStatusResponse>(
        "bridge",
        config.bridgeUrl,
        config.bridgeToken,
        "GET",
        "/status",
        config.bridgeTimeoutMs,
      ),
    startStream: () =>
      requestJson<BridgeStartResponse>(
        "bridge",
        config.bridgeUrl,
        config.bridgeToken,
        "POST",
        "/command",
        config.bridgeTimeoutMs,
        { action: "stream_start", mode: "timer", seconds: 120 },
      ),
    stopStream: () =>
      requestJson<Record<string, unknown>>(
        "bridge",
        config.bridgeUrl,
        config.bridgeToken,
        "POST",
        "/command",
        config.bridgeTimeoutMs,
        { action: "stream_stop" },
      ),
    getSessionMeta: (sid: string) => {
      if (!isSafeSessionId(sid)) {
        return Promise.reject(
          new VbtUpstreamError(
            "bridge",
            "VALIDATION",
            "Identificativo sessione bridge non valido.",
          ),
        );
      }
      return requestJson<BridgeSessionMeta>(
        "bridge",
        config.bridgeUrl,
        config.bridgeToken,
        "GET",
        `/sessions/${encodeURIComponent(sid)}.json`,
        config.bridgeTimeoutMs,
      );
    },
    downloadCsv: (sid: string) => requestBridgeCsv(sid),
  };

  const analyzer = {
    startLive: (payload: {
      session_id: string;
      exercise: VbtProfile;
      height_cm: number | null;
      load_kg: number | null;
      rom_mode: VbtRomMode;
      smooth_hz: number;
    }) =>
      requestJson<AnalyzerLiveStartResponse>(
        "analyzer",
        config.analyzerUrl,
        config.analyzerToken,
        "POST",
        "/v1/live",
        config.analyzerLiveTimeoutMs,
        payload,
      ),
    getLive: (sid: string) => {
      if (!isSafeSessionId(sid)) {
        return Promise.reject(
          new VbtUpstreamError(
            "analyzer",
            "VALIDATION",
            "Identificativo sessione non valido.",
          ),
        );
      }
      return requestJson<AnalyzerLiveStateResponse>(
        "analyzer",
        config.analyzerUrl,
        config.analyzerToken,
        "GET",
        `/v1/live/${encodeURIComponent(sid)}`,
        config.analyzerLiveTimeoutMs,
      );
    },
    markLive: (sid: string) => {
      if (!isSafeSessionId(sid)) {
        return Promise.reject(
          new VbtUpstreamError(
            "analyzer",
            "VALIDATION",
            "Identificativo sessione non valido.",
          ),
        );
      }
      return requestJson<AnalyzerMarkResponse>(
        "analyzer",
        config.analyzerUrl,
        config.analyzerToken,
        "POST",
        `/v1/live/${encodeURIComponent(sid)}/mark`,
        config.analyzerLiveTimeoutMs,
      );
    },
    deleteLive: (sid: string) => {
      if (!isSafeSessionId(sid)) {
        return Promise.resolve({ ok: true });
      }
      return requestJson<{ ok?: boolean }>(
        "analyzer",
        config.analyzerUrl,
        config.analyzerToken,
        "DELETE",
        `/v1/live/${encodeURIComponent(sid)}`,
        config.analyzerLiveTimeoutMs,
      );
    },
    analyze: (payload: {
      csv: string;
      exercise: VbtProfile | null;
      height_cm: number | null;
      load_kg: number | null;
      rom_mode: VbtRomMode;
      smooth_hz: number;
    }) =>
      requestJson<AnalyzerAnalyzeResponse>(
        "analyzer",
        config.analyzerUrl,
        config.analyzerToken,
        "POST",
        "/v1/analyze",
        config.analyzerTimeoutMs,
        payload,
      ),
  };

  function upstreamToAppError(err: unknown, fallbackMessage: string): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof VbtUpstreamError) {
      if (err.code === "CONFLICT") {
        return new VbtConflictError(err.message);
      }
      if (
        err.code === "UNAVAILABLE" ||
        err.code === "UNCONFIGURED" ||
        err.code === "NETWORK"
      ) {
        return new AppError("AGENT_ERROR", err.message, 503);
      }
      if (err.code === "TIMEOUT") {
        return new AppError("AGENT_ERROR", err.message, 504);
      }
      if (err.code === "VALIDATION" || err.code === "UNKNOWN_EXERCISE") {
        return new AppError("VALIDATION", err.message, 400);
      }
      if (err.code === "TOO_LARGE") {
        return new AppError("VALIDATION", err.message, 413);
      }
      return new AppError("AGENT_ERROR", err.message, 502);
    }
    return new AppError("AGENT_ERROR", fallbackMessage, 502);
  }

  // --- Archivio CSV ---
  function resolveSafeArchivePath(relativePath: string): string {
    const root = path.resolve(config.dataDir);
    const resolved = path.resolve(root, relativePath);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new AppError("VALIDATION", "Percorso archivio CSV non valido", 400);
    }
    return resolved;
  }

  function archiveCsv(
    instanceId: string,
    captureId: string,
    csv: string,
  ): string {
    if (!isSafePathSegment(instanceId) || !isSafePathSegment(captureId)) {
      throw new AppError("VALIDATION", "Identificativo archivio non valido", 400);
    }
    const rel = `${instanceId}/${captureId}.csv`;
    const dest = resolveSafeArchivePath(rel);
    const dir = path.dirname(dest);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, csv, "utf8");
      fs.renameSync(tmp, dest);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
      } catch {
        // ignore cleanup failure
      }
      throw new AppError(
        "INTERNAL",
        "Impossibile salvare il file CSV della cattura.",
        500,
      );
    }
    return rel;
  }

  // --- DB lookup helpers ---
  function loadOwnedWorkoutExerciseContext(
    instanceId: string,
    workoutExerciseId: string,
  ) {
    const joined = db
      .select({
        workoutExercise: workoutExercises,
        workout: workouts,
        exercise: exercises,
        variant: exerciseVariants,
      })
      .from(workoutExercises)
      .innerJoin(workouts, eq(workoutExercises.workoutId, workouts.id))
      .innerJoin(exercises, eq(workoutExercises.exerciseId, exercises.id))
      .leftJoin(
        exerciseVariants,
        eq(workoutExercises.variantId, exerciseVariants.id),
      )
      .where(
        and(
          eq(workoutExercises.id, workoutExerciseId),
          eq(workouts.instanceId, instanceId),
        ),
      )
      .get();

    if (!joined) return null;
    const vbtProfile = resolveEffectiveVbtProfile(
      asVbtProfile(joined.exercise.vbtProfile),
      asVbtProfile(joined.variant?.vbtProfile),
    );
    return {
      workoutId: joined.workout.id,
      workoutExerciseId: joined.workoutExercise.id,
      exerciseId: joined.exercise.id,
      exerciseName: joined.exercise.name,
      variantId: joined.workoutExercise.variantId,
      vbtProfile,
    };
  }

  function loadHeightCm(instanceId: string): number | null {
    const profile = db
      .select({ heightCm: fitnessProfiles.heightCm })
      .from(fitnessProfiles)
      .where(eq(fitnessProfiles.instanceId, instanceId))
      .get();
    if (!profile || profile.heightCm === null || profile.heightCm <= 0) {
      return null;
    }
    return profile.heightCm;
  }

  function requireOwnedCaptureRow(
    instanceId: string,
    captureId: string,
  ): CaptureRow {
    const row = db
      .select()
      .from(vbtCaptures)
      .where(
        and(
          eq(vbtCaptures.id, captureId),
          eq(vbtCaptures.instanceId, instanceId),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Cattura VBT non trovata", 404);
    }
    return row;
  }

  function loadLatestAnalysisDto(
    instanceId: string,
    captureId: string,
  ): VbtAnalysisDto | null {
    const row = db
      .select()
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          eq(vbtAnalyses.captureId, captureId),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .get();
    return row ? toAnalysisDto(row) : null;
  }

  function loadCaptureSnapshotTimedOut(
    instanceId: string,
    captureId: string,
  ): boolean {
    const row = db
      .select({ analysisJson: vbtAnalyses.analysisJson })
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          eq(vbtAnalyses.captureId, captureId),
          eq(vbtAnalyses.source, "capture"),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .get();
    if (!row) return false;
    const parsed = parseJson<{
      quality?: { timed_out?: boolean; timedOut?: boolean };
    }>(row.analysisJson, {});
    return (
      parsed.quality?.timed_out === true || parsed.quality?.timedOut === true
    );
  }

  function clearTimers(rt: ActiveCaptureRuntime): void {
    if (rt.tailTimer) {
      rt.tailTimer.cancel();
      rt.tailTimer = null;
    }
    if (rt.watchdogTimer) {
      rt.watchdogTimer.cancel();
      rt.watchdogTimer = null;
    }
  }

  function releaseRuntime(rt: ActiveCaptureRuntime): void {
    clearTimers(rt);
    if (active === rt) {
      active = null;
    }
  }

  function persistPhase(
    captureId: string,
    phase: VbtCapturePhase,
    extra: Partial<typeof vbtCaptures.$inferInsert> = {},
  ): void {
    db.update(vbtCaptures)
      .set({ phase, ...extra })
      .where(eq(vbtCaptures.id, captureId))
      .run();
  }

  function delayMs(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      scheduler.setTimeout(resolve, ms);
    });
  }

  function liveDtoFromRuntime(rt: ActiveCaptureRuntime | null): VbtCaptureLiveDto {
    if (!rt) {
      return { reps: 0, hz: 0, rows: 0, updatedAt: null };
    }
    return {
      reps: rt.liveReps,
      hz: rt.liveHz,
      rows: rt.liveRows,
      updatedAt: rt.liveUpdatedAt,
    };
  }

  function computeCodaRemainingS(rt: ActiveCaptureRuntime | null): number | undefined {
    if (!rt || rt.phase !== "closing" || rt.closingEndsAtMs === null) {
      return undefined;
    }
    const remMs = Math.max(0, rt.closingEndsAtMs - now().getTime());
    return roundTo(remMs / 1000, 1);
  }

  async function bestEffortCleanupLive(sid: string): Promise<void> {
    try {
      await analyzer.deleteLive(sid);
    } catch {
      // cleanup best-effort
    }
  }

  async function bestEffortStopBridge(): Promise<void> {
    try {
      await bridge.stopStream();
    } catch {
      // device potrebbe essere già disconnesso o stream già chiuso
    }
  }

  async function waitForBridgeSessionClosed(
    rt: ActiveCaptureRuntime,
  ): Promise<{ closed: boolean; meta: BridgeSessionMeta | null }> {
    const startMs = now().getTime();
    const deadlineMs = startMs + config.bridgeFinalizeWaitMs;
    const maxAttempts = Math.max(
      1,
      Math.ceil(config.bridgeFinalizeWaitMs / Math.max(1, config.bridgePollIntervalMs)) + 1,
    );

    let lastMeta: BridgeSessionMeta | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (rt.cancelled) return { closed: false, meta: lastMeta };
      try {
        lastMeta = await bridge.getSessionMeta(rt.bridgeSessionId);
        if (lastMeta.status === "done") {
          return { closed: true, meta: lastMeta };
        }
      } catch {
        // transitorio: ritenta entro il budget breve
      }
      if (now().getTime() >= deadlineMs) break;
      await delayMs(config.bridgePollIntervalMs);
    }
    return { closed: false, meta: lastMeta };
  }

  async function runFinalizeCapture(
    rt: ActiveCaptureRuntime,
    options: {
      skipStop?: boolean;
      bridgeAlreadyDone?: boolean;
      bridgeMeta?: BridgeSessionMeta | null;
      timedOut?: boolean;
      disconnected?: boolean;
    } = {},
  ): Promise<void> {
    clearTimers(rt);
    if (rt.cancelled) return;

    if (options.timedOut) rt.timedOut = true;
    if (options.disconnected) rt.disconnected = true;

    rt.phase = "analyzing";
    rt.closingEndsAtMs = null;
    persistPhase(rt.captureId, "analyzing");

    let meta: BridgeSessionMeta | null = options.bridgeMeta ?? null;
    if (!options.bridgeAlreadyDone) {
      if (!options.skipStop) {
        await bestEffortStopBridge();
      }
      if (rt.cancelled) return;

      const waited = await waitForBridgeSessionClosed(rt);
      if (rt.cancelled) return;
      if (waited.meta) meta = waited.meta;
      if (!waited.closed && !rt.timedOut) {
        // Non aspettare 90 s di DISCONNECT_FINALIZE_S: procedi col CSV già flush-ato.
        rt.disconnected = true;
      }
    }

    if (meta?.end_reason === "timer") {
      rt.timedOut = true;
    } else if (meta?.end_reason === "device_disconnected" && !rt.timedOut) {
      rt.disconnected = true;
    }

    // Download & archiviazione CSV (anche se vuoto o in errore analyzer).
    let csv: string | null = null;
    let csvPath: string | null = null;
    try {
      csv = await bridge.downloadCsv(rt.bridgeSessionId);
      if (rt.cancelled) return;
      csvPath = archiveCsv(rt.instanceId, rt.captureId, csv);
    } catch (err) {
      if (rt.cancelled) return;
      const appErr = upstreamToAppError(
        err,
        "Impossibile scaricare i dati della cattura dal bridge.",
      );
      const errMsg =
        rt.timedOut && rt.liveRows === 0
          ? MSG_TIMEOUT_NO_SIGNAL
          : appErr.message;
      rt.phase = "error";
      persistPhase(rt.captureId, "error", {
        endedAt: now(),
        error: errMsg,
      });
      await bestEffortCleanupLive(rt.bridgeSessionId);
      releaseRuntime(rt);
      return;
    }

    if (rt.cancelled) return;

    const dataRows = countCsvDataRows(csv);
    if (dataRows === 0) {
      const errMsg = rt.timedOut
        ? MSG_TIMEOUT_NO_SIGNAL
        : "Nessun dato sensore registrato nella cattura. Riprova.";
      rt.phase = "error";
      persistPhase(rt.captureId, "error", {
        endedAt: now(),
        csvPath,
        error: errMsg,
      });
      await bestEffortCleanupLive(rt.bridgeSessionId);
      releaseRuntime(rt);
      return;
    }

    const paramsPayload = {
      exercise: rt.vbtProfile,
      height_cm: rt.heightCm,
      load_kg: rt.loadKg,
      rom_mode: "auto" as VbtRomMode,
      smooth_hz: 2.5,
    };

    try {
      const resp = await analyzer.analyze({ csv, ...paramsPayload });
      if (rt.cancelled) return;

      const rawAnalysis =
        resp.analysis && typeof resp.analysis === "object"
          ? resp.analysis
          : null;
      if (!rawAnalysis) {
        throw new VbtUpstreamError(
          "analyzer",
          "FAILED",
          "Risposta vuota dall'analizzatore VBT.",
        );
      }

      const sanitized = sanitizeRawAnalysis(rawAnalysis, {
        timedOut: rt.timedOut,
      });
      const stats = summarizeRawAnalysis(sanitized);
      const notes = buildVbtNotes(sanitized, {
        timedOut: rt.timedOut,
        disconnected: rt.disconnected,
      });
      const validatedParams =
        resp.params && typeof resp.params === "object"
          ? {
              exercise: asVbtProfile(asStringOrNull(resp.params.exercise)) ?? paramsPayload.exercise,
              height_cm: asFiniteNumber(resp.params.height_cm) ?? paramsPayload.height_cm,
              load_kg: asFiniteNumber(resp.params.load_kg) ?? paramsPayload.load_kg,
              rom_mode:
                typeof resp.params.rom_mode === "string" &&
                VALID_ROM_MODES.has(resp.params.rom_mode)
                  ? resp.params.rom_mode
                  : paramsPayload.rom_mode,
              smooth_hz:
                asFiniteNumber(resp.params.smooth_hz) ?? paramsPayload.smooth_hz,
            }
          : paramsPayload;

      const timestamp = now();
      const analysisId = crypto.randomUUID();

      db.insert(vbtAnalyses)
        .values({
          id: analysisId,
          captureId: rt.captureId,
          instanceId: rt.instanceId,
          source: "capture",
          paramsJson: JSON.stringify(validatedParams),
          analysisJson: JSON.stringify(sanitized),
          systemReps: stats.systemReps,
          rpeBase: stats.rpeBase,
          rpePersonal: null,
          romAvgCm: stats.romAvgCm,
          mcvAvgMs: stats.mcvAvgMs,
          vlPct: stats.vlPct,
          notesJson: JSON.stringify(notes),
          createdAt: timestamp,
        })
        .run();

      rt.phase = "result";
      persistPhase(rt.captureId, "result", {
        endedAt: timestamp,
        csvPath,
        error: null,
      });
    } catch (err) {
      if (rt.cancelled) return;
      const appErr = upstreamToAppError(err, "Analisi VBT non riuscita.");
      rt.phase = "error";
      persistPhase(rt.captureId, "error", {
        endedAt: now(),
        csvPath,
        error: appErr.message,
      });
    } finally {
      await bestEffortCleanupLive(rt.bridgeSessionId);
      releaseRuntime(rt);
    }
  }

  function startFinalizeOnce(
    rt: ActiveCaptureRuntime,
    options: Parameters<typeof runFinalizeCapture>[1] = {},
  ): Promise<void> {
    if (rt.finalizePromise) return rt.finalizePromise;
    const p = runFinalizeCapture(rt, options);
    rt.finalizePromise = p;
    return p;
  }

  function scheduleWatchdog(rt: ActiveCaptureRuntime): void {
    if (rt.watchdogTimer) rt.watchdogTimer.cancel();
    rt.watchdogTimer = scheduler.setTimeout(() => {
      if (active !== rt || rt.cancelled) return;
      if (
        rt.phase === "closing" ||
        rt.phase === "analyzing" ||
        rt.phase === "result" ||
        rt.phase === "error" ||
        rt.phase === "cancelled"
      ) {
        return;
      }
      // Scaduto il limite di 120 s: stesso giro di terminate, senza coda extra.
      void startFinalizeOnce(rt, { timedOut: true });
    }, config.maxCaptureMs);
  }

  // ============================================================================
  // API pubblica del servizio
  // ============================================================================

  async function getStatus(
    instanceId: string,
    workoutExerciseId: string,
  ): Promise<VbtStatusResponseDto> {
    ensureReconciled();

    const activeInfo =
      active && active.instanceId === instanceId
        ? { id: active.captureId, phase: active.phase }
        : null;

    const ctx = workoutExerciseId
      ? loadOwnedWorkoutExerciseContext(instanceId, workoutExerciseId)
      : null;

    if (!ctx) {
      return {
        available: false,
        reason: "bad_workout_exercise",
        message: "Esercizio della sessione non trovato.",
        bridge: { deviceConnected: false },
        exercise: null,
        heightCm: loadHeightCm(instanceId),
        activeCapture: activeInfo,
      };
    }

    const heightCm = loadHeightCm(instanceId);
    let deviceConnected = false;
    let bridgeHasActive = false;
    if (config.bridgeUrl) {
      try {
        const st = await bridge.getStatus();
        deviceConnected = st.device_connected === true;
        bridgeHasActive = st.active != null;
      } catch {
        deviceConnected = false;
      }
    }

    const exercise = {
      vbtProfile: ctx.vbtProfile,
      exerciseId: ctx.exerciseId,
      variantId: ctx.variantId,
      exerciseName: ctx.exerciseName,
    };

    const fail = (reason: VbtStatusReason, message: string): VbtStatusResponseDto => ({
      available: false,
      reason,
      message,
      bridge: { deviceConnected },
      exercise,
      heightCm,
      activeCapture: activeInfo,
    });

    if (!ctx.vbtProfile) {
      return fail(
        "missing_profile",
        "Questo esercizio non supporta ancora la misura VBT.",
      );
    }
    if (heightCm === null) {
      return fail(
        "missing_height",
        "Inserisci la tua altezza nel profilo Fitness prima di misurare.",
      );
    }
    if (active !== null || starting || bridgeHasActive) {
      return fail(
        "capture_active",
        "Un'altra misura VBT è già in corso.",
      );
    }
    if (!deviceConnected) {
      return fail(
        "bridge_offline",
        "Telefono o AirPods non collegati al bridge.",
      );
    }

    return {
      available: true,
      bridge: { deviceConnected: true },
      exercise,
      heightCm,
      activeCapture: null,
    };
  }

  async function createCapture(
    instanceId: string,
    input: { workoutExerciseId: string; loadKg?: number | null },
  ): Promise<VbtCaptureDto> {
    ensureReconciled();

    const ctx = loadOwnedWorkoutExerciseContext(
      instanceId,
      input.workoutExerciseId,
    );
    if (!ctx) {
      throw new AppError(
        "NOT_FOUND",
        "Esercizio della sessione non trovato",
        404,
      );
    }
    if (!ctx.vbtProfile) {
      throw new AppError(
        "VALIDATION",
        "Questo esercizio non supporta la misura VBT.",
        400,
      );
    }
    const heightCm = loadHeightCm(instanceId);
    if (heightCm === null) {
      throw new AppError(
        "VALIDATION",
        "Inserisci la tua altezza nel profilo Fitness prima di misurare.",
        400,
      );
    }
    if (!config.bridgeUrl) {
      throw new AppError(
        "AGENT_ERROR",
        "Servizio sensore AirPods non configurato.",
        503,
      );
    }
    if (!config.analyzerUrl) {
      throw new AppError(
        "AGENT_ERROR",
        "Servizio analisi VBT non configurato.",
        503,
      );
    }

    if (active !== null) {
      const sameInstance = active.instanceId === instanceId;
      throw new VbtConflictError(
        "È già attiva una misura VBT.",
        sameInstance
          ? { captureId: active.captureId, phase: active.phase }
          : undefined,
      );
    }
    if (starting) {
      throw new VbtConflictError("È già in corso l'avvio di una misura VBT.");
    }

    // Riserva il lock globale prima di qualunque await.
    starting = true;
    let captureId: string | null = null;
    let bridgeSessionId: string | null = null;
    try {
      let status: BridgeStatusResponse;
      try {
        status = await bridge.getStatus();
      } catch (err) {
        throw upstreamToAppError(err, "Bridge AirPods non raggiungibile.");
      }
      if (status.device_connected !== true) {
        throw new AppError(
          "AGENT_ERROR",
          "Telefono o AirPods non collegati al bridge.",
          503,
        );
      }
      if (status.active != null) {
        throw new VbtConflictError(
          "Uno stream AirPods è già attivo sul bridge.",
        );
      }

      const loadKg =
        typeof input.loadKg === "number" && Number.isFinite(input.loadKg)
          ? input.loadKg
          : null;
      const timestamp = now();
      captureId = crypto.randomUUID();

      db.insert(vbtCaptures)
        .values({
          id: captureId,
          instanceId,
          workoutId: ctx.workoutId,
          workoutExerciseId: ctx.workoutExerciseId,
          exerciseId: ctx.exerciseId,
          variantId: ctx.variantId,
          vbtProfile: ctx.vbtProfile,
          heightCm,
          loadKg,
          bridgeSessionId: null,
          phase: "connecting",
          csvPath: null,
          startedAt: timestamp,
          endedAt: null,
          error: null,
          createdAt: timestamp,
        })
        .run();

      let startResp: BridgeStartResponse;
      try {
        startResp = await bridge.startStream();
      } catch (err) {
        const appErr = upstreamToAppError(
          err,
          "Impossibile avviare la cattura sul bridge AirPods.",
        );
        persistPhase(captureId, "error", {
          endedAt: now(),
          error: appErr.message,
        });
        throw appErr;
      }

      const sid = asStringOrNull(startResp.id);
      if (!sid || !isSafeSessionId(sid)) {
        const msg = "Risposta non valida dal bridge AirPods.";
        persistPhase(captureId, "error", { endedAt: now(), error: msg });
        await bestEffortStopBridge();
        throw new AppError("AGENT_ERROR", msg, 502);
      }
      bridgeSessionId = sid;

      db.update(vbtCaptures)
        .set({ bridgeSessionId: sid })
        .where(eq(vbtCaptures.id, captureId))
        .run();

      try {
        await analyzer.startLive({
          session_id: sid,
          exercise: ctx.vbtProfile,
          height_cm: heightCm,
          load_kg: loadKg,
          rom_mode: "auto",
          smooth_hz: 2.5,
        });
      } catch (err) {
        const appErr = upstreamToAppError(
          err,
          "Impossibile avviare il monitoraggio live VBT.",
        );
        await bestEffortStopBridge();
        persistPhase(captureId, "error", {
          endedAt: now(),
          error: appErr.message,
        });
        throw appErr;
      }

      const rt: ActiveCaptureRuntime = {
        captureId,
        instanceId,
        bridgeSessionId: sid,
        phase: "connecting",
        vbtProfile: ctx.vbtProfile,
        heightCm,
        loadKg,
        closingStartedAtMs: null,
        closingEndsAtMs: null,
        timedOut: false,
        disconnected: false,
        disconnectDetectedAtMs: null,
        liveReps: 0,
        liveHz: 0,
        liveRows: 0,
        liveUpdatedAt: null,
        markSent: false,
        tailTimer: null,
        watchdogTimer: null,
        finalizePromise: null,
        cancelled: false,
      };
      active = rt;
      scheduleWatchdog(rt);

      const saved = requireOwnedCaptureRow(instanceId, captureId);
      return toCaptureDto(saved, {
        exerciseName: ctx.exerciseName,
        latestAnalysis: null,
      });
    } catch (err) {
      // Se un errore imprevisto ha lasciato il record in connecting senza runtime attivo, chiudilo.
      if (captureId && active?.captureId !== captureId) {
        const row = db
          .select({ phase: vbtCaptures.phase })
          .from(vbtCaptures)
          .where(eq(vbtCaptures.id, captureId))
          .get();
        if (row && ACTIVE_PHASE_SET.has(row.phase)) {
          if (bridgeSessionId) await bestEffortStopBridge();
          persistPhase(captureId, "error", {
            endedAt: now(),
            error:
              err instanceof AppError
                ? err.message
                : "Impossibile avviare la misura VBT.",
          });
        }
      }
      throw err;
    } finally {
      starting = false;
    }
  }

  async function refreshActiveRuntime(rt: ActiveCaptureRuntime): Promise<void> {
    if (rt.cancelled) return;
    if (
      rt.phase !== "connecting" &&
      rt.phase !== "ready" &&
      rt.phase !== "live"
    ) {
      return;
    }

    let rowsSeen = rt.liveRows;
    try {
      const liveState = await analyzer.getLive(rt.bridgeSessionId);
      if (rt.cancelled || active !== rt) return;
      if (typeof liveState.reps === "number" && Number.isFinite(liveState.reps)) {
        rt.liveReps = Math.max(0, Math.round(liveState.reps));
      }
      if (typeof liveState.hz === "number" && Number.isFinite(liveState.hz)) {
        rt.liveHz = roundTo(Math.max(0, liveState.hz), 1);
      }
      if (typeof liveState.rows === "number" && Number.isFinite(liveState.rows)) {
        rt.liveRows = Math.max(0, Math.round(liveState.rows));
        rowsSeen = Math.max(rowsSeen, rt.liveRows);
      }
      if (typeof liveState.updated_at === "string") {
        rt.liveUpdatedAt = liveState.updated_at;
      }
    } catch {
      // L'analyzer può non avere ancora righe o essere momentaneamente occupato: controlliamo il bridge.
    }

    let bridgeMeta: BridgeSessionMeta | null = null;
    try {
      bridgeMeta = await bridge.getSessionMeta(rt.bridgeSessionId);
      if (rt.cancelled || active !== rt) return;
      if (typeof bridgeMeta.rows === "number" && Number.isFinite(bridgeMeta.rows)) {
        rowsSeen = Math.max(rowsSeen, Math.round(bridgeMeta.rows));
        rt.liveRows = Math.max(rt.liveRows, rowsSeen);
      }
    } catch {
      bridgeMeta = null;
    }

    if (bridgeMeta?.status === "done") {
      const timedOut = bridgeMeta.end_reason === "timer";
      const disconnected =
        !timedOut && bridgeMeta.end_reason === "device_disconnected";
      void startFinalizeOnce(rt, {
        bridgeAlreadyDone: true,
        bridgeMeta,
        timedOut,
        disconnected,
      });
      return;
    }

    // Disconnessione device: non aspettare i 90 s di DISCONNECT_FINALIZE_S.
    // Dopo il budget breve di attesa (~10 s) si scarica subito il CSV già flush-ato.
    if (bridgeMeta && hasActiveDisconnectEvent(bridgeMeta.events)) {
      rt.disconnected = true;
      if (rt.disconnectDetectedAtMs === null) {
        rt.disconnectDetectedAtMs = now().getTime();
      } else if (
        now().getTime() - rt.disconnectDetectedAtMs >=
        config.bridgeFinalizeWaitMs
      ) {
        void startFinalizeOnce(rt, {
          skipStop: true,
          bridgeAlreadyDone: true,
          bridgeMeta,
          disconnected: true,
        });
        return;
      }
    } else if (bridgeMeta && rt.disconnectDetectedAtMs !== null) {
      rt.disconnectDetectedAtMs = null;
      rt.disconnected = false;
    }

    if (rt.phase === "connecting" && rowsSeen >= config.minReadyRows) {
      rt.phase = "ready";
      persistPhase(rt.captureId, "ready");
    }
  }

  function buildCaptureDetail(
    instanceId: string,
    captureId: string,
  ): VbtCaptureDetailResponseDto {
    const row = requireOwnedCaptureRow(instanceId, captureId);
    const exRow = db
      .select({ name: exercises.name })
      .from(exercises)
      .where(
        and(
          eq(exercises.id, row.exerciseId),
          eq(exercises.instanceId, instanceId),
        ),
      )
      .get();

    const rt =
      active && active.captureId === captureId && active.instanceId === instanceId
        ? active
        : null;

    const latestAnalysis =
      row.phase === "result" || row.phase === "error" || row.phase === "cancelled"
        ? loadLatestAnalysisDto(instanceId, captureId)
        : null;

    const codaRemainingS = computeCodaRemainingS(rt);

    return {
      capture: toCaptureDto(row, {
        exerciseName: exRow?.name ?? null,
        latestAnalysis,
        timedOut: rt?.timedOut,
      }),
      live: liveDtoFromRuntime(rt),
      ...(codaRemainingS !== undefined ? { codaRemainingS } : {}),
    };
  }

  async function getCapture(
    instanceId: string,
    captureId: string,
  ): Promise<VbtCaptureDetailResponseDto> {
    ensureReconciled();
    requireOwnedCaptureRow(instanceId, captureId);

    const rt =
      active && active.captureId === captureId && active.instanceId === instanceId
        ? active
        : null;

    if (rt) {
      await refreshActiveRuntime(rt);
    }

    return buildCaptureDetail(instanceId, captureId);
  }

  function listCaptures(
    instanceId: string,
    opts: { workoutId?: string; workoutExerciseId?: string; limit?: number } = {},
  ): VbtCaptureDto[] {
    ensureReconciled();
    const conditions = [eq(vbtCaptures.instanceId, instanceId)];
    if (opts.workoutId) conditions.push(eq(vbtCaptures.workoutId, opts.workoutId));
    if (opts.workoutExerciseId) {
      conditions.push(eq(vbtCaptures.workoutExerciseId, opts.workoutExerciseId));
    }
    const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
    const rows = db
      .select()
      .from(vbtCaptures)
      .where(and(...conditions))
      .orderBy(desc(vbtCaptures.createdAt), desc(sql`rowid`))
      .limit(limit)
      .all();

    if (rows.length === 0) return [];

    const exIds = Array.from(new Set(rows.map((r) => r.exerciseId)));
    const exRows = db
      .select({ id: exercises.id, name: exercises.name })
      .from(exercises)
      .where(
        and(eq(exercises.instanceId, instanceId), inArray(exercises.id, exIds)),
      )
      .all();
    const exNameById = new Map(exRows.map((e) => [e.id, e.name]));

    const captureIds = rows.map((r) => r.id);
    const analysisRows = db
      .select()
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          inArray(vbtAnalyses.captureId, captureIds),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .all();
    const latestByCapture = new Map<string, VbtAnalysisDto>();
    for (const a of analysisRows) {
      if (!latestByCapture.has(a.captureId)) {
        latestByCapture.set(a.captureId, toAnalysisDto(a));
      }
    }

    return rows.map((row) =>
      toCaptureDto(row, {
        exerciseName: exNameById.get(row.exerciseId) ?? null,
        latestAnalysis: latestByCapture.get(row.id) ?? null,
      }),
    );
  }

  async function startCapture(
    instanceId: string,
    captureId: string,
  ): Promise<VbtCaptureDetailResponseDto> {
    ensureReconciled();
    const row = requireOwnedCaptureRow(instanceId, captureId);

    if (row.phase === "live") {
      return buildCaptureDetail(instanceId, captureId);
    }
    if (row.phase !== "ready") {
      throw new VbtConflictError(
        "La cattura non è pronta per l'avvio della serie.",
        { captureId: row.id, phase: row.phase },
      );
    }

    const rt =
      active && active.captureId === captureId && active.instanceId === instanceId
        ? active
        : null;
    if (!rt) {
      throw new VbtConflictError("La cattura non è più attiva.", {
        captureId: row.id,
        phase: row.phase,
      });
    }

    try {
      await analyzer.markLive(rt.bridgeSessionId);
    } catch (err) {
      throw upstreamToAppError(err, "Impossibile inviare il marker di avvio.");
    }

    if (rt.cancelled || active !== rt) {
      throw new VbtConflictError("La cattura è stata annullata.", {
        captureId: row.id,
        phase: requireOwnedCaptureRow(instanceId, captureId).phase,
      });
    }

    rt.phase = "live";
    rt.markSent = true;
    rt.liveReps = 0;
    persistPhase(rt.captureId, "live");

    return buildCaptureDetail(instanceId, captureId);
  }

  async function terminateCapture(
    instanceId: string,
    captureId: string,
  ): Promise<VbtCaptureDetailResponseDto> {
    ensureReconciled();
    const row = requireOwnedCaptureRow(instanceId, captureId);

    if (row.phase === "result") {
      return buildCaptureDetail(instanceId, captureId);
    }
    if (row.phase === "closing" || row.phase === "analyzing") {
      return buildCaptureDetail(instanceId, captureId);
    }
    if (row.phase !== "ready" && row.phase !== "live") {
      throw new VbtConflictError(
        "La cattura non può essere terminata in questa fase.",
        { captureId: row.id, phase: row.phase },
      );
    }

    const rt =
      active && active.captureId === captureId && active.instanceId === instanceId
        ? active
        : null;
    if (!rt) {
      throw new VbtConflictError("La cattura non è più attiva.", {
        captureId: row.id,
        phase: row.phase,
      });
    }

    // Avvia la coda di 2 s non bloccante lato server.
    const nowMs = now().getTime();
    rt.phase = "closing";
    rt.closingStartedAtMs = nowMs;
    rt.closingEndsAtMs = nowMs + config.tailDelayMs;
    persistPhase(rt.captureId, "closing");

    if (rt.tailTimer) rt.tailTimer.cancel();
    if (config.tailDelayMs <= 0) {
      void startFinalizeOnce(rt);
    } else {
      rt.tailTimer = scheduler.setTimeout(() => {
        rt.tailTimer = null;
        if (rt.cancelled || active !== rt) return;
        void startFinalizeOnce(rt);
      }, config.tailDelayMs);
    }

    return buildCaptureDetail(instanceId, captureId);
  }

  async function cancelCapture(
    instanceId: string,
    captureId: string,
  ): Promise<{ ok: true; capture: VbtCaptureDto }> {
    ensureReconciled();
    const row = requireOwnedCaptureRow(instanceId, captureId);

    if (row.phase === "cancelled") {
      return {
        ok: true,
        capture: toCaptureDto(row, {
          latestAnalysis: loadLatestAnalysisDto(instanceId, captureId),
        }),
      };
    }
    if (row.phase === "result" || row.phase === "error") {
      throw new VbtConflictError(
        "Impossibile annullare una cattura già conclusa.",
        { captureId: row.id, phase: row.phase },
      );
    }

    const rt =
      active && active.captureId === captureId && active.instanceId === instanceId
        ? active
        : null;
    const sid = rt?.bridgeSessionId ?? row.bridgeSessionId;

    if (rt) {
      rt.cancelled = true;
      clearTimers(rt);
      rt.phase = "cancelled";
    }

    persistPhase(captureId, "cancelled", { endedAt: now(), error: null });

    if (rt) releaseRuntime(rt);

    if (sid) {
      await bestEffortStopBridge();
      await bestEffortCleanupLive(sid);
    }

    const updated = requireOwnedCaptureRow(instanceId, captureId);
    return {
      ok: true,
      capture: toCaptureDto(updated, {
        latestAnalysis: loadLatestAnalysisDto(instanceId, captureId),
      }),
    };
  }

  async function reanalyzeCapture(
    instanceId: string,
    captureId: string,
    input: ReanalyzeVbtCaptureRequest = {},
  ): Promise<ReanalyzeVbtCaptureResponse> {
    ensureReconciled();
    const capture = requireOwnedCaptureRow(instanceId, captureId);

    if (!capture.csvPath) {
      throw new AppError(
        "NOT_FOUND",
        "Nessun file CSV archiviato per questa cattura.",
        404,
      );
    }

    const absPath = resolveSafeArchivePath(capture.csvPath);
    if (!fs.existsSync(absPath)) {
      throw new AppError(
        "NOT_FOUND",
        "File CSV archiviato non trovato.",
        404,
      );
    }

    let exercise: VbtProfile | null = asVbtProfile(capture.vbtProfile);
    if (input.exercise !== undefined) {
      if (input.exercise === null) {
        exercise = null;
      } else if (!VALID_VBT_PROFILES.has(input.exercise)) {
        throw new AppError(
          "VALIDATION",
          `Profilo VBT non valido: ammessi ${VBT_PROFILE_KEYS.join(", ")}.`,
          400,
        );
      } else {
        exercise = input.exercise;
      }
    }

    const heightCm =
      input.heightCm !== undefined ? input.heightCm : (capture.heightCm ?? null);
    if (heightCm !== null && (!Number.isFinite(heightCm) || heightCm <= 0)) {
      throw new AppError("VALIDATION", "Parametro heightCm non valido.", 400);
    }

    const loadKg =
      input.loadKg !== undefined ? input.loadKg : (capture.loadKg ?? null);
    if (loadKg !== null && (!Number.isFinite(loadKg) || loadKg < 0)) {
      throw new AppError("VALIDATION", "Parametro loadKg non valido.", 400);
    }

    const romMode: VbtRomMode = input.romMode ?? "auto";
    if (!VALID_ROM_MODES.has(romMode)) {
      throw new AppError("VALIDATION", "Parametro romMode non valido.", 400);
    }

    const smoothHz = input.smoothHz ?? 2.5;
    if (!Number.isFinite(smoothHz) || smoothHz <= 0) {
      throw new AppError("VALIDATION", "Parametro smoothHz non valido.", 400);
    }

    const csv = fs.readFileSync(absPath, "utf8");
    const paramsPayload = {
      exercise,
      height_cm: heightCm,
      load_kg: loadKg,
      rom_mode: romMode,
      smooth_hz: smoothHz,
    };

    let resp: AnalyzerAnalyzeResponse;
    try {
      resp = await analyzer.analyze({ csv, ...paramsPayload });
    } catch (err) {
      throw upstreamToAppError(err, "Rianalisi VBT non riuscita.");
    }

    const rawAnalysis =
      resp.analysis && typeof resp.analysis === "object" ? resp.analysis : null;
    if (!rawAnalysis) {
      throw new AppError(
        "AGENT_ERROR",
        "Risposta vuota dall'analizzatore VBT.",
        502,
      );
    }

    const wasTimedOut = loadCaptureSnapshotTimedOut(instanceId, captureId);
    const sanitized = sanitizeRawAnalysis(rawAnalysis, { timedOut: wasTimedOut });
    const stats = summarizeRawAnalysis(sanitized);
    const notes = buildVbtNotes(sanitized, { timedOut: wasTimedOut });
    const validatedParams =
      resp.params && typeof resp.params === "object"
        ? {
            exercise:
              resp.params.exercise === null
                ? null
                : (asVbtProfile(asStringOrNull(resp.params.exercise)) ??
                  paramsPayload.exercise),
            height_cm:
              resp.params.height_cm === null
                ? null
                : (asFiniteNumber(resp.params.height_cm) ??
                  paramsPayload.height_cm),
            load_kg:
              resp.params.load_kg === null
                ? null
                : (asFiniteNumber(resp.params.load_kg) ?? paramsPayload.load_kg),
            rom_mode:
              typeof resp.params.rom_mode === "string" &&
              VALID_ROM_MODES.has(resp.params.rom_mode)
                ? resp.params.rom_mode
                : paramsPayload.rom_mode,
            smooth_hz:
              asFiniteNumber(resp.params.smooth_hz) ?? paramsPayload.smooth_hz,
          }
        : paramsPayload;

    const analysisId = crypto.randomUUID();
    const timestamp = now();

    const [inserted] = db
      .insert(vbtAnalyses)
      .values({
        id: analysisId,
        captureId,
        instanceId,
        source: "reanalyze",
        paramsJson: JSON.stringify(validatedParams),
        analysisJson: JSON.stringify(sanitized),
        systemReps: stats.systemReps,
        rpeBase: stats.rpeBase,
        rpePersonal: null,
        romAvgCm: stats.romAvgCm,
        mcvAvgMs: stats.mcvAvgMs,
        vlPct: stats.vlPct,
        notesJson: JSON.stringify(notes),
        createdAt: timestamp,
      })
      .returning()
      .all();

    return {
      analysisId,
      analysis: toAnalysisDto(inserted),
    };
  }

  function listCaptureReports(
    instanceId: string,
    opts: { exerciseId?: string; workoutId?: string; limit?: number } = {},
  ): VbtCaptureReportSummary[] {
    ensureReconciled();
    const conditions = [eq(vbtCaptures.instanceId, instanceId)];
    if (opts.exerciseId) {
      conditions.push(eq(vbtCaptures.exerciseId, opts.exerciseId));
    }
    if (opts.workoutId) {
      conditions.push(eq(vbtCaptures.workoutId, opts.workoutId));
    }
    const limit = Math.max(1, Math.min(20, opts.limit ?? 10));
    const rows = db
      .select()
      .from(vbtCaptures)
      .where(and(...conditions))
      .orderBy(desc(vbtCaptures.createdAt), desc(sql`rowid`))
      .limit(limit)
      .all();

    if (rows.length === 0) return [];

    const exIds = Array.from(new Set(rows.map((r) => r.exerciseId)));
    const exRows = db
      .select({ id: exercises.id, name: exercises.name })
      .from(exercises)
      .where(
        and(eq(exercises.instanceId, instanceId), inArray(exercises.id, exIds)),
      )
      .all();
    const exNameById = new Map(exRows.map((e) => [e.id, e.name]));

    const captureIds = rows.map((r) => r.id);
    const analysisRows = db
      .select()
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          eq(vbtAnalyses.source, "capture"),
          inArray(vbtAnalyses.captureId, captureIds),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .all();
    const captureAnalysisByCapture = new Map<string, VbtAnalysisDto>();
    for (const a of analysisRows) {
      if (!captureAnalysisByCapture.has(a.captureId)) {
        captureAnalysisByCapture.set(a.captureId, toAnalysisDto(a));
      }
    }

    const setRows = db
      .select({
        vbtCaptureId: workoutSets.vbtCaptureId,
        setId: workoutSets.id,
        setNumber: workoutSets.setNumber,
        setType: workoutSets.setType,
        weightKg: workoutSets.weightKg,
        reps: workoutSets.reps,
        rpe: workoutSets.rpe,
      })
      .from(workoutSets)
      .innerJoin(
        workoutExercises,
        eq(workoutSets.workoutExerciseId, workoutExercises.id),
      )
      .where(
        and(
          eq(workoutExercises.instanceId, instanceId),
          inArray(workoutSets.vbtCaptureId, captureIds),
        ),
      )
      .all();
    const setByCapture = new Map<string, VbtCaptureLinkedSet>();
    for (const s of setRows) {
      if (!s.vbtCaptureId) continue;
      setByCapture.set(s.vbtCaptureId, {
        setId: s.setId,
        setNumber: s.setNumber,
        setType: s.setType,
        weightKg: s.weightKg,
        reps: s.reps,
        rpe: s.rpe ?? null,
      });
    }

    return rows.map((row) => {
      const a = captureAnalysisByCapture.get(row.id) ?? null;
      return {
        captureId: row.id,
        createdAt: row.createdAt.toISOString(),
        workoutId: row.workoutId,
        workoutExerciseId: row.workoutExerciseId,
        exerciseId: row.exerciseId,
        exerciseName: exNameById.get(row.exerciseId) ?? null,
        vbtProfile: asVbtProfile(row.vbtProfile) ?? "overhead_press",
        phase: row.phase,
        hasCsv: Boolean(row.csvPath),
        systemReps: a ? a.systemReps : null,
        rpeBase: a ? a.rpeBase : null,
        rpePersonal: a ? a.rpePersonal : null,
        romAvgCm: a && a.romReliable ? a.romAvgCm : null,
        romReliable: a ? a.romReliable : null,
        mcvAvgMs: a ? a.mcvAvgMs : null,
        vlPct: a ? a.vlPct : null,
        linkedSet: setByCapture.get(row.id) ?? null,
      };
    });
  }

  /**
   * Legge solo lo snapshot immutabile `source: "capture"` e la serie utente collegata,
   * senza toccare bridge/analyzer e senza esporre percorsi CSV o token interni.
   */
  function getCaptureReport(
    instanceId: string,
    captureId: string,
  ): VbtCaptureReportDetail {
    ensureReconciled();
    const row = requireOwnedCaptureRow(instanceId, captureId);

    const exRow = db
      .select({ name: exercises.name })
      .from(exercises)
      .where(
        and(
          eq(exercises.id, row.exerciseId),
          eq(exercises.instanceId, instanceId),
        ),
      )
      .get();

    const captureAnalysisRow = db
      .select()
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          eq(vbtAnalyses.captureId, captureId),
          eq(vbtAnalyses.source, "capture"),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .get();

    const reanalyzeCountRow = db
      .select({ count: sql<number>`count(*)` })
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          eq(vbtAnalyses.captureId, captureId),
          eq(vbtAnalyses.source, "reanalyze"),
        ),
      )
      .get();

    const setRow = db
      .select({
        setId: workoutSets.id,
        setNumber: workoutSets.setNumber,
        setType: workoutSets.setType,
        weightKg: workoutSets.weightKg,
        reps: workoutSets.reps,
        rpe: workoutSets.rpe,
      })
      .from(workoutSets)
      .innerJoin(
        workoutExercises,
        eq(workoutSets.workoutExerciseId, workoutExercises.id),
      )
      .where(
        and(
          eq(workoutExercises.instanceId, instanceId),
          eq(workoutSets.vbtCaptureId, captureId),
        ),
      )
      .get();

    return {
      capture: {
        captureId: row.id,
        createdAt: row.createdAt.toISOString(),
        startedAt: row.startedAt ? row.startedAt.toISOString() : null,
        endedAt: row.endedAt ? row.endedAt.toISOString() : null,
        workoutId: row.workoutId,
        workoutExerciseId: row.workoutExerciseId,
        exerciseId: row.exerciseId,
        exerciseName: exRow?.name ?? null,
        variantId: row.variantId ?? null,
        vbtProfile: asVbtProfile(row.vbtProfile) ?? "overhead_press",
        heightCm: row.heightCm ?? null,
        loadKg: row.loadKg ?? null,
        phase: row.phase,
        hasCsv: Boolean(row.csvPath),
        error: row.error ?? null,
      },
      captureAnalysis: captureAnalysisRow
        ? toAnalysisDto(captureAnalysisRow)
        : null,
      reanalyzeCount: Number(reanalyzeCountRow?.count ?? 0),
      linkedSet: setRow
        ? {
            setId: setRow.setId,
            setNumber: setRow.setNumber,
            setType: setRow.setType,
            weightKg: setRow.weightKg,
            reps: setRow.reps,
            rpe: setRow.rpe ?? null,
          }
        : null,
    };
  }

  return {
    config,
    reconcileStaleCaptures,
    getStatus,
    createCapture,
    getCapture,
    listCaptures,
    listCaptureReports,
    getCaptureReport,
    startCapture,
    terminateCapture,
    cancelCapture,
    reanalyzeCapture,
    /** Helper per i test: attende la finalizzazione asincrona eventualmente in corso. */
    async waitForActiveFinalize(): Promise<void> {
      const p = active?.finalizePromise;
      if (p) await p;
    },
    /** Helper per i test: ispeziona solo l'esistenza del lock globale (mai segreti). */
    hasActiveLock(): boolean {
      return active !== null || starting;
    },
  };
}

export type VbtService = ReturnType<typeof createVbtService>;
export const vbtService: VbtService = createVbtService();
