import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Copy, Play } from "lucide-react";
import type { WorkoutDto, WorkoutSummaryDto } from "@fuegolab/shared/fitness";
import { useApiErrorToast } from "@/core/http/useApiErrorToast";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  ConfirmDeleteButton,
  QueryRetryState,
  ResponsiveSheet,
  useToast,
} from "@/core/ui";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  cancelOrDeleteWorkout,
  createWorkout,
  fetchWorkoutDetail,
  fetchWorkouts,
  useFitnessKeys,
  startPlannedWorkout,
} from "../fitnessApi";
import {
  formatShortDate,
  getMuscleLabel,
  groupSetsByExercise,
  roundStep,
  SET_TYPE_LABELS,
} from "../fitnessUtils";
import { useActiveFitnessInstance } from "../useActiveFitnessInstance";
import { formatVbtLedgerSummary } from "../vbtFormat";

export interface WorkoutHistoryViewProps {
  onOpenLive: () => void;
}

export function WorkoutHistoryView({ onOpenLive }: WorkoutHistoryViewProps) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(
    null,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  // Cestino a due tempi: la riga che sta chiedendo conferma
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleApiError = useApiErrorToast();

  const { data: planned = [] } = useQuery<WorkoutSummaryDto[]>({
    queryKey: keys.plannedWorkouts,
    queryFn: () => fetchWorkouts("planned", 20, instanceId),
    enabled: ready,
  });

  const {
    data: completed = [],
    isLoading: isLoadingCompleted,
    isError,
    refetch,
  } = useQuery<WorkoutSummaryDto[]>({
    queryKey: keys.completedWorkouts,
    queryFn: () => fetchWorkouts("completed", 40, instanceId),
    enabled: ready,
  });
  const isLoading = !ready || isLoadingCompleted;

  const { data: detail, isLoading: loadingDetail } = useQuery<WorkoutDto>({
    queryKey: keys.workoutDetail(selectedWorkoutId ?? ""),
    queryFn: () => fetchWorkoutDetail(selectedWorkoutId!, instanceId),
    enabled: ready && Boolean(selectedWorkoutId),
  });

  const invalidateAllWorkouts = () => {
    void queryClient.invalidateQueries({
      queryKey: keys.activeWorkout,
    });
    void queryClient.invalidateQueries({
      queryKey: keys.plannedWorkouts,
    });
    void queryClient.invalidateQueries({
      queryKey: keys.completedWorkouts,
    });
    void queryClient.invalidateQueries({
      queryKey: keys.todaySchedule,
    });
  };

  const handleCloneAndStart = async (workoutId: string) => {
    setBusyId(workoutId);
    try {
      await createWorkout(
        { cloneFromWorkoutId: workoutId, status: "active" },
        instanceId,
      );
      invalidateAllWorkouts();
      setSelectedWorkoutId(null);
      onOpenLive();
      showToast(t("fitnessHistory.clonedToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessHistory.cloneError"));
    } finally {
      setBusyId(null);
    }
  };

  const handleStartPlanned = async (workoutId: string) => {
    setBusyId(workoutId);
    try {
      await startPlannedWorkout(workoutId, instanceId);
      invalidateAllWorkouts();
      setSelectedWorkoutId(null);
      onOpenLive();
    } catch (err) {
      handleApiError(err, t("fitnessHistory.startError"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePlanned = async (workoutId: string) => {
    if (confirmDeleteId !== workoutId) {
      setConfirmDeleteId(workoutId);
      return;
    }
    setConfirmDeleteId(null);
    setBusyId(workoutId);
    try {
      await cancelOrDeleteWorkout(workoutId, instanceId);
      invalidateAllWorkouts();
      showToast(t("fitnessHistory.deletePlannedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessHistory.deleteError"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCompleted = async (workoutId: string) => {
    if (confirmDeleteId !== workoutId) {
      setConfirmDeleteId(workoutId);
      return;
    }
    setConfirmDeleteId(null);
    setBusyId(workoutId);
    try {
      await cancelOrDeleteWorkout(workoutId, instanceId);
      if (selectedWorkoutId === workoutId) setSelectedWorkoutId(null);
      // Storico e metriche leggono le stesse serie: si rifanno insieme.
      invalidateAllWorkouts();
      void queryClient.invalidateQueries({ queryKey: keys.root });
      showToast(t("fitnessHistory.deleteCompletedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessHistory.deleteError"));
    } finally {
      setBusyId(null);
    }
  };

  const groupedExercises = detail
    ? groupSetsByExercise(detail.exercises)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {planned.length > 0 && (
          <section>
            <SectionHeader
              title={t("fitnessHistory.plannedSection", {
                count: planned.length,
              })}
            />
            {planned.map((w) => (
              <div
                key={w.id}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 border-b border-subtle px-4 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
              >
                <button
                  type="button"
                  onClick={() => setSelectedWorkoutId(w.id)}
                  className="tap-target flex min-w-0 flex-1 basis-52 items-center gap-3 text-left"
                >
                  <Calendar className="h-4 w-4 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body font-medium text-primary">
                      {w.title}
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {w.scheduledFor
                        ? formatShortDate(w.scheduledFor)
                        : t("fitnessHistory.dateTbd")}{" "}
                      ·{" "}
                      {w.exerciseCount === 1
                        ? t("fitnessHistory.exercisesCountOne")
                        : t("fitnessHistory.exercisesCount", {
                            count: w.exerciseCount,
                          })}
                    </div>
                  </div>
                </button>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <Button
                    variant="soft"
                    size="sm"
                    disabled={busyId === w.id}
                    leadingIcon={<Play className="h-3 w-3 fill-current" />}
                    onClick={() => void handleStartPlanned(w.id)}
                  >
                    {t("fitnessHistory.startBtn")}
                  </Button>
                  <ConfirmDeleteButton
                    confirming={confirmDeleteId === w.id}
                    disabled={busyId === w.id}
                    label={t("fitnessHistory.deleteWorkoutAria", {
                      title: w.title,
                    })}
                    confirmLabel={t("common.confirmDelete")}
                    onTrigger={() => void handleDeletePlanned(w.id)}
                  />
                </div>
              </div>
            ))}
          </section>
        )}

        <section>
          <SectionHeader
            title={t("fitnessHistory.completedSection", {
              count: completed.length,
            })}
          />

          {isLoading ? (
            <div
              role="status"
              aria-label={t("fitnessHistory.loading")}
              className="divide-y divide-subtle"
            >
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                  <Skeleton className="h-8 w-16 rounded-control" />
                </div>
              ))}
            </div>
          ) : isError ? (
            <QueryRetryState
              message={t("fitnessHistory.loadError")}
              onRetry={() => void refetch()}
            />
          ) : completed.length === 0 ? (
            <div className="px-6 py-12 text-center text-meta text-muted">
              {t("fitnessHistory.empty")}
            </div>
          ) : (
            completed.map((w) => (
              <div
                key={w.id}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 border-b border-subtle px-4 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
              >
                <button
                  type="button"
                  onClick={() => setSelectedWorkoutId(w.id)}
                  className="tap-target min-w-0 flex-1 basis-52 text-left"
                >
                  <div className="truncate text-body font-medium text-primary">
                    {w.title}
                  </div>
                  <div className="mt-0.5 text-meta tabular-nums text-secondary">
                    {t("fitnessHistory.workoutSummary", {
                      date: formatShortDate(w.endedAt ?? w.startedAt),
                      exercises: w.exerciseCount,
                      sets: w.totalWorkingSets,
                    })}
                  </div>
                  {(w.autoClosed || w.muscles.length > 0) && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {w.autoClosed && (
                        <Chip size="sm">
                          {t("fitnessHistory.autoClosedChip")}
                        </Chip>
                      )}
                      {w.muscles.slice(0, 4).map((m) => (
                        <Chip key={m} size="sm">
                          {getMuscleLabel(m)}
                        </Chip>
                      ))}
                    </div>
                  )}
                </button>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  {w.sessionRpe !== null && (
                    <span className="text-micro tabular-nums text-muted">
                      {w.sessionRpeEstimated
                        ? t("fitnessHistory.rpeEstimatedSummary", {
                            rpe: w.sessionRpe,
                          })
                        : t("fitnessHistory.rpeSummary", { rpe: w.sessionRpe })}
                    </span>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === w.id}
                    leadingIcon={<Copy className="h-3 w-3" />}
                    onClick={() => void handleCloneAndStart(w.id)}
                  >
                    {t("fitnessHistory.cloneBtn")}
                  </Button>
                  <ConfirmDeleteButton
                    confirming={confirmDeleteId === w.id}
                    disabled={busyId === w.id}
                    label={t("fitnessHistory.deleteWorkoutAria", {
                      title: w.title,
                    })}
                    confirmLabel={t("common.confirmDelete")}
                    onTrigger={() => void handleDeleteCompleted(w.id)}
                  />
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Dettaglio sessione */}
      <ResponsiveSheet
        open={selectedWorkoutId !== null}
        onClose={() => setSelectedWorkoutId(null)}
        title={detail?.title ?? t("fitnessHistory.detailFallbackTitle")}
        subtitle={
          detail
            ? `${formatShortDate(detail.endedAt ?? detail.startedAt ?? detail.scheduledFor)}${detail.sessionRpe !== null ? ` · ${detail.sessionRpeEstimated ? t("fitnessHistory.rpeEstimatedSummary", { rpe: detail.sessionRpe }) : t("fitnessHistory.rpeSummary", { rpe: detail.sessionRpe })}` : ""}${detail.autoClosed ? ` · ${t("fitnessHistory.autoClosedChip")}` : ""}`
            : undefined
        }
        footer={
          detail ? (
            detail.status === "planned" ? (
              <Button
                variant="primary"
                size="md"
                fullWidth
                loading={busyId === detail.id}
                onClick={() => void handleStartPlanned(detail.id)}
              >
                {t("fitnessHistory.startNowBtn")}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="md"
                fullWidth
                loading={busyId === detail.id}
                leadingIcon={<Copy className="h-3.5 w-3.5" />}
                onClick={() => void handleCloneAndStart(detail.id)}
              >
                {t("fitnessHistory.cloneAndStartBtn")}
              </Button>
            )
          ) : undefined
        }
      >
        {loadingDetail ? (
          <div
            role="status"
            aria-label={t("fitnessHistory.loadingDetail")}
            className="space-y-3 py-2"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-1.5 border-b border-subtle pb-3">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            ))}
          </div>
        ) : detail ? (
          <div className="divide-y divide-subtle">
            {detail.notes && (
              <p className="pb-3 text-meta text-secondary">{detail.notes}</p>
            )}
            {groupedExercises.map((ex) => (
              <div key={ex.workoutExerciseId} className="space-y-1.5 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-body font-medium text-primary">
                    {ex.exerciseName}
                  </span>
                  <span className="text-micro text-muted">
                    {ex.variantName}
                  </span>
                </div>
                {ex.workingSets.length === 0 && ex.warmupSets.length === 0 ? (
                  <p className="text-meta text-muted">
                    {t("fitnessHistory.noSetsLogged")}
                  </p>
                ) : (
                  <div className="space-y-1 text-meta tabular-nums">
                    {[...ex.warmupSets, ...ex.workingSets].map((s) => {
                      const vbtSummary = s.vbt
                        ? formatVbtLedgerSummary(s.vbt, s.reps, s.rpe)
                        : null;
                      return (
                        <div key={s.id} className="space-y-0.5">
                          <div className="flex items-center justify-between text-secondary">
                            <span>
                              #{s.setNumber} · {s.weightKg} kg × {s.reps}
                              {s.rpe !== null
                                ? ` · ${t("fitnessHistory.rpeSummary", { rpe: s.rpe })}`
                                : ""}
                              {s.setType !== "working"
                                ? ` (${SET_TYPE_LABELS[s.setType]})`
                                : ""}
                            </span>
                            {s.e1rmKg !== null && (
                              <span className="text-micro text-muted">
                                {t("fitnessHistory.e1rmPrefix", {
                                  value: roundStep(s.e1rmKg, 1),
                                })}
                              </span>
                            )}
                          </div>
                          {vbtSummary && (
                            <div className="pl-2 font-sans text-micro text-secondary">
                              <div>{vbtSummary.metricsLine}</div>
                              {vbtSummary.systemLine && (
                                <div className="text-muted">
                                  {vbtSummary.systemLine}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </ResponsiveSheet>
    </div>
  );
}
