// Motore deterministico Palestra: TypeScript puro, zero I/O e zero dipendenze esterne.

export type SetType = "warmup" | "working" | "backoff" | "amrap";

export interface CompletedSessionSet {
  primaryMuscle: string;
  secondaryMuscles: string[];
  setType: SetType;
  rpe: number | null;
}

export interface LoadSuggestionInput {
  loadIncrementKg: number;
  currentRepRange: { min: number; max: number; target: number };
  currentTargetRpe: number;
  currentVariant: {
    id: string;
    leverageFactor: number; // 1.0 base, <1 più dura (es. pausa 2s), >1 più vantaggiosa
    targetLoadKg: number | null;
    e1rmKg: number | null;
  };
  currentMuscleFatigue: number; // 0 .. 0.35
  lastSessionOnVariant: {
    avgWeightKg: number;
    topReps: number;
    avgRpe: number;
    repMin: number;
    repMax: number;
    repTarget: number;
    targetRpe: number;
    preExerciseFatigue: number;
  } | null;
  baseVariantReference?: {
    leverageFactor: number;
    e1rmKg: number;
  } | null;
}

export interface LoadSuggestionResult {
  suggestedWeightKg: number;
  lastWeightKg: number | null;
  deltaKg: number;
  reasons: string[];
}

export interface NextSetLoadInput {
  lastWeightKg: number;
  lastReps: number;
  lastRpe: number;
  repMin: number;
  repMax: number;
  targetRpe: number;
  loadIncrementKg: number;
}

export interface NextSetLoadResult {
  suggestedWeightKg: number;
  deltaKg: number;
  reason: string;
}

export interface ExerciseSessionSnapshot {
  date: string; // ISO YYYY-MM-DD
  bestE1rmKg: number;
  avgRpe: number;
  workingSets: number;
}

export interface ExerciseMetricsResult {
  latestE1rmKg: number | null;
  progressionPctPer30Days: number;
  stalled: boolean;
  stallSeverity: "none" | "moderate" | "high";
  stallReason: string | null;
}

export interface HistoricalSetEntry {
  date: string; // ISO YYYY-MM-DD
  rpe: number | null;
  setType: SetType;
}

export interface AcwrResult {
  acuteLoad7d: number;
  chronicWeeklyLoad28d: number;
  acwr: number;
  status: "insufficient_data" | "undertrained" | "optimal" | "high_fatigue";
}

const MAX_MUSCLE_FATIGUE = 0.35;
const SECONDARY_FATIGUE_WEIGHT = 0.45;
const FATIGUE_DIFF_THRESHOLD = 0.08;
const FATIGUE_LOAD_SENSITIVITY = 0.25;

// Regola dati minimi ACWR (G-18): servono >= 3 sessioni distinte negli ultimi 28gg,
// almeno 1 sessione nella finestra cronica precedente [7, 28) per evitare il falso
// picco acuto/cronico = 4.0 nella prima settimana, e >= 1 serie pesata/sett.
const MIN_ACWR_SESSIONS_28D = 3;
const MIN_ACWR_CHRONIC_WEEKLY_LOAD = 1;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function roundToIncrement(weightKg: number, inc = 2.5): number {
  if (weightKg <= 0) return 0;
  const step = inc > 0 ? inc : 2.5;
  const rounded = Math.max(step, Math.round(weightKg / step) * step);
  return Number(rounded.toFixed(2));
}

/**
 * Stima e1RM tramite Epley estesa con RIR (10 - RPE).
 * Un 1RM puro (1 rep @ RPE 10) restituisce esattamente il carico sollevato.
 */
export function estimateE1RM(
  weightKg: number,
  reps: number,
  rpe = 10,
): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  const clampedRpe = clamp(rpe, 5, 10);
  const rir = 10 - clampedRpe;
  const effectiveReps = reps + rir;
  if (effectiveReps <= 1) return Number(weightKg.toFixed(2));
  return Number((weightKg * (1 + effectiveReps / 30)).toFixed(2));
}

