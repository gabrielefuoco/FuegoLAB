import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, MessageSquare } from "lucide-react";
import type { GymMetricsSummaryDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Chip, QueryRetryState, SegmentedControl, cn } from "@/core/ui";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/core/ui/shadcn/table";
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
      <header className="shrink-0 space-y-3 border-b border-subtle bg-surface px-4 py-3">
        {/* a 390 il titolo e la finestra 28/42/90 gg non stanno affiancati: il titolo
            andrebbe a capo in una colonna da 150px spezzando «1–10 RM». Quando non c'è
            posto la finestra va sotto, e il titolo usa tutta la riga. */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-52">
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

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div
            role="status"
            aria-label={t("fitnessMetrics.loading")}
            className="divide-y divide-subtle"
          >
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
                <Skeleton className="h-5 w-16 rounded-pill" />
              </div>
            ))}
          </div>
        ) : isError ? (
          <QueryRetryState
            message={t("fitnessMetrics.loadError")}
            onRetry={() => void refetch()}
          />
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
              <SectionHeader title={t("fitnessMetrics.acwrSection")} />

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
                      className="flex items-center justify-between gap-2 px-4 py-3 text-meta"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-primary">
                            {getMuscleLabel(group.muscle)}
                          </span>
                          {groupStall && (
                            <Chip size="sm" tone={groupStall.tone}>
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
                  tone={muscleFilter === "all" ? "accent" : "neutral"}
                  aria-pressed={muscleFilter === "all"}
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
                    tone={muscleFilter === g.muscle ? "accent" : "neutral"}
                    aria-pressed={muscleFilter === g.muscle}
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
                    <div
                      key={key}
                      className="px-4 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/40"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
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
                              <Chip size="sm" tone={stallBadge.tone}>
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
                          <ChevronDown
                            className={cn(
                              "h-4 w-4 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                              expanded && "rotate-180",
                            )}
                            aria-hidden="true"
                          />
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
                            className="tap-target inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline"
                          >
                            <MessageSquare className="h-3 w-3" />
                            {t("fitnessMetrics.askCoach")}
                          </button>
                        </div>
                      )}

                      {expanded && ex.rmTable && (
                        <div className="motion-disclosure-in mt-2.5">
                          <div className="motion-disclosure-inner overflow-hidden rounded-control border border-subtle">
                            <Table
                              aria-label={t("fitnessMetrics.rmTableAria", {
                                name: ex.exerciseName,
                              })}
                            >
                              <TableHeader>
                                <TableRow className="hover:bg-transparent">
                                  <TableHead>{t("fitnessMetrics.rmCol")}</TableHead>
                                  <TableHead className="text-right">
                                    {t("fitnessMetrics.loadCol")}
                                  </TableHead>
                                  <TableHead className="border-l border-subtle">
                                    {t("fitnessMetrics.rmCol")}
                                  </TableHead>
                                  <TableHead className="text-right">
                                    {t("fitnessMetrics.loadCol")}
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {[1, 2, 3, 4, 5].map((rmLeft) => {
                                  const rmRight = rmLeft + 5;
                                  return (
                                    <TableRow key={rmLeft} className="tabular-nums">
                                      <TableCell className="py-1.5 text-micro text-muted">
                                        {t("fitnessMetrics.rmSuffix", { rm: rmLeft })}
                                      </TableCell>
                                      <TableCell className="py-1.5 text-right font-medium text-primary">
                                        {ex.rmTable?.[rmLeft] ?? "--"}
                                      </TableCell>
                                      <TableCell className="border-l border-subtle py-1.5 text-micro text-muted">
                                        {t("fitnessMetrics.rmSuffix", { rm: rmRight })}
                                      </TableCell>
                                      <TableCell className="py-1.5 text-right font-medium text-primary">
                                        {ex.rmTable?.[rmRight] ?? "--"}
                                      </TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>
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
