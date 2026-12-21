import { Minus, Plus } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Tooltip } from "./Tooltip";

export interface StepperProps {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  initialUpValue?: number;
  initialDownValue?: number;
  allowClear?: boolean;
  disabled?: boolean;
  suffix?: string;
  formatValue?: (value: number) => string;
  ariaLabel?: string;
}

export function Stepper({
  value,
  onChange,
  min = 1,
  max = 10,
  step = 1,
  initialUpValue,
  initialDownValue,
  allowClear = false,
  disabled = false,
  suffix = "",
  formatValue,
  ariaLabel = t("common.value"),
}: StepperProps) {
  const handleDecrement = () => {
    if (disabled) return;
    if (value === null) {
      onChange(initialDownValue ?? max);
      return;
    }
    const next = value - step;
    if (next < min) {
      if (allowClear) onChange(null);
      return;
    }
    onChange(next);
  };

  const handleIncrement = () => {
    if (disabled) return;
    if (value === null) {
      onChange(initialUpValue ?? min);
      return;
    }
    onChange(Math.min(max, value + step));
  };

  const handleClear = () => {
    if (disabled || !allowClear || value === null) return;
    onChange(null);
  };

  const atMinLocked = !allowClear && value !== null && value <= min;
  const atMax = value !== null && value >= max;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      // `tap-target`: col dito la pillola cresce a 44px di alto (non a 36), così i due
      // `-`/`+` e il valore sono bersagli comodi senza pseudo-elementi che si rubano
      // il tocco a vicenda.
      className="tap-target inline-flex h-9 items-center rounded-control bg-elevated shadow-soft"
    >
      <button
        type="button"
        disabled={disabled || atMinLocked}
        onClick={handleDecrement}
        aria-label={t("common.decreaseValue", { label: ariaLabel })}
        className="tap-target-square flex h-full w-9 items-center justify-center rounded-l-control text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-surface/60 hover:text-primary active:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>

      <Tooltip
        label={allowClear && value !== null ? t("common.tapToClear") : undefined}
        side="top"
      >
        <button
          type="button"
          disabled={disabled || !allowClear || value === null}
          onClick={handleClear}
          className="flex h-full min-w-[3.25rem] items-center justify-center px-1.5 text-center text-body font-semibold tabular-nums text-primary disabled:cursor-default"
        >
          {value === null ? (
            <span className="font-normal text-muted">--</span>
          ) : (
            <>
              <span className="text-accent-ink">
                {formatValue ? formatValue(value) : value}
              </span>
              {suffix && (
                <span className="text-meta font-normal text-muted">{suffix}</span>
              )}
            </>
          )}
        </button>
      </Tooltip>

      <button
        type="button"
        disabled={disabled || atMax}
        onClick={handleIncrement}
        aria-label={t("common.increaseValue", { label: ariaLabel })}
        className="tap-target-square flex h-full w-9 items-center justify-center rounded-r-control text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-surface/60 hover:text-primary active:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