/** Inversa esatta di estimateE1RM per ottenere il carico target a (reps, targetRpe). */
export function weightForTarget(
  e1rmKg: number,
  reps: number,
  targetRpe = 8,
): number {
  if (e1rmKg <= 0 || reps <= 0) return 0;
  const clampedRpe = clamp(targetRpe, 5, 10);
  const rir = 10 - clampedRpe;
  const effectiveReps = reps + rir;
  if (effectiveReps <= 1) return Number(e1rmKg.toFixed(2));
  return Number((e1rmKg / (1 + effectiveReps / 30)).toFixed(2));
}

/** Genera la tabella 1-10 RM (a RPE 10) arrotondata all'incremento dell'attrezzo. */
export function build1to10RMTable(
  e1rmKg: number,
  loadIncrementKg = 2.5,
): Record<number, number> {
  const table: Record<number, number> = {};
  for (let rm = 1; rm <= 10; rm++) {
    table[rm] = roundToIncrement(
      weightForTarget(e1rmKg, rm, 10),
      loadIncrementKg,
    );
  }
  return table;
}

/**
 * Calcola la fatica accumulata per gruppo muscolare nella sessione attiva (0 .. 0.35).
 * Ignora le serie di warmup; i muscoli secondari accumulano il 45% rispetto al primario.
 */
export function calculateSessionFatigue(
  completedSets: CompletedSessionSet[],
): Record<string, number> {
  const rawFatigue: Record<string, number> = {};

  for (const set of completedSets) {
    if (set.setType === "warmup") continue;
    const rpe = clamp(set.rpe ?? 8, 6, 10);
    const intensityFactor = 0.6 + 0.4 * ((rpe - 5) / 5);
    const primaryDelta = 0.045 * intensityFactor;
    const secondaryDelta = primaryDelta * SECONDARY_FATIGUE_WEIGHT;

    rawFatigue[set.primaryMuscle] = Math.min(
      MAX_MUSCLE_FATIGUE,
      (rawFatigue[set.primaryMuscle] ?? 0) + primaryDelta,
    );

    for (const sec of set.secondaryMuscles) {
      if (sec === set.primaryMuscle) continue;
      rawFatigue[sec] = Math.min(
        MAX_MUSCLE_FATIGUE,
        (rawFatigue[sec] ?? 0) + secondaryDelta,
      );
    }
  }

  const rounded: Record<string, number> = {};
  for (const [muscle, val] of Object.entries(rawFatigue)) {
    rounded[muscle] = Number(val.toFixed(4));
  }
  return rounded;
}

/**
 * Applica i 4 controlli (cambio rep range -> rep target/RPE -> fatica/ordine -> variante)
 * per precompilare il carico iniziale quando si aggiunge un esercizio al workout live.
 */
