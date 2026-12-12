import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";

/**
 * Gli elementi che possono ricevere il focus dentro la sheet. Il selettore è volutamente
 * esplicito: `:not([disabled])` da solo non basta perché `[inert]` e `hidden` non sono
 * esclusi, e un elemento nascosto che riceve il focus è peggio di nessun trap.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusabili(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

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
  const pannelloRef = useRef<HTMLDivElement | null>(null);

  /**
   * La sheet si dichiara `aria-modal`: deve esserlo anche per la tastiera.
   *
   * Tre cose, nell'ordine in cui servono: il focus entra nel pannello all'apertura, il `Tab`
   * ci gira dentro senza uscire nella pagina dietro, e alla chiusura torna **dov'era** (il
   * bottone che l'ha aperta). Senza la terza, chi chiude la sheet si ritrova in cima al
   * documento e perde il segno.
   */
  useEffect(() => {
    if (!open) return;
    const provenienza = document.activeElement as HTMLElement | null;
    const pannello = pannelloRef.current;

    const primo = pannello ? focusabili(pannello)[0] : null;
    (primo ?? pannello)?.focus({ preventScroll: true });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !pannello) return;
      const vivi = focusabili(pannello);
      if (vivi.length === 0) {
        e.preventDefault();
        return;
      }
      const primoEl = vivi[0]!;
      const ultimoEl = vivi[vivi.length - 1]!;
      const attivo = document.activeElement as HTMLElement | null;
      const fuori = !pannello.contains(attivo);
      if (e.shiftKey && (attivo === primoEl || fuori)) {
        e.preventDefault();
        ultimoEl.focus();
      } else if (!e.shiftKey && (attivo === ultimoEl || fuori)) {
        e.preventDefault();
        primoEl.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      // Se l'elemento di partenza è sparito (es. il bottone che ha aperto era nella lista
      // appena cambiata), non si ruba il focus: si lascia dove sta.
      if (provenienza?.isConnected) provenienza.focus({ preventScroll: true });
    };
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
