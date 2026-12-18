import type { ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";
import {
  Dialog,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "./shadcn/dialog";

export interface ResponsiveSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Radix: `preventDefault` ferma la chiusura del foglio (per widget interni). */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}

/**
 * Foglio responsivo su `Dialog` Radix: bottom sheet su telefono, pannello destro su desktop.
 *
 * Perché sopra `Dialog` di `shadcn/dialog.tsx`: Portal su `document.body` (niente ritagli da
 * antenati scorrevoli né `createPortal` nei chiamanti), scroll-lock del body, `inert` sullo
 * sfondo, trap del focus, chiusura con `Esc` e ripristino del focus al trigger originale.
 */
export function ResponsiveSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  className,
  onEscapeKeyDown,
}: ResponsiveSheetProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        aria-label={title}
        {...(onEscapeKeyDown ? { onEscapeKeyDown } : {})}
        {...(subtitle ? {} : { "aria-describedby": undefined })}
        className={cn(
          "inset-x-0 bottom-0 max-h-[88dvh] w-full rounded-t-[var(--radius-sheet)]",
          "sm:inset-y-0 sm:left-auto sm:right-0 sm:h-full sm:max-h-none sm:max-w-md sm:rounded-l-[var(--radius-panel)] sm:rounded-tr-none",
          className,
        )}
      >
        {(title || subtitle) && (
          <div className="relative z-10 flex shrink-0 items-center justify-between px-4 py-3 shadow-[var(--ui-bar-shadow)]">
            <div className="min-w-0 pr-3">
              {title && (
                <SheetTitle className="truncate text-body font-semibold text-primary">
                  {title}
                </SheetTitle>
              )}
              {subtitle && (
                <SheetDescription className="truncate text-meta text-secondary">
                  {subtitle}
                </SheetDescription>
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
      </SheetContent>
    </Dialog>
  );
}