export function suggestInitialLoad(
  input: LoadSuggestionInput,
): LoadSuggestionResult {
  const {
    loadIncrementKg: inc,
    currentRepRange,
    currentTargetRpe,
    currentVariant,
    lastSessionOnVariant,
  } = input;
  const reasons: string[] = [];

  // Caso 0 + Controllo 3: nessuno storico diretto su questa variante
  if (!lastSessionOnVariant) {
    if (currentVariant.targetLoadKg && currentVariant.targetLoadKg > 0) {
      const w = roundToIncrement(currentVariant.targetLoadKg, inc);
      return {
        suggestedWeightKg: w,
        lastWeightKg: null,
        deltaKg: 0,
        reasons: ["Carico target salvato per questa variante"],
      };
    }

    if (input.baseVariantReference && input.baseVariantReference.e1rmKg > 0) {
      const ratio =
        currentVariant.leverageFactor /
        Math.max(0.1, input.baseVariantReference.leverageFactor);
      const adaptedE1rm = input.baseVariantReference.e1rmKg * ratio;
      let raw = weightForTarget(
        adaptedE1rm,
        currentRepRange.target,
        currentTargetRpe,
      );

      if (input.currentMuscleFatigue >= FATIGUE_DIFF_THRESHOLD) {
        raw *= 1 - input.currentMuscleFatigue * FATIGUE_LOAD_SENSITIVITY;
        reasons.push("Adattato alla fatica già accumulata nella sessione");
      }

      const pct = Math.round((ratio - 1) * 100);
      if (pct > 0) {
        reasons.unshift(`Variante più vantaggiosa (+${pct}% rispetto alla base)`);
      } else if (pct < 0) {
        reasons.unshift(`Variante più impegnativa (${pct}% rispetto alla base)`);
      } else {
        reasons.unshift("Stimato dagli RM della variante base");
      }

      return {
        suggestedWeightKg: roundToIncrement(raw, inc),
        lastWeightKg: null,
        deltaKg: 0,
        reasons,
      };
    }

    if (currentVariant.e1rmKg && currentVariant.e1rmKg > 0) {
      let raw = weightForTarget(
        currentVariant.e1rmKg,
        currentRepRange.target,
        currentTargetRpe,
      );
      if (input.currentMuscleFatigue >= FATIGUE_DIFF_THRESHOLD) {
        raw *= 1 - input.currentMuscleFatigue * FATIGUE_LOAD_SENSITIVITY;
        reasons.push("Adattato alla fatica già accumulata nella sessione");
      }
      reasons.unshift("Stimato dal profilo RM salvato per questa variante");
      return {
        suggestedWeightKg: roundToIncrement(raw, inc),
        lastWeightKg: null,
        deltaKg: 0,
        reasons,
      };
    }

    return {
      suggestedWeightKg: 0,
      lastWeightKg: null,
      deltaKg: 0,
      reasons: ["Prima rilevazione: inserisci carico iniziale"],
    };
  }

  let baseWeight = lastSessionOnVariant.avgWeightKg;
  const lastE1rm = estimateE1RM(
    lastSessionOnVariant.avgWeightKg,
    lastSessionOnVariant.topReps,
    lastSessionOnVariant.avgRpe,
  );

  // Controllo 4: cambio rep range significativo (es. da 8-10 a 4-6)
  const repRangeChanged =
    Math.abs(currentRepRange.target - lastSessionOnVariant.repTarget) >= 2;
  if (repRangeChanged) {
    baseWeight = weightForTarget(
      lastE1rm,
      currentRepRange.target,
      currentTargetRpe,
    );
    reasons.push(
      `Rep target cambiato (${lastSessionOnVariant.repTarget} -> ${currentRepRange.target} rep)`,
    );
  }

  // Controllo 1: progressione su rep target + controllo RPE (a parità di rep range)
  if (!repRangeChanged) {
    const beatRepTarget =
      lastSessionOnVariant.topReps >= lastSessionOnVariant.repTarget;
    const rpeMargin =
      lastSessionOnVariant.targetRpe - lastSessionOnVariant.avgRpe;

    if (beatRepTarget && rpeMargin >= 0) {
      const steps = rpeMargin >= 1.5 ? 2 : 1;
      baseWeight += inc * steps;
      reasons.push(
        `Rep target raggiunto (${lastSessionOnVariant.topReps} rep @ RPE ${lastSessionOnVariant.avgRpe})`,
      );
    } else if (
      lastSessionOnVariant.avgRpe >=
      lastSessionOnVariant.targetRpe + 1.0
    ) {
      baseWeight = Math.max(inc, baseWeight - inc);
      reasons.push(
        `RPE precedente alto (${lastSessionOnVariant.avgRpe}): scarico di ${inc} kg`,
      );
    }
  }

  // Controllo 2: differenza di fatica muscolare (ordine diverso nella sessione)
  const fatigueDiff =
    lastSessionOnVariant.preExerciseFatigue - input.currentMuscleFatigue;
  if (Math.abs(fatigueDiff) >= FATIGUE_DIFF_THRESHOLD) {
    baseWeight *= 1 + fatigueDiff * FATIGUE_LOAD_SENSITIVITY;
    reasons.push(
      fatigueDiff > 0
        ? "Eseguito più fresco del solito: margine di carico maggiore"
        : "Muscolo già affaticato nella sessione: carico ridotto",
    );
  }

  const suggested = roundToIncrement(baseWeight, inc);
  return {
    suggestedWeightKg: suggested,
    lastWeightKg: lastSessionOnVariant.avgWeightKg,
    deltaKg: Number((suggested - lastSessionOnVariant.avgWeightKg).toFixed(2)),
    reasons: reasons.length ? reasons : ["Mantieni carico ultima sessione"],
  };
}

