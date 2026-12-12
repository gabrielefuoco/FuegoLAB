import { useId } from "react";
import { Check, X } from "lucide-react";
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
  MacroTargetsDto,
  MealSlot,
  WorkActivity,
  WorkoutTemplateItem,
} from "@fuegolab/shared/fitness";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Chip, SegmentedControl, Stepper } from "@/core/ui";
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
  parseGymExerciseTuningResult,
  parseGymTemplateResult,
  PLAN_MEAL_SLOTS,
  roundStep,
  todayIso,
  WORK_ACTIVITY_LABELS,
} from "../fitnessUtils";

const INPUT_CLASS =
  "rounded-control border border-subtle bg-canvas px-2 py-1 text-meta text-primary focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none disabled:opacity-50";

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
        <input
          id={nameId}
          type="text"
          disabled={disabled}
          value={draft.name}
          onChange={(e) => onDraftChange({ name: e.target.value })}
          className={`${INPUT_CLASS} w-full font-medium`}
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
              <label className="space-y-0.5">
                <span className="block text-muted">
                  {t("fitnessHitl.setsLabel")}
                </span>
                <input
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
                  className={`${INPUT_CLASS} w-full tabular-nums`}
                />
              </label>

              <label className="space-y-0.5">
                <span className="block text-muted">
                  {t("fitnessHitl.repMinLabel")}
                </span>
                <input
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
                  className={`${INPUT_CLASS} w-full tabular-nums`}
                />
              </label>

              <label className="space-y-0.5">
                <span className="block text-muted">
                  {t("fitnessHitl.repMaxLabel")}
                </span>
                <input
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
                  className={`${INPUT_CLASS} w-full tabular-nums`}
                />
              </label>

              <label className="space-y-0.5">
                <span className="block text-muted">
                  {t("fitnessHitl.rpeLabel")}
                </span>
                <input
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
                  className={`${INPUT_CLASS} w-full tabular-nums`}
                />
              </label>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-meta">
        <label htmlFor={dateId} className="text-muted">
          {t("fitnessHitl.scheduleDateLabel")}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={dateId}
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
            className={INPUT_CLASS}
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

      <textarea
        rows={2}
        disabled={disabled}
        value={draft.notes ?? ""}
        onChange={(e) => onDraftChange({ notes: e.target.value || null })}
        placeholder={t("fitnessHitl.templateNotesPlaceholder")}
        className={`${INPUT_CLASS} w-full resize-none`}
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{name}</span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">{name}</span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {t("fitnessHitl.exercisesCount", { count })}
        {scheduledFor ? ` · ${formatShortDate(scheduledFor)}` : ""}
      </span>
    </div>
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

      <div className="space-y-2 border-t border-subtle pt-2.5 text-meta">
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
          <label className="space-y-0.5">
            <span className="block text-muted">
              {t("fitnessHitl.repMinLabel")}
            </span>
            <input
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
              className={`${INPUT_CLASS} w-full tabular-nums`}
            />
          </label>
          <label className="space-y-0.5">
            <span className="block text-muted">
              {t("fitnessHitl.repTargetLabel")}
            </span>
            <input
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
              className={`${INPUT_CLASS} w-full tabular-nums`}
            />
          </label>
          <label className="space-y-0.5">
            <span className="block text-muted">
              {t("fitnessHitl.repMaxLabel")}
            </span>
            <input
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
              className={`${INPUT_CLASS} w-full tabular-nums`}
            />
          </label>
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{name}</span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">
        {name}
        {variant ? ` (${variant})` : ""}
      </span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {load !== null ? formatWeightKg(load) : ""}
        {rpe ? ` · RPE ${rpe}` : ""}
      </span>
    </div>
  );
}

// ============================================================================
// 3. diet.plan_patch
// ============================================================================

