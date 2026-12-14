import type { ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";
import { useFocusTrap } from "./useFocusTrap";

/**
 * Gli elementi che possono ricevere il focus dentro la sheet. Il selettore è volutamente
 * esplicito: `:not([disabled])` da solo non basta perché `[inert]` e `hidden` non sono
 * esclusi, e un elemento nascosto che riceve il focus è peggio di nessun trap.
 */
export interface ResponsiveSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function ResponsiveSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  className,
}: ResponsiveSheetProps) {
  const pannelloRef = useFocusTrap<HTMLDivElement>(open, onClose);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-overlay)] flex items-end justify-center bg-backdrop sm:items-stretch sm:justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        ref={pannelloRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex max-h-[88dvh] w-full flex-col rounded-t-[var(--radius-sheet)] bg-surface text-primary shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] focus:outline-none",
          "sm:h-full sm:max-h-none sm:max-w-md sm:rounded-l-[var(--radius-panel)] sm:rounded-tr-none",
          className,
        )}
      >
        {(title || subtitle) && (
          <div className="relative z-10 flex shrink-0 items-center justify-between px-4 py-3 shadow-[var(--ui-bar-shadow)]">
            <div className="min-w-0 pr-3">
              {title && (
                <h2 className="truncate text-body font-semibold text-primary">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="truncate text-meta text-secondary">{subtitle}</p>
              )}
            </div>
            <IconButton
              size="sm"
              variant="ghost"
              onClick={onClose}
              aria-label={t("common.close")}
            >
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        )}

        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {children}
        </div>

        {footer && (
          <div className="relative z-10 shrink-0 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[var(--ui-bottom-shadow)]">
            {footer}
          </div>
        )}
        {!footer && (
          <div className="h-[env(safe-area-inset-bottom)] shrink-0 sm:hidden" />
        )}
      </div>
    </div>
  );
}