/**
 * Autoregolazione live intra-sessione tra serie N e serie N+1 in base a RPE e reps effettive.
 */
export function suggestNextSetLoad(input: NextSetLoadInput): NextSetLoadResult {
  const {
    lastWeightKg,
    lastReps,
    lastRpe,
    repMin,
    repMax,
    targetRpe,
    loadIncrementKg: inc,
  } = input;
  const rpeDiff = Number((lastRpe - targetRpe).toFixed(2));

  // Troppo pesante: -2% ogni +0.5 RPE oltre il target
  if (rpeDiff >= 0.5) {
    const dropRatio = (rpeDiff / 0.5) * 0.02;
    let next = roundToIncrement(lastWeightKg * (1 - dropRatio), inc);
    if (rpeDiff >= 1.0 && next >= lastWeightKg && lastWeightKg > inc) {
      next = roundToIncrement(lastWeightKg - inc, inc);
    }
    return {
      suggestedWeightKg: next,
      deltaKg: Number((next - lastWeightKg).toFixed(2)),
      reason: `RPE ${lastRpe} sopra target (${targetRpe}): riduci carico per mantenere qualità`,
    };
  }

  // Reps sotto il minimo anche con RPE entro target -> carico leggermente alto
  if (lastReps < repMin) {
    const next = roundToIncrement(Math.max(inc, lastWeightKg - inc), inc);
    return {
      suggestedWeightKg: next,
      deltaKg: Number((next - lastWeightKg).toFixed(2)),
      reason: `Sotto il rep range (${lastReps} < ${repMin}): alleggerisci di ${inc} kg`,
    };
  }

  // Troppo leggero: sforato repMax a RPE controllato
  if (lastReps > repMax && lastRpe <= targetRpe) {
    const steps = targetRpe - lastRpe >= 1.5 ? 2 : 1;
    const next = roundToIncrement(lastWeightKg + inc * steps, inc);
    return {
      suggestedWeightKg: next,
      deltaKg: Number((next - lastWeightKg).toFixed(2)),
      reason: `Oltre rep max (${lastReps} rep @ RPE ${lastRpe}): aumenta di ${inc * steps} kg`,
    };
  }

  // Almeno 1 RPE sotto target con reps nel range -> +1 incremento
  if (rpeDiff <= -1.0 && lastReps >= repMin) {
    const next = roundToIncrement(lastWeightKg + inc, inc);
    return {
      suggestedWeightKg: next,
      deltaKg: Number((next - lastWeightKg).toFixed(2)),
      reason: `RPE ${lastRpe} molto sotto target (${targetRpe}): aumenta di ${inc} kg`,
    };
  }

  return {
    suggestedWeightKg: lastWeightKg,
    deltaKg: 0,
    reason: "Carico nel range ottimale: mantieni per la prossima serie",
  };
}

function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return (b - a) / (1000 * 60 * 60 * 24);
}

/**
 * Calcola progressione lineare e1RM (% / 30 giorni) e rileva condizioni di stallo
 * sulle ultime 3 sessioni consecutive di una variante.
 */
