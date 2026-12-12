import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  ExerciseDto,
  FitnessMuscleGroup,
  LoadSuggestionDto,
  NextSetSuggestionDto,
  SetType,
  WorkoutDto,
  WorkoutExerciseDto,
  WorkoutSummaryDto,
  WorkoutTemplateDto,
} from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  IconButton,
  ListRow,
  ResponsiveSheet,
  SegmentedControl,
  Stepper,
  useToast,
} from "@/core/ui";
import {
  addExerciseToWorkout,
  cancelOrDeleteWorkout,
  completeWorkout,
  createExercise,
  createWorkout,
  deleteWorkoutSet,
  fetchActiveWorkout,
  fetchExercises,
  fetchSuggestedLoad,
  fetchTemplates,
  fetchWorkouts,
  FitnessApiError,
  FITNESS_QUERY_KEYS,
  logWorkoutSet,
  startPlannedWorkout,
} from "../fitnessApi";
import {
  countExercisesByMuscle,
  filterExercisesByMuscleAndSearch,
  formatLoadDeltaKg,
  formatShortDate,
  formatWeightKg,
  getMuscleLabel,
  MUSCLE_GROUP_META,
  roundStep,
  SET_TYPE_LABELS,
} from "../fitnessUtils";

interface SetDraft {
  weightKg: number;
  reps: number;
  rpe: number | null;
  setType: SetType;
}

const SET_TYPE_OPTIONS: readonly { value: SetType; label: string }[] = [
  { value: "working", label: t("fitness.setWorking") },
  { value: "warmup", label: t("fitness.setWarmup") },
  { value: "backoff", label: t("fitness.setBackoff") },
  { value: "amrap", label: t("fitness.setAmrap") },
];

