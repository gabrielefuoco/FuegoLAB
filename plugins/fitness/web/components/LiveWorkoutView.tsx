import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight } from "lucide-react";
import type {
  ExerciseDto,
  LoadSuggestionDto,
  NextSetSuggestionDto,
  VbtStatusResponseDto,
  WorkoutDto,
  WorkoutExerciseDto,
  WorkoutSummaryDto,
  WorkoutTemplateDto,
  WorkoutTemplateItem,
} from "@fuegolab/shared/fitness";
import { useApiErrorToast } from "@/core/http/useApiErrorToast";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  ConfirmDeleteButton,
  QueryRetryState,
  ResponsiveSheet,
  Stepper,
  cn,
  useToast,
} from "@/core/ui";
import { FieldTextarea } from "@/core/ui/Field";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  cancelOrDeleteWorkout,
  completeWorkout,
  createWorkout,
  deleteTemplate,
  fetchActiveWorkout,
  fetchExercises,
  fetchSuggestedLoad,
  fetchTemplates,
  fetchVbtStatus,
  fetchWorkouts,
  logWorkoutSet,
  startPlannedWorkout,
  useFitnessKeys,
} from "../fitnessApi";
import { formatShortDate, roundStep, todayIso } from "../fitnessUtils";
import { useFitnessDraft } from "../fitnessDraftContext";
import { useActiveFitnessInstance } from "../useActiveFitnessInstance";
import {
  formatVbtLedgerSummary,
  resolveVbtUnavailableReason,
} from "../vbtFormat";
import { AirpodsIcon, VbtCaptureView } from "./VbtCaptureView";

/** I tre numeri della prescrizione della prossima serie. */
type PrescriptionField = "weight" | "reps" | "rpe";

interface SetDraft {
  weightKg: number;
  reps: number;
  rpe: number;
}

type SheetKind = "schede" | "complete" | "abort";

interface RestTimer {
  exId: string;
  endsAt: number;
  totalMs: number;
}

