import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, MessageSquare, Plus, Scale } from "lucide-react";
import type {
  AdherenceStatus,
  LogMealSlot,
  MacroTargetsDto,
  MealSlot,
  NutritionPlanDto,
  NutritionStateDto,
  RecipeDto,
} from "@fuegolab/shared/fitness";
import { useApiErrorToast } from "@/core/http/useApiErrorToast";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  ConfirmDeleteButton,
  ListRow,
  QueryRetryState,
  ResponsiveSheet,
  SegmentedControl,
  Stepper,
  useToast,
} from "@/core/ui";
import { FieldInput, FieldTextarea } from "@/core/ui/Field";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/core/ui/shadcn/select";
import {
  createBodyCheckin,
  deleteNutritionLog,
  fetchActivePlan,
  fetchNutritionState,
  fetchProfileCompleteness,
  fetchRecipes,
  logNutritionMeal,
  useFitnessKeys,
  type ProfileCompletenessResponse,
} from "../fitnessApi";
import { MacroInputsGrid } from "./MacroInputsGrid";
import {
  ADHERENCE_LABELS,
  formatMissingProfileFields,
  formatShortDate,
  formatWeightKg,
  MEAL_SLOT_LABELS,
  roundStep,
  todayIso,
} from "../fitnessUtils";
import type { FitnessAgentId } from "../fitnessDraftContext";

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
 * La sezione **Oggi** del pannello Nutrizione: target del giorno, pasti registrati, peso e
 * trend, spunta rapida degli slot del piano, check-in recenti; con i fogli «Registra pasto»
 * e «Check-in» (la scrittura in chat arriva col ticket 231).
 */
