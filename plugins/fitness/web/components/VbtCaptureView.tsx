import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Check, Loader2 } from "lucide-react";
import type {
  VbtAnalysisDto,
  VbtCaptureDetailResponseDto,
  VbtCaptureDto,
  VbtCaptureLiveDto,
  VbtCapturePhase,
  WorkoutExerciseDto,
} from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Button, ResponsiveSheet, Stepper, cn } from "@/core/ui";
import {
  FitnessApiError,
  cancelVbtCapture,
  createVbtCapture,
  fetchVbtCapture,
  startVbtCapture,
  terminateVbtCapture,
} from "../fitnessApi";
import {
  formatItDecimal,
  formatItPct,
  formatPad2,
  roundToHalf,
} from "../vbtFormat";

const POLL_INTERVAL_MS = 350;
const COUNTDOWN_STEP_MS = 1000;
const TAIL_NOMINAL_S = 2.0;
const TAIL_TICK_MS = 100;

const ACTIVE_PHASES = new Set<VbtCapturePhase>([
  "connecting",
  "ready",
  "live",
  "closing",
  "analyzing",
]);

/** Icona lineare AirPods (1,5px, coerente con DESIGN.md). */
export function AirpodsIcon({ className }: { className?: string }) {
  return (
    <svg
      className={cn("h-4 w-4 shrink-0", className)}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4.5c-1.8 0-3 1.5-3 3.2 0 1.2.4 2 .8 3l.8 2.1c.2.5.5.7 1 .7h.7V4.5H7Zm10 0c1.8 0 3 1.5 3 3.2 0 1.2-.4 2-.8 3l-.8 2.1c-.2.5-.5.7-1 .7H17V4.5h.9ZM7.3 15.8v2.4c0 .8.6 1.3 1.3 1.3s1.3-.6 1.3-1.3v-2.4M16.7 15.8v2.4c0 .8-.6 1.3-1.3 1.3s-1.3-.6-1.3-1.3v-2.4" />
    </svg>
  );
}

/** Barre della waveform live (altezza deterministica, nessuna randomizzazione per render). */
const WAVE_BARS = Array.from({ length: 34 }, (_, k) => ({
  heightPx:
    8 +
    Math.round(
      28 *
        Math.abs(Math.sin(k * 1.37 + 0.4)) *
        (0.65 + 0.35 * Math.sin(k * 0.69 + 1.1)),
    ),
  delayMs: (k * 73) % 420,
  durationMs: 520 + ((k * 97) % 320),
}));

type RetryAction = "create" | "poll" | "start" | "terminate";

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: "screen") => Promise<WakeLockSentinelLike>;
  };
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof FitnessApiError && err.message.trim()) return err.message;
  if (err instanceof Error && err.message.trim()) return err.message;
  return fallback;
}

export interface VbtCaptureViewProps {
  workoutExercise: WorkoutExerciseDto;
  setNumber: number;
  weightKg: number;
  instanceId: string | null;
  onRegister: (input: {
    vbtCaptureId: string;
    reps: number;
    rpe: number | null;
  }) => Promise<void>;
  onClose: () => void;
}

/**
 * Schermata B approvata per la misura VBT con AirPods (ticket 255).
 *
 * Occupa temporaneamente il contenuto del pannello Palestra usando i token del tema
 * attivo (nessun tema forzato, nessun badge/metadato interno, un solo accento pieno
 * per schermata). Tutte le chiamate passano dalle rotte `/api/fitness/vbt/*` con
 * `?instance=` tramite `fitnessApi.ts`.
 */