/** Durata della sessione aperta: «58 min» oppure «1 h 05 min». */
function formatSessionDuration(startedAtIso: string | null, nowMs: number): string {
  if (!startedAtIso) return "0 min";
  const started = Date.parse(startedAtIso);
  if (!Number.isFinite(started)) return "0 min";
  const minutes = Math.max(0, Math.round((nowMs - started) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} h ${String(rest).padStart(2, "0")} min`;
}

function SummaryCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-micro font-semibold uppercase tracking-wider text-muted">
        {label}
      </div>
      <div className="mt-0.5 truncate text-body font-medium tabular-nums text-primary">
        {value}
      </div>
    </div>
  );
}

/** mm:ss del recupero (arrotonda per eccesso: 1,2 s → 0:02). */
function formatRest(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function baseDraft(
  we: WorkoutExerciseDto,
  suggestion?: LoadSuggestionDto,
  next?: NextSetSuggestionDto,
): SetDraft {
  const last = we.sets[we.sets.length - 1];
  return {
    weightKg:
      next?.suggestedWeightKg ??
      last?.weightKg ??
      suggestion?.suggestedWeightKg ??
      0,
    reps: last
      ? Math.min(Math.max(last.reps, we.repMin), we.repMax)
      : we.repTarget,
    rpe: last?.rpe ?? we.targetRpe,
  };
}

/**
 * Il banco di lavoro del Coach (mappa 12, ticket 232):
 *
 * - **senza sessione attiva**: apre su oggi (nome della sessione in `text-display`, «Avvia la
 *   sessione», elenco esercizi), poi «Prossime» e la riga «Schede» (foglio con le schede);
 *   se oggi è riposo lo dice;
 * - **in sessione**: l'esercizio corrente grande, il ledger delle serie in mono, la
 *   prescrizione della prossima serie (peso × reps @ RPE) **precompilata dal motore** e
 *   correggibile toccando un numero, «Serie fatta» in un tap; gli altri esercizi in una riga
 *   di voci; «Completa sessione» e «Interrompi» in fondo.
 *
 * La prescrizione non si inventa: peso dal motore (`suggest-load` per la prima serie,
 * `nextSetSuggestion` dopo ogni serie), reps dal bersaglio, RPE dal bersaglio dell'esercizio
 * (a passi di 0,5).
 */
export function LiveWorkoutView() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);
  const openDraft = useFitnessDraft();
  const handleApiError = useApiErrorToast();

  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [currentExId, setCurrentExId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [suggestions, setSuggestions] = useState<Record<string, LoadSuggestionDto>>(
    {},
  );
  const [nextSuggestions, setNextSuggestions] = useState<
    Record<string, NextSetSuggestionDto>
  >({});
  const [editing, setEditing] = useState<{
    exId: string;
    field: PrescriptionField;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rest, setRest] = useState<RestTimer | null>(null);
  /** Il foglio di fine sessione si propone da solo una volta sola, all'ultima serie. */
  const [autoCompleteOffered, setAutoCompleteOffered] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [sessionRpe, setSessionRpe] = useState<number | null>(8);
  const [sessionNotes, setSessionNotes] = useState("");
  const [confirmDeletePlannedId, setConfirmDeletePlannedId] = useState<
    string | null
  >(null);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<
    string | null
  >(null);
  const [measuring, setMeasuring] = useState(false);

  const {
    data: activeWorkout,
    isLoading: loadingActiveQuery,
    isError: errorActive,
    refetch: refetchActive,
  } = useQuery<WorkoutDto | null>({
    queryKey: keys.activeWorkout,
    queryFn: () => fetchActiveWorkout(instanceId),
    enabled: ready,
  });
  const loadingActive = !ready || loadingActiveQuery;

  const onHome = !activeWorkout;
  const { data: plannedWorkouts = [] } = useQuery<WorkoutSummaryDto[]>({
    queryKey: keys.plannedWorkouts,
    queryFn: () => fetchWorkouts("planned", 20, instanceId),
    enabled: ready && onHome,
  });
  const { data: completedWorkouts = [] } = useQuery<WorkoutSummaryDto[]>({
    queryKey: keys.completedWorkouts,
    queryFn: () => fetchWorkouts("completed", 5, instanceId),
    enabled: ready && onHome,
  });
  const { data: templates = [] } = useQuery<WorkoutTemplateDto[]>({
    queryKey: keys.templates,
    queryFn: () => fetchTemplates(instanceId),
    // In sessione servono per sapere quante serie prevede la scheda (fine sessione proposta).
    enabled: ready && (onHome || Boolean(activeWorkout?.templateId)),
  });
  const { data: exercises = [] } = useQuery<ExerciseDto[]>({
    queryKey: keys.exercises,
    queryFn: () => fetchExercises(instanceId),
    enabled: ready && onHome,
  });

  const today = todayIso();
  const todaysPlanned = useMemo(
    () => plannedWorkouts.find((w) => w.scheduledFor === today) ?? null,
    [plannedWorkouts, today],
  );
  const upcomingPlanned = useMemo(
    () => plannedWorkouts.filter((w) => w.id !== todaysPlanned?.id),
    [plannedWorkouts, todaysPlanned],
  );
  const lastCompleted = completedWorkouts[0] ?? null;
  const exerciseNames = useMemo(
    () => new Map(exercises.map((e) => [e.id, e.name])),
    [exercises],
  );

  // ── sessione attiva ─────────────────────────────────────────────────────────
  const sessionExercises = activeWorkout?.exercises ?? [];
  const currentEx =
    sessionExercises.find((e) => e.id === currentExId) ??
    sessionExercises[0] ??
    null;
  const currentIndex = currentEx ? sessionExercises.indexOf(currentEx) : -1;

  const currentExerciseId = currentEx?.id ?? null;

  // Stato disponibilità VBT: una lettura per cambio esercizio/sessione, nessun polling continuo.
  // Non blocca il rendering dell'allenamento.
  const {
    data: vbtStatus,
    isLoading: vbtStatusLoading,
    isError: vbtStatusError,
  } = useQuery<VbtStatusResponseDto>({
    queryKey: keys.vbtStatus(currentExerciseId ?? ""),
    queryFn: () => fetchVbtStatus(currentExerciseId!, instanceId),
    enabled: ready && Boolean(activeWorkout && currentExerciseId),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: false,
  });

  // Nuova sessione (o nessuna): si riparte dall'esercizio 1 e dai valori del motore.
  const activeId = activeWorkout?.id ?? null;
  useEffect(() => {
    setCurrentExId(null);
    setDrafts({});
    setSuggestions({});
    setNextSuggestions({});
    setEditing(null);
    setSheet(null);
    setRest(null);
    setAutoCompleteOffered(false);
    setMeasuring(false);
  }, [activeId]);

  // Prima serie senza storico: il carico lo propone il motore (`suggest-load`).
  useEffect(() => {
    if (!ready || !activeWorkout || !currentEx) return;
    if (currentEx.sets.length > 0 || suggestions[currentEx.id]) return;
    let cancelled = false;
    void fetchSuggestedLoad(
      {
        exerciseId: currentEx.exerciseId,
        variantId: currentEx.variantId,
        workoutId: activeWorkout.id,
      },
      instanceId,
    )
      .then((suggestion) => {
        if (!cancelled) {
          setSuggestions((prev) => ({ ...prev, [currentEx.id]: suggestion }));
        }
      })
      .catch(() => {
        // Nessun suggerimento: la prescrizione parte da 0 kg, l'utente lo corregge.
      });
    return () => {
      cancelled = true;
    };
  }, [ready, instanceId, activeWorkout, currentEx, suggestions]);

  // Il recupero corre solo mentre c'è: un battito leggero aggiorna i secondi, e a fine
  // tempo la barra sparisce da sola.
  useEffect(() => {
    if (!rest) return;
    const id = setInterval(() => setClockNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [rest]);

  useEffect(() => {
    if (rest && rest.endsAt <= clockNow) setRest(null);
  }, [rest, clockNow]);

  // Cambiare esercizio azzera il recupero e chiude eventuale misura aperta.
  useEffect(() => {
    setRest(null);
    setMeasuring(false);
  }, [currentExerciseId]);

  const sessionTotals = useMemo(() => {
    const list = activeWorkout?.exercises ?? [];
    let sets = 0;
    let volumeKg = 0;
    for (const ex of list) {
      for (const s of ex.sets) {
        if (s.setType === "warmup") continue;
        sets += 1;
        volumeKg += s.weightKg * s.reps;
      }
    }
    return { sets, volumeKg: Math.round(volumeKg), exercises: list.length };
  }, [activeWorkout]);

  const invalidateWorkout = () => {
    void queryClient.invalidateQueries({ queryKey: keys.activeWorkout });
    void queryClient.invalidateQueries({ queryKey: keys.plannedWorkouts });
    void queryClient.invalidateQueries({ queryKey: keys.completedWorkouts });
    void queryClient.invalidateQueries({ queryKey: keys.todaySchedule });
  };

  const invalidateHome = () => {
    void queryClient.invalidateQueries({ queryKey: keys.plannedWorkouts });
    void queryClient.invalidateQueries({ queryKey: keys.templates });
  };

  const handleStartPlanned = async (workoutId: string) => {
    setBusy("start");
    try {
      await startPlannedWorkout(workoutId, instanceId);
      invalidateWorkout();
    } catch (err) {
      handleApiError(err, t("fitnessLive.startPlannedError"));
    } finally {
      setBusy(null);
    }
  };

  const handleStartTemplate = async (templateId: string) => {
    setBusy("start");
    try {
      await createWorkout({ status: "active", templateId }, instanceId);
      setSheet(null);
      invalidateWorkout();
    } catch (err) {
      handleApiError(err, t("fitnessLive.startWorkoutError"));
    } finally {
      setBusy(null);
    }
  };

  const handleDeletePlanned = async (workoutId: string) => {
    if (confirmDeletePlannedId !== workoutId) {
      setConfirmDeletePlannedId(workoutId);
      return;
    }
    setConfirmDeletePlannedId(null);
    try {
      await cancelOrDeleteWorkout(workoutId, instanceId);
      invalidateHome();
      showToast(t("fitnessLive.deletePlannedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessLive.deletePlannedError"));
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    if (confirmDeleteTemplateId !== templateId) {
      setConfirmDeleteTemplateId(templateId);
      return;
    }
    setConfirmDeleteTemplateId(null);
    try {
      await deleteTemplate(templateId, instanceId);
      invalidateHome();
      showToast(t("fitnessLive.deleteTemplateToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessLive.deleteTemplateError"));
    }
  };

  const handleAbort = async () => {
    if (!activeWorkout) return;
    setBusy("abort");
    try {
      await cancelOrDeleteWorkout(activeWorkout.id, instanceId);
      setSheet(null);
      invalidateWorkout();
      showToast(t("fitnessLive.cancelWorkoutToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessLive.cancelWorkoutError"));
    } finally {
      setBusy(null);
    }
  };

  const handleComplete = async () => {
    if (!activeWorkout) return;
    setBusy("complete");
    try {
      await completeWorkout(
        activeWorkout.id,
        {
          sessionRpe,
          notes: sessionNotes.trim() || null,
        },
        instanceId,
      );
      setSheet(null);
      setSessionNotes("");
      invalidateWorkout();
      void queryClient.invalidateQueries({ queryKey: keys.root });
      showToast(t("fitnessLive.completeWorkoutToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessLive.completeWorkoutError"));
    } finally {
      setBusy(null);
    }
  };

  // ── prescrizione della prossima serie ────────────────────────────────────────
  const values = currentEx
    ? (drafts[currentEx.id] ??
      baseDraft(
        currentEx,
        suggestions[currentEx.id],
        nextSuggestions[currentEx.id],
      ))
    : null;

  const patchValues = (patch: Partial<SetDraft>) => {
    if (!currentEx || !values) return;
    setDrafts((prev) => ({
      ...prev,
      [currentEx.id]: { ...(prev[currentEx.id] ?? values), ...patch },
    }));
  };

  const handleLogSet = async (override?: {
    reps: number;
    rpe: number | null;
    vbtCaptureId: string;
  }) => {
    if (!activeWorkout || !currentEx || !values) return;
    setBusy("log");
    try {
      const payload = override
        ? {
            workoutExerciseId: currentEx.id,
            setType: "working" as const,
            weightKg: roundStep(values.weightKg, 2),
            reps: Math.max(1, Math.round(override.reps)),
            rpe: override.rpe !== null ? roundStep(override.rpe, 1) : null,
            vbtCaptureId: override.vbtCaptureId,
          }
        : {
            workoutExerciseId: currentEx.id,
            setType: "working" as const,
            weightKg: roundStep(values.weightKg, 2),
            reps: Math.max(1, Math.round(values.reps)),
            rpe: roundStep(values.rpe, 1),
          };
      const res = await logWorkoutSet(activeWorkout.id, payload, instanceId);
      if (res.nextSetSuggestion) {
        const next = res.nextSetSuggestion;
        setNextSuggestions((prev) => ({ ...prev, [currentEx.id]: next }));
      }
      // La serie dopo riparte dal valore suggerito dal motore.
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[currentEx.id];
        return copy;
      });
      setEditing(null);
      const restMs = Math.max(0, currentEx.restSeconds) * 1000;
      if (restMs > 0) {
        setClockNow(Date.now());
        setRest({
          exId: currentEx.id,
          endsAt: Date.now() + restMs,
          totalMs: restMs,
        });
      }
      if (override) {
        setMeasuring(false);
        invalidateWorkout();
        await queryClient.invalidateQueries({ queryKey: keys.activeWorkout });
        void queryClient.invalidateQueries({
          queryKey: keys.vbtStatus(currentEx.id),
        });
        showToast(
          t("fitnessVbt.savedToast", { setNumber: res.set.setNumber }),
          "success",
        );
      } else {
        await queryClient.invalidateQueries({ queryKey: keys.activeWorkout });
      }
      // Ultima serie prevista dalla scheda: il foglio di fine sessione si propone da solo,
      // una volta sola (chi lo chiude torna alla sessione).
      const planned = plannedSetsFor(activeWorkout.templateId);
      const loggedBefore = activeWorkout.exercises.reduce(
        (acc, ex) => acc + ex.sets.length,
        0,
      );
      if (
        !autoCompleteOffered &&
        planned !== null &&
        loggedBefore + 1 >= planned
      ) {
        setAutoCompleteOffered(true);
        setSheet("complete");
      }
    } catch (err) {
      if (override) {
        throw err;
      }
      handleApiError(err, t("fitnessLive.logSetError"));
    } finally {
      setBusy(null);
    }
  };

  const handleCloseMeasure = () => {
    setMeasuring(false);
    if (currentEx) {
      void queryClient.invalidateQueries({
        queryKey: keys.vbtStatus(currentEx.id),
      });
    }
  };

  const plannedSetsFor = (templateId: string | null): number | null => {
    if (!templateId) return null;
    const tpl = templates.find((x) => x.id === templateId);
    if (!tpl) return null;
    const sum = tpl.items.reduce((acc, it) => acc + (it.targetSets ?? 0), 0);
    return sum > 0 ? sum : null;
  };

  const templateFor = (templateId: string | null): WorkoutTemplateDto | null =>
    templateId ? (templates.find((x) => x.id === templateId) ?? null) : null;

  const templateItemLine = (item: WorkoutTemplateItem): string => {
    const target = t("fitnessLive.repsRpeTarget", {
      min: item.repMin,
      max: item.repMax,
      rpe: item.targetRpe,
    });
    return item.targetSets
      ? t("fitnessLive.setsOf", { sets: item.targetSets, target })
      : target;
  };

  if (loadingActive) {
    return (
      <div
        role="status"
        aria-label={t("fitnessLive.loadingSession")}
        className="flex h-full flex-col bg-canvas"
      >
        <div className="space-y-1.5 border-b border-subtle bg-surface px-4 py-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-64" />
        </div>
        <div className="divide-y divide-subtle">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-8 w-16 rounded-control" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (errorActive) {
    return (
      <div className="flex h-full flex-col justify-center bg-canvas">
        <QueryRetryState
          message={t("fitnessLive.loadError")}
          onRetry={() => void refetchActive()}
        />
      </div>
    );
  }

  // ============================================================================
  // BANCO DI LAVORO — nessuna sessione attiva
  // ============================================================================
  if (!activeWorkout || !currentEx || !values) {
    const todayTemplate = templateFor(todaysPlanned?.templateId ?? null);
    const lastDate = lastCompleted?.endedAt ?? lastCompleted?.startedAt ?? null;
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
          {todaysPlanned ? (
            <section className="px-4 pt-4 pb-4">
              <div className="text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessLive.todayLabel", {
                  date: formatShortDate(today),
                })}
              </div>
              <h2 className="mt-1 text-display text-primary">
                {todaysPlanned.title}
              </h2>
              <p className="mt-1 text-meta text-secondary">
                {lastDate
                  ? t("fitnessLive.homeMeta", {
                      count: todaysPlanned.exerciseCount,
                      date: formatShortDate(lastDate),
                    })
                  : t("fitnessLive.homeMetaNoHistory", {
                      count: todaysPlanned.exerciseCount,
                    })}
              </p>
              <Button
                variant="primary"
                size="lg"
                fullWidth
                className="mt-3"
                loading={busy === "start"}
                onClick={() => void handleStartPlanned(todaysPlanned.id)}
              >
                {t("fitnessLive.startSession")}
              </Button>
            </section>
          ) : (
            <section className="px-4 pt-4 pb-4">
              <div className="text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessLive.todayLabel", {
                  date: formatShortDate(today),
                })}
              </div>
              <h2 className="mt-1 text-display text-primary">
                {t("fitnessLive.restDayTitle")}
              </h2>
              <p className="mt-1 text-meta text-secondary">
                {t("fitnessLive.restDayHint")}
              </p>
            </section>
          )}

          {todaysPlanned && todayTemplate && todayTemplate.items.length > 0 && (
            <div className="border-t border-subtle">
              {todayTemplate.items.map((item, i) => (
                <div
                  key={`${item.exerciseId}-${i}`}
                  className="flex items-center gap-3 border-b border-subtle px-4 py-2.5"
                >
                  <span className="w-4 shrink-0 font-mono text-data text-muted">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body font-medium text-primary">
                      {item.exerciseName ??
                        exerciseNames.get(item.exerciseId) ??
                        item.exerciseId}
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {templateItemLine(item)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {upcomingPlanned.length > 0 && (
            <section>
              <SectionHeader title={t("fitnessLive.upcomingSection")} />
              {upcomingPlanned.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center gap-3 border-b border-subtle px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body font-medium text-primary">
                      {w.title}
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {w.scheduledFor
                        ? formatShortDate(w.scheduledFor)
                        : t("fitnessHistory.dateTbd")}
                      {" · "}
                      {w.exerciseCount === 1
                        ? t("fitnessHistory.exercisesCountOne")
                        : t("fitnessHistory.exercisesCount", {
                            count: w.exerciseCount,
                          })}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy === "start"}
                    onClick={() => void handleStartPlanned(w.id)}
                  >
                    {t("fitnessHistory.startBtn")}
                  </Button>
                  <ConfirmDeleteButton
                    confirming={confirmDeletePlannedId === w.id}
                    label={t("fitnessLive.deleteItemAria", { title: w.title })}
                    confirmLabel={t("common.confirmDelete")}
                    onTrigger={() => void handleDeletePlanned(w.id)}
                  />
                </div>
              ))}
            </section>
          )}

          <section>
            <SectionHeader title={t("fitnessLive.templatesSummary")} />
            {templates.length === 0 ? (
              <div className="space-y-2 px-4 py-3">
                <p className="text-meta text-secondary">
                  {t("fitnessLive.templatesEmpty")}
                </p>
                <Button
                  variant="soft"
                  size="md"
                  fullWidth
                  onClick={() =>
                    openDraft(t("fitnessLive.newTemplatePrompt"), "gym-coach")
                  }
                >
                  {t("fitnessLive.newTemplateInChat")}
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSheet("schede")}
                className="flex w-full items-center gap-3 border-b border-subtle px-4 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-medium text-primary">
                    {templates.map((tpl) => tpl.name).join(" · ")}
                  </div>
                  <div className="truncate text-meta text-secondary">
                    {templates.length === 1
                      ? t("fitnessLive.templatesSummarySubOne")
                      : t("fitnessLive.templatesSummarySub", {
                          count: templates.length,
                        })}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </button>
            )}
          </section>
        </div>

        {/* Foglio delle schede */}
        <ResponsiveSheet
          open={sheet === "schede"}
          onClose={() => setSheet(null)}
          title={t("fitnessLive.templatesSheetTitle")}
          subtitle={
            templates.length === 1
              ? t("fitnessLive.templatesSummarySubOne")
              : t("fitnessLive.templatesSummarySub", {
                  count: templates.length,
                })
          }
          footer={
            <Button
              variant="ghost"
              size="md"
              fullWidth
              onClick={() => {
                setSheet(null);
                openDraft(t("fitnessLive.newTemplatePrompt"), "gym-coach");
              }}
            >
              {t("fitnessLive.newTemplateInChat")}
            </Button>
          }
        >
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="flex items-center gap-3 border-b border-subtle px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium text-primary">
                  {tpl.name}
                </div>
                <div className="truncate text-meta text-secondary">
                  {tpl.items.length === 1
                    ? t("fitnessLive.exercisesCountOne")
                    : t("fitnessLive.exercisesCount", {
                        count: tpl.items.length,
                      })}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy === "start"}
                onClick={() => void handleStartTemplate(tpl.id)}
              >
                {t("fitnessHistory.startBtn")}
              </Button>
              <ConfirmDeleteButton
                confirming={confirmDeleteTemplateId === tpl.id}
                label={t("fitnessLive.deleteTemplateAria", { name: tpl.name })}
                confirmLabel={t("common.confirmDelete")}
                onTrigger={() => void handleDeleteTemplate(tpl.id)}
              />
            </div>
          ))}
        </ResponsiveSheet>
      </div>
    );
  }

  // ============================================================================
  // IN SESSIONE — l'esercizio corrente, grande
  // ============================================================================
  const doneSets = currentEx.sets.length;
  const plannedSets = plannedSetsFor(activeWorkout.templateId);
  const lastSet = currentEx.sets[currentEx.sets.length - 1];
  const e1rm = lastSet?.e1rmKg ?? null;
  const hintReason =
    nextSuggestions[currentEx.id]?.reason ??
    suggestions[currentEx.id]?.reasons?.[0] ??
    null;
  const isEditing = (field: PrescriptionField) =>
    editing?.exId === currentEx.id && editing.field === field;

  const vbtUnavailableReason = resolveVbtUnavailableReason({
    isLoading: vbtStatusLoading,
    isError: vbtStatusError,
    status: vbtStatus,
  });
  const canMeasure = vbtStatus?.available === true && !vbtStatusError;

  // Schermata B di misura VBT: sostituisce temporaneamente il contenuto del pannello Palestra.
  if (measuring) {
    return (
      <VbtCaptureView
        workoutExercise={currentEx}
        setNumber={doneSets + 1}
        weightKg={roundStep(values.weightKg, 2)}
        instanceId={instanceId}
        onRegister={(input) => handleLogSet(input)}
        onClose={handleCloseMeasure}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-micro font-semibold uppercase tracking-wider text-muted tabular-nums">
              {plannedSets !== null
                ? t("fitnessLive.sessionProgressPlanned", {
                    index: currentIndex + 1,
                    total: sessionExercises.length,
                    sets: doneSets,
                    planned: plannedSets,
                  })
                : t("fitnessLive.sessionProgress", {
                    index: currentIndex + 1,
                    total: sessionExercises.length,
                    sets: doneSets,
                  })}
            </span>
            <button
              type="button"
              onClick={() => setSheet("abort")}
              className="tap-target -my-1.5 -mr-2 rounded-control px-2 py-1.5 text-meta font-medium text-secondary transition-colors duration-[var(--motion-fast)] hover:text-primary"
            >
              {t("fitnessLive.abortOpen")}
            </button>
          </div>

          <h2 className="mt-1.5 text-display text-primary">
            {currentEx.exerciseName}
          </h2>
          <p className="mt-0.5 text-meta text-secondary tabular-nums">
            {t("fitnessLive.repsRpeTarget", {
              min: currentEx.repMin,
              max: currentEx.repMax,
              rpe: currentEx.targetRpe,
            })}
            {e1rm !== null
              ? ` · ${t("fitnessLive.e1rmLabel", { value: e1rm })}`
              : ""}
          </p>

          {/* Il ledger delle serie già fatte */}
          <div className="mt-3 border-t border-subtle">
            {currentEx.sets.length === 0 ? (
              <p className="border-b border-subtle py-2 text-meta text-muted">
                {t("fitnessLive.noSetsYet")}
              </p>
            ) : (
              currentEx.sets.map((s) => {
                if (!s.vbt) {
                  return (
                    <div
                      key={s.id}
                      className="flex items-center gap-3 border-b border-subtle py-2 font-mono text-data text-secondary"
                    >
                      <span className="w-4 text-muted">{s.setNumber}</span>
                      <span className="flex-1 text-primary">
                        {t("fitnessLive.setRowMain", {
                          weight: s.weightKg,
                          reps: s.reps,
                        })}
                      </span>
                      {s.rpe !== null && <span>@{s.rpe}</span>}
                      <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                    </div>
                  );
                }
                const summary = formatVbtLedgerSummary(s.vbt, s.reps, s.rpe);
                return (
                  <div
                    key={s.id}
                    className="border-b border-subtle py-2"
                  >
                    <div className="flex items-center gap-3 font-mono text-data text-secondary">
                      <span className="w-4 text-muted">{s.setNumber}</span>
                      <span className="flex-1 text-primary">
                        {t("fitnessLive.setRowMain", {
                          weight: s.weightKg,
                          reps: s.reps,
                        })}
                      </span>
                      {s.rpe !== null && <span>@{s.rpe}</span>}
                      <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                    </div>
                    <div className="mt-1 space-y-0.5 pl-7 text-micro text-secondary">
                      <div>{summary.metricsLine}</div>
                      {summary.systemLine && (
                        <div className="text-muted">{summary.systemLine}</div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* La prescrizione della prossima serie, precompilata dal motore */}
          <div className="mt-4">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessLive.nextSetLabel")}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-2 text-subtitle text-primary tabular-nums">
              {isEditing("weight") ? (
                <Stepper
                  value={values.weightKg}
                  onChange={(v) => patchValues({ weightKg: v ?? 0 })}
                  min={0}
                  max={500}
                  step={currentEx.loadIncrementKg}
                  suffix=" kg"
                  ariaLabel={t("fitnessLive.loadAria", {
                    name: currentEx.exerciseName,
                  })}
                />
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setEditing({ exId: currentEx.id, field: "weight" })
                  }
                  className="underline decoration-dotted underline-offset-4"
                >
                  {values.weightKg}
                  <span className="font-sans text-meta text-secondary"> kg</span>
                </button>
              )}
              <span className="text-muted">×</span>
              {isEditing("reps") ? (
                <Stepper
                  value={values.reps}
                  onChange={(v) => patchValues({ reps: v ?? 1 })}
                  min={1}
                  max={50}
                  step={1}
                  ariaLabel={t("fitnessLive.repsAria", {
                    name: currentEx.exerciseName,
                  })}
                />
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setEditing({ exId: currentEx.id, field: "reps" })
                  }
                  className="underline decoration-dotted underline-offset-4"
                >
                  {values.reps}
                </button>
              )}
              {isEditing("rpe") ? (
                <Stepper
                  value={values.rpe}
                  onChange={(v) =>
                    patchValues({ rpe: v ?? currentEx.targetRpe })
                  }
                  min={5}
                  max={10}
                  step={0.5}
                  ariaLabel={t("fitnessLive.rpeAria", {
                    name: currentEx.exerciseName,
                  })}
                />
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setEditing({ exId: currentEx.id, field: "rpe" })
                  }
                  className="rounded-control bg-elevated px-2.5 py-0.5 font-sans text-meta font-medium text-secondary"
                >
                  @ {values.rpe}
                </button>
              )}
            </div>

            <div className="mt-4 flex gap-2">
              <Button
                variant="primary"
                size="lg"
                className="flex-[1.15]"
                loading={busy === "log"}
                onClick={() => void handleLogSet()}
              >
                {t("fitnessLive.logSet")}
              </Button>
              <button
                type="button"
                disabled={!canMeasure}
                onClick={() => {
                  if (canMeasure) {
                    setMeasuring(true);
                  } else if (vbtUnavailableReason) {
                    showToast(vbtUnavailableReason, "info");
                  }
                }}
                title={vbtUnavailableReason ?? undefined}
                aria-label={
                  vbtUnavailableReason
                    ? `${t("fitnessVbt.measureBtn")} — ${vbtUnavailableReason}`
                    : t("fitnessVbt.measureBtn")
                }
                className={cn(
                  "tap-target inline-flex h-11 flex-[0.85] items-center justify-center gap-1.5 rounded-control border border-accent-border bg-accent-softer px-3 text-body font-medium text-accent-ink whitespace-nowrap transition-[color,background-color,opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                  canMeasure
                    ? "hover:bg-accent-soft active:scale-[0.98]"
                    : "cursor-not-allowed opacity-50",
                )}
              >
                <AirpodsIcon />
                <span>{t("fitnessVbt.measureBtn")}</span>
              </button>
            </div>
            <p className="mt-2 text-meta text-secondary">
              {hintReason
                ? t("fitnessLive.hintWithReason", { reason: hintReason })
                : t("fitnessLive.hintEngine")}
              {vbtUnavailableReason
                ? ` · ${t("fitnessVbt.measureBtn")}: ${vbtUnavailableReason}`
                : ""}
            </p>
          </div>
        </div>

        {/* Gli altri esercizi: voci da toccare per aprirli */}
        <div className="mt-4 flex items-center justify-between border-t border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
          <span>{t("fitnessLive.exercisesTitle")}</span>
          <span className="font-mono text-data normal-case tracking-normal">
            {currentIndex + 1} / {sessionExercises.length}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 px-4 py-3">
          {sessionExercises.map((ex, i) => (
            <button
              key={ex.id}
              type="button"
              onClick={() => {
                setCurrentExId(ex.id);
                setEditing(null);
              }}
              className={cn(
                "inline-flex items-baseline gap-1.5 text-meta transition-colors duration-[var(--motion-fast)]",
                ex.id === currentEx.id
                  ? "font-medium text-primary"
                  : "text-secondary hover:text-primary",
              )}
            >
              <span className="font-mono text-data text-muted">{i + 1}</span>
              <span>{ex.exerciseName}</span>
            </button>
          ))}
        </div>

        <div className="px-4 pb-4">
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => setSheet("complete")}
          >
            {t("fitnessLive.completeSession")}
          </Button>
        </div>
      </div>

      {/* Il recupero: barra in fondo al pannello, finché il tempo non scade o si salta */}
      {rest && rest.endsAt > clockNow && (
        <div className="shrink-0 border-t border-subtle bg-surface px-4 py-2.5 shadow-[0_-12px_24px_-20px_rgba(15,17,22,.45)]">
          <div className="flex items-center gap-2 text-meta">
            <span className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessLive.restLabel")}
            </span>
            <span className="font-mono text-data tabular-nums text-primary">
              {formatRest(rest.endsAt - clockNow)}
            </span>
            <span className="min-w-0 flex-1" />
            <button
              type="button"
              onClick={() => setRest(null)}
              className="tap-target -my-1.5 rounded-control px-2 py-1.5 text-meta font-medium text-secondary transition-colors duration-[var(--motion-fast)] hover:text-primary"
            >
              {t("fitnessLive.restSkip")}
            </button>
          </div>
          <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-control bg-elevated">
            <div
              className="h-full bg-secondary"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, ((rest.endsAt - clockNow) / rest.totalMs) * 100),
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Fine sessione */}
      <ResponsiveSheet
        open={sheet === "complete"}
        onClose={() => setSheet(null)}
        title={t("fitnessLive.completeTitle")}
        subtitle={activeWorkout.title}
        footer={
          <Button
            variant="primary"
            size="md"
            fullWidth
            loading={busy === "complete"}
            onClick={() => void handleComplete()}
          >
            {t("fitnessLive.saveAndClose")}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-micro font-semibold uppercase tracking-wider text-muted">
              {t("fitnessLive.summaryTitle")}
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              <SummaryCell
                label={t("fitnessLive.summaryDuration")}
                value={formatSessionDuration(
                  activeWorkout.startedAt,
                  Date.now(),
                )}
              />
              <SummaryCell
                label={t("fitnessLive.summarySets")}
                value={String(sessionTotals.sets)}
              />
              <SummaryCell
                label={t("fitnessLive.summaryVolume")}
                value={`${sessionTotals.volumeKg} kg`}
              />
              <SummaryCell
                label={t("fitnessLive.summaryExercises")}
                value={String(sessionTotals.exercises)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-subtle pt-4">
            <span className="text-meta text-secondary">
              {t("fitnessLive.sessionRpe")}
            </span>
            <Stepper
              value={sessionRpe}
              onChange={(v) => setSessionRpe(v !== null ? roundStep(v) : null)}
              min={5}
              max={10}
              step={0.5}
              initialUpValue={8}
              initialDownValue={7}
              allowClear
              ariaLabel={t("fitnessLive.sessionRpe")}
            />
          </div>
          <FieldTextarea
            rows={3}
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder={t("fitnessLive.sessionNotesPlaceholder")}
          />
        </div>
      </ResponsiveSheet>

      {/* Interrompi: conferma esplicita, le serie si perdono */}
      <ResponsiveSheet
        open={sheet === "abort"}
        onClose={() => setSheet(null)}
        title={t("fitnessLive.abortTitle")}
        footer={
          <div className="flex w-full items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              onClick={() => setSheet(null)}
            >
              {t("fitnessLive.abortKeep")}
            </Button>
            <Button
              variant="danger"
              size="md"
              className="flex-1"
              loading={busy === "abort"}
              onClick={() => void handleAbort()}
            >
              {t("fitnessLive.abortConfirm")}
            </Button>
          </div>
        }
      >
        <p className="text-meta text-secondary">{t("fitnessLive.abortBody")}</p>
      </ResponsiveSheet>
    </div>
  );
}
