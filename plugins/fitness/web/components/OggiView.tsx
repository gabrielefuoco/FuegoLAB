import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, MessageSquare } from "lucide-react";
import type {
  MacroTargetsDto,
  NutritionPlanDto,
  NutritionStateDto,
} from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ListRow, QueryRetryState } from "@/core/ui";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  fetchActivePlan,
  fetchNutritionState,
  fetchProfileCompleteness,
  useFitnessKeys,
  type ProfileCompletenessResponse,
} from "../fitnessApi";
import {
  ADHERENCE_LABELS,
  formatMissingProfileFields,
  formatWeightKg,
  MEAL_SLOT_LABELS,
  roundStep,
} from "../fitnessUtils";
import type { FitnessAgentId } from "../fitnessDraftContext";
import { useActiveFitnessInstance } from "../useActiveFitnessInstance";

export interface OggiViewProps {
  onOpenChatDraft: (text: string, agentId: FitnessAgentId) => void;
}

function MacroBar({
  label,
  consumed,
  target,
  unit,
}: {
  label: string;
  consumed: number;
  target: number | null;
  unit: string;
}) {
  const pct =
    target && target > 0
      ? Math.min(100, Math.round((consumed / target) * 100))
      : 0;
  return (
    <div className="flex h-full flex-col justify-between gap-1.5">
      {/* `flex-wrap` + `whitespace-nowrap`: nelle tre colonne da 111px i macro si
          toccavano («Proteine0 / 175») e il valore si spezzava a metà («Carboidrati» +
          «0 / 195 g» su tre righe). `justify-between` allinea le barre alla base. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-meta tabular-nums">
        <span className="text-secondary">{label}</span>
        <span className="whitespace-nowrap">
          <span className="font-semibold text-primary">
            {Math.round(consumed)}
          </span>
          {target !== null && (
            <span className="text-muted">
              {" "}
              / {Math.round(target)} {unit}
            </span>
          )}
          {target === null && <span className="text-muted"> {unit}</span>}
        </span>
      </div>
      {target !== null && (
        <div className="h-1.5 w-full overflow-hidden rounded-control bg-elevated">
          <div
            className="h-full w-full origin-left bg-accent transition-transform duration-[var(--motion-base)] ease-[var(--ease-out)]"
            style={{ transform: `scaleX(${pct / 100})` }}
          />
        </div>
      )}
    </div>
  );
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function getTodayWeeklySlots(plan: NutritionPlanDto | null) {
  if (!plan?.weeklyTemplate) return [];
  const dayIdx = new Date().getDay();
  const key = WEEKDAY_KEYS[dayIdx]!;
  if (plan.weeklyTemplate[key]) return plan.weeklyTemplate[key];
  const entries = Object.entries(plan.weeklyTemplate);
  const matching = entries.find(([k]) => k.toLowerCase().startsWith(key));
  return matching ? matching[1] : [];
}

/**
 * La sezione **Oggi** del pannello Nutrizione, **chat-first** (ticket 231): legge stato,
 * target, pasti e piano; non scrive niente. Le azioni sono chip che aprono la chat del
 * Nutrizionista con la frase pronta — i pasti, il peso, il piano li registra l'agente con
 * le sue card HITL.
 */
export function OggiView({ onOpenChatDraft }: OggiViewProps) {
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);

  const { data: profileData } = useQuery<ProfileCompletenessResponse>({
    queryKey: keys.profileCompleteness,
    queryFn: () => fetchProfileCompleteness(instanceId),
    enabled: ready,
  });

  const {
    data: nutritionState,
    isLoading: loadingNutritionQuery,
    isError: errorNutrition,
    refetch: refetchNutrition,
  } = useQuery<NutritionStateDto>({
    queryKey: keys.nutritionState,
    queryFn: () => fetchNutritionState(instanceId),
    enabled: ready,
  });
  const loadingNutrition = !ready || loadingNutritionQuery;

  const { data: activePlan } = useQuery<NutritionPlanDto | null>({
    queryKey: keys.activePlan,
    queryFn: () => fetchActivePlan(instanceId),
    enabled: ready,
  });

  const completeness = profileData?.completeness;
  const missingLabels = useMemo(
    () =>
      completeness
        ? formatMissingProfileFields(completeness)
        : { requiredLabels: [], recommendedLabels: [] },
    [completeness],
  );

  const todayPlannedSlots = useMemo(
    () => getTodayWeeklySlots(activePlan ?? nutritionState?.activePlan ?? null),
    [activePlan, nutritionState],
  );

  const targets: MacroTargetsDto | null = nutritionState?.todayTargets ?? null;
  const remaining = nutritionState?.todayRemaining ?? null;
  const consumed: MacroTargetsDto = nutritionState?.todayConsumed ?? {
    kcal: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {/* Banner profilo incompleto: elenca cosa manca e invita in chat */}
        {completeness && !completeness.complete && (
          <div className="flex flex-col gap-2 border-b border-subtle bg-surface/60 px-4 py-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="min-w-0 flex-1 text-meta">
                <p className="font-medium text-primary">
                  {t("fitnessDiet.incompleteProfileTitle")}
                </p>
                {missingLabels.requiredLabels.length > 0 && (
                  <p className="mt-0.5 text-secondary">
                    {t("fitnessDiet.missingFields", {
                      fields: missingLabels.requiredLabels.join(", "),
                    })}
                  </p>
                )}
                {missingLabels.recommendedLabels.length > 0 && (
                  <p className="mt-0.5 text-micro text-muted">
                    {t("fitnessDiet.recommendedFields", {
                      fields: missingLabels.recommendedLabels.join(", "),
                    })}
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={
                  <MessageSquare className="h-3.5 w-3.5 text-accent" />
                }
                onClick={() =>
                  onOpenChatDraft(
                    t("fitnessDiet.completeProfilePrompt"),
                    "dietitian",
                  )
                }
              >
                {t("fitnessDiet.completeInChat")}
              </Button>
            </div>
          </div>
        )}

        {/* Riepilogo TDEE se profilo completo */}
        {completeness?.complete && profileData?.tdeeEstimate.ok && (
          <div className="flex items-center justify-between border-b border-subtle px-4 py-2 text-micro text-secondary">
            <span>
              {t("fitnessDiet.estimatedTdee")}{" "}
              <strong className="tabular-nums text-primary">
                {Math.round(profileData.tdeeEstimate.tdeeKcal)}{" "}
                {t("fitnessDiet.unitKcal")}
              </strong>
            </span>
            <span className="text-muted">
              {profileData.tdeeEstimate.formula === "katch_mcardle"
                ? t("fitnessDiet.formulaKatch")
                : t("fitnessDiet.formulaMifflin")}
            </span>
          </div>
        )}

        {loadingNutrition ? (
          <div
            role="status"
            aria-label={t("fitnessDiet.loadingData")}
            className="divide-y divide-subtle"
          >
            <div className="space-y-3 px-4 py-4">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-4 w-full" />
              <div className="grid grid-cols-3 gap-3">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
              </div>
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-1.5 px-4 py-3">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        ) : errorNutrition ? (
          <QueryRetryState
            message={t("fitnessDiet.loadError")}
            onRetry={() => void refetchNutrition()}
          />
        ) : (
          <div className="divide-y divide-subtle">
            {!nutritionState?.activePlan ? (
              <>
                <section className="px-4 py-6">
                  <div className="text-micro font-semibold uppercase tracking-wider text-muted">
                    {t("fitnessDiet.emptyPlanKicker")}
                  </div>
                  <h2 className="mt-1 text-title text-primary">
                    {t("fitnessDiet.emptyPlanTitle")}
                  </h2>
                  <p className="mt-1 text-body text-secondary">
                    {completeness?.complete
                      ? t("fitnessDiet.emptyPlanHintWithProfile")
                      : t("fitnessDiet.emptyPlanHint")}
                  </p>
                  {missingLabels.requiredLabels.length > 0 && (
                    <p className="mt-2 text-meta text-secondary">
                      {t("fitnessDiet.missingFields", {
                        fields: missingLabels.requiredLabels.join(", "),
                      })}
                    </p>
                  )}
                  <Button
                    variant="soft"
                    size="md"
                    className="mt-3"
                    onClick={() =>
                      onOpenChatDraft(
                        completeness?.complete
                          ? t("fitnessDiet.createPlanPrompt")
                          : t("fitnessDiet.completeProfilePrompt"),
                        "dietitian",
                      )
                    }
                  >
                    {completeness?.complete
                      ? t("fitnessDiet.createPlanInChat")
                      : t("fitnessDiet.emptyStartInChat")}
                  </Button>
                </section>
                <ChatChips onOpenChatDraft={onOpenChatDraft} />
              </>
            ) : (
              <>
            {/* Target del giorno */}
            <section className="space-y-3 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-meta">
                <div className="flex items-center gap-2">
                  <span className="text-micro font-semibold uppercase tracking-wider text-muted">
                    {t("fitnessDiet.todayTargets")}
                  </span>
                  {nutritionState && (
                    <Chip
                      size="sm"
                      tone={nutritionState.isTrainingDay ? "accent" : "neutral"}
                    >
                      {nutritionState.isTrainingDay
                        ? t("fitnessDiet.trainingDay")
                        : t("fitnessDiet.restDay")}
                    </Chip>
                  )}
                </div>
                {nutritionState?.activePlan ? (
                  <span className="text-secondary">
                    {nutritionState.activePlan.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenChatDraft(
                        t("fitnessDiet.createPlanPrompt"),
                        "dietitian",
                      )
                    }
                    className="tap-target font-medium text-accent hover:underline"
                  >
                    {t("fitnessDiet.createPlanInChat")}
                  </button>
                )}
              </div>

              <div className="space-y-3">
                <MacroBar
                  label={t("fitnessDiet.calories")}
                  consumed={consumed.kcal}
                  target={targets?.kcal ?? null}
                  unit={t("fitnessDiet.unitKcal")}
                />
                <div className="grid grid-cols-3 gap-3">
                  <MacroBar
                    label={t("fitnessDiet.proteins")}
                    consumed={consumed.proteinG}
                    target={targets?.proteinG ?? null}
                    unit={t("fitnessDiet.unitGrams")}
                  />
                  <MacroBar
                    label={t("fitnessDiet.carbs")}
                    consumed={consumed.carbsG}
                    target={targets?.carbsG ?? null}
                    unit={t("fitnessDiet.unitGrams")}
                  />
                  <MacroBar
                    label={t("fitnessDiet.fats")}
                    consumed={consumed.fatG}
                    target={targets?.fatG ?? null}
                    unit={t("fitnessDiet.unitGrams")}
                  />
                </div>
              </div>

              {remaining && targets && (
                <p className="text-meta text-secondary tabular-nums">
                  {t("fitnessDiet.remaining", {
                    kcal: Math.max(0, Math.round(remaining.kcal)),
                    protein: Math.max(0, Math.round(remaining.proteinG)),
                  })}
                </p>
              )}
            </section>

            {/* Stato peso & BF */}
            <section className="flex items-center justify-between gap-3 px-4 py-3 text-meta">
              <div>
                <div className="text-muted">{t("fitnessDiet.latestWeight")}</div>
                <div className="mt-0.5 font-semibold tabular-nums text-primary">
                  {formatWeightKg(nutritionState?.latestWeightKg)}
                  {nutritionState?.latestBfPct !== null &&
                  nutritionState?.latestBfPct !== undefined
                    ? t("fitnessDiet.bfSuffix", {
                        bf: nutritionState.latestBfPct,
                      })
                    : ""}
                </div>
              </div>
              {nutritionState?.weightTrend14dKg !== null &&
                nutritionState?.weightTrend14dKg !== undefined && (
                  <div className="text-right">
                    <div className="text-muted">
                      {t("fitnessDiet.trend14d")}
                    </div>
                    <div className="mt-0.5 font-medium tabular-nums text-secondary">
                      {nutritionState.weightTrend14dKg > 0 ? "+" : ""}
                      {roundStep(nutritionState.weightTrend14dKg, 2)} kg
                    </div>
                  </div>
                )}
              <div className="text-right">
                <div className="text-muted">{t("fitnessDiet.cheats7d")}</div>
                <div className="mt-0.5 font-medium tabular-nums text-secondary">
                  {nutritionState?.recentCheats7d ?? 0}
                </div>
              </div>
            </section>

            {/* In programma: gli slot del piano di oggi, in sola lettura */}
            {todayPlannedSlots.length > 0 && (
              <section>
                <SectionHeader title={t("fitnessDiet.plannedToday")} />
                {todayPlannedSlots.map((slot, idx) => (
                  <ListRow
                    key={`${slot.slot}-${idx}`}
                    title={slot.label}
                    subtitle={`${MEAL_SLOT_LABELS[slot.slot]}${slot.targetKcal ? ` · ${slot.targetKcal} kcal` : ""}`}
                  />
                ))}
              </section>
            )}

            {/* Pasti registrati oggi (in sola lettura: si correggono in chat) */}
            <section>
              <SectionHeader
                title={t("fitnessDiet.loggedToday", {
                  count: nutritionState?.todayLogs.length ?? 0,
                })}
              />
              {!nutritionState?.todayLogs.length ? (
                <div className="px-4 py-6 text-center text-meta text-muted">
                  {t("fitnessDiet.noMealsToday")}
                </div>
              ) : (
                nutritionState.todayLogs.map((log) => (
                  <ListRow
                    key={log.id}
                    title={log.description}
                    subtitle={`${MEAL_SLOT_LABELS[log.mealSlot]} · ${ADHERENCE_LABELS[log.adherence]} · ${Math.round(log.kcal)} kcal (P ${Math.round(log.proteinG)} / C ${Math.round(log.carbsG)} / G ${Math.round(log.fatG)})`}
                  />
                ))
              )}
            </section>

            <ChatChips onOpenChatDraft={onOpenChatDraft} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Le quattro frasi pronte per la chat del Nutrizionista (ticket 231). */
function ChatChips({
  onOpenChatDraft,
}: {
  onOpenChatDraft: (text: string, agentId: FitnessAgentId) => void;
}) {
  return (
    <section>
      <SectionHeader title={t("fitnessDiet.chatTitle")} />
      <div className="flex flex-wrap gap-1.5 px-4 py-3">
        <Chip
          onClick={() =>
            onOpenChatDraft(t("fitnessDiet.quickAtePrompt"), "dietitian")
          }
        >
          {t("fitnessDiet.quickAte")}
        </Chip>
        <Chip
          onClick={() =>
            onOpenChatDraft(t("fitnessDiet.quickWeightPrompt"), "dietitian")
          }
        >
          {t("fitnessDiet.quickWeight")}
        </Chip>
        <Chip
          onClick={() =>
            onOpenChatDraft(t("fitnessDiet.quickCheatPrompt"), "dietitian")
          }
        >
          {t("fitnessDiet.quickCheat")}
        </Chip>
        <Chip
          onClick={() =>
            onOpenChatDraft(t("fitnessDiet.quickDinnerPrompt"), "dietitian")
          }
        >
          {t("fitnessDiet.quickDinner")}
        </Chip>
      </div>
    </section>
  );
}