export function OggiView({ onOpenChatDraft }: OggiViewProps) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const keys = useFitnessKeys();

  // Check-in sheet
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [checkinWeight, setCheckinWeight] = useState<number>(75);
  const [checkinBf, setCheckinBf] = useState<number | null>(null);
  const [checkinWaist, setCheckinWaist] = useState<string>("");
  const [checkinEnergy, setCheckinEnergy] = useState<number | null>(4);
  const [checkinNotes, setCheckinNotes] = useState("");
  const [savingCheckin, setSavingCheckin] = useState(false);

  // Quick meal log sheet
  const [mealOpen, setMealOpen] = useState(false);
  const [mealSlot, setMealSlot] = useState<LogMealSlot>("lunch");
  const [mealDesc, setMealDesc] = useState("");
  const [mealAdherence, setMealAdherence] =
    useState<AdherenceStatus>("on_plan");
  const [mealMacros, setMealMacros] = useState<MacroTargetsDto>({
    kcal: 500,
    proteinG: 40,
    carbsG: 50,
    fatG: 15,
  });
  const [savingMeal, setSavingMeal] = useState(false);
  // Cestino a due tempi del pasto: quale log sta chiedendo conferma
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(
    null,
  );

  const handleApiError = useApiErrorToast();

  const { data: profileData } = useQuery<ProfileCompletenessResponse>({
    queryKey: keys.profileCompleteness,
    queryFn: fetchProfileCompleteness,
  });

  const {
    data: nutritionState,
    isLoading: loadingNutrition,
    isError: errorNutrition,
    refetch: refetchNutrition,
  } = useQuery<NutritionStateDto>({
    queryKey: keys.nutritionState,
    queryFn: fetchNutritionState,
  });

  const { data: activePlan } = useQuery<NutritionPlanDto | null>({
    queryKey: keys.activePlan,
    queryFn: fetchActivePlan,
  });

  const { data: recipes = [] } = useQuery<RecipeDto[]>({
    queryKey: keys.recipes,
    queryFn: fetchRecipes,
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

  const invalidateDiet = () => {
    void queryClient.invalidateQueries({ queryKey: keys.nutritionState });
    void queryClient.invalidateQueries({ queryKey: keys.activePlan });
    void queryClient.invalidateQueries({ queryKey: keys.recipes });
    void queryClient.invalidateQueries({ queryKey: keys.profileCompleteness });
    void queryClient.invalidateQueries({ queryKey: keys.checkins });
  };

  const openCheckinSheet = () => {
    setCheckinWeight(
      nutritionState?.latestWeightKg ??
        profileData?.profile?.currentWeightKg ??
        75,
    );
    setCheckinBf(
      nutritionState?.latestBfPct ??
        profileData?.profile?.estimatedBfPct ??
        null,
    );
    setCheckinWaist("");
    setCheckinEnergy(4);
    setCheckinNotes("");
    setCheckinOpen(true);
  };

  const handleSaveCheckin = async () => {
    setSavingCheckin(true);
    try {
      await createBodyCheckin({
        date: todayIso(),
        weightKg: checkinWeight,
        bfPct: checkinBf,
        waistCm: checkinWaist ? Number(checkinWaist) : null,
        energyLevel: checkinEnergy,
        notes: checkinNotes.trim() || null,
      });
      setCheckinOpen(false);
      invalidateDiet();
      showToast(t("fitnessDiet.checkinSavedToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessDiet.checkinSaveError"));
    } finally {
      setSavingCheckin(false);
    }
  };

  const handleQuickLogRecipe = async (recipe: RecipeDto) => {
    try {
      await logNutritionMeal({
        date: todayIso(),
        mealSlot: recipe.mealSlot,
        recipeId: recipe.id,
        description: recipe.name,
        adherence: "on_plan",
        kcal: recipe.totalKcal,
        proteinG: recipe.proteinG,
        carbsG: recipe.carbsG,
        fatG: recipe.fatG,
      });
      invalidateDiet();
      showToast(
        t("fitnessDiet.recipeLoggedToast", { name: recipe.name }),
        "success",
      );
    } catch (err) {
      handleApiError(err, t("fitnessDiet.recipeLogError"));
    }
  };

  const handleQuickCheckoffSlot = async (slot: {
    slot: MealSlot;
    recipeId?: string | null;
    label: string;
    targetKcal?: number;
  }) => {
    const linkedRecipe = slot.recipeId
      ? recipes.find((r) => r.id === slot.recipeId)
      : undefined;
    if (linkedRecipe) {
      await handleQuickLogRecipe(linkedRecipe);
      return;
    }
    try {
      await logNutritionMeal({
        date: todayIso(),
        mealSlot: slot.slot,
        description: slot.label,
        adherence: "on_plan",
        kcal: slot.targetKcal ?? 500,
        proteinG: 30,
        carbsG: 50,
        fatG: 15,
      });
      invalidateDiet();
      showToast(
        t("fitnessDiet.slotCheckedToast", { label: slot.label }),
        "success",
      );
    } catch (err) {
      handleApiError(err, t("fitnessDiet.slotLogError"));
    }
  };

  const handleSaveManualMeal = async () => {
    if (!mealDesc.trim()) return;
    setSavingMeal(true);
    try {
      await logNutritionMeal({
        date: todayIso(),
        mealSlot,
        description: mealDesc.trim(),
        adherence: mealAdherence,
        kcal: mealMacros.kcal,
        proteinG: mealMacros.proteinG,
        carbsG: mealMacros.carbsG,
        fatG: mealMacros.fatG,
      });
      setMealOpen(false);
      setMealDesc("");
      invalidateDiet();
      showToast(t("fitnessDiet.mealLoggedToast"), "success");
    } catch (err) {
      handleApiError(err, t("fitnessDiet.mealLogError"));
    } finally {
      setSavingMeal(false);
    }
  };

  const handleDeleteLog = async (id: string) => {
    // Cestino a due tempi: primo tap «Elimina?», secondo tap cancella.
    if (confirmDeleteLogId !== id) {
      setConfirmDeleteLogId(id);
      return;
    }
    setConfirmDeleteLogId(null);
    try {
      await deleteNutritionLog(id);
      invalidateDiet();
      showToast(t("fitnessDiet.deleteMealToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessDiet.deleteMealError"));
    }
  };

  const targets: MacroTargetsDto | null = nutritionState?.todayTargets ?? null;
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

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Scale className="h-3.5 w-3.5 text-accent" />}
                  onClick={openCheckinSheet}
                >
                  {t("fitnessDiet.checkinBtn")}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  leadingIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => setMealOpen(true)}
                >
                  {t("fitnessDiet.mealBtn")}
                </Button>
              </div>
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

            {/* Spunta rapida pasti dal piano di oggi */}
            {todayPlannedSlots.length > 0 && (
              <section>
                <SectionHeader title={t("fitnessDiet.quickCheckoff")} />
                {todayPlannedSlots.map((slot, idx) => (
                  <ListRow
                    key={`${slot.slot}-${idx}`}
                    title={slot.label}
                    subtitle={`${MEAL_SLOT_LABELS[slot.slot]}${slot.targetKcal ? ` · ${slot.targetKcal} kcal` : ""}`}
                    trailing={
                      <Button
                        variant="secondary"
                        size="sm"
                        leadingIcon={<Check className="h-3.5 w-3.5 text-accent" />}
                        onClick={() => void handleQuickCheckoffSlot(slot)}
                      >
                        {t("fitnessDiet.checkoffBtn")}
                      </Button>
                    }
                  />
                ))}
              </section>
            )}

            {/* Pasti registrati oggi */}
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
                    trailing={
                      <ConfirmDeleteButton
                        confirming={confirmDeleteLogId === log.id}
                        label={t("fitnessDiet.deleteMealAria", {
                          desc: log.description,
                        })}
                        confirmLabel={t("common.confirmDelete")}
                        onTrigger={() => void handleDeleteLog(log.id)}
                      />
                    }
                  />
                ))
              )}
            </section>

            {/* Ultimi check-in */}
            {(nutritionState?.recentCheckins.length ?? 0) > 0 && (
              <section>
                <SectionHeader title={t("fitnessDiet.recentCheckins")} />
                {nutritionState!.recentCheckins.slice(0, 5).map((ci) => (
                  <ListRow
                    key={ci.id}
                    title={`${formatWeightKg(ci.weightKg)}${ci.bfPct !== null ? t("fitnessDiet.bfSuffix", { bf: ci.bfPct }) : ""}`}
                    subtitle={`${formatShortDate(ci.date)}${ci.waistCm ? t("fitnessDiet.waistPrefix", { cm: ci.waistCm }) : ""}${ci.notes ? ` · ${ci.notes}` : ""}`}
                  />
                ))}
              </section>
            )}
          </div>
        )}
      </div>

      {/* Sheet Check-in peso/BF */}
      <ResponsiveSheet
        open={checkinOpen}
        onClose={() => setCheckinOpen(false)}
        title={t("fitnessDiet.checkinTitle")}
        subtitle={formatShortDate(todayIso())}
        footer={
          <Button
            variant="primary"
            size="md"
            fullWidth
            loading={savingCheckin}
            onClick={() => void handleSaveCheckin()}
          >
            {t("fitnessDiet.saveCheckinBtn")}
          </Button>
        }
      >
        <div className="space-y-4 text-meta">
          <div className="flex items-center justify-between gap-2">
            <span className="text-secondary">
              {t("fitnessDiet.weightLabel")}
            </span>
            <Stepper
              value={checkinWeight}
              onChange={(v) =>
                setCheckinWeight(v !== null ? roundStep(v) : checkinWeight)
              }
              min={25}
              max={350}
              step={0.5}
              suffix=" kg"
              ariaLabel={t("fitnessDiet.weightAria")}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-secondary">{t("fitnessDiet.bfLabel")}</span>
            <Stepper
              value={checkinBf}
              onChange={(v) => setCheckinBf(v !== null ? roundStep(v) : null)}
              min={3}
              max={65}
              step={0.5}
              initialUpValue={18}
              initialDownValue={18}
              allowClear
              suffix="%"
              ariaLabel={t("fitnessDiet.bfAria")}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-secondary">
              {t("fitnessDiet.energyLabel")}
            </span>
            <Stepper
              value={checkinEnergy}
              onChange={setCheckinEnergy}
              min={1}
              max={5}
              step={1}
              initialUpValue={3}
              initialDownValue={3}
              allowClear
              ariaLabel={t("fitnessDiet.energyAria")}
            />
          </div>

          <FieldInput
            label={t("fitnessDiet.waistLabel")}
            type="number"
            min={40}
            max={200}
            step={0.5}
            value={checkinWaist}
            onChange={(e) => setCheckinWaist(e.target.value)}
            className="w-full"
          />

          <FieldTextarea
            rows={2}
            value={checkinNotes}
            onChange={(e) => setCheckinNotes(e.target.value)}
            placeholder={t("fitnessDiet.checkinNotesPlaceholder")}
          />
        </div>
      </ResponsiveSheet>

      {/* Sheet registrazione pasto manuale */}
      <ResponsiveSheet
        open={mealOpen}
        onClose={() => setMealOpen(false)}
        title={t("fitnessDiet.mealTitle")}
        subtitle={formatShortDate(todayIso())}
        footer={
          <Button
            variant="primary"
            size="md"
            fullWidth
            loading={savingMeal}
            disabled={!mealDesc.trim()}
            onClick={() => void handleSaveManualMeal()}
          >
            {t("fitnessDiet.saveMealBtn")}
          </Button>
        }
      >
        <div className="space-y-3 text-meta">
          <Select
            value={mealSlot}
            onValueChange={(value) => setMealSlot(value as LogMealSlot)}
          >
            <SelectTrigger
              aria-label={t("fitnessDiet.mealSlotAria")}
              className="w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(MEAL_SLOT_LABELS) as LogMealSlot[]).map((slot) => (
                <SelectItem key={slot} value={slot}>
                  {MEAL_SLOT_LABELS[slot]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <FieldInput
            type="text"
            value={mealDesc}
            onChange={(e) => setMealDesc(e.target.value)}
            placeholder={t("fitnessDiet.mealDescPlaceholder")}
            aria-label={t("fitnessDiet.mealDescPlaceholder")}
            className="w-full"
          />

          <SegmentedControl
            size="sm"
            fullWidth
            className="bg-canvas"
            ariaLabel={t("fitnessDiet.mealAdherenceAria")}
            value={mealAdherence}
            onChange={setMealAdherence}
            options={(["on_plan", "modified", "cheat"] as AdherenceStatus[]).map(
              (a) => ({ value: a, label: ADHERENCE_LABELS[a] }),
            )}
          />

          <MacroInputsGrid values={mealMacros} onChange={setMealMacros} />
        </div>
      </ResponsiveSheet>
    </div>
  );
}
