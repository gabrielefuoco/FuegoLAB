import { useId } from "react";
import { X } from "lucide-react";
import type {
  AdherenceStatus,
  DietDailyLogPayload,
  DietPlanPatchPayload,
  DietRecipePayload,
  FitnessProfileUpsertPayload,
  FitnessSex,
  GoalType,
  GymExerciseTuningPayload,
  GymTemplatePayload,
  LogMealSlot,
  MealSlot,
  WorkActivity,
  WorkoutTemplateItem,
} from "@fuegolab/shared/fitness";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Chip, SegmentedControl, Stepper } from "@/core/ui";
import { FieldInput, FieldTextarea } from "@/core/ui/Field";
import { Label } from "@/core/ui/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/core/ui/shadcn/select";
import { MacroInputsGrid, type MacroBounds } from "../components/MacroInputsGrid";
import {
  ADHERENCE_LABELS,
  formatShortDate,
  formatWeightKg,
  GOAL_TYPE_LABELS,
  MEAL_SLOT_LABELS,
  parseDietDailyLogResult,
  parseDietPlanPatchResult,
  parseDietRecipeResult,
  parseFitnessProfileUpsertResult,
  parseGymDeleteResult,
  parseGymExerciseTuningResult,
  parseGymTemplateResult,
  PLAN_MEAL_SLOTS,
  roundStep,
  todayIso,
  WORK_ACTIVITY_LABELS,
  type GymDeletePayload,
} from "../fitnessUtils";

const PLAN_MACRO_BOUNDS: MacroBounds = {
  kcal: { min: 800, max: 8000, step: 10 },
  proteinG: { min: 20, max: 500 },
  carbsG: { min: 0, max: 1000 },
  fatG: { min: 15, max: 400 },
};

const MEAL_MACRO_BOUNDS: MacroBounds = {
  kcal: { min: 0, max: 10000 },
  proteinG: { min: 0, max: 600 },
  carbsG: { min: 0, max: 1500 },
  fatG: { min: 0, max: 600 },
};

function toNum(raw: string, fallback: number, min = 0): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, n);
}

// ============================================================================
// 1. gym.template
// ============================================================================

function GymTemplateBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<GymTemplatePayload>) {
  const nameId = useId();
  const dateId = useId();

  const updateItem = (idx: number, patch: Partial<WorkoutTemplateItem>) => {
    const next = draft.items.map((item, i) =>
      i === idx ? { ...item, ...patch } : item,
    );
    onDraftChange({ items: next });
  };

  const scheduledFor = draft.scheduleWorkout?.scheduledFor ?? "";

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={nameId} className="mb-1 block text-micro text-muted">
          {t("fitnessHitl.templateNameLabel")}
        </label>
        <FieldInput
          id={nameId}
          density="compact"
          type="text"
          disabled={disabled}
          value={draft.name}
          onChange={(e) => onDraftChange({ name: e.target.value })}
          className="w-full font-medium"
        />
      </div>

      <div className="divide-y divide-subtle border-y border-subtle">
        {draft.items.map((item, idx) => (
          <div key={`${item.exerciseId}-${idx}`} className="space-y-1.5 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-meta font-medium text-primary">
                {item.exerciseName ?? item.exerciseId}
              </span>
              {item.variantName && (
                <span className="shrink-0 text-micro text-muted">
                  {item.variantName}
                </span>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1.5 text-micro">
              <FieldInput
                label={t("fitnessHitl.setsLabel")}
                density="compact"
                type="number"
                min={1}
                max={20}
                disabled={disabled}
                value={item.targetSets ?? 3}
                onChange={(e) =>
                  updateItem(idx, {
                    targetSets: Math.min(
                      20,
                      Math.max(1, Math.round(toNum(e.target.value, 3, 1))),
                    ),
                  })
                }
                className="w-full tabular-nums"
              />

              <FieldInput
                label={t("fitnessHitl.repMinLabel")}
                density="compact"
                type="number"
                min={1}
                max={50}
                disabled={disabled}
                value={item.repMin}
                onChange={(e) =>
                  updateItem(idx, {
                    repMin: Math.min(
                      50,
                      Math.max(1, Math.round(toNum(e.target.value, item.repMin, 1))),
                    ),
                  })
                }
                className="w-full tabular-nums"
              />

              <FieldInput
                label={t("fitnessHitl.repMaxLabel")}
                density="compact"
                type="number"
                min={1}
                max={50}
                disabled={disabled}
                value={item.repMax}
                onChange={(e) =>
                  updateItem(idx, {
                    repMax: Math.min(
                      50,
                      Math.max(1, Math.round(toNum(e.target.value, item.repMax, 1))),
                    ),
                  })
                }
                className="w-full tabular-nums"
              />

              <FieldInput
                label={t("fitnessHitl.rpeLabel")}
                density="compact"
                type="number"
                min={5}
                max={10}
                step={0.5}
                disabled={disabled}
                value={item.targetRpe}
                onChange={(e) =>
                  updateItem(idx, {
                    targetRpe: Math.min(
                      10,
                      Math.max(5, roundStep(toNum(e.target.value, item.targetRpe, 5))),
                    ),
                  })
                }
                className="w-full tabular-nums"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-meta">
        <label htmlFor={dateId} className="text-muted">
          {t("fitnessHitl.scheduleDateLabel")}
        </label>
        <div className="flex items-center gap-1.5">
          <FieldInput
            id={dateId}
            density="compact"
            type="date"
            disabled={disabled}
            value={scheduledFor}
            onChange={(e) => {
              const val = e.target.value;
              onDraftChange({
                scheduleWorkout: val
                  ? { scheduledFor: val, title: draft.scheduleWorkout?.title ?? draft.name }
                  : null,
              });
            }}
          />
          {scheduledFor && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onDraftChange({ scheduleWorkout: null })}
              aria-label={t("fitnessHitl.removeDateAria")}
              className="text-muted hover:text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <FieldTextarea
        rows={2}
        density="compact"
        disabled={disabled}
        value={draft.notes ?? ""}
        onChange={(e) => onDraftChange({ notes: e.target.value || null })}
        placeholder={t("fitnessHitl.templateNotesPlaceholder")}
      />
    </div>
  );
}

function GymTemplateReceipt({
  action,
}: {
  action: PendingAction<GymTemplatePayload>;
}) {
  const parsed = parseGymTemplateResult(action.result);
  const name = parsed?.name ?? action.payload.name;
  const count = parsed?.itemCount ?? action.payload.items.length;
  const scheduledFor =
    parsed?.scheduledFor ?? action.payload.scheduleWorkout?.scheduledFor ?? null;

  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      summary={
        <>
          {t("fitnessHitl.exercisesCount", { count })}
          {scheduledFor ? ` · ${formatShortDate(scheduledFor)}` : ""}
        </>
      }
    />
  );
}

// ============================================================================
// 2. gym.exercise_tuning
// ============================================================================

function GymExerciseTuningBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<GymExerciseTuningPayload>) {
  return (
    <div className="space-y-3">
      <div>
        <div className="text-body font-semibold text-primary">
          {draft.exerciseName ?? draft.exerciseId}
        </div>
        {draft.variantName && (
          <div className="text-meta text-secondary">{draft.variantName}</div>
        )}
        <p className="mt-1 text-meta text-muted">{draft.reason}</p>
      </div>

      <div className="space-y-2 border-t border-subtle pt-3 text-meta">
        <div className="flex items-center justify-between gap-2">
          <span className="text-secondary">
            {t("fitnessHitl.targetLoadLabel")}
          </span>
          <Stepper
            value={draft.targetLoadKg ?? null}
            onChange={(val) =>
              onDraftChange({
                targetLoadKg: val !== null ? roundStep(val) : null,
              })
            }
            min={0}
            max={500}
            step={0.5}
            initialUpValue={20}
            initialDownValue={20}
            allowClear
            disabled={disabled}
            suffix=" kg"
            ariaLabel={t("fitnessHitl.targetLoadLabel")}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-secondary">
            {t("fitnessHitl.targetRpeLabel")}
          </span>
          <Stepper
            value={draft.targetRpe ?? 8}
            onChange={(val) =>
              onDraftChange({
                targetRpe: val !== null ? roundStep(val) : 8,
              })
            }
            min={5}
            max={10}
            step={0.5}
            disabled={disabled}
            ariaLabel={t("fitnessHitl.targetRpeLabel")}
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-1 text-micro">
          <FieldInput
            label={t("fitnessHitl.repMinLabel")}
            density="compact"
            type="number"
            min={1}
            max={50}
            disabled={disabled}
            value={draft.repMin ?? ""}
            onChange={(e) =>
              onDraftChange({
                repMin: e.target.value
                  ? Math.min(50, Math.max(1, Math.round(Number(e.target.value))))
                  : undefined,
              })
            }
            className="w-full tabular-nums"
          />
          <FieldInput
            label={t("fitnessHitl.repTargetLabel")}
            density="compact"
            type="number"
            min={1}
            max={50}
            disabled={disabled}
            value={draft.repTarget ?? ""}
            onChange={(e) =>
              onDraftChange({
                repTarget: e.target.value
                  ? Math.min(50, Math.max(1, Math.round(Number(e.target.value))))
                  : undefined,
              })
            }
            className="w-full tabular-nums"
          />
          <FieldInput
            label={t("fitnessHitl.repMaxLabel")}
            density="compact"
            type="number"
            min={1}
            max={50}
            disabled={disabled}
            value={draft.repMax ?? ""}
            onChange={(e) =>
              onDraftChange({
                repMax: e.target.value
                  ? Math.min(50, Math.max(1, Math.round(Number(e.target.value))))
                  : undefined,
              })
            }
            className="w-full tabular-nums"
          />
        </div>
      </div>
    </div>
  );
}

function GymExerciseTuningReceipt({
  action,
}: {
  action: PendingAction<GymExerciseTuningPayload>;
}) {
  const parsed = parseGymExerciseTuningResult(action.result);
  const name =
    action.payload.exerciseName ??
    parsed?.variantName ??
    t("fitnessHitl.exerciseFallback");
  const variant = parsed?.variantName ?? action.payload.variantName;
  const load = parsed ? parsed.targetLoadKg : (action.payload.targetLoadKg ?? null);
  const rpe = parsed?.targetRpe ?? action.payload.targetRpe;

  return (
    <HitlReceiptRow
      status={action.status}
      title={`${name}${variant ? ` (${variant})` : ""}`}
      rejectedTitle={name}
      summary={
        <>
          {load !== null ? formatWeightKg(load) : ""}
          {rpe ? ` · RPE ${rpe}` : ""}
        </>
      }
    />
  );
}

// ============================================================================
// 3. diet.plan_patch
// ============================================================================

function DietPlanPatchBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<DietPlanPatchPayload>) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <FieldInput
          density="compact"
          type="text"
          disabled={disabled}
          value={draft.name}
          onChange={(e) => onDraftChange({ name: e.target.value })}
          aria-label={t("fitnessHitl.planNameAria")}
          className="min-w-0 flex-1 font-medium"
        />
        {draft.goalType && (
          <Select
            disabled={disabled}
            value={draft.goalType}
            onValueChange={(value) =>
              onDraftChange({ goalType: value as GoalType })
            }
          >
            <SelectTrigger size="sm" aria-label={t("fitnessHitl.goalAria")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((g) => (
                <SelectItem key={g} value={g}>
                  {GOAL_TYPE_LABELS[g]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <MacroInputsGrid
        label={t("fitnessHitl.trainingDayLabel")}
        values={draft.trainingDayTargets}
        disabled={disabled}
        bounds={PLAN_MACRO_BOUNDS}
        onChange={(trainingDayTargets) => onDraftChange({ trainingDayTargets })}
      />

      <MacroInputsGrid
        label={t("fitnessHitl.restDayLabel")}
        values={draft.restDayTargets}
        disabled={disabled}
        bounds={PLAN_MACRO_BOUNDS}
        onChange={(restDayTargets) => onDraftChange({ restDayTargets })}
      />

      <div className="grid grid-cols-2 gap-2 border-t border-subtle pt-2 text-micro">
        <FieldInput
          label={t("fitnessHitl.cheatsPerWeekLabel")}
          density="compact"
          type="number"
          min={0}
          max={7}
          disabled={disabled}
          value={draft.cheatConfig.mealsPerWeek}
          onChange={(e) =>
            onDraftChange({
              cheatConfig: {
                ...draft.cheatConfig,
                mealsPerWeek: Math.min(
                  7,
                  Math.max(0, Math.round(toNum(e.target.value, 0, 0))),
                ),
              },
            })
          }
          className="w-full tabular-nums"
        />
        <FieldInput
          label={t("fitnessHitl.cheatBufferLabel")}
          density="compact"
          type="number"
          min={0}
          max={3000}
          step={50}
          disabled={disabled}
          value={draft.cheatConfig.bufferKcalPerMeal}
          onChange={(e) =>
            onDraftChange({
              cheatConfig: {
                ...draft.cheatConfig,
                bufferKcalPerMeal: Math.min(
                  3000,
                  toNum(e.target.value, 0, 0),
                ),
              },
            })
          }
          className="w-full tabular-nums"
        />
      </div>
    </div>
  );
}

function DietPlanPatchReceipt({
  action,
}: {
  action: PendingAction<DietPlanPatchPayload>;
}) {
  const parsed = parseDietPlanPatchResult(action.result);
  const name = parsed?.name ?? action.payload.name;
  const trainKcal =
    parsed?.trainingDayKcal ?? action.payload.trainingDayTargets.kcal;
  const restKcal = parsed?.restDayKcal ?? action.payload.restDayTargets.kcal;

  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      summary={`${trainKcal} / ${restKcal} kcal`}
    />
  );
}

// ============================================================================
// 4. diet.recipe
// ============================================================================

function DietRecipeBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<DietRecipePayload>) {
  const slotOptions = PLAN_MEAL_SLOTS.map((s) => ({
    value: s,
    label: MEAL_SLOT_LABELS[s],
  }));

  const updateIngredientGrams = (idx: number, grams: number) => {
    const next = draft.ingredients.map((ing, i) =>
      i === idx ? { ...ing, grams: Math.max(0.5, roundStep(grams, 1)) } : ing,
    );
    onDraftChange({ ingredients: next });
  };

  return (
    <div className="space-y-3">
      <FieldInput
        density="compact"
        type="text"
        disabled={disabled}
        value={draft.name}
        onChange={(e) => onDraftChange({ name: e.target.value })}
        aria-label={t("fitnessHitl.recipeNameAria")}
        className="w-full font-medium"
      />

      <SegmentedControl
        size="sm"
        fullWidth
        disabled={disabled}
        ariaLabel={t("fitnessHitl.mealSlotAria")}
        className="bg-canvas"
        value={draft.mealSlot}
        onChange={(mealSlot: MealSlot) => onDraftChange({ mealSlot })}
        options={slotOptions}
      />

      <div className="divide-y divide-subtle border-y border-subtle">
        {draft.ingredients.map((ing, idx) => (
          <div
            key={`${ing.foodId}-${idx}`}
            className="flex items-center justify-between gap-2 py-1.5 text-meta"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-primary">{ing.name}</div>
              {ing.scalable && (
                <span className="text-micro text-accent">
                  {t("fitnessHitl.scalableLabel")}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {/* `FieldInput` è `w-full` di base: qui la misura fissa va forzata con `!` */}
              <FieldInput
                density="compact"
                type="number"
                min={1}
                max={5000}
                step={5}
                disabled={disabled}
                value={ing.grams}
                onChange={(e) =>
                  updateIngredientGrams(
                    idx,
                    toNum(e.target.value, ing.grams, 1),
                  )
                }
                aria-label={t("fitnessHitl.gramsAria", { name: ing.name })}
                className="w-16! text-right tabular-nums"
              />
              <span className="text-micro text-muted">g</span>
            </div>
          </div>
        ))}
      </div>

      {draft.computedMacros && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-micro tabular-nums text-secondary">
          <span className="font-medium text-primary">
            {Math.round(draft.computedMacros.totalKcal)} kcal
          </span>
          <span>
            P {Math.round(draft.computedMacros.proteinG)}g · C{" "}
            {Math.round(draft.computedMacros.carbsG)}g · G{" "}
            {Math.round(draft.computedMacros.fatG)}g
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-meta">
        <span className="text-muted">{t("fitnessHitl.prepMinutesLabel")}</span>
        <FieldInput
          density="compact"
          type="number"
          min={0}
          max={600}
          disabled={disabled}
          value={draft.prepMinutes ?? 10}
          onChange={(e) =>
            onDraftChange({
              prepMinutes: Math.min(600, Math.round(toNum(e.target.value, 0, 0))),
            })
          }
          className="w-20! text-right tabular-nums"
        />
      </div>

      <FieldTextarea
        rows={2}
        density="compact"
        disabled={disabled}
        value={draft.instructions ?? ""}
        onChange={(e) =>
          onDraftChange({ instructions: e.target.value || null })
        }
        placeholder={t("fitnessHitl.instructionsPlaceholder")}
      />
    </div>
  );
}

function DietRecipeReceipt({
  action,
}: {
  action: PendingAction<DietRecipePayload>;
}) {
  const parsed = parseDietRecipeResult(action.result);
  const name = parsed?.name ?? action.payload.name;
  const kcal = parsed?.totalKcal ?? action.payload.computedMacros?.totalKcal;
  const slot = parsed?.mealSlot ?? action.payload.mealSlot;

  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      summary={`${MEAL_SLOT_LABELS[slot]}${kcal !== undefined ? ` · ${Math.round(kcal)} kcal` : ""}`}
    />
  );
}

// ============================================================================
// 5. diet.daily_log (meal | checkin)
// ============================================================================

function DietDailyLogBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<DietDailyLogPayload>) {
  if (draft.kind === "checkin") {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-meta">
          <span className="text-muted">
            {t("fitnessHitl.checkinDateLabel")}
          </span>
          <FieldInput
            density="compact"
            type="date"
            disabled={disabled}
            value={draft.date || todayIso()}
            onChange={(e) => onDraftChange({ date: e.target.value })}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-meta">
          <span className="text-secondary">
            {t("fitnessHitl.checkinWeightLabel")}
          </span>
          <Stepper
            value={draft.weightKg}
            onChange={(v) =>
              onDraftChange({ weightKg: v !== null ? roundStep(v) : draft.weightKg })
            }
            min={25}
            max={350}
            step={0.5}
            disabled={disabled}
            suffix=" kg"
            ariaLabel={t("fitnessHitl.checkinWeightAria")}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-meta">
          <span className="text-secondary">
            {t("fitnessHitl.checkinBfLabel")}
          </span>
          <Stepper
            value={draft.bfPct ?? null}
            onChange={(v) =>
              onDraftChange({ bfPct: v !== null ? roundStep(v) : null })
            }
            min={3}
            max={65}
            step={0.5}
            initialUpValue={18}
            initialDownValue={18}
            allowClear
            disabled={disabled}
            suffix="%"
            ariaLabel={t("fitnessHitl.checkinBfAria")}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 text-micro">
          <FieldInput
            label={t("fitnessHitl.checkinWaistLabel")}
            density="compact"
            type="number"
            min={40}
            max={200}
            step={0.5}
            disabled={disabled}
            value={draft.waistCm ?? ""}
            onChange={(e) =>
              onDraftChange({
                waistCm: e.target.value ? Number(e.target.value) : null,
              })
            }
            className="w-full tabular-nums"
          />
          <FieldInput
            label={t("fitnessHitl.checkinEnergyLabel")}
            density="compact"
            type="number"
            min={1}
            max={5}
            disabled={disabled}
            value={draft.energyLevel ?? ""}
            onChange={(e) =>
              onDraftChange({
                energyLevel: e.target.value
                  ? Math.min(5, Math.max(1, Math.round(Number(e.target.value))))
                  : null,
              })
            }
            className="w-full tabular-nums"
          />
        </div>

        <FieldTextarea
          rows={2}
          density="compact"
          disabled={disabled}
          value={draft.notes ?? ""}
          onChange={(e) => onDraftChange({ notes: e.target.value || null })}
          placeholder={t("fitnessHitl.checkinNotesPlaceholder")}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 text-meta">
        <FieldInput
          density="compact"
          type="date"
          disabled={disabled}
          value={draft.date || todayIso()}
          onChange={(e) => onDraftChange({ date: e.target.value })}
          aria-label={t("fitnessHitl.mealDateAria")}
        />
        <Select
          disabled={disabled}
          value={draft.mealSlot}
          onValueChange={(value) =>
            onDraftChange({ mealSlot: value as LogMealSlot })
          }
        >
          <SelectTrigger
            size="sm"
            aria-label={t("fitnessHitl.mealSlotSelectAria")}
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
      </div>

      <FieldInput
        density="compact"
        type="text"
        disabled={disabled}
        value={draft.description}
        onChange={(e) => onDraftChange({ description: e.target.value })}
        aria-label={t("fitnessHitl.mealDescAria")}
        className="w-full"
      />

      <SegmentedControl
        size="sm"
        fullWidth
        disabled={disabled}
        ariaLabel={t("fitnessHitl.mealAdherenceAria")}
        className="bg-canvas"
        value={draft.adherence}
        onChange={(adherence: AdherenceStatus) => onDraftChange({ adherence })}
        options={(["on_plan", "modified", "cheat"] as AdherenceStatus[]).map(
          (a) => ({ value: a, label: ADHERENCE_LABELS[a] }),
        )}
      />

      <MacroInputsGrid
        values={{
          kcal: draft.kcal,
          proteinG: draft.proteinG,
          carbsG: draft.carbsG,
          fatG: draft.fatG,
        }}
        disabled={disabled}
        bounds={MEAL_MACRO_BOUNDS}
        onChange={(next) => onDraftChange(next)}
      />
    </div>
  );
}

function DietDailyLogReceipt({
  action,
}: {
  action: PendingAction<DietDailyLogPayload>;
}) {
  const parsed = parseDietDailyLogResult(action.result);
  const label =
    action.payload.kind === "checkin"
      ? t("fitnessHitl.checkinSummary", {
          weight: formatWeightKg(
            parsed?.kind === "checkin"
              ? parsed.weightKg
              : action.payload.weightKg,
          ),
        })
      : action.payload.description;

  const summary =
    action.payload.kind === "checkin"
      ? formatShortDate(action.payload.date)
      : `${MEAL_SLOT_LABELS[action.payload.mealSlot]} · ${Math.round(
          parsed?.kind === "meal" ? parsed.kcal : action.payload.kcal,
        )} kcal`;

  return (
    <HitlReceiptRow status={action.status} title={label} summary={summary} />
  );
}

// ============================================================================
// 6. fitness.profile_upsert
// ============================================================================

function FitnessProfileUpsertBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<FitnessProfileUpsertPayload>) {
  const selectIds = useId();
  return (
    <div className="space-y-3 text-meta">
      <div className="flex flex-wrap items-center gap-1.5">
        {draft.computedTdeeKcal !== undefined && draft.computedTdeeKcal !== null && (
          <Chip size="sm" tone="accent" active>
            {t("fitnessHitl.tdeeBadge", {
              kcal: Math.round(draft.computedTdeeKcal),
            })}
          </Chip>
        )}
        {draft.bfUnknown ? (
          <Chip size="sm">{t("fitnessHitl.mifflinFallback")}</Chip>
        ) : draft.tdeeFormula === "katch_mcardle" ? (
          <Chip size="sm">{t("fitnessHitl.katchMcardle")}</Chip>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 text-micro">
        <div className="space-y-0.5">
          <Label
            htmlFor={`${selectIds}-sex`}
            className="block text-micro font-normal text-muted"
          >
            {t("fitnessHitl.profileSexLabel")}
          </Label>
          <Select
            disabled={disabled}
            value={draft.sex ?? "m"}
            onValueChange={(value) =>
              onDraftChange({ sex: value as FitnessSex })
            }
          >
            <SelectTrigger id={`${selectIds}-sex`} size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="m">{t("fitnessHitl.sexMale")}</SelectItem>
              <SelectItem value="f">{t("fitnessHitl.sexFemale")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-0.5">
          <Label
            htmlFor={`${selectIds}-goal`}
            className="block text-micro font-normal text-muted"
          >
            {t("fitnessHitl.profileGoalLabel")}
          </Label>
          <Select
            disabled={disabled}
            value={draft.goalType ?? "cut"}
            onValueChange={(value) =>
              onDraftChange({ goalType: value as GoalType })
            }
          >
            <SelectTrigger id={`${selectIds}-goal`} size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((g) => (
                <SelectItem key={g} value={g}>
                  {GOAL_TYPE_LABELS[g]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <FieldInput
          label={t("fitnessHitl.profileWeightLabel")}
          density="compact"
          type="number"
          min={30}
          max={300}
          step={0.5}
          disabled={disabled}
          value={draft.currentWeightKg ?? ""}
          onChange={(e) =>
            onDraftChange({
              currentWeightKg: e.target.value ? Number(e.target.value) : null,
            })
          }
          className="w-full tabular-nums"
        />

        <FieldInput
          label={t("fitnessHitl.profileHeightLabel")}
          density="compact"
          type="number"
          min={120}
          max={230}
          disabled={disabled}
          value={draft.heightCm ?? ""}
          onChange={(e) =>
            onDraftChange({
              heightCm: e.target.value ? Number(e.target.value) : null,
            })
          }
          className="w-full tabular-nums"
        />

        <FieldInput
          label={t("fitnessHitl.profileBirthYearLabel")}
          density="compact"
          type="number"
          min={1920}
          max={2020}
          disabled={disabled}
          value={draft.birthYear ?? ""}
          onChange={(e) =>
            onDraftChange({
              birthYear: e.target.value ? Number(e.target.value) : null,
            })
          }
          className="w-full tabular-nums"
        />

        <FieldInput
          label={t("fitnessHitl.profileBfLabel")}
          density="compact"
          type="number"
          min={3}
          max={60}
          step={0.5}
          disabled={disabled || Boolean(draft.bfUnknown)}
          value={draft.bfUnknown ? "" : (draft.estimatedBfPct ?? "")}
          placeholder={
            draft.bfUnknown ? t("fitnessHitl.profileBfUnknown") : "--"
          }
          onChange={(e) =>
            onDraftChange({
              estimatedBfPct: e.target.value ? Number(e.target.value) : null,
              bfUnknown: false,
            })
          }
          className="w-full tabular-nums"
        />

        <FieldInput
          label={t("fitnessHitl.profileStepsLabel")}
          density="compact"
          type="number"
          min={0}
          max={50000}
          step={500}
          disabled={disabled}
          value={draft.avgDailySteps ?? ""}
          onChange={(e) =>
            onDraftChange({
              avgDailySteps: e.target.value
                ? Number(e.target.value)
                : undefined,
            })
          }
          className="w-full tabular-nums"
        />

        <div className="space-y-0.5">
          <Label
            htmlFor={`${selectIds}-work`}
            className="block text-micro font-normal text-muted"
          >
            {t("fitnessHitl.profileWorkLabel")}
          </Label>
          <Select
            disabled={disabled}
            value={draft.workActivity ?? "sedentary"}
            onValueChange={(value) =>
              onDraftChange({ workActivity: value as WorkActivity })
            }
          >
            <SelectTrigger id={`${selectIds}-work`} size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(WORK_ACTIVITY_LABELS) as WorkActivity[]).map((w) => (
                <SelectItem key={w} value={w}>
                  {WORK_ACTIVITY_LABELS[w]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <FieldInput
          label={t("fitnessHitl.profileSessionsLabel")}
          density="compact"
          type="number"
          min={0}
          max={14}
          disabled={disabled}
          value={draft.weeklyWorkouts ?? ""}
          onChange={(e) =>
            onDraftChange({
              weeklyWorkouts: e.target.value
                ? Number(e.target.value)
                : undefined,
            })
          }
          className="w-full tabular-nums"
        />

        <FieldInput
          label={t("fitnessHitl.profileDurationLabel")}
          density="compact"
          type="number"
          min={0}
          max={360}
          disabled={disabled}
          value={draft.avgWorkoutMinutes ?? ""}
          onChange={(e) =>
            onDraftChange({
              avgWorkoutMinutes: e.target.value
                ? Number(e.target.value)
                : undefined,
            })
          }
          className="w-full tabular-nums"
        />
      </div>
    </div>
  );
}

function FitnessProfileUpsertReceipt({
  action,
}: {
  action: PendingAction<FitnessProfileUpsertPayload>;
}) {
  const parsed = parseFitnessProfileUpsertResult(action.result);
  const weight = parsed?.currentWeightKg ?? action.payload.currentWeightKg;
  const tdee = parsed?.estimatedTdeeKcal ?? action.payload.computedTdeeKcal;

  return (
    <HitlReceiptRow
      status={action.status}
      title={`${t("fitnessHitl.profileUpdated")}${weight ? ` · ${formatWeightKg(weight)}` : ""}`}
      rejectedTitle={t("fitnessHitl.profileTitle")}
      summary={tdee ? `${Math.round(tdee)} kcal` : t("fitnessHitl.profileSaved")}
    />
  );
}

// ============================================================================
// 7. gym.delete (template | workout)
// ============================================================================

const DELETE_STATUS_LABEL: Record<
  "planned" | "active" | "completed",
  string
> = {
  planned: t("fitnessHitl.deleteStatusPlanned"),
  active: t("fitnessHitl.deleteStatusActive"),
  completed: t("fitnessHitl.deleteStatusCompleted"),
};

/** Card di sola lettura: dice cosa sparisce, la conferma è il bottone della card. */
function GymDeleteBody({ draft }: HitlCardBodyProps<GymDeletePayload>) {
  return (
    <p className="text-meta text-secondary">
      {draft.kind === "template"
        ? t("fitnessHitl.deleteTemplateBody", {
            name: draft.name,
            count:
              draft.itemCount === 1
                ? t("fitnessHitl.exercisesCountOne")
                : t("fitnessHitl.exercisesCount", { count: draft.itemCount }),
          })
        : t("fitnessHitl.deleteWorkoutBody", {
            title: draft.title,
            status: DELETE_STATUS_LABEL[draft.status],
          })}
    </p>
  );
}

function GymDeleteReceipt({ action }: { action: PendingAction<GymDeletePayload> }) {
  const parsed = parseGymDeleteResult(action.result);
  const isTemplate = action.payload.kind === "template";
  const payloadName =
    action.payload.kind === "template"
      ? action.payload.name
      : action.payload.title;
  const name = parsed?.name ?? payloadName;
  const summary =
    isTemplate && parsed && parsed.keptPlannedWorkouts > 0
      ? `${t("fitnessHitl.receiptDeletedTemplate")} · ${t("fitnessHitl.deleteKeptWorkouts", { count: parsed.keptPlannedWorkouts })}`
      : isTemplate
        ? t("fitnessHitl.receiptDeletedTemplate")
        : t("fitnessHitl.receiptDeletedWorkout");
  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      rejectedTitle={name}
      summary={summary}
    />
  );
}

// ============================================================================
// Registry map of all 7 renderers
// ============================================================================

const gymTemplateRenderer: HitlRendererEntry<GymTemplatePayload> = {
  getHeader: (draft) => ({
    label:
      draft.mode === "update"
        ? t("fitnessHitl.headerUpdateTemplate")
        : t("fitnessHitl.headerNewTemplate"),
    tone: draft.mode === "update" ? "neutral" : "accent",
  }),
  CardBody: GymTemplateBody,
  ReceiptRow: GymTemplateReceipt,
};

const gymExerciseTuningRenderer: HitlRendererEntry<GymExerciseTuningPayload> = {
  getHeader: () => ({
    label: t("fitnessHitl.headerTuneExercise"),
    tone: "accent",
  }),
  CardBody: GymExerciseTuningBody,
  ReceiptRow: GymExerciseTuningReceipt,
};

const dietPlanPatchRenderer: HitlRendererEntry<DietPlanPatchPayload> = {
  getHeader: (draft) => ({
    label:
      draft.mode === "update"
        ? t("fitnessHitl.headerUpdatePlan")
        : t("fitnessHitl.headerNewPlan"),
    tone: draft.mode === "update" ? "neutral" : "accent",
  }),
  CardBody: DietPlanPatchBody,
  ReceiptRow: DietPlanPatchReceipt,
};

const dietRecipeRenderer: HitlRendererEntry<DietRecipePayload> = {
  getHeader: (draft) => ({
    label:
      draft.mode === "update"
        ? t("fitnessHitl.headerUpdateRecipe")
        : t("fitnessHitl.headerSaveRecipe"),
    tone: draft.mode === "update" ? "neutral" : "accent",
  }),
  CardBody: DietRecipeBody,
  ReceiptRow: DietRecipeReceipt,
};

const dietDailyLogRenderer: HitlRendererEntry<DietDailyLogPayload> = {
  getHeader: (draft) => ({
    label:
      draft.kind === "checkin"
        ? t("fitnessHitl.headerCheckin")
        : t("fitnessHitl.headerLogMeal"),
    tone: "accent",
  }),
  CardBody: DietDailyLogBody,
  ReceiptRow: DietDailyLogReceipt,
};

const fitnessProfileUpsertRenderer: HitlRendererEntry<FitnessProfileUpsertPayload> =
  {
    getHeader: (draft) => ({
      label:
        draft.mode === "update"
          ? t("fitnessHitl.headerUpdateProfile")
          : t("fitnessHitl.headerSetupProfile"),
      tone: draft.mode === "update" ? "neutral" : "accent",
    }),
    CardBody: FitnessProfileUpsertBody,
    ReceiptRow: FitnessProfileUpsertReceipt,
  };

const gymDeleteRenderer: HitlRendererEntry<GymDeletePayload> = {
  getHeader: (draft) => ({
    label:
      draft.kind === "template"
        ? t("fitnessHitl.headerDeleteTemplate")
        : t("fitnessHitl.headerDeleteWorkout"),
    tone: "danger",
  }),
  CardBody: GymDeleteBody,
  ReceiptRow: GymDeleteReceipt,
};

export const fitnessHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "gym.template": gymTemplateRenderer,
  "gym.delete": gymDeleteRenderer,
  "gym.exercise_tuning": gymExerciseTuningRenderer,
  "diet.plan_patch": dietPlanPatchRenderer,
  "diet.recipe": dietRecipeRenderer,
  "diet.daily_log": dietDailyLogRenderer,
  "fitness.profile_upsert": fitnessProfileUpsertRenderer,
};
