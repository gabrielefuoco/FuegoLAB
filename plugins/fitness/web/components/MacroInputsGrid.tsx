import type { MacroTargetsDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { FieldInput } from "@/core/ui/Field";

export interface MacroFieldBounds {
  min?: number;
  max?: number;
  step?: number;
}

export interface MacroBounds {
  kcal?: MacroFieldBounds;
  proteinG?: MacroFieldBounds;
  carbsG?: MacroFieldBounds;
  fatG?: MacroFieldBounds;
}

export interface MacroInputsGridProps {
  values: MacroTargetsDto;
  onChange: (next: MacroTargetsDto) => void;
  disabled?: boolean;
  label?: string;
  bounds?: MacroBounds;
}

type MacroKey = keyof MacroTargetsDto;

const MACRO_FIELDS: ReadonlyArray<{
  key: MacroKey;
  labelKey:
    | "fitnessDiet.kcalLabel"
    | "fitnessDiet.proteinShort"
    | "fitnessDiet.carbsShort"
    | "fitnessDiet.fatShort";
}> = [
  { key: "kcal", labelKey: "fitnessDiet.kcalLabel" },
  { key: "proteinG", labelKey: "fitnessDiet.proteinShort" },
  { key: "carbsG", labelKey: "fitnessDiet.carbsShort" },
  { key: "fatG", labelKey: "fitnessDiet.fatShort" },
];

function clampMacroValue(
  raw: string,
  fallback: number,
  bounds?: MacroFieldBounds,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const min = bounds?.min ?? 0;
  const clampedMin = Math.max(min, n);
  return bounds?.max !== undefined
    ? Math.min(bounds.max, clampedMin)
    : clampedMin;
}

/**
 * Griglia a 4 colonne per i valori macro (kcal, P, C, G).
 * Resta nel plugin fitness: il core non conosce il dominio nutrizionale.
 */
export function MacroInputsGrid({
  values,
  onChange,
  disabled = false,
  label,
  bounds,
}: MacroInputsGridProps) {
  const grid = (
    <div className="grid grid-cols-4 gap-1.5 text-micro">
      {MACRO_FIELDS.map(({ key, labelKey }) => {
        const fieldBounds = bounds?.[key];
        return (
          <FieldInput
            key={key}
            label={t(labelKey)}
            density="compact"
            type="number"
            min={fieldBounds?.min ?? 0}
            max={fieldBounds?.max}
            step={fieldBounds?.step}
            disabled={disabled}
            value={values[key]}
            onChange={(e) =>
              onChange({
                ...values,
                [key]: clampMacroValue(
                  e.target.value,
                  values[key],
                  fieldBounds,
                ),
              })
            }
            className="w-full tabular-nums"
          />
        );
      })}
    </div>
  );

  if (!label) return grid;

  return (
    <div className="space-y-1">
      <div className="text-micro font-medium text-secondary">{label}</div>
      {grid}
    </div>
  );
}