export function VbtCaptureView({
  workoutExercise,
  setNumber,
  weightKg,
  instanceId,
  onRegister,
  onClose,
}: VbtCaptureViewProps) {
  const [capture, setCapture] = useState<VbtCaptureDto | null>(null);
  const [live, setLive] = useState<VbtCaptureLiveDto>({
    reps: 0,
    hz: 0,
    rows: 0,
    updatedAt: null,
  });
  const [codaRemainingS, setCodaRemainingS] = useState<number>(TAIL_NOMINAL_S);
  const [countdownStep, setCountdownStep] = useState<number | null>(null);
  const [startingMarker, setStartingMarker] = useState(false);
  const [terminating, setTerminating] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [errorState, setErrorState] = useState<{
    message: string;
    retryAction: RetryAction;
  } | null>(null);

  // Valori modificabili nel referto (default = sistema)
  const [userReps, setUserReps] = useState<number>(1);
  const [userRpe, setUserRpe] = useState<number | null>(null);

  // Ref per gestione pulita di polling, timer, unmount, wake lock e audio
  const mountedRef = useRef(true);
  const captureRef = useRef<VbtCaptureDto | null>(null);
  const activeRunIdRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollInFlightRef = useRef(false);
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownStartedForRef = useRef<string | null>(null);
  const initializedAnalysisIdRef = useRef<string | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const codaAnchorRef = useRef<{ remainingS: number; atMs: number } | null>(
    null,
  );
  const tailTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const phase: VbtCapturePhase = capture?.phase ?? "connecting";

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const clearTailTick = useCallback(() => {
    if (tailTickRef.current !== null) {
      clearInterval(tailTickRef.current);
      tailTickRef.current = null;
    }
  }, []);

  const playBeep = useCallback((frequencyHz: number, durationMs: number) => {
    try {
      const w = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const AudioCtor = w.AudioContext ?? w.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtor();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = frequencyHz;
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationMs / 1000 + 0.02);
    } catch {
      // Se AudioContext è bloccato o assente, procediamo in silenzio.
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    if (sentinel && !sentinel.released) {
      void sentinel.release().catch(() => {});
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as unknown as NavigatorWithWakeLock;
      if (!nav?.wakeLock || typeof nav.wakeLock.request !== "function") return;
      if (wakeLockRef.current && !wakeLockRef.current.released) return;
      const sentinel = await nav.wakeLock.request("screen");
      if (!mountedRef.current) {
        void sentinel.release().catch(() => {});
        return;
      }
      wakeLockRef.current = sentinel;
    } catch {
      // Wake Lock non supportato o negato: non blocca la cattura.
    }
  }, []);

  const applyServerDetail = useCallback(
    (detail: VbtCaptureDetailResponseDto, runId: number) => {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      captureRef.current = detail.capture;
      setCapture(detail.capture);
      setLive(detail.live);

      if (detail.capture.phase === "closing") {
        const rem =
          typeof detail.codaRemainingS === "number" &&
          Number.isFinite(detail.codaRemainingS)
            ? Math.max(0, detail.codaRemainingS)
            : TAIL_NOMINAL_S;
        codaAnchorRef.current = { remainingS: rem, atMs: Date.now() };
        setCodaRemainingS(rem);
      } else if (detail.capture.phase === "analyzing") {
        codaAnchorRef.current = null;
        setCodaRemainingS(0);
      }

      // Se il server è già avanzato oltre ready (es. timeout o coda chiusa in background),
      // fermiamo subito l'eventuale countdown locale.
      if (detail.capture.phase !== "ready") {
        clearCountdownTimer();
        setCountdownStep(null);
      }

      if (detail.capture.phase === "result") {
        const analysis = detail.capture.latestAnalysis ?? null;
        if (
          analysis &&
          initializedAnalysisIdRef.current !== analysis.analysisId
        ) {
          initializedAnalysisIdRef.current = analysis.analysisId;
          setUserReps(analysis.systemReps > 0 ? analysis.systemReps : 1);
          const defaultRpe = analysis.rpePersonal ?? analysis.rpeBase;
          setUserRpe(
            defaultRpe !== null && Number.isFinite(defaultRpe)
              ? Math.min(10, Math.max(1, roundToHalf(defaultRpe)))
              : null,
          );
          setRegisterError(null);
        }
        setErrorState(null);
        clearPollTimer();
      } else if (detail.capture.phase === "error") {
        clearPollTimer();
        setErrorState({
          message: detail.capture.error || t("fitnessVbt.errorGeneric"),
          retryAction: "create",
        });
      } else if (detail.capture.phase === "cancelled") {
        clearPollTimer();
        onCloseRef.current();
      }
    },
    [clearCountdownTimer, clearPollTimer],
  );

  const pollOnceRef = useRef<
    ((captureId: string, runId: number) => Promise<void>) | null
  >(null);

  const schedulePoll = useCallback(
    (captureId: string, runId: number) => {
      clearPollTimer();
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      pollTimerRef.current = setTimeout(() => {
        pollTimerRef.current = null;
        void pollOnceRef.current?.(captureId, runId);
      }, POLL_INTERVAL_MS);
    },
    [clearPollTimer],
  );

  const pollOnce = useCallback(
    async (captureId: string, runId: number) => {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const detail = await fetchVbtCapture(captureId, instanceId);
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        applyServerDetail(detail, runId);
        if (ACTIVE_PHASES.has(detail.capture.phase)) {
          schedulePoll(captureId, runId);
        }
      } catch (err) {
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        clearPollTimer();
        setErrorState({
          message: getErrorMessage(err, t("fitnessVbt.errorPoll")),
          retryAction: "poll",
        });
      } finally {
        pollInFlightRef.current = false;
      }
    },
    [applyServerDetail, clearPollTimer, instanceId, schedulePoll],
  );
  pollOnceRef.current = pollOnce;

  const sendStartMarker = useCallback(
    async (captureId: string, runId: number) => {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      setStartingMarker(true);
      setErrorState(null);
      try {
        const detail = await startVbtCapture(captureId, instanceId);
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        setCountdownStep(null);
        applyServerDetail(detail, runId);
        if (ACTIVE_PHASES.has(detail.capture.phase)) {
          schedulePoll(captureId, runId);
        }
      } catch (err) {
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        clearPollTimer();
        setCountdownStep(null);
        setErrorState({
          message: getErrorMessage(err, t("fitnessVbt.errorStartMarker")),
          retryAction: "start",
        });
      } finally {
        if (mountedRef.current && activeRunIdRef.current === runId) {
          setStartingMarker(false);
        }
      }
    },
    [applyServerDetail, clearPollTimer, instanceId, schedulePoll],
  );

  // Avvia automaticamente il countdown 3-2-1 + VAI appena il server segnala `ready`.
  useEffect(() => {
    const cap = capture;
    if (!cap || cap.phase !== "ready" || errorState) return;
    if (countdownStartedForRef.current === cap.id) return;

    countdownStartedForRef.current = cap.id;
    const runId = activeRunIdRef.current;

    const runStep = (step: number) => {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      if (captureRef.current?.phase !== "ready") return;
      setCountdownStep(step);
      if (step > 0) {
        playBeep(520, 120);
        countdownTimerRef.current = setTimeout(() => {
          countdownTimerRef.current = null;
          runStep(step - 1);
        }, COUNTDOWN_STEP_MS);
      } else {
        // Segnale VAI: tono più acuto e chiamata immediata al marker server.
        playBeep(880, 220);
        void sendStartMarker(cap.id, runId);
      }
    };

    runStep(3);
  }, [capture, errorState, playBeep, sendStartMarker]);

  // Tick fluido del countdown della coda (server rimane fonte autorevole).
  useEffect(() => {
    clearTailTick();
    if (phase !== "closing") return;
    tailTickRef.current = setInterval(() => {
      const anchor = codaAnchorRef.current;
      if (!anchor) return;
      const elapsedS = (Date.now() - anchor.atMs) / 1000;
      setCodaRemainingS(Math.max(0, anchor.remainingS - elapsedS));
    }, TAIL_TICK_MS);
    return clearTailTick;
  }, [clearTailTick, phase]);

  const startNewCapture = useCallback(async () => {
    const runId = activeRunIdRef.current + 1;
    activeRunIdRef.current = runId;
    clearPollTimer();
    clearCountdownTimer();
    clearTailTick();
    pollInFlightRef.current = false;
    countdownStartedForRef.current = null;
    initializedAnalysisIdRef.current = null;
    codaAnchorRef.current = null;
    captureRef.current = null;

    setCapture(null);
    setLive({ reps: 0, hz: 0, rows: 0, updatedAt: null });
    setCodaRemainingS(TAIL_NOMINAL_S);
    setCountdownStep(null);
    setStartingMarker(false);
    setTerminating(false);
    setRegisterError(null);
    setExitConfirmOpen(false);
    setErrorState(null);

    try {
      const { capture: created } = await createVbtCapture(
        {
          workoutExerciseId: workoutExercise.id,
          loadKg: weightKg > 0 ? weightKg : null,
        },
        instanceId,
      );
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      captureRef.current = created;
      setCapture(created);
      if (ACTIVE_PHASES.has(created.phase)) {
        schedulePoll(created.id, runId);
      }
    } catch (err) {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      setErrorState({
        message: getErrorMessage(err, t("fitnessVbt.errorStartCapture")),
        retryAction: "create",
      });
    }
  }, [
    clearCountdownTimer,
    clearPollTimer,
    clearTailTick,
    instanceId,
    schedulePoll,
    weightKg,
    workoutExercise.id,
  ]);

  // Mount: Wake Lock + avvio cattura + listener visibilitychange + cleanup totale.
  useEffect(() => {
    mountedRef.current = true;
    void acquireWakeLock();
    void startNewCapture();

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible" || !mountedRef.current) return;
      void acquireWakeLock();
      const cap = captureRef.current;
      if (cap && ACTIVE_PHASES.has(cap.phase) && !pollInFlightRef.current) {
        clearPollTimer();
        void pollOnceRef.current?.(cap.id, activeRunIdRef.current);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      activeRunIdRef.current += 1;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearPollTimer();
      clearCountdownTimer();
      clearTailTick();
      releaseWakeLock();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
    };
    // Avvio una sola volta per apertura della schermata B.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTerminate = async () => {
    const cap = captureRef.current;
    if (!cap || terminating) return;
    const runId = activeRunIdRef.current;
    setTerminating(true);
    setErrorState(null);
    clearCountdownTimer();
    setCountdownStep(null);
    try {
      const detail = await terminateVbtCapture(cap.id, instanceId);
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      applyServerDetail(detail, runId);
      if (ACTIVE_PHASES.has(detail.capture.phase)) {
        schedulePoll(cap.id, runId);
      }
    } catch (err) {
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      clearPollTimer();
      setErrorState({
        message: getErrorMessage(err, t("fitnessVbt.errorTerminate")),
        retryAction: "terminate",
      });
    } finally {
      if (mountedRef.current && activeRunIdRef.current === runId) {
        setTerminating(false);
      }
    }
  };

  const handleBack = () => {
    const cap = captureRef.current;
    // In fase result senza registrazione: conferma esplicita, la cattura resta archiviata.
    if (cap && cap.phase === "result" && !errorState) {
      setExitConfirmOpen(true);
      return;
    }

    // In fasi attive (connecting, ready/countdown, live, closing, analyzing): annulla.
    clearPollTimer();
    clearCountdownTimer();
    clearTailTick();
    if (cap && ACTIVE_PHASES.has(cap.phase)) {
      activeRunIdRef.current += 1;
      void cancelVbtCapture(cap.id, instanceId).catch(() => {});
    }
    onClose();
  };

  const handleConfirmExitWithoutRegister = () => {
    setExitConfirmOpen(false);
    // Mai eliminare/annullare una cattura in fase `result`: resta archiviata.
    onClose();
  };

  const handleRetryAction = () => {
    const cap = captureRef.current;
    const action = errorState?.retryAction ?? "create";
    setErrorState(null);
    if (action === "terminate" && cap) {
      void handleTerminate();
      return;
    }
    if (action === "start" && cap) {
      void sendStartMarker(cap.id, activeRunIdRef.current);
      return;
    }
    if (action === "poll" && cap) {
      void pollOnce(cap.id, activeRunIdRef.current);
      return;
    }
    void startNewCapture();
  };

  const handleRegister = async () => {
    const cap = captureRef.current;
    if (!cap || registering) return;
    setRegistering(true);
    setRegisterError(null);
    try {
      await onRegister({
        vbtCaptureId: cap.id,
        reps: Math.max(1, Math.round(userReps)),
        rpe: userRpe !== null ? roundToHalf(userRpe) : null,
      });
    } catch (err) {
      if (mountedRef.current) {
        setRegisterError(getErrorMessage(err, t("fitnessVbt.errorRegister")));
      }
    } finally {
      if (mountedRef.current) {
        setRegistering(false);
      }
    }
  };

  const analysis: VbtAnalysisDto | null = capture?.latestAnalysis ?? null;
  const payloadLine = t("fitnessVbt.payloadLine", {
    weight: weightKg,
    min: workoutExercise.repMin,
    max: workoutExercise.repMax,
    rpe: workoutExercise.targetRpe,
  });

  const repRange = useMemo(() => {
    if (!analysis || !analysis.romReliable) return null;
    const vals = analysis.reps
      .filter((r) => !r.partial && !r.anomalous && r.romCm !== null)
      .map((r) => r.romCm as number);
    if (vals.length === 0) return null;
    return {
      min: Math.round(Math.min(...vals)),
      max: Math.round(Math.max(...vals)),
    };
  }, [analysis]);

  const maxMcv = useMemo(() => {
    if (!analysis || analysis.reps.length === 0) return 1;
    return Math.max(...analysis.reps.map((r) => r.mcvMs), 0.01);
  }, [analysis]);

  const renderTopBar = (title: string, showHz = false) => (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-subtle bg-surface px-3">
      <button
        type="button"
        onClick={handleBack}
        aria-label={t("fitnessVbt.backAria")}
        className="tap-target-square flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-primary transition-colors duration-[var(--motion-fast)] hover:bg-elevated"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
      </button>
      <span className="truncate text-meta text-secondary">{title}</span>
      {showHz && (
        <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-data tabular-nums text-primary">
          <span
            className="h-1.5 w-1.5 rounded-full bg-success"
            aria-hidden="true"
          />
          {t("fitnessVbt.hzLabel", { hz: Math.round(live.hz) })}
        </span>
      )}
    </header>
  );

  // ==========================================================================
  // Stato di errore (rete, HTTP, capture scaduta / phase === "error")
  // ==========================================================================
  if (errorState) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        {renderTopBar(t("fitnessVbt.topError"))}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <AlertCircle
            className="h-6 w-6 text-danger"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="mt-3 text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.setKickerWithExercise", {
              exercise: workoutExercise.exerciseName,
              setNumber,
            })}
          </div>
          <h2 className="mt-2 text-display text-primary">
            {t("fitnessVbt.errorTitle")}
          </h2>
          <p className="mt-2 max-w-xs text-body text-secondary">
            {errorState.message}
          </p>
        </div>
        <footer className="flex shrink-0 gap-2 border-t border-subtle bg-surface px-4 py-3">
          <Button
            variant="secondary"
            size="lg"
            className="flex-1"
            onClick={handleBack}
          >
            {t("fitnessVbt.closeBtn")}
          </Button>
          <Button
            variant="primary"
            size="lg"
            className="flex-1"
            onClick={handleRetryAction}
          >
            {t("fitnessVbt.retryBtn")}
          </Button>
        </footer>
      </div>
    );
  }

  // ==========================================================================
  // Fase connecting (aggancio 3 righe piatte)
  // ==========================================================================
  if (phase === "connecting") {
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        {renderTopBar(t("fitnessVbt.topMeasure"))}
        <div className="flex min-h-0 flex-1 flex-col justify-center px-6">
          <div className="text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.setKickerWithExercise", {
              exercise: workoutExercise.exerciseName,
              setNumber,
            })}
          </div>
          <h2 className="mt-2 text-display text-primary">
            {t("fitnessVbt.connectTitle")}
          </h2>
          <p className="mt-1 text-meta tabular-nums text-secondary">
            {payloadLine}
          </p>
          <div className="mt-6 border-t border-subtle">
            <div className="flex items-center gap-2 border-b border-subtle py-3 text-body text-primary">
              <Check
                className="h-4 w-4 shrink-0 text-success"
                strokeWidth={1.7}
                aria-hidden="true"
              />
              <span>{t("fitnessVbt.stepPhoneReady")}</span>
            </div>
            <div className="flex items-center gap-2 border-b border-subtle py-3 text-body text-primary">
              <Check
                className="h-4 w-4 shrink-0 text-success"
                strokeWidth={1.7}
                aria-hidden="true"
              />
              <span>{t("fitnessVbt.stepAirpodsConnected")}</span>
            </div>
            <div className="flex items-center gap-2 border-b border-subtle py-3 text-body text-primary">
              <Loader2
                className="h-4 w-4 shrink-0 animate-spin text-accent-ink"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <span>{t("fitnessVbt.stepSearchingMotion")}</span>
            </div>
          </div>
          <p className="mt-4 text-body text-secondary">
            {t("fitnessVbt.connectNote")}
          </p>
        </div>
        <footer className="shrink-0 border-t border-subtle bg-surface px-4 py-3">
          <Button variant="primary" size="lg" fullWidth disabled>
            {t("fitnessVbt.waitingSignalBtn")}
          </Button>
        </footer>
      </div>
    );
  }

  // ==========================================================================
  // Fase ready (countdown automatico 3-2-1 + beep + marker VAI)
  // ==========================================================================
  if (phase === "ready") {
    const isGo = countdownStep === 0;
    const displayCountdown =
      countdownStep !== null
        ? isGo
          ? t("fitnessVbt.readyGo")
          : String(countdownStep)
        : "3";
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        {renderTopBar(t("fitnessVbt.topReady"), live.hz > 0)}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.setKicker", { setNumber })}
          </div>
          <h2 className="mt-2 text-display text-primary">
            {t("fitnessVbt.readyTitle")}
          </h2>
          <p className="mt-1 text-meta tabular-nums text-secondary">
            {workoutExercise.exerciseName}
          </p>
          <div
            data-testid="vbt-countdown"
            className={cn(
              "mt-8 text-data font-normal tabular-nums",
              isGo ? "text-accent-ink" : "text-primary",
            )}
            style={{ fontSize: "4rem", lineHeight: 1, letterSpacing: "-0.04em" }}
          >
            {displayCountdown}
          </div>
          <p className="mt-4 max-w-xs text-meta text-secondary">
            {startingMarker
              ? t("fitnessVbt.readyStarting")
              : t("fitnessVbt.readyCaption")}
          </p>
        </div>
        <footer className="shrink-0 border-t border-subtle bg-surface px-4 py-3">
          <Button variant="secondary" size="lg" fullWidth disabled>
            {startingMarker
              ? t("fitnessVbt.readyStarting")
              : t("fitnessVbt.readyTitle")}
          </Button>
        </footer>
      </div>
    );
  }

  // ==========================================================================
  // Fase live
  // ==========================================================================
  if (phase === "live") {
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        {renderTopBar(t("fitnessVbt.topLive"), true)}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.setKicker", { setNumber })}
          </div>
          <h2 className="mt-2 text-display text-primary">
            {workoutExercise.exerciseName}
          </h2>
          <p className="mt-1 text-meta tabular-nums text-secondary">
            {payloadLine}
          </p>
          <div className="mt-8 flex flex-col items-center">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.liveRepLabel")}
            </div>
            <div
              data-testid="vbt-live-reps"
              className="mt-1 text-data font-normal tabular-nums text-primary"
              style={{
                fontSize: "4rem",
                lineHeight: 1,
                letterSpacing: "-0.04em",
              }}
            >
              {formatPad2(live.reps)}
            </div>
          </div>
          <div
            className="mt-4 flex h-9 w-full max-w-[18rem] items-center justify-center gap-0.5"
            aria-hidden="true"
          >
            {WAVE_BARS.map((bar, idx) => (
              <i
                key={idx}
                className="vbt-wave-bar block w-[3px] rounded-badge bg-accent-ink opacity-55"
                style={{
                  height: `${bar.heightPx}px`,
                  animationDelay: `-${bar.delayMs}ms`,
                  animationDuration: `${bar.durationMs}ms`,
                }}
              />
            ))}
          </div>
          <p className="mt-4 max-w-xs text-meta text-secondary">
            {t("fitnessVbt.liveCaption")}
          </p>
        </div>
        <footer className="shrink-0 border-t border-subtle bg-surface px-4 py-3">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={terminating}
            onClick={() => void handleTerminate()}
          >
            {t("fitnessVbt.terminateBtn")}
          </Button>
        </footer>
      </div>
    );
  }

  // ==========================================================================
  // Fase closing / analyzing (coda 2 s + preparazione referto)
  // ==========================================================================
  if (phase === "closing" || phase === "analyzing") {
    const progressPct =
      phase === "analyzing"
        ? 100
        : Math.max(
            0,
            Math.min(100, (1 - codaRemainingS / TAIL_NOMINAL_S) * 100),
          );
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        {renderTopBar(t("fitnessVbt.topClosing"))}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.setKickerWithExercise", {
              exercise: workoutExercise.exerciseName,
              setNumber,
            })}
          </div>
          <h2 className="mt-2 text-display text-primary">
            {t("fitnessVbt.closingTitle")}
          </h2>
          <div
            data-testid="vbt-tail-remaining"
            className="mt-6 text-data tabular-nums text-primary"
            style={{ fontSize: "1.5rem", lineHeight: 1.2 }}
          >
            {t("fitnessVbt.closingSeconds", {
              seconds: formatItDecimal(
                phase === "analyzing" ? 0 : codaRemainingS,
                1,
              ),
            })}
          </div>
          <div className="mt-3 h-0.5 w-full max-w-[15rem] overflow-hidden rounded-badge bg-elevated">
            <div
              className="h-full bg-secondary transition-[width] duration-100 linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <p className="mt-4 max-w-xs text-meta text-secondary">
            {phase === "analyzing"
              ? t("fitnessVbt.analyzingText")
              : t("fitnessVbt.closingText")}
          </p>
        </div>
        <footer className="shrink-0 border-t border-subtle bg-surface px-4 py-3">
          <Button variant="secondary" size="lg" fullWidth disabled>
            {t("fitnessVbt.preparingReportBtn")}
          </Button>
        </footer>
      </div>
    );
  }

  // ==========================================================================
  // Fase result (referto piatto + correzione reps/RPE + conferma uscita)
  // ==========================================================================
  const sysReps = analysis?.systemReps ?? 0;
  const sysRpeBase = analysis?.rpeBase ?? null;
  const sysRpePersonal = analysis?.rpePersonal ?? null;
  const rawSystemRpe = sysRpePersonal ?? sysRpeBase;
  const defaultSystemRpe =
    rawSystemRpe !== null && Number.isFinite(rawSystemRpe)
      ? roundToHalf(rawSystemRpe)
      : null;

  const repConflict = userReps !== sysReps;
  const rpeConflict =
    defaultSystemRpe !== null
      ? userRpe === null || Math.abs(userRpe - defaultSystemRpe) > 0.01
      : userRpe !== null;

  const reportTitle =
    sysReps === 0
      ? t("fitnessVbt.reportTitleZero")
      : sysReps === 1
        ? t("fitnessVbt.reportTitleOne")
        : t("fitnessVbt.reportTitleMany", { count: sysReps });

  const notes = analysis?.notes ?? [];
  const hasTimedOutNote = notes.some((n) => n.code === "timed_out");
  const showTimedOutFallback = Boolean(capture?.timedOut) && !hasTimedOutNote;

  const preserveText =
    repConflict && rpeConflict && defaultSystemRpe !== null
      ? t("fitnessVbt.preserveConflictBoth", {
          sysReps,
          sysRpe: formatItDecimal(defaultSystemRpe, 1),
        })
      : repConflict
        ? t("fitnessVbt.preserveConflictReps", {
            system: sysReps,
            user: userReps,
          })
        : rpeConflict && defaultSystemRpe !== null
          ? t("fitnessVbt.preserveConflictRpe", {
              system: formatItDecimal(defaultSystemRpe, 1),
              user: userRpe !== null ? formatItDecimal(userRpe, 1) : "—",
            })
          : t("fitnessVbt.preserveDefault");

  const rpeSubLine =
    sysRpeBase !== null && sysRpePersonal !== null
      ? t("fitnessVbt.fieldRpeSystemPersonal", {
          base: formatItDecimal(sysRpeBase, 1),
          personal: formatItDecimal(sysRpePersonal, 1),
        })
      : sysRpeBase !== null
        ? t("fitnessVbt.fieldRpeSystemBase", {
            base: formatItDecimal(sysRpeBase, 1),
          })
        : t("fitnessVbt.fieldRpeSystemNone");

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-subtle bg-surface px-3">
        <button
          type="button"
          onClick={handleBack}
          aria-label={t("fitnessVbt.backAria")}
          className="tap-target-square flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-primary transition-colors duration-[var(--motion-fast)] hover:bg-elevated"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
        </button>
        <span className="text-micro font-semibold uppercase tracking-wider text-muted">
          {t("fitnessVbt.topReport", { setNumber })}
        </span>
      </header>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="text-micro font-semibold uppercase tracking-wider text-muted">
          {weightKg > 0
            ? t("fitnessVbt.reportKicker", {
                exercise: capture?.exerciseName ?? workoutExercise.exerciseName,
                weight: `${weightKg} kg`,
              })
            : t("fitnessVbt.reportKickerNoWeight", {
                exercise: capture?.exerciseName ?? workoutExercise.exerciseName,
              })}
        </div>
        <h2 className="mt-1.5 text-display text-primary">{reportTitle}</h2>
        <p className="mt-1.5 text-meta text-secondary">
          {t("fitnessVbt.reportSubtitle")}
        </p>

        {/* Strip metriche a 4 colonne con hairline */}
        <div className="mt-4 grid grid-cols-4 border-t border-b border-subtle">
          <div className="min-w-0 py-3 pr-2">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.metricRep")}
            </div>
            <div
              className="mt-0.5 truncate text-data tabular-nums text-primary"
              style={{ fontSize: "1rem", lineHeight: 1.3 }}
            >
              {sysReps}
            </div>
            {repConflict && (
              <div className="mt-0.5 truncate text-micro text-muted">
                {t("fitnessVbt.metricUserSub", { value: userReps })}
              </div>
            )}
          </div>

          <div className="min-w-0 border-l border-subtle py-3 pl-2 pr-1">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.metricRpe")}
            </div>
            <div
              className="mt-0.5 truncate text-data tabular-nums text-primary"
              style={{ fontSize: "1rem", lineHeight: 1.3 }}
            >
              {sysRpeBase !== null
                ? formatItDecimal(sysRpeBase, 1)
                : t("fitnessVbt.metricDash")}
            </div>
            {sysRpePersonal !== null && (
              <div className="mt-0.5 truncate text-micro text-muted">
                {t("fitnessVbt.metricPersonalSub", {
                  value: formatItDecimal(sysRpePersonal, 1),
                })}
              </div>
            )}
          </div>

          <div className="min-w-0 border-l border-subtle py-3 pl-2 pr-1">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.metricRom")}
            </div>
            <div
              className="mt-0.5 truncate text-data tabular-nums text-primary"
              style={{ fontSize: "1rem", lineHeight: 1.3 }}
            >
              {analysis?.romReliable && analysis.romAvgCm !== null ? (
                <>
                  {formatItDecimal(analysis.romAvgCm, 1)}{" "}
                  <span className="font-sans text-micro text-secondary">
                    {t("fitnessVbt.metricRomUnit")}
                  </span>
                </>
              ) : (
                t("fitnessVbt.metricDash")
              )}
            </div>
            {repRange && (
              <div className="mt-0.5 truncate text-micro text-muted">
                {t("fitnessVbt.metricRomRange", {
                  min: repRange.min,
                  max: repRange.max,
                })}
              </div>
            )}
          </div>

          <div className="min-w-0 border-l border-subtle py-3 pl-2">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.metricMcv")}
            </div>
            <div
              className="mt-0.5 truncate text-data tabular-nums text-primary"
              style={{ fontSize: "1rem", lineHeight: 1.3 }}
            >
              {analysis?.mcvAvgMs !== null && analysis?.mcvAvgMs !== undefined ? (
                <>
                  {formatItDecimal(analysis.mcvAvgMs, 2)}{" "}
                  <span className="font-sans text-micro text-secondary">
                    {t("fitnessVbt.metricMcvUnit")}
                  </span>
                </>
              ) : (
                t("fitnessVbt.metricDash")
              )}
            </div>
            {analysis?.vlPct !== null && analysis?.vlPct !== undefined && (
              <div className="mt-0.5 truncate text-micro text-muted">
                {t("fitnessVbt.metricVlSub", {
                  value: formatItPct(analysis.vlPct),
                })}
              </div>
            )}
          </div>
        </div>

        {/* Note deterministiche dal server */}
        {(notes.length > 0 || showTimedOutFallback) && (
          <section className="mt-6">
            <div className="mb-1 text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.sectionNotes")}
            </div>
            <ul className="divide-y divide-subtle">
              {showTimedOutFallback && (
                <li className="py-2 text-body text-secondary">
                  {t("fitnessVbt.noteTimedOutFallback")}
                </li>
              )}
              {notes.map((note, idx) => (
                <li
                  key={`${note.code}-${idx}`}
                  className="py-2 text-body text-secondary"
                >
                  {note.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* La tua serie: correzione reps/RPE */}
        <section className="mt-6">
          <div className="mb-1 text-micro font-semibold uppercase tracking-wider text-muted">
            {t("fitnessVbt.sectionYourSet")}
          </div>
          <div className="border-t border-b border-subtle divide-y divide-subtle">
            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="text-body text-primary">
                  {t("fitnessVbt.fieldRepsLabel")}
                </div>
                <div className="mt-0.5 text-meta tabular-nums text-secondary">
                  {repConflict
                    ? t("fitnessVbt.fieldRepsSystemConflict", {
                        system: sysReps,
                        user: userReps,
                      })
                    : t("fitnessVbt.fieldRepsSystem", { system: sysReps })}
                </div>
              </div>
              <Stepper
                value={userReps}
                onChange={(v) => setUserReps(Math.max(1, Math.round(v ?? 1)))}
                min={1}
                max={50}
                step={1}
                ariaLabel={t("fitnessVbt.fieldRepsAria")}
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="text-body text-primary">
                  {t("fitnessVbt.fieldRpeLabel")}
                </div>
                <div className="mt-0.5 text-meta tabular-nums text-secondary">
                  {rpeSubLine}
                </div>
              </div>
              <Stepper
                value={userRpe}
                onChange={(v) =>
                  setUserRpe(v !== null ? roundToHalf(v) : null)
                }
                min={1}
                max={10}
                step={0.5}
                initialUpValue={8}
                initialDownValue={7}
                allowClear
                formatValue={(v) => formatItDecimal(v, 1)}
                ariaLabel={t("fitnessVbt.fieldRpeAria")}
              />
            </div>
          </div>
          <p className="mt-2 text-meta text-secondary">{preserveText}</p>
        </section>

        {/* Tabella per rep */}
        {analysis && analysis.reps.length > 0 && (
          <section className="mt-6 pb-2">
            <div className="mb-1 text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessVbt.sectionPerRep", { count: analysis.reps.length })}
            </div>
            <table
              className="w-full border-collapse text-data tabular-nums text-secondary"
              aria-label={t("fitnessVbt.tableAria")}
            >
              <thead>
                <tr className="border-b border-subtle font-sans text-micro font-semibold uppercase tracking-wider text-muted">
                  <th className="w-6 py-2 text-left">
                    {t("fitnessVbt.tableColIdx")}
                  </th>
                  {analysis.romReliable && (
                    <th className="py-2 text-right">
                      {t("fitnessVbt.tableColRom")}
                    </th>
                  )}
                  <th className="py-2 text-right">
                    {t("fitnessVbt.tableColMcv")}
                  </th>
                  <th className="py-2 text-right">
                    {t("fitnessVbt.tableColVpeak")}
                  </th>
                  <th className="w-14 py-2 text-right">
                    {t("fitnessVbt.tableColBar")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {analysis.reps.map((rep) => {
                  const pctBar = Math.max(
                    0,
                    Math.min(100, Math.round((rep.mcvMs / maxMcv) * 100)),
                  );
                  const muted = Boolean(rep.partial || rep.anomalous);
                  return (
                    <tr
                      key={rep.i}
                      className={cn(
                        "border-b border-subtle last:border-b-0",
                        muted && "opacity-60",
                      )}
                    >
                      <td className="py-2 text-left">{rep.i}</td>
                      {analysis.romReliable && (
                        <td className="py-2 text-right text-primary">
                          {rep.romCm !== null
                            ? formatItDecimal(rep.romCm, 1)
                            : t("fitnessVbt.metricDash")}
                        </td>
                      )}
                      <td className="py-2 text-right text-primary">
                        {formatItDecimal(rep.mcvMs, 2)}
                      </td>
                      <td className="py-2 text-right">
                        {formatItDecimal(rep.vPeakMs, 2)}
                      </td>
                      <td className="py-2 pl-2">
                        <div className="h-[3px] w-full overflow-hidden rounded-badge bg-elevated">
                          <i
                            className="block h-full rounded-badge bg-secondary"
                            style={{ width: `${pctBar}%` }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {registerError && (
          <p role="alert" className="mt-4 text-meta text-danger">
            {registerError}
          </p>
        )}
      </div>

      <footer className="flex shrink-0 gap-2 border-t border-subtle bg-surface px-4 py-3">
        <Button
          variant="ghost"
          size="lg"
          className="flex-[0.75]"
          disabled={registering}
          onClick={() => void startNewCapture()}
        >
          {t("fitnessVbt.retryMeasureBtn")}
        </Button>
        <Button
          variant="primary"
          size="lg"
          className="flex-[1.25]"
          loading={registering}
          onClick={() => void handleRegister()}
        >
          {t("fitnessVbt.registerSetBtn")}
        </Button>
      </footer>

      <ResponsiveSheet
        open={exitConfirmOpen}
        onClose={() => setExitConfirmOpen(false)}
        title={t("fitnessVbt.exitTitle")}
        footer={
          <div className="flex w-full items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              onClick={() => setExitConfirmOpen(false)}
            >
              {t("fitnessVbt.exitStay")}
            </Button>
            <Button
              variant="danger"
              size="md"
              className="flex-1"
              onClick={handleConfirmExitWithoutRegister}
            >
              {t("fitnessVbt.exitConfirm")}
            </Button>
          </div>
        }
      >
        <p className="text-body text-secondary">{t("fitnessVbt.exitBody")}</p>
      </ResponsiveSheet>
    </div>
  );
}
