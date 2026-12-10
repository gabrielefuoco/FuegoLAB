import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";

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
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-backdrop sm:items-stretch sm:justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex max-h-[88dvh] w-full flex-col rounded-t-2xl border-t border-strong bg-surface text-primary",
          "sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:border-l sm:border-t-0",
          className,
        )}
      >
        {(title || subtitle) && (
          <div className="flex shrink-0 items-center justify-between border-b border-subtle px-4 py-3">
            <div className="min-w-0 pr-3">
              {title && (
                <h2 className="truncate text-sm font-semibold text-primary">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="truncate text-xs text-secondary">{subtitle}</p>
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

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {children}
        </div>

        {footer && (
          <div className="shrink-0 border-t border-subtle px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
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
