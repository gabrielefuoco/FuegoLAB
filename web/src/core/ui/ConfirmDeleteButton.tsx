import { Trash2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Tooltip } from "./Tooltip";
import { cn } from "./cn";

export interface ConfirmDeleteButtonProps {
  confirming: boolean;
  onTrigger: () => void;
  label: string;
  confirmLabel: string;
  confirmShortLabel?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Bottone elimina a due tempi (cestino -> pillola «Elimina?»): evita cancellazioni
 * accidentali senza aprire un modale, con bersaglio comodo >=44px su touch.
 */
export function ConfirmDeleteButton({
  confirming,
  onTrigger,
  label,
  confirmLabel,
  confirmShortLabel,
  disabled = false,
  className,
}: ConfirmDeleteButtonProps) {
  const activeLabel = confirming ? confirmLabel : label;

  return (
    <Tooltip label={activeLabel} side="top">
      <button
        type="button"
        disabled={disabled}
        onClick={onTrigger}
        aria-label={activeLabel}
        className={cn(
          "tap-target inline-flex shrink-0 items-center justify-center transition-[color,background-color,opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100 pointer-coarse:min-w-11",
          confirming
            ? "h-7 rounded-control bg-danger-soft px-2.5 text-micro font-medium text-danger hover:opacity-90"
            : "h-7 w-7 rounded-control text-muted hover:bg-elevated hover:text-danger",
          className,
        )}
      >
        {confirming ? (
          (confirmShortLabel ?? t("common.confirmShort"))
        ) : (
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
    </Tooltip>
  );
}
