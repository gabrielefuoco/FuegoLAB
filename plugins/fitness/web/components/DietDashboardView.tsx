import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  MessageSquare,
  Plus,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  AdherenceStatus,
  FoodDto,
  LogMealSlot,
  MacroTargetsDto,
  MealSlot,
  NutritionPlanDto,
  NutritionStateDto,
  RecipeDto,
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
  createBodyCheckin,
  deleteNutritionLog,
  deleteRecipe,
  fetchActivePlan,
  fetchNutritionState,
  fetchProfileCompleteness,
  fetchRecipes,
  FitnessApiError,
  FITNESS_QUERY_KEYS,
  logNutritionMeal,
  type ProfileCompletenessResponse,
  searchFoods,
} from "../fitnessApi";
import {
  ADHERENCE_LABELS,
  formatMissingProfileFields,
  formatShortDate,
  formatWeightKg,
  MEAL_SLOT_LABELS,
  PLAN_MEAL_SLOTS,
  roundStep,
  todayIso,
} from "../fitnessUtils";

export interface DietDashboardViewProps {
  onOpenChatDraft: (text: string, agentId: "gym-coach" | "dietitian") => void;
}

type DietSubTab = "today" | "plan" | "recipes" | "foods";

const SUB_TAB_OPTIONS: readonly { value: DietSubTab; label: string }[] = [
  { value: "today", label: t("fitnessDiet.tabToday") },
  { value: "plan", label: t("fitnessDiet.tabPlan") },
  { value: "recipes", label: t("fitnessDiet.tabRecipes") },
  { value: "foods", label: t("fitnessDiet.tabFoods") },
];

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
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-meta tabular-nums">
        <span className="text-secondary">{label}</span>
        <span>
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
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-elevated">
          <div
            className="h-full bg-accent transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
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

function getTodayWeeklySlots(plan: NutritionPlanDto | null) {
  if (!plan?.weeklyTemplate) return [];
  const dayIdx = new Date().getDay();
  const key = WEEKDAY_KEYS[dayIdx]!;
  if (plan.weeklyTemplate[key]) return plan.weeklyTemplate[key];
  const entries = Object.entries(plan.weeklyTemplate);
  const matching = entries.find(([k]) => k.toLowerCase().startsWith(key));
  return matching ? matching[1] : [];
}

