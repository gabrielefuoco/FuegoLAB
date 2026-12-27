import { useQuery } from "@tanstack/react-query";
import type { NutritionPlanDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Button, ListRow } from "@/core/ui";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { fetchActivePlan, useFitnessKeys } from "../fitnessApi";
import { MEAL_SLOT_LABELS } from "../fitnessUtils";
import type { FitnessAgentId } from "../fitnessDraftContext";
import { useActiveFitnessInstance } from "../useActiveFitnessInstance";

export interface PianoViewProps {
  onOpenChatDraft: (text: string, agentId: FitnessAgentId) => void;
}

const WEEKDAY_LABELS: Record<string, string> = {
  mon: t("fitness.weekdayMon"),
  tue: t("fitness.weekdayTue"),
  wed: t("fitness.weekdayWed"),
  thu: t("fitness.weekdayThu"),
  fri: t("fitness.weekdayFri"),
  sat: t("fitness.weekdaySat"),
  sun: t("fitness.weekdaySun"),
  lun: t("fitness.weekdayMon"),
  mar: t("fitness.weekdayTue"),
  mer: t("fitness.weekdayWed"),
  gio: t("fitness.weekdayThu"),
  ven: t("fitness.weekdayFri"),
  sab: t("fitness.weekdaySat"),
  dom: t("fitness.weekdaySun"),
};

/** La sezione **Piano** del pannello Nutrizione: piano attivo, target, sgarri, settimana tipo. */
export function PianoView({ onOpenChatDraft }: PianoViewProps) {
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);
  const { data: activePlan, isLoading } = useQuery<NutritionPlanDto | null>({
    queryKey: keys.activePlan,
    queryFn: () => fetchActivePlan(instanceId),
    enabled: ready,
  });

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {!ready || isLoading ? null : !activePlan ? (
          <div className="px-6 py-12 text-center text-meta">
            <p className="text-secondary">{t("fitnessDiet.noActivePlan")}</p>
            <button
              type="button"
              onClick={() =>
                onOpenChatDraft(t("fitnessDiet.createDietPlanPrompt"), "dietitian")
              }
              className="tap-target mt-2 font-medium text-accent hover:underline"
            >
              {t("fitnessDiet.askDietitian")}
            </button>
          </div>
        ) : (
          <div className="divide-y divide-subtle">
            <div className="space-y-2 px-4 py-3 text-meta">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 truncate text-body font-semibold text-primary">
                  {activePlan.name}
                </div>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() =>
                    onOpenChatDraft(
                      t("fitnessDiet.modifyPlanPrompt"),
                      "dietitian",
                    )
                  }
                >
                  {t("fitnessDiet.modifyInChat")}
                </Button>
              </div>
              {/* due colonne solo se ci stanno: a 390 «Riposo: 2200 kcal (P 175 / C 195 /
                  G 80)» si spezzava a metà parentesi. Con `flex-wrap` ogni riga resta
                  intera e va sotto quando non c'è spazio. */}
              <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-secondary">
                <div>
                  <span className="text-muted">
                    {t("fitnessDiet.trainingLabel")}
                  </span>
                  {activePlan.trainingDayTargets.kcal} kcal (P{" "}
                  {activePlan.trainingDayTargets.proteinG} / C{" "}
                  {activePlan.trainingDayTargets.carbsG} / G{" "}
                  {activePlan.trainingDayTargets.fatG})
                </div>
                <div>
                  <span className="text-muted">
                    {t("fitnessDiet.restLabel")}
                  </span>
                  {activePlan.restDayTargets.kcal} kcal (P{" "}
                  {activePlan.restDayTargets.proteinG} / C{" "}
                  {activePlan.restDayTargets.carbsG} / G{" "}
                  {activePlan.restDayTargets.fatG})
                </div>
              </div>
              <div className="text-micro text-muted">
                {t("fitnessDiet.cheatBudget", {
                  meals: activePlan.cheatConfig.mealsPerWeek,
                  kcal: activePlan.cheatConfig.bufferKcalPerMeal,
                })}
              </div>
            </div>

            {Object.entries(activePlan.weeklyTemplate).map(([day, slots]) => (
              <section key={day}>
                <SectionHeader
                  title={WEEKDAY_LABELS[day.toLowerCase()] ?? day}
                />
                {slots.length === 0 ? (
                  <div className="px-4 py-3 text-meta text-muted">
                    {t("fitnessDiet.noSlotsConfigured")}
                  </div>
                ) : (
                  slots.map((slot, i) => (
                    <ListRow
                      key={`${day}-${slot.slot}-${i}`}
                      title={slot.label}
                      subtitle={MEAL_SLOT_LABELS[slot.slot]}
                      trailing={
                        slot.targetKcal ? (
                          <span className="text-meta tabular-nums text-secondary">
                            {slot.targetKcal} kcal
                          </span>
                        ) : undefined
                      }
                    />
                  ))
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
