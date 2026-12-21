import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./cn";

export type ActionCardTone = "accent" | "neutral" | "danger";

export interface ActionCardProps {
  title: ReactNode;
  meta?: ReactNode;
  ctaLabel: ReactNode;
  onClick: () => void;
  icon?: ReactNode;
  tone?: ActionCardTone;
  disabled?: boolean;
  className?: string;
}

const TONE_CONTAINER: Record<ActionCardTone, string> = {
  accent: "border-accent-border border-l-accent",
  neutral: "border-subtle border-l-strong",
  danger: "border-danger border-l-danger",
};

const TONE_CTA: Record<ActionCardTone, string> = {
  accent: "text-accent-ink",
  neutral: "text-primary",
  danger: "text-danger",
};

/**
 * D5 (elenco chiuso): action card HITL / proposta cliccabile.
 * Superficie `bg-surface` con bordo 1px, barra sinistra 2px, ombra ambientale `shadow-soft`
 * e raggio `rounded-control`.
 */
export function ActionCard({
  title,
  meta,
  ctaLabel,
  onClick,
  icon,
  tone = "accent",
  disabled = false,
  className,
}: ActionCardProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "tap-target motion-card-lift flex w-full cursor-pointer items-center gap-3 rounded-control border border-l-2 bg-surface px-4 py-3 text-left shadow-soft transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        TONE_CONTAINER[tone],
        className,
      )}
    >
      {icon && <div className="shrink-0 text-secondary">{icon}</div>}
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-primary">{title}</div>
        {meta !== undefined && (
          <div className="text-meta text-secondary">{meta}</div>
        )}
      </div>
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 text-meta font-medium",
          TONE_CTA[tone],
        )}
      >
        <span>{ctaLabel}</span>
        <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      </span>
    </button>
  );
}
