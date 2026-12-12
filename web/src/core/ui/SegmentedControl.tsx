import type { ComponentType } from "react";
import { cn } from "./cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** Icona della libreria icone (lucide): stessa dimensione e peso in ogni uso. */
  icon?: ComponentType<{ className?: string }>;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  fullWidth?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  /** `tablist` (default) per viste alternative; `group` + `aria-pressed` per toggle. */
  semantics?: "tabs" | "toggle";
}

/**
 * A2.2: segmented a pillola (struttura della top bar A2.2c). Il segmento attivo è pieno
 * di accento (`bg-accent text-accent-fg`); il conteggio va tra parentesi: «Libreria (10)».
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  fullWidth = false,
  disabled = false,
  ariaLabel,
  className,
  semantics = "tabs",
}: SegmentedControlProps<T>) {
  const isTabs = semantics === "tabs";
  return (
    <div
      role={isTabs ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-pill bg-elevated p-1",
        fullWidth && "flex w-full",
        disabled && "opacity-50",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role={isTabs ? "tab" : undefined}
            aria-selected={isTabs ? active : undefined}
            aria-pressed={isTabs ? undefined : active}
            disabled={disabled}
            onClick={() => {
              if (!disabled && opt.value !== value) onChange(opt.value);
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded-pill font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed",
              fullWidth && "flex-1",
              size === "sm" ? "px-3 py-1 text-meta" : "px-4 py-1.5 text-meta",
              active
                ? "bg-accent text-accent-fg shadow-soft"
                : "text-secondary hover:text-primary",
            )}
          >
            {opt.icon ? <opt.icon className="h-3.5 w-3.5 shrink-0" /> : null}
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className="tabular-nums opacity-85">({opt.count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
