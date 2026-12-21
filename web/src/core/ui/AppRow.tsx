import type { ReactNode } from "react";
import { Pin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";

export interface AppRowProps {
  name: string;
  status?: string | null;
  icon: ReactNode;
  pinned?: boolean;
  onClick: () => void;
  onTogglePin?: () => void;
  pinDisabled?: boolean;
  className?: string;
}

/**
 * D5/D11: riga piatta hairline per la directory delle app in Home.
 * Icona nuda, nome `text-body font-medium`, stato `text-meta`, pulsante pin a destra
 * con `aria-pressed` e area 44×44.
 */
export function AppRow({
  name,
  status,
  icon,
  pinned = false,
  onClick,
  onTogglePin,
  pinDisabled = false,
  className,
}: AppRowProps) {
  return (
    <div
      className={cn(
        "flex w-full items-center gap-1 border-b border-subtle transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60",
        className,
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-4 pr-2 text-left"
      >
        <span
          className="inline-flex shrink-0 items-center justify-center text-secondary"
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-medium text-primary">{name}</div>
          {status ? (
            <div className="truncate text-meta text-secondary">{status}</div>
          ) : null}
        </div>
      </button>
      {onTogglePin && (
        <IconButton
          variant="bare"
          size="lg"
          aria-pressed={pinned}
          aria-label={pinned ? t("ui.unpinApp", { name }) : t("ui.pinApp", { name })}
          disabled={pinDisabled}
          onClick={onTogglePin}
          className={cn("mr-1", pinned ? "text-accent-ink" : "text-muted")}
        >
          <Pin className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