export function DietDashboardView({ onOpenChatDraft }: DietDashboardViewProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [subTab, setSubTab] = useState<DietSubTab>("today");
  const [recipeSlotFilter, setRecipeSlotFilter] = useState<MealSlot | "all">(
    "all",
  );
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeDto | null>(null);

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
  const [mealKcal, setMealKcal] = useState("500");
  const [mealP, setMealP] = useState("40");
  const [mealC, setMealC] = useState("50");
  const [mealG, setMealG] = useState("15");
  const [savingMeal, setSavingMeal] = useState(false);

  // Food search
  const [foodQuery, setFoodQuery] = useState("");
  const [barcodeQuery, setBarcodeQuery] = useState("");
  const [foodResults, setFoodResults] = useState<FoodDto[] | null>(null);
  const [searchingFoods, setSearchingFoods] = useState(false);

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof FitnessApiError && err.status === 401) {
      navigate("/login", { replace: true });
      return;
    }
    showToast(err instanceof Error ? err.message : fallback, "error");
  };

  const { data: profileData } = useQuery<ProfileCompletenessResponse>({
    queryKey: FITNESS_QUERY_KEYS.profileCompleteness,
    queryFn: fetchProfileCompleteness,
  });

  const { data: nutritionState, isLoading: loadingNutrition } =
    useQuery<NutritionStateDto>({
      queryKey: FITNESS_QUERY_KEYS.nutritionState,
      queryFn: fetchNutritionState,
    });

  const { data: activePlan } = useQuery<NutritionPlanDto | null>({
    queryKey: FITNESS_QUERY_KEYS.activePlan,
    queryFn: fetchActivePlan,
  });

  const { data: recipes = [] } = useQuery<RecipeDto[]>({
    queryKey: FITNESS_QUERY_KEYS.recipes,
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

  const filteredRecipes = useMemo(() => {
    if (recipeSlotFilter === "all") return recipes;
    return recipes.filter((r) => r.mealSlot === recipeSlotFilter);
  }, [recipes, recipeSlotFilter]);

  const todayPlannedSlots = useMemo(
    () => getTodayWeeklySlots(activePlan ?? nutritionState?.activePlan ?? null),
    [activePlan, nutritionState],
  );

  const invalidateDiet = () => {
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.nutritionState,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.activePlan,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.recipes,
    });
    void queryClient.invalidateQueries({
      queryKey: FITNESS_QUERY_KEYS.profileCompleteness,
    });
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
      setSelectedRecipe(null);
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
        kcal: Number(mealKcal) || 0,
        proteinG: Number(mealP) || 0,
        carbsG: Number(mealC) || 0,
        fatG: Number(mealG) || 0,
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
    try {
      await deleteNutritionLog(id);
      invalidateDiet();
    } catch (err) {
      handleApiError(err, t("fitnessDiet.deleteMealError"));
    }
  };

  const handleDeleteRecipe = async (id: string) => {
    try {
      await deleteRecipe(id);
      setSelectedRecipe(null);
      invalidateDiet();
      showToast(t("fitnessDiet.recipeDeletedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessDiet.recipeDeleteError"));
    }
  };

  const handleFoodSearch = async () => {
    setSearchingFoods(true);
    try {
      const list = await searchFoods({
        q: foodQuery.trim() || undefined,
        barcode: barcodeQuery.trim() || undefined,
        limit: 30,
      });
      setFoodResults(list);
    } catch (err) {
      handleApiError(err, t("fitnessDiet.foodSearchError"));
    } finally {
      setSearchingFoods(false);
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
      <header className="shrink-0 space-y-2.5 border-b border-subtle bg-surface px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-body font-semibold text-primary">
              {t("fitnessDiet.title")}
            </h2>
            {nutritionState && (
              <Chip
                size="sm"
                tone={nutritionState.isTrainingDay ? "accent" : "neutral"}
                active={nutritionState.isTrainingDay}
              >
                {nutritionState.isTrainingDay
                  ? t("fitnessDiet.trainingDay")
                  : t("fitnessDiet.restDay")}
              </Chip>
            )}
          </div>

          <div className="flex items-center gap-1.5">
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
        </div>

        <SegmentedControl
          size="sm"
          fullWidth
          className="bg-canvas"
          ariaLabel={t("fitnessDiet.sectionsAria")}
          value={subTab}
          onChange={setSubTab}
          options={SUB_TAB_OPTIONS}
        />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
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
                leadingIcon={<MessageSquare className="h-3.5 w-3.5 text-accent" />}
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
          <div className="px-4 py-10 text-center text-meta text-muted">
            {t("fitnessDiet.loadingData")}
          </div>
        ) : subTab === "today" ? (
          <div className="divide-y divide-subtle">
            {/* Target del giorno */}
            <section className="space-y-3 px-4 py-4">
              <div className="flex items-center justify-between text-meta">
                <span className="font-semibold uppercase tracking-wider text-muted">
                  {t("fitnessDiet.todayTargets")}
                </span>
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
                    className="font-medium text-accent hover:underline"
                  >
                    {t("fitnessDiet.createPlanInChat")}
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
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
                    <div className="text-muted">{t("fitnessDiet.trend14d")}</div>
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
                <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                  {t("fitnessDiet.quickCheckoff")}
                </div>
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
              <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                {t("fitnessDiet.loggedToday", {
                  count: nutritionState?.todayLogs.length ?? 0,
                })}
              </div>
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
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={t("fitnessDiet.deleteMealAria", {
                          desc: log.description,
                        })}
                        onClick={() => void handleDeleteLog(log.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted hover:text-danger" />
                      </IconButton>
                    }
                  />
                ))
              )}
            </section>

            {/* Ultimi check-in */}
            {(nutritionState?.recentCheckins.length ?? 0) > 0 && (
              <section>
                <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                  {t("fitnessDiet.recentCheckins")}
                </div>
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
        ) : subTab === "plan" ? (
          <div className="divide-y divide-subtle">
            {!activePlan ? (
              <div className="px-6 py-12 text-center text-meta">
                <p className="text-secondary">{t("fitnessDiet.noActivePlan")}</p>
                <button
                  type="button"
                  onClick={() =>
                    onOpenChatDraft(
                      t("fitnessDiet.createDietPlanPrompt"),
                      "dietitian",
                    )
                  }
                  className="mt-2 font-medium text-accent hover:underline"
                >
                  {t("fitnessDiet.askDietitian")}
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-2 px-4 py-3 text-meta">
                  <div className="font-semibold text-primary">
                    {activePlan.name}
                  </div>
                  <div className="grid grid-cols-2 gap-2 tabular-nums text-secondary">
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

                {Object.entries(activePlan.weeklyTemplate).map(
                  ([day, slots]) => (
                    <section key={day}>
                      <div className="border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted">
                        {WEEKDAY_LABELS[day.toLowerCase()] ?? day}
                      </div>
                      {slots.length === 0 ? (
                        <div className="px-4 py-2.5 text-meta text-muted">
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
                  ),
                )}
              </>
            )}
          </div>
        ) : subTab === "recipes" ? (
          <div>
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-subtle px-4 py-2.5">
              <Chip
                size="sm"
                active={recipeSlotFilter === "all"}
                onClick={() => setRecipeSlotFilter("all")}
              >
                {t("fitnessDiet.allRecipes", { count: recipes.length })}
              </Chip>
              {PLAN_MEAL_SLOTS.map((slot) => (
                <Chip
                  key={slot}
                  size="sm"
                  active={recipeSlotFilter === slot}
                  onClick={() => setRecipeSlotFilter(slot)}
                >
                  {MEAL_SLOT_LABELS[slot]}
                </Chip>
              ))}
            </div>

            {filteredRecipes.length === 0 ? (
              <div className="px-6 py-12 text-center text-meta text-muted">
                {t("fitnessDiet.noRecipes")}
              </div>
            ) : (
              filteredRecipes.map((r) => (
                <div
                  key={r.id}
                  className="flex w-full items-center gap-3 border-b border-subtle px-4 py-3 transition-colors hover:bg-elevated"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedRecipe(r)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-body font-medium text-primary">
                      {r.name}
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {MEAL_SLOT_LABELS[r.mealSlot]} · {Math.round(r.totalKcal)}{" "}
                      kcal · P {Math.round(r.proteinG)} C{" "}
                      {Math.round(r.carbsG)} G {Math.round(r.fatG)}
                    </div>
                  </button>
                  <div className="shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleQuickLogRecipe(r)}
                    >
                      {t("fitnessDiet.logRecipeBtn")}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          /* Alimenti (ricerca locale + barcode) */
          <div className="divide-y divide-subtle">
            <div className="space-y-2 px-4 py-3">
              <div className="flex gap-2">
                <div className="flex flex-1 items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <input
                    type="text"
                    value={foodQuery}
                    onChange={(e) => {
                      setFoodQuery(e.target.value);
                      setBarcodeQuery("");
                    }}
                    placeholder={t("fitnessDiet.foodSearchPlaceholder")}
                    className="w-full bg-transparent text-meta text-primary placeholder:text-muted focus:outline-none"
                  />
                  {foodQuery && (
                    <button
                      type="button"
                      onClick={() => setFoodQuery("")}
                      className="text-muted hover:text-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  loading={searchingFoods}
                  onClick={() => void handleFoodSearch()}
                >
                  {t("fitnessDiet.searchBtn")}
                </Button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={barcodeQuery}
                  onChange={(e) => {
                    setBarcodeQuery(e.target.value);
                    setFoodQuery("");
                  }}
                  placeholder={t("fitnessDiet.barcodePlaceholder")}
                  className="flex-1 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!barcodeQuery.trim() || searchingFoods}
                  onClick={() => void handleFoodSearch()}
                >
                  {t("fitnessDiet.barcodeBtn")}
                </Button>
              </div>
            </div>

            {foodResults === null ? (
              <div className="px-4 py-8 text-center text-meta text-muted">
                {t("fitnessDiet.foodSearchHint")}
              </div>
            ) : foodResults.length === 0 ? (
              <div className="px-4 py-8 text-center text-meta text-muted">
                {t("fitnessDiet.noFoodsFound")}
              </div>
            ) : (
              foodResults.map((f) => (
                <ListRow
                  key={f.id}
                  title={f.name}
                  subtitle={`${f.category} · ${Math.round(f.kcalPer100g)} kcal/100${f.displayUnit} · P ${f.proteinPer100g} C ${f.carbsPer100g} G ${f.fatPer100g}`}
                  trailing={
                    f.inSeasonNow ? (
                      <Chip size="sm" tone="accent" active>
                        {t("fitnessDiet.inSeason")}
                      </Chip>
                    ) : undefined
                  }
                />
              ))
            )}
          </div>
        )}
      </div>

      {/* Sheet dettaglio ricetta */}
      <ResponsiveSheet
        open={selectedRecipe !== null}
        onClose={() => setSelectedRecipe(null)}
        title={selectedRecipe?.name ?? t("fitnessDiet.recipeFallbackTitle")}
        subtitle={
          selectedRecipe
            ? `${MEAL_SLOT_LABELS[selectedRecipe.mealSlot]} · ${selectedRecipe.prepMinutes} min`
            : undefined
        }
        footer={
          selectedRecipe ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="danger"
                size="md"
                onClick={() => void handleDeleteRecipe(selectedRecipe.id)}
              >
                {t("fitnessDiet.deleteRecipeBtn")}
              </Button>
              <Button
                variant="primary"
                size="md"
                className="flex-1"
                onClick={() => void handleQuickLogRecipe(selectedRecipe)}
              >
                {t("fitnessDiet.logMealTodayBtn")}
              </Button>
            </div>
          ) : undefined
        }
      >
        {selectedRecipe && (
          <div className="space-y-4 text-meta">
            <div className="flex items-center justify-between border-b border-subtle pb-3 tabular-nums">
              <span className="font-semibold text-primary">
                {Math.round(selectedRecipe.totalKcal)} kcal
              </span>
              <span className="text-secondary">
                P {Math.round(selectedRecipe.proteinG)}g · C{" "}
                {Math.round(selectedRecipe.carbsG)}g · G{" "}
                {Math.round(selectedRecipe.fatG)}g
              </span>
            </div>

            <div className="divide-y divide-subtle">
              {selectedRecipe.ingredients.map((ing, i) => (
                <div
                  key={`${ing.foodId}-${i}`}
                  className="flex items-center justify-between py-2"
                >
                  <span className="text-primary">{ing.name}</span>
                  <span className="tabular-nums text-secondary">
                    {ing.grams} g
                  </span>
                </div>
              ))}
            </div>

            {selectedRecipe.instructions && (
              <div className="border-t border-subtle pt-3">
                <p className="mb-1 font-medium text-muted">
                  {t("fitnessDiet.prepTitle")}
                </p>
                <p className="whitespace-pre-wrap leading-relaxed text-secondary">
                  {selectedRecipe.instructions}
                </p>
              </div>
            )}
          </div>
        )}
      </ResponsiveSheet>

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

          <label className="block space-y-1">
            <span className="text-secondary">
              {t("fitnessDiet.waistLabel")}
            </span>
            <input
              type="number"
              min={40}
              max={200}
              step={0.5}
              value={checkinWaist}
              onChange={(e) => setCheckinWaist(e.target.value)}
              className="w-full rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
            />
          </label>

          <textarea
            rows={2}
            value={checkinNotes}
            onChange={(e) => setCheckinNotes(e.target.value)}
            placeholder={t("fitnessDiet.checkinNotesPlaceholder")}
            className="w-full resize-none rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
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
          <select
            value={mealSlot}
            onChange={(e) => setMealSlot(e.target.value as LogMealSlot)}
            aria-label={t("fitnessDiet.mealSlotAria")}
            className="w-full rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
          >
            {(Object.keys(MEAL_SLOT_LABELS) as LogMealSlot[]).map((slot) => (
              <option key={slot} value={slot}>
                {MEAL_SLOT_LABELS[slot]}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={mealDesc}
            onChange={(e) => setMealDesc(e.target.value)}
            placeholder={t("fitnessDiet.mealDescPlaceholder")}
            className="w-full rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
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

          <div className="grid grid-cols-4 gap-2 text-micro">
            <label className="space-y-0.5">
              <span className="text-muted">{t("fitnessDiet.kcalLabel")}</span>
              <input
                type="number"
                value={mealKcal}
                onChange={(e) => setMealKcal(e.target.value)}
                className="w-full rounded-control border border-subtle bg-canvas px-2 py-1.5 text-meta tabular-nums text-primary"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-muted">
                {t("fitnessDiet.proteinShort")}
              </span>
              <input
                type="number"
                value={mealP}
                onChange={(e) => setMealP(e.target.value)}
                className="w-full rounded-control border border-subtle bg-canvas px-2 py-1.5 text-meta tabular-nums text-primary"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-muted">{t("fitnessDiet.carbsShort")}</span>
              <input
                type="number"
                value={mealC}
                onChange={(e) => setMealC(e.target.value)}
                className="w-full rounded-control border border-subtle bg-canvas px-2 py-1.5 text-meta tabular-nums text-primary"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-muted">{t("fitnessDiet.fatShort")}</span>
              <input
                type="number"
                value={mealG}
                onChange={(e) => setMealG(e.target.value)}
                className="w-full rounded-control border border-subtle bg-canvas px-2 py-1.5 text-meta tabular-nums text-primary"
              />
            </label>
          </div>
        </div>
      </ResponsiveSheet>
    </div>
  );
}