function MacroTargetsEditor({
  label,
  targets,
  disabled,
  onChange,
}: {
  label: string;
  targets: MacroTargetsDto;
  disabled: boolean;
  onChange: (next: MacroTargetsDto) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="text-micro font-medium text-secondary">{label}</div>
      <div className="grid grid-cols-4 gap-1.5 text-micro">
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.kcalLabel")}</span>
          <input
            type="number"
            min={800}
            max={8000}
            step={10}
            disabled={disabled}
            value={targets.kcal}
            onChange={(e) =>
              onChange({
                ...targets,
                kcal: Math.min(8000, toNum(e.target.value, targets.kcal, 800)),
              })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessDiet.proteinShort")}
          </span>
          <input
            type="number"
            min={20}
            max={500}
            disabled={disabled}
            value={targets.proteinG}
            onChange={(e) =>
              onChange({
                ...targets,
                proteinG: Math.min(500, toNum(e.target.value, targets.proteinG, 20)),
              })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.carbsShort")}</span>
          <input
            type="number"
            min={0}
            max={1000}
            disabled={disabled}
            value={targets.carbsG}
            onChange={(e) =>
              onChange({
                ...targets,
                carbsG: Math.min(1000, toNum(e.target.value, targets.carbsG, 0)),
              })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.fatShort")}</span>
          <input
            type="number"
            min={15}
            max={400}
            disabled={disabled}
            value={targets.fatG}
            onChange={(e) =>
              onChange({
                ...targets,
                fatG: Math.min(400, toNum(e.target.value, targets.fatG, 15)),
              })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
      </div>
    </div>
  );
}

function DietPlanPatchBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<DietPlanPatchPayload>) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <input
          type="text"
          disabled={disabled}
          value={draft.name}
          onChange={(e) => onDraftChange({ name: e.target.value })}
          aria-label={t("fitnessHitl.planNameAria")}
          className={`${INPUT_CLASS} min-w-0 flex-1 font-medium`}
        />
        {draft.goalType && (
          <select
            disabled={disabled}
            value={draft.goalType}
            onChange={(e) =>
              onDraftChange({ goalType: e.target.value as GoalType })
            }
            aria-label={t("fitnessHitl.goalAria")}
            className={INPUT_CLASS}
          >
            {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((g) => (
              <option key={g} value={g}>
                {GOAL_TYPE_LABELS[g]}
              </option>
            ))}
          </select>
        )}
      </div>

      <MacroTargetsEditor
        label={t("fitnessHitl.trainingDayLabel")}
        targets={draft.trainingDayTargets}
        disabled={disabled}
        onChange={(trainingDayTargets) => onDraftChange({ trainingDayTargets })}
      />

      <MacroTargetsEditor
        label={t("fitnessHitl.restDayLabel")}
        targets={draft.restDayTargets}
        disabled={disabled}
        onChange={(restDayTargets) => onDraftChange({ restDayTargets })}
      />

      <div className="grid grid-cols-2 gap-2 border-t border-subtle pt-2 text-micro">
        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.cheatsPerWeekLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.cheatBufferLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{name}</span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">{name}</span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {trainKcal} / {restKcal} kcal
      </span>
    </div>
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
      <input
        type="text"
        disabled={disabled}
        value={draft.name}
        onChange={(e) => onDraftChange({ name: e.target.value })}
        aria-label={t("fitnessHitl.recipeNameAria")}
        className={`${INPUT_CLASS} w-full font-medium`}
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
              <input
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
                className={`${INPUT_CLASS} w-16 text-right tabular-nums`}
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
        <input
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
          className={`${INPUT_CLASS} w-20 text-right tabular-nums`}
        />
      </div>

      <textarea
        rows={2}
        disabled={disabled}
        value={draft.instructions ?? ""}
        onChange={(e) =>
          onDraftChange({ instructions: e.target.value || null })
        }
        placeholder={t("fitnessHitl.instructionsPlaceholder")}
        className={`${INPUT_CLASS} w-full resize-none`}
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{name}</span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">{name}</span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {MEAL_SLOT_LABELS[slot]}
        {kcal !== undefined ? ` · ${Math.round(kcal)} kcal` : ""}
      </span>
    </div>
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
          <input
            type="date"
            disabled={disabled}
            value={draft.date || todayIso()}
            onChange={(e) => onDraftChange({ date: e.target.value })}
            className={INPUT_CLASS}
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
          <label className="space-y-0.5">
            <span className="block text-muted">
              {t("fitnessHitl.checkinWaistLabel")}
            </span>
            <input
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
              className={`${INPUT_CLASS} w-full tabular-nums`}
            />
          </label>
          <label className="space-y-0.5">
            <span className="block text-muted">
              {t("fitnessHitl.checkinEnergyLabel")}
            </span>
            <input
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
              className={`${INPUT_CLASS} w-full tabular-nums`}
            />
          </label>
        </div>

        <textarea
          rows={2}
          disabled={disabled}
          value={draft.notes ?? ""}
          onChange={(e) => onDraftChange({ notes: e.target.value || null })}
          placeholder={t("fitnessHitl.checkinNotesPlaceholder")}
          className={`${INPUT_CLASS} w-full resize-none`}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-meta">
        <input
          type="date"
          disabled={disabled}
          value={draft.date || todayIso()}
          onChange={(e) => onDraftChange({ date: e.target.value })}
          aria-label={t("fitnessHitl.mealDateAria")}
          className={INPUT_CLASS}
        />
        <select
          disabled={disabled}
          value={draft.mealSlot}
          onChange={(e) =>
            onDraftChange({ mealSlot: e.target.value as LogMealSlot })
          }
          aria-label={t("fitnessHitl.mealSlotSelectAria")}
          className={INPUT_CLASS}
        >
          {(Object.keys(MEAL_SLOT_LABELS) as LogMealSlot[]).map((slot) => (
            <option key={slot} value={slot}>
              {MEAL_SLOT_LABELS[slot]}
            </option>
          ))}
        </select>
      </div>

      <input
        type="text"
        disabled={disabled}
        value={draft.description}
        onChange={(e) => onDraftChange({ description: e.target.value })}
        aria-label={t("fitnessHitl.mealDescAria")}
        className={`${INPUT_CLASS} w-full`}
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

      <div className="grid grid-cols-4 gap-1.5 text-micro">
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.kcalLabel")}</span>
          <input
            type="number"
            min={0}
            max={10000}
            disabled={disabled}
            value={draft.kcal}
            onChange={(e) =>
              onDraftChange({ kcal: toNum(e.target.value, draft.kcal, 0) })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessDiet.proteinShort")}
          </span>
          <input
            type="number"
            min={0}
            max={600}
            disabled={disabled}
            value={draft.proteinG}
            onChange={(e) =>
              onDraftChange({
                proteinG: toNum(e.target.value, draft.proteinG, 0),
              })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.carbsShort")}</span>
          <input
            type="number"
            min={0}
            max={1500}
            disabled={disabled}
            value={draft.carbsG}
            onChange={(e) =>
              onDraftChange({ carbsG: toNum(e.target.value, draft.carbsG, 0) })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-muted">{t("fitnessDiet.fatShort")}</span>
          <input
            type="number"
            min={0}
            max={600}
            disabled={disabled}
            value={draft.fatG}
            onChange={(e) =>
              onDraftChange({ fatG: toNum(e.target.value, draft.fatG, 0) })
            }
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
      </div>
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{label}</span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">{label}</span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {action.payload.kind === "checkin"
          ? formatShortDate(action.payload.date)
          : `${MEAL_SLOT_LABELS[action.payload.mealSlot]} · ${Math.round(
              parsed?.kind === "meal" ? parsed.kcal : action.payload.kcal,
            )} kcal`}
      </span>
    </div>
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
  return (
    <div className="space-y-2.5 text-meta">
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
        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileSexLabel")}
          </span>
          <select
            disabled={disabled}
            value={draft.sex ?? "m"}
            onChange={(e) =>
              onDraftChange({ sex: e.target.value as FitnessSex })
            }
            className={`${INPUT_CLASS} w-full`}
          >
            <option value="m">{t("fitnessHitl.sexMale")}</option>
            <option value="f">{t("fitnessHitl.sexFemale")}</option>
          </select>
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileGoalLabel")}
          </span>
          <select
            disabled={disabled}
            value={draft.goalType ?? "cut"}
            onChange={(e) =>
              onDraftChange({ goalType: e.target.value as GoalType })
            }
            className={`${INPUT_CLASS} w-full`}
          >
            {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((g) => (
              <option key={g} value={g}>
                {GOAL_TYPE_LABELS[g]}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileWeightLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileHeightLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileBirthYearLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileBfLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileStepsLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileWorkLabel")}
          </span>
          <select
            disabled={disabled}
            value={draft.workActivity ?? "sedentary"}
            onChange={(e) =>
              onDraftChange({ workActivity: e.target.value as WorkActivity })
            }
            className={`${INPUT_CLASS} w-full`}
          >
            {(Object.keys(WORK_ACTIVITY_LABELS) as WorkActivity[]).map((w) => (
              <option key={w} value={w}>
                {WORK_ACTIVITY_LABELS[w]}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileSessionsLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-muted">
            {t("fitnessHitl.profileDurationLabel")}
          </span>
          <input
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
            className={`${INPUT_CLASS} w-full tabular-nums`}
          />
        </label>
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

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">
          {t("fitnessHitl.profileTitle")}
        </span>
        <span className="ml-auto shrink-0">{t("hitl.rejected")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-meta">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">
        {t("fitnessHitl.profileUpdated")}
        {weight ? ` · ${formatWeightKg(weight)}` : ""}
      </span>
      <span className="ml-auto shrink-0 tabular-nums text-secondary">
        {tdee ? `${Math.round(tdee)} kcal` : t("fitnessHitl.profileSaved")}
      </span>
    </div>
  );
}

// ============================================================================
// Registry map of all 6 renderers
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

export const fitnessHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "gym.template": gymTemplateRenderer,
  "gym.exercise_tuning": gymExerciseTuningRenderer,
  "diet.plan_patch": dietPlanPatchRenderer,
  "diet.recipe": dietRecipeRenderer,
  "diet.daily_log": dietDailyLogRenderer,
  "fitness.profile_upsert": fitnessProfileUpsertRenderer,
};
