import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, MessageSquare } from "lucide-react";
import type { GymMetricsSummaryDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Chip, SegmentedControl } from "@/core/ui";
import { fetchGymMetrics, useFitnessKeys } from "../fitnessApi";
import {
  formatAcwrStatus,
  formatStallBadge,
  formatWeightKg,
  getMuscleLabel,
  groupMetricsByMuscle,
  roundStep,
} from "../fitnessUtils";

export interface MetricsViewProps {
  onOpenChatDraft: (text: string, agentId: "gym-coach" | "dietitian") => void;
}

const WINDOW_OPTIONS = [
  { value: "28", label: t("fitnessMetrics.window28") },
  { value: "42", label: t("fitnessMetrics.window42") },
  { value: "90", label: t("fitnessMetrics.window90") },
] as const;

export function MetricsView({ onOpenChatDraft }: MetricsViewProps) {
  const keys = useFitnessKeys();
  const [windowStr, setWindowStr] = useState<"28" | "42" | "90">("42");
  const [muscleFilter, setMuscleFilter] = useState<string>("all");
  const [expandedRmKey, setExpandedRmKey] = useState<string | null>(null);

  const windowDays = Number(windowStr);

  const {
    data: metrics,
    isLoading,
    isError,
    refetch,
  } = useQuery<GymMetricsSummaryDto>({
    queryKey: keys.metrics(windowDays),
    queryFn: () => fetchGymMetrics(windowDays),
  });

  const groupedByMuscle = useMemo(() => {
    if (!metrics) return [];
    return groupMetricsByMuscle(metrics.exercises, metrics.muscleGroups);
  }, [metrics]);

  const filteredExercises = useMemo(() => {
    if (!metrics) return [];
    if (muscleFilter === "all") return metrics.exercises;
    return metrics.exercises.filter(
      (ex) => ex.primaryMuscle.toLowerCase() === muscleFilter,
    );
  }, [metrics, muscleFilter]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <header className="shrink-0 space-y-2.5 border-b border-subtle bg-surface px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-body font-semibold text-primary">
              {t("fitnessMetrics.title")}
            </h2>
            <p className="text-meta text-secondary">
              {t("fitnessMetrics.subtitle")}
            </p>
          </div>
          <SegmentedControl
            size="sm"
            className="bg-canvas"
            ariaLabel={t("fitnessMetrics.windowAria")}
            value={windowStr}
            onChange={setWindowStr}
            options={WINDOW_OPTIONS}
          />
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="px-4 py-10 text-center text-meta text-muted">
            {t("fitnessMetrics.loading")}
          </div>
        ) : isError ? (
          <div className="px-6 py-10 text-center text-meta">
            <p className="text-secondary">{t("fitnessMetrics.loadError")}</p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="mt-2 font-medium text-accent hover:underline"
            >
              {t("common.retry")}
            </button>
          </div>
        ) : !metrics ||
          (metrics.exercises.length === 0 &&
            metrics.muscleGroups.length === 0) ? (
          <div className="px-6 py-12 text-center text-meta text-muted">
            {t("fitnessMetrics.empty")}
          </div>
        ) : (
          <div className="divide-y divide-subtle">
            {/* ACWR & Stallo per gruppo muscolare */}
            <section>
              <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessMetrics.acwrSection")}
              </div>

              <div className="divide-y divide-subtle">
                {groupedByMuscle.map((group) => {
                  const acwrBadge = formatAcwrStatus(group.acwr.status);
                  const groupStall = formatStallBadge(
                    group.stalledExercises > 0,
                    group.maxStallSeverity,
                  );

                  return (
                    <div
                      key={group.muscle}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 text-meta"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-primary">
                            {getMuscleLabel(group.muscle)}
                          </span>
                          {groupStall && (
                            <Chip size="sm" tone={groupStall.tone} active>
                              {groupStall.label} ({group.stalledExercises})
                            </Chip>
                          )}
                        </div>
                        <div className="mt-0.5 text-micro tabular-nums text-muted">
                          {t("fitnessMetrics.acwrLoadLine", {
                            acute: roundStep(group.acwr.acuteLoad7d, 1),
                            chronic: roundStep(
                              group.acwr.chronicWeeklyLoad28d,
                              1,
                            ),
                          })}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {group.acwr.status !== "insufficient_data" && (
                          <span className="text-meta font-semibold tabular-nums text-primary">
                            {roundStep(group.acwr.acwr, 2)}
                          </span>
                        )}
                        <Chip
                          size="sm"
                          tone={acwrBadge.tone}
                          active={acwrBadge.tone !== "neutral"}
                        >
                          {acwrBadge.label}
                        </Chip>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Filtro per gruppo + progressione e1RM & tabella 1-10 RM */}
            <section>
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-subtle bg-surface/60 px-4 py-2">
                <Chip
                  size="sm"
                  active={muscleFilter === "all"}
                  onClick={() => setMuscleFilter("all")}
                >
                  {t("fitnessMetrics.allMuscles", {
                    count: metrics.exercises.length,
                  })}
                </Chip>
                {groupedByMuscle.map((g) => (
                  <Chip
                    key={g.muscle}
                    size="sm"
                    active={muscleFilter === g.muscle}
                    onClick={() => setMuscleFilter(g.muscle)}
                  >
                    {getMuscleLabel(g.muscle)}
                  </Chip>
                ))}
              </div>

              <div className="divide-y divide-subtle">
                {filteredExercises.map((ex) => {
                  const key = `${ex.exerciseId}:${ex.variantId}`;
                  const expanded = expandedRmKey === key;
                  const stallBadge = formatStallBadge(
                    ex.stalled,
                    ex.stallSeverity,
                  );
                  const progSign = ex.progressionPctPer30Days > 0 ? "+" : "";

                  return (
                    <div key={key} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedRmKey((prev) =>
                            prev === key ? null : key,
                          )
                        }
                        className="tap-target flex w-full items-start justify-between gap-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-body font-medium text-primary">
                              {ex.exerciseName}
                            </span>
                            <Chip size="sm">{ex.variantName}</Chip>
                            {stallBadge && (
                              <Chip size="sm" tone={stallBadge.tone} active>
                                {stallBadge.label}
                              </Chip>
                            )}
                          </div>
                          <div className="mt-0.5 text-meta tabular-nums text-secondary">
                            {t("fitnessMetrics.e1rmSummary", {
                              value: formatWeightKg(ex.latestE1rmKg),
                            })}
                            <span
                              className={
                                ex.progressionPctPer30Days > 0
                                  ? "text-accent"
                                  : ex.progressionPctPer30Days < 0
                                    ? "text-danger"
                                    : "text-muted"
                              }
                            >
                              {t("fitnessMetrics.progressionRate", {
                                sign: progSign,
                                pct: roundStep(ex.progressionPctPer30Days, 1),
                              })}
                            </span>
                          </div>
                        </div>

                        <span className="mt-1 shrink-0 text-muted">
                          {expanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </span>
                      </button>

                      {ex.stalled && ex.stallReason && (
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-subtle pt-2 text-micro">
                          <span className="text-secondary">{ex.stallReason}</span>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenChatDraft(
                                t("fitnessMetrics.stallPrompt", {
                                  name: ex.exerciseName,
                                  variant: ex.variantName,
                                  reason: ex.stallReason ?? "",
                                }),
                                "gym-coach",
                              )
                            }
                            className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline"
                          >
                            <MessageSquare className="h-3 w-3" />
                            {t("fitnessMetrics.askCoach")}
                          </button>
                        </div>
                      )}

                      {expanded && ex.rmTable && (
                        <div className="mt-2.5 grid grid-cols-5 border-l border-t border-subtle text-micro tabular-nums">
                          {Array.from({ length: 10 }, (_, idx) => idx + 1).map(
                            (rm) => (
                              <div
                                key={rm}
                                className="border-b border-r border-subtle px-2 py-1.5 text-center"
                              >
                                <div className="text-muted">
                                  {t("fitnessMetrics.rmSuffix", { rm })}
                                </div>
                                <div className="font-semibold text-primary">
                                  {ex.rmTable?.[rm] ?? "--"}
                                </div>
                              </div>
                            ),
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