export function LiveWorkoutView() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  // Picker state (2-tap flow)
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedMuscle, setSelectedMuscle] =
    useState<FitnessMuscleGroup | null>(null);
  const [exerciseSearch, setExerciseSearch] = useState("");
  const [addingExercise, setAddingExercise] = useState(false);

  // Custom exercise sheet
  const [customExOpen, setCustomExOpen] = useState(false);
  const [customExName, setCustomExName] = useState("");
  const [customExEquipment, setCustomExEquipment] = useState("barbell");
  const [customExIncrement, setCustomExIncrement] = useState<number>(2.5);
  const [creatingCustomEx, setCreatingCustomEx] = useState(false);

  // Active workout drafts & suggestions
  const [setDrafts, setSetDrafts] = useState<Record<string, SetDraft>>({});
  const [loadSuggestions, setLoadSuggestions] = useState<
    Record<string, LoadSuggestionDto>
  >({});
  const [nextSuggestions, setNextSuggestions] = useState<
    Record<string, NextSetSuggestionDto>
  >({});
  const [loggingExId, setLoggingExId] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Complete workout sheet
  const [completeOpen, setCompleteOpen] = useState(false);
  const [sessionRpe, setSessionRpe] = useState<number | null>(8);
  const [sessionNotes, setSessionNotes] = useState("");
  const [completing, setCompleting] = useState(false);

  // Quick start title
  const [newTitle, setNewTitle] = useState("");
  const [startingWorkout, setStartingWorkout] = useState(false);

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof FitnessApiError && err.status === 401) {
      navigate("/login", { replace: true });
      return;
    }
    const msg = err instanceof Error ? err.message : fallback;
    showToast(msg, "error");
  };

  const { data: activeWorkout, isLoading: loadingActive } =
    useQuery<WorkoutDto | null>({
      queryKey: FITNESS_QUERY_KEYS.activeWorkout,
      queryFn: fetchActiveWorkout,
    });

  const { data: exercises = [] } = useQuery<ExerciseDto[]>({
    queryKey: FITNESS_QUERY_KEYS.exercises,
    queryFn: fetchExercises,
  });

  const { data: plannedWorkouts = [] } = useQuery<WorkoutSummaryDto[]>({
    queryKey: FITNESS_QUERY_KEYS.plannedWorkouts,
    queryFn: () => fetchWorkouts("planned", 10),
    enabled: !activeWorkout,
  });

  const { data: completedWorkouts = [] } = useQuery<WorkoutSummaryDto[]>({
    queryKey: FITNESS_QUERY_KEYS.completedWorkouts,
    queryFn: () => fetchWorkouts("completed", 5),
    enabled: !activeWorkout,
  });

  const { data: templates = [] } = useQuery<WorkoutTemplateDto[]>({
    queryKey: FITNESS_QUERY_KEYS.templates,
    queryFn: fetchTemplates,
    enabled: !activeWorkout,
  });

  // Inizializza draft per esercizi già presenti nel workout attivo (es. da template/clone/reload)
  useEffect(() => {
    if (!activeWorkout) {
      setSetDrafts({});
      setConfirmCancel(false);
      return;
    }

    if (activeWorkout.exercises.length === 0) {
      setPickerOpen(true);
    }

    let cancelled = false;

    for (const we of activeWorkout.exercises) {
      setSetDrafts((prev) => {
        if (prev[we.id]) return prev;
        const lastSet = we.sets[we.sets.length - 1];
        return {
          ...prev,
          [we.id]: {
            weightKg: lastSet?.weightKg ?? 0,
            reps: lastSet?.reps ?? we.repTarget,
            rpe: lastSet?.rpe ?? we.targetRpe,
            setType: "working",
          },
        };
      });

      if (we.sets.length === 0 && !loadSuggestions[we.id]) {
        void fetchSuggestedLoad({
          exerciseId: we.exerciseId,
          variantId: we.variantId,
          workoutId: activeWorkout.id,
        })
          .then((suggestion) => {
            if (cancelled) return;
            setLoadSuggestions((prev) => ({ ...prev, [we.id]: suggestion }));
            setSetDrafts((prev) => {
              const curr = prev[we.id];
              if (!curr || curr.weightKg > 0) return prev;
              return {
                ...prev,
                [we.id]: {
                  ...curr,
                  weightKg: suggestion.suggestedWeightKg,
                },
              };
            });
          })
          .catch(() => {
            // ignore background load suggestion error
          });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [activeWorkout]);

  const muscleCounts = useMemo(
    () => countExercisesByMuscle(exercises),
    [exercises],
  );

  const filteredMuscleExercises = useMemo(
    () =>
      filterExercisesByMuscleAndSearch(
        exercises,
        selectedMuscle,
        exerciseSearch,
      ),
    [exercises, selectedMuscle, exerciseSearch],
  );

  const invalidateWorkoutQueries = () => {
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.activeWorkout,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.plannedWorkouts,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.completedWorkouts,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.todaySchedule,
    });
  };

  const handleStartNewWorkout = async (opts?: {
    templateId?: string;
    cloneFromWorkoutId?: string;
  }) => {
    setStartingWorkout(true);
    try {
      await createWorkout({
        status: "active",
        title: newTitle.trim() || undefined,
        templateId: opts?.templateId,
        cloneFromWorkoutId: opts?.cloneFromWorkoutId,
      });
      setNewTitle("");
      invalidateWorkoutQueries();
    } catch (err) {
      handleApiError(err, t("fitnessLive.startWorkoutError"));
    } finally {
      setStartingWorkout(false);
    }
  };

  const handleStartPlanned = async (workoutId: string) => {
    setStartingWorkout(true);
    try {
      await startPlannedWorkout(workoutId);
      invalidateWorkoutQueries();
    } catch (err) {
      handleApiError(err, t("fitnessLive.startPlannedError"));
    } finally {
      setStartingWorkout(false);
    }
  };

  const handleDeletePlanned = async (workoutId: string) => {
    try {
      await cancelOrDeleteWorkout(workoutId);
      invalidateWorkoutQueries();
      showToast(t("fitnessLive.deletePlannedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessLive.deletePlannedError"));
    }
  };

  const handleCancelActive = async () => {
    if (!activeWorkout) return;
    const totalSets = activeWorkout.exercises.reduce(
      (sum, ex) => sum + ex.sets.length,
      0,
    );
    if (totalSets > 0 && !confirmCancel) {
      setConfirmCancel(true);
      return;
    }
    setCancelling(true);
    try {
      await cancelOrDeleteWorkout(activeWorkout.id);
      setLoadSuggestions({});
      setNextSuggestions({});
      setSetDrafts({});
      setPickerOpen(false);
      setSelectedMuscle(null);
      setConfirmCancel(false);
      invalidateWorkoutQueries();
      showToast(t("fitnessLive.cancelWorkoutToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessLive.cancelWorkoutError"));
    } finally {
      setCancelling(false);
    }
  };

  const handleCompleteActive = async () => {
    if (!activeWorkout) return;
    setCompleting(true);
    try {
      await completeWorkout(activeWorkout.id, {
        sessionRpe,
        notes: sessionNotes.trim() || null,
      });
      setCompleteOpen(false);
      setSessionNotes("");
      setLoadSuggestions({});
      setNextSuggestions({});
      setSetDrafts({});
      setPickerOpen(false);
      setSelectedMuscle(null);
      invalidateWorkoutQueries();
      void queryClient.invalidateQueries({ queryKey: ["fitness", "metrics"] });
      showToast(t("fitnessLive.completeWorkoutToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessLive.completeWorkoutError"));
    } finally {
      setCompleting(false);
    }
  };

  const handlePickExercise = async (ex: ExerciseDto, variantId?: string) => {
    if (!activeWorkout || addingExercise) return;
    setAddingExercise(true);
    try {
      const { workoutExercise, loadSuggestion } = await addExerciseToWorkout(
        activeWorkout.id,
        {
          exerciseId: ex.id,
          variantId,
        },
      );
      setLoadSuggestions((prev) => ({
        ...prev,
        [workoutExercise.id]: loadSuggestion,
      }));
      setNextSuggestions((prev) => {
        const next = { ...prev };
        delete next[workoutExercise.id];
        return next;
      });
      setSetDrafts((prev) => ({
        ...prev,
        [workoutExercise.id]: {
          weightKg: loadSuggestion.suggestedWeightKg,
          reps: workoutExercise.repTarget,
          rpe: workoutExercise.targetRpe,
          setType: "working",
        },
      }));
      setPickerOpen(false);
      setSelectedMuscle(null);
      setExerciseSearch("");
      await queryClient.invalidateQueries({
        queryKey: FITNESS_QUERY_KEYS.activeWorkout,
      });
    } catch (err) {
      handleApiError(err, t("fitnessLive.addExerciseError"));
    } finally {
      setAddingExercise(false);
    }
  };

  const handleCreateCustomExercise = async () => {
    if (!selectedMuscle || !customExName.trim()) return;
    setCreatingCustomEx(true);
    try {
      const created = await createExercise({
        name: customExName.trim(),
        primaryMuscle: selectedMuscle,
        equipment: customExEquipment,
        loadIncrementKg: customExIncrement,
      });
      setCustomExOpen(false);
      setCustomExName("");
      await queryClient.invalidateQueries({
        queryKey: FITNESS_QUERY_KEYS.exercises,
      });
      if (activeWorkout) {
        await handlePickExercise(created);
      }
      showToast(t("fitnessLive.createExerciseToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessLive.createExerciseError"));
    } finally {
      setCreatingCustomEx(false);
    }
  };

  const updateDraft = (we: WorkoutExerciseDto, patch: Partial<SetDraft>) => {
    setSetDrafts((prev) => {
      const base = prev[we.id] ?? {
        weightKg: 0,
        reps: we.repTarget,
        rpe: we.targetRpe,
        setType: "working" as SetType,
      };
      return {
        ...prev,
        [we.id]: { ...base, ...patch },
      };
    });
  };

  const handleLogSet = async (we: WorkoutExerciseDto) => {
    if (!activeWorkout) return;
    const draft = setDrafts[we.id] ?? {
      weightKg: 0,
      reps: we.repTarget,
      rpe: we.targetRpe,
      setType: "working" as SetType,
    };
    setLoggingExId(we.id);
    try {
      const res = await logWorkoutSet(activeWorkout.id, {
        workoutExerciseId: we.id,
        setType: draft.setType,
        weightKg: draft.weightKg,
        reps: draft.reps,
        rpe: draft.rpe,
      });

      if (res.nextSetSuggestion) {
        setNextSuggestions((prev) => ({
          ...prev,
          [we.id]: res.nextSetSuggestion!,
        }));
        updateDraft(we, {
          weightKg: res.nextSetSuggestion.suggestedWeightKg,
        });
      }

      await queryClient.invalidateQueries({
        queryKey: FITNESS_QUERY_KEYS.activeWorkout,
      });
    } catch (err) {
      handleApiError(err, t("fitnessLive.logSetError"));
    } finally {
      setLoggingExId(null);
    }
  };

  const handleDeleteSet = async (setId: string) => {
    try {
      await deleteWorkoutSet(setId);
      await queryClient.invalidateQueries({
        queryKey: FITNESS_QUERY_KEYS.activeWorkout,
      });
    } catch (err) {
      handleApiError(err, t("fitnessLive.deleteSetError"));
    }
  };

  if (loadingActive) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas text-meta text-muted">
        {t("fitnessLive.loadingSession")}
      </div>
    );
  }

  // ============================================================================
  // QUICK HOME (nessun workout attivo)
  // ============================================================================
  if (!activeWorkout) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        <header className="shrink-0 border-b border-subtle bg-surface px-4 py-3">
          <h2 className="text-body font-semibold text-primary">
            {t("fitnessLive.title")}
          </h2>
          <p className="mt-0.5 text-meta text-secondary">
            {t("fitnessLive.subtitle")}
          </p>
        </header>

        <div className="min-h-0 flex-1 divide-y divide-subtle overflow-y-auto">
          {/* Avvia nuovo vuoto */}
          <section className="space-y-3 px-4 py-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={t("fitnessLive.newTitlePlaceholder")}
                aria-label={t("fitnessLive.newTitleAria")}
                className="min-w-0 flex-1 rounded-control border border-subtle bg-surface px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
              />
              <Button
                variant="primary"
                size="md"
                loading={startingWorkout}
                leadingIcon={<Play className="h-3.5 w-3.5 fill-current" />}
                onClick={() => void handleStartNewWorkout()}
              >
                {t("fitnessLive.startNew")}
              </Button>
            </div>
          </section>

          {/* Sessioni programmate */}
          {plannedWorkouts.length > 0 && (
            <section>
              <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessLive.plannedSection")}
              </div>
              {plannedWorkouts.map((w) => (
                <ListRow
                  key={w.id}
                  title={w.title}
                  subtitle={`${w.scheduledFor ? formatShortDate(w.scheduledFor) : t("fitnessLive.toSchedule")} · ${t("fitnessLive.exercisesCount", { count: w.exerciseCount })}`}
                  leading={<Calendar className="h-4 w-4 text-accent" />}
                  trailing={
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={startingWorkout}
                        onClick={() => void handleStartPlanned(w.id)}
                      >
                        {t("fitnessLive.start")}
                      </Button>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={t("fitnessLive.deleteItemAria", {
                          title: w.title,
                        })}
                        onClick={() => void handleDeletePlanned(w.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted hover:text-danger" />
                      </IconButton>
                    </div>
                  }
                />
              ))}
            </section>
          )}

          {/* Template salvati */}
          {templates.length > 0 && (
            <section>
              <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessLive.templatesSection")}
              </div>
              {templates.map((tpl) => (
                <ListRow
                  key={tpl.id}
                  title={tpl.name}
                  subtitle={t("fitnessLive.exercisesCount", {
                    count: tpl.items.length,
                  })}
                  trailing={
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={startingWorkout}
                      onClick={() =>
                        void handleStartNewWorkout({ templateId: tpl.id })
                      }
                    >
                      {t("fitnessLive.start")}
                    </Button>
                  }
                />
              ))}
            </section>
          )}

          {/* Copia precedente */}
          {completedWorkouts.length > 0 && (
            <section>
              <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessLive.copyPrevSection")}
              </div>
              {completedWorkouts.map((w) => (
                <ListRow
                  key={w.id}
                  title={w.title}
                  subtitle={t("fitnessLive.prevSummary", {
                    date: formatShortDate(w.endedAt ?? w.startedAt),
                    exercises: w.exerciseCount,
                    sets: w.totalWorkingSets,
                  })}
                  trailing={
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={startingWorkout}
                      leadingIcon={<Copy className="h-3 w-3" />}
                      onClick={() =>
                        void handleStartNewWorkout({ cloneFromWorkoutId: w.id })
                      }
                    >
                      {t("fitnessLive.copy")}
                    </Button>
                  }
                />
              ))}
            </section>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // WORKOUT ATTIVO
  // ============================================================================
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Header sessione attiva */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-subtle bg-surface px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
            <h2 className="truncate text-body font-semibold text-primary">
              {activeWorkout.title}
            </h2>
          </div>
          <p className="text-micro text-muted">
            {t("fitnessLive.activeSummary", {
              exercises: activeWorkout.exercises.length,
              sets: activeWorkout.exercises.reduce(
                (s, e) => s + e.sets.length,
                0,
              ),
            })}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant={confirmCancel ? "danger" : "ghost"}
            size="sm"
            loading={cancelling}
            onClick={() => void handleCancelActive()}
          >
            {confirmCancel ? t("fitnessLive.confirmCancel") : t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<Check className="h-3.5 w-3.5" />}
            onClick={() => setCompleteOpen(true)}
          >
            {t("fitnessLive.complete")}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Trigger o Picker 2-tap */}
        <div className="border-b border-subtle">
          <button
            type="button"
            onClick={() => {
              setPickerOpen((v) => !v);
              if (pickerOpen) {
                setSelectedMuscle(null);
                setExerciseSearch("");
              }
            }}
            className="tap-target flex w-full items-center justify-between px-4 py-3 text-left text-meta font-medium text-accent transition-colors hover:bg-elevated"
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-4 w-4" />
              {pickerOpen
                ? t("fitnessLive.closePicker")
                : t("fitnessLive.addExercise")}
            </span>
            <span className="text-micro text-muted">
              {t("fitnessLive.twoTapHint")}
            </span>
          </button>

          {pickerOpen && !selectedMuscle && (
            <div
              className="grid grid-cols-3 border-t border-subtle bg-surface"
              aria-label={t("fitnessLive.muscleGroupsAria")}
            >
              {MUSCLE_GROUP_META.map((mg) => (
                <button
                  key={mg.id}
                  type="button"
                  onClick={() => setSelectedMuscle(mg.id)}
                  className="flex flex-col items-start justify-between border-b border-r border-subtle px-3 py-3 text-left transition-colors hover:bg-elevated [&:nth-child(3n)]:border-r-0"
                >
                  <span className="text-meta font-medium text-primary">
                    {mg.label}
                  </span>
                  <span className="mt-0.5 text-micro tabular-nums text-muted">
                    {t("fitnessLive.exercisesCount", {
                      count: muscleCounts[mg.id],
                    })}
                  </span>
                </button>
              ))}
            </div>
          )}

          {pickerOpen && selectedMuscle && (
            <div className="border-t border-subtle bg-surface">
              <div className="flex items-center justify-between gap-2 border-b border-subtle px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMuscle(null);
                    setExerciseSearch("");
                  }}
                  className="inline-flex items-center gap-1 text-meta font-medium text-accent hover:underline"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {getMuscleLabel(selectedMuscle)}
                </button>

                <button
                  type="button"
                  onClick={() => setCustomExOpen(true)}
                  className="text-micro font-medium text-secondary hover:text-primary"
                >
                  {t("fitnessLive.newExerciseLink")}
                </button>
              </div>

              <div className="flex items-center gap-2 border-b border-subtle px-3 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
                <input
                  type="text"
                  value={exerciseSearch}
                  onChange={(e) => setExerciseSearch(e.target.value)}
                  placeholder={t("fitnessLive.searchInMusclePlaceholder", {
                    muscle: getMuscleLabel(selectedMuscle),
                  })}
                  className="w-full bg-transparent text-meta text-primary placeholder:text-muted focus:outline-none"
                />
                {exerciseSearch && (
                  <button
                    type="button"
                    onClick={() => setExerciseSearch("")}
                    aria-label={t("fitnessLive.clearSearchAria")}
                    className="text-muted hover:text-primary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-72 divide-y divide-subtle overflow-y-auto">
                {filteredMuscleExercises.length === 0 ? (
                  <div className="px-4 py-6 text-center text-meta text-muted">
                    {t("fitnessLive.noExerciseFound")}
                  </div>
                ) : (
                  filteredMuscleExercises.map((ex) => {
                    const defaultVariant =
                      ex.variants.find((v) => v.isDefault) ?? ex.variants[0];
                    return (
                      <div key={ex.id} className="px-4 py-2.5">
                        <button
                          type="button"
                          disabled={addingExercise}
                          onClick={() =>
                            void handlePickExercise(ex, defaultVariant?.id)
                          }
                          className="tap-target flex w-full items-center justify-between gap-2 text-left transition-colors hover:text-accent disabled:opacity-50"
                        >
                          <span className="truncate text-body font-medium text-primary">
                            {ex.name}
                          </span>
                          <span className="shrink-0 text-micro tabular-nums text-muted">
                            {t("fitnessLive.repsRpeTarget", {
                              min: ex.defaultRepMin,
                              max: ex.defaultRepMax,
                              rpe: ex.defaultTargetRpe,
                            })}
                          </span>
                        </button>

                        {ex.variants.length > 1 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {ex.variants.map((variant) => (
                              <Chip
                                key={variant.id}
                                size="sm"
                                active={variant.isDefault}
                                onClick={() =>
                                  void handlePickExercise(ex, variant.id)
                                }
                              >
                                {variant.name}
                              </Chip>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Lista esercizi in corso */}
        {activeWorkout.exercises.length === 0 ? (
          <div className="px-6 py-10 text-center text-meta text-muted">
            {t("fitnessLive.emptyExercises")}
          </div>
        ) : (
          <div className="divide-y divide-subtle">
            {activeWorkout.exercises.map((we) => {
              const draft = setDrafts[we.id] ?? {
                weightKg: 0,
                reps: we.repTarget,
                rpe: we.targetRpe,
                setType: "working" as SetType,
              };
              const initialSug = loadSuggestions[we.id];
              const nextSug = nextSuggestions[we.id];
              const isLogging = loggingExId === we.id;

              return (
                <section key={we.id} className="space-y-3 px-4 py-4">
                  {/* Intestazione esercizio + variante */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-body font-semibold text-primary">
                          {we.exerciseName}
                        </h3>
                        <Chip size="sm">{we.variantName}</Chip>
                      </div>
                      <p className="mt-0.5 text-micro tabular-nums text-muted">
                        {t("fitnessLive.exerciseTargetLine", {
                          muscle: getMuscleLabel(we.primaryMuscle),
                          min: we.repMin,
                          max: we.repMax,
                          rpe: we.targetRpe,
                        })}
                      </p>
                    </div>
                  </div>

                  {/* Micro-riga discreta con motivazione / suggerimento carico */}
                  {nextSug ? (
                    <p
                      data-testid="next-set-suggestion"
                      className="text-micro text-accent"
                    >
                      {t("fitnessLive.nextSetSuggestion", {
                        weight: formatWeightKg(nextSug.suggestedWeightKg),
                        delta: formatLoadDeltaKg(nextSug.deltaKg),
                        reason: nextSug.reason,
                      })}
                    </p>
                  ) : initialSug ? (
                    <p
                      data-testid="initial-load-suggestion"
                      className="text-micro text-secondary"
                    >
                      {t("fitnessLive.suggestedLoad")}{" "}
                      <span className="font-medium text-accent">
                        {formatWeightKg(initialSug.suggestedWeightKg)}
                      </span>
                      {initialSug.reasons.length > 0
                        ? ` · ${initialSug.reasons.join(" · ")}`
                        : ""}
                    </p>
                  ) : null}

                  {/* Serie già registrate */}
                  {we.sets.length > 0 && (
                    <div className="divide-y divide-subtle border-y border-subtle">
                      {we.sets.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 py-1.5 text-meta tabular-nums"
                        >
                          <div className="flex items-center gap-2 text-primary">
                            <span className="w-5 text-muted">#{s.setNumber}</span>
                            <span className="font-medium">
                              {t("fitnessLive.setRowMain", {
                                weight: s.weightKg,
                                reps: s.reps,
                              })}
                            </span>
                            {s.rpe !== null && (
                              <span className="text-secondary">
                                {t("fitnessLive.setRowRpe", { rpe: s.rpe })}
                              </span>
                            )}
                            {s.setType !== "working" && (
                              <span className="text-micro text-muted">
                                ({SET_TYPE_LABELS[s.setType]})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {s.e1rmKg !== null && (
                              <span className="text-micro text-muted">
                                {t("fitnessLive.e1rmLabel", {
                                  value: roundStep(s.e1rmKg, 1),
                                })}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteSet(s.id)}
                              aria-label={t("fitnessLive.deleteSetAria", {
                                num: s.setNumber,
                              })}
                              className="text-muted hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Stepper kg / reps / RPE + conferma serie */}
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-meta text-secondary">
                        {t("fitnessLive.loadLabel")}
                      </span>
                      <Stepper
                        value={draft.weightKg}
                        onChange={(v) =>
                          updateDraft(we, {
                            weightKg: v !== null ? roundStep(v) : 0,
                          })
                        }
                        min={0}
                        max={500}
                        step={0.5}
                        disabled={isLogging}
                        suffix=" kg"
                        ariaLabel={t("fitnessLive.loadAria", {
                          name: we.exerciseName,
                        })}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-meta text-secondary">
                        {t("fitnessLive.repsLabel")}
                      </span>
                      <Stepper
                        value={draft.reps}
                        onChange={(v) =>
                          updateDraft(we, { reps: v !== null ? v : 1 })
                        }
                        min={1}
                        max={100}
                        step={1}
                        disabled={isLogging}
                        suffix=" rep"
                        ariaLabel={t("fitnessLive.repsAria", {
                          name: we.exerciseName,
                        })}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-meta text-secondary">
                        {t("fitnessLive.rpeLabel")}
                      </span>
                      <Stepper
                        value={draft.rpe}
                        onChange={(v) =>
                          updateDraft(we, {
                            rpe: v !== null ? roundStep(v) : null,
                          })
                        }
                        min={5}
                        max={10}
                        step={0.5}
                        initialUpValue={we.targetRpe}
                        initialDownValue={we.targetRpe}
                        allowClear
                        disabled={isLogging}
                        ariaLabel={t("fitnessLive.rpeAria", {
                          name: we.exerciseName,
                        })}
                      />
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <SegmentedControl
                        size="sm"
                        className="bg-surface"
                        ariaLabel={t("fitnessLive.setTypeAria")}
                        disabled={isLogging}
                        value={draft.setType}
                        onChange={(setType) => updateDraft(we, { setType })}
                        options={SET_TYPE_OPTIONS}
                      />
                      <Button
                        variant="primary"
                        size="md"
                        className="flex-1"
                        loading={isLogging}
                        onClick={() => void handleLogSet(we)}
                      >
                        {t("fitnessLive.confirmSet")}
                      </Button>
                    </div>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Sheet completa allenamento */}
      <ResponsiveSheet
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        title={t("fitnessLive.completeTitle")}
        subtitle={activeWorkout.title}
        footer={
          <Button
            variant="primary"
            size="md"
            fullWidth
            loading={completing}
            onClick={() => void handleCompleteActive()}
          >
            {t("fitnessLive.saveAndClose")}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-meta text-secondary">
              {t("fitnessLive.sessionRpe")}
            </span>
            <Stepper
              value={sessionRpe}
              onChange={(v) =>
                setSessionRpe(v !== null ? roundStep(v) : null)
              }
              min={5}
              max={10}
              step={0.5}
              initialUpValue={8}
              initialDownValue={7}
              allowClear
              ariaLabel={t("fitnessLive.sessionRpe")}
            />
          </div>

          <textarea
            rows={3}
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder={t("fitnessLive.sessionNotesPlaceholder")}
            className="w-full resize-none rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
          />
        </div>
      </ResponsiveSheet>

      {/* Sheet nuovo esercizio custom */}
      <ResponsiveSheet
        open={customExOpen}
        onClose={() => setCustomExOpen(false)}
        title={t("fitnessLive.newExerciseTitle")}
        subtitle={selectedMuscle ? getMuscleLabel(selectedMuscle) : undefined}
        footer={
          <Button
            variant="primary"
            size="md"
            fullWidth
            loading={creatingCustomEx}
            disabled={!customExName.trim()}
            onClick={() => void handleCreateCustomExercise()}
          >
            {t("fitnessLive.createAndAdd")}
          </Button>
        }
      >
        <div className="space-y-3 text-meta">
          <label className="block space-y-1">
            <span className="text-secondary">
              {t("fitnessLive.exerciseNameLabel")}
            </span>
            <input
              type="text"
              value={customExName}
              onChange={(e) => setCustomExName(e.target.value)}
              placeholder={t("fitnessLive.exerciseNamePlaceholder")}
              className="w-full rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-secondary">
              {t("fitnessLive.equipmentLabel")}
            </span>
            <select
              value={customExEquipment}
              onChange={(e) => setCustomExEquipment(e.target.value)}
              className="w-full rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
            >
              <option value="barbell">{t("fitnessLive.eqBarbell")}</option>
              <option value="dumbbell">{t("fitnessLive.eqDumbbell")}</option>
              <option value="machine">{t("fitnessLive.eqMachine")}</option>
              <option value="cable">{t("fitnessLive.eqCable")}</option>
              <option value="bodyweight">{t("fitnessLive.eqBodyweight")}</option>
            </select>
          </label>

          <div className="flex items-center justify-between">
            <span className="text-secondary">
              {t("fitnessLive.loadIncrementLabel")}
            </span>
            <Stepper
              value={customExIncrement}
              onChange={(v) =>
                setCustomExIncrement(v !== null ? roundStep(v) : 2.5)
              }
              min={0.5}
              max={10}
              step={0.5}
              suffix=" kg"
              ariaLabel={t("fitnessLive.loadIncrementAria")}
            />
          </div>
        </div>
      </ResponsiveSheet>
    </div>
  );
}
