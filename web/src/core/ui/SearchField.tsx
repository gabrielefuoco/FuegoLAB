import { Search, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";

export type SearchFieldVariant = "pill" | "bar" | "inset" | "bordered";

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  clearAriaLabel?: string;
  variant?: SearchFieldVariant;
  autoFocus?: boolean;
  className?: string;
  inputClassName?: string;
}

const VARIANT_CLASSES: Record<SearchFieldVariant, string> = {
  pill: "rounded-control bg-surface px-3.5 py-2 shadow-[var(--shadow-soft)] ring-1 ring-[var(--border-subtle)] transition-[box-shadow,ring-color] duration-[var(--motion-fast)] ease-[var(--ease-out)] focus-within:shadow-[0_0_0_4px_var(--composer-focus-glow),var(--shadow-lift)] focus-within:ring-2 focus-within:ring-[var(--composer-focus-ring)] pointer-coarse:py-0",
  bar: "border-b border-subtle px-3 py-2 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] focus-within:border-strong pointer-coarse:py-0",
  inset:
    "rounded-control bg-elevated px-3 py-1.5 transition-shadow duration-[var(--motion-fast)] ease-[var(--ease-out)] focus-within:ring-2 focus-within:ring-[var(--composer-focus-ring)] pointer-coarse:py-0",
  bordered:
    "rounded-control border border-subtle bg-surface px-3 py-1.5 transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] focus-within:border-strong focus-within:ring-2 focus-within:ring-[var(--composer-focus-ring)] pointer-coarse:py-0",
};

/**
 * Campo di ricerca inline unificato: lente a sinistra, input pulito e bottone
 * «X» accessibile con bersaglio touch comodo quando il testo non è vuoto.
 */
export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearAriaLabel,
  variant = "inset",
  autoFocus = false,
  className,
  inputClassName,
}: SearchFieldProps) {
  return (
    <div
      className={cn(
        "tap-target flex items-center gap-2",
        VARIANT_CLASSES[variant],
        className,
      )}
    >
      <Search className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
      <input
        type="search"
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={cn(
          "tap-target min-w-0 flex-1 bg-transparent text-meta text-primary placeholder:text-muted outline-none focus:outline-none focus-visible:outline-none! [&::-webkit-search-cancel-button]:appearance-none",
          inputClassName,
        )}
      />
      {value.length > 0 ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={clearAriaLabel ?? t("common.clearSearch")}
          className="tap-target inline-flex shrink-0 items-center justify-center rounded-control text-muted transition-[color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary active:scale-[0.94] pointer-coarse:min-w-11"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