export function computeExerciseMetrics(
  sessionsChronological: ExerciseSessionSnapshot[],
): ExerciseMetricsResult {
  if (sessionsChronological.length === 0) {
    return {
      latestE1rmKg: null,
      progressionPctPer30Days: 0,
      stalled: false,
      stallSeverity: "none",
      stallReason: null,
    };
  }

  const sorted = [...sessionsChronological].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const latest = sorted[sorted.length - 1];

  let progressionPctPer30Days = 0;
  if (sorted.length >= 2) {
    const t0 = sorted[0].date;
    const xs = sorted.map((s) => daysBetween(t0, s.date));
    const ys = sorted.map((s) => s.bestE1rmKg);
    const n = xs.length;
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;

    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - meanX) * (ys[i] - meanY);
      den += (xs[i] - meanX) ** 2;
    }

    if (den > 0 && meanY > 0) {
      const slopePerDay = num / den;
      progressionPctPer30Days = Number(
        (((slopePerDay * 30) / meanY) * 100).toFixed(2),
      );
    }
  }

  let stalled = false;
  let stallSeverity: "none" | "moderate" | "high" = "none";
  let stallReason: string | null = null;

  if (sorted.length >= 3) {
    const last3 = sorted.slice(-3);
    const relChange =
      (last3[2].bestE1rmKg - last3[0].bestE1rmKg) /
      Math.max(1, last3[0].bestE1rmKg);
    const rpeDelta = last3[2].avgRpe - last3[0].avgRpe;
    const rpeHighOrRising = rpeDelta >= 0.5 || last3[2].avgRpe >= 9.0;

    if (relChange <= 0.015 && rpeHighOrRising) {
      stalled = true;
      stallSeverity =
        relChange < -0.015 || last3[2].avgRpe >= 9.5 ? "high" : "moderate";
      stallReason =
        relChange < -0.015
          ? `Calo e1RM (${(relChange * 100).toFixed(1)}%) nelle ultime 3 sessioni con RPE ${last3[2].avgRpe}`
          : `Plateau e1RM (${(relChange * 100).toFixed(1)}%) nelle ultime 3 sessioni con RPE in salita/alto (${last3[2].avgRpe})`;
    }
  }

  return {
    latestE1rmKg: latest.bestE1rmKg,
    progressionPctPer30Days,
    stalled,
    stallSeverity,
    stallReason,
  };
}

/**
 * Acute:Chronic Workload Ratio (7gg / media settimanale 28gg) per gruppo muscolare,
 * pesando ogni serie allenante sull'RPE espresso.
 *
 * Regola di dati minimi (G-18):
 * - almeno 3 date di sessione distinte nella finestra di 28 giorni;
 * - almeno 1 serie allenante nella finestra cronica precedente (7 <= ageDays < 28);
 * - carico cronico settimanale >= 1 serie pesata/settimana.
 * Sotto soglia restituisce `status: "insufficient_data"` e `acwr: 0`.
 */
export function computeMuscleACWR(
  setsHistory: HistoricalSetEntry[],
  referenceDateIso: string,
): AcwrResult {
  let acute7 = 0;
  let total28 = 0;
  const distinctSessionDates = new Set<string>();
  let hasPriorChronicBaseline = false;

  for (const s of setsHistory) {
    if (s.setType === "warmup") continue;
    const ageDays = daysBetween(s.date, referenceDateIso);
    if (ageDays < 0 || ageDays >= 28) continue;

    const rpe = clamp(s.rpe ?? 8, 6, 10);
    const weightedSet = 1 + (rpe - 6) * 0.15;
    total28 += weightedSet;
    distinctSessionDates.add(s.date);

    if (ageDays < 7) {
      acute7 += weightedSet;
    } else {
      hasPriorChronicBaseline = true;
    }
  }

  const chronicWeekly = total28 / 4;
  if (
    distinctSessionDates.size < MIN_ACWR_SESSIONS_28D ||
    !hasPriorChronicBaseline ||
    chronicWeekly < MIN_ACWR_CHRONIC_WEEKLY_LOAD
  ) {
    return {
      acuteLoad7d: Number(acute7.toFixed(2)),
      chronicWeeklyLoad28d: Number(chronicWeekly.toFixed(2)),
      acwr: 0,
      status: "insufficient_data",
    };
  }

  const acwr = Number((acute7 / chronicWeekly).toFixed(2));
  const status =
    acwr > 1.35 ? "high_fatigue" : acwr < 0.8 ? "undertrained" : "optimal";

  return {
    acuteLoad7d: Number(acute7.toFixed(2)),
    chronicWeeklyLoad28d: Number(chronicWeekly.toFixed(2)),
    acwr,
    status,
  };
}
