import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { KeyRound, MoreVertical, Terminal } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, CopyButton, IconButton, cn } from "@/core/ui";

/**
 * Immagine con fallback pulito su errore di caricamento o URL assente:
 * non mostra mai l'icona di immagine rotta del browser.
 */
export function ThumbnailImage({
  src,
  alt,
  fallback,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const cleanSrc = src?.trim() ?? "";
  const showImage = cleanSrc.length > 0 && failedSrc !== cleanSrc;

  if (!showImage) {
    return (
      <div
        className={cn(
          "grid place-items-center bg-elevated text-muted",
          className,
        )}
        aria-hidden="true"
      >
        {fallback}
      </div>
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      loading="lazy"
      onError={() => setFailedSrc(cleanSrc)}
      className={cn("bg-elevated object-cover", className)}
    />
  );
}

/**
 * Stato sessione assente/scaduta (409/503 o `state` morta/assente): mostra il motivo,
 * il comando da copiare come in `SessionPanel`, il tasto «Rinnova la sessione» e «Riprova».
 */
export function SessionBrokenCard({
  message,
  instanceId,
  onOpenSession,
  onRetry,
}: {
  message?: string | null;
  instanceId: string;
  onOpenSession?: () => void;
  onRetry?: () => void;
}) {
  const command = `bun run ytm-login -- --instance ${instanceId}`;
  return (
    <div
      role="alert"
      className="space-y-3 rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle"
    >
      <div className="flex items-start gap-2 text-meta font-medium text-danger">
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{message?.trim() || t("media.accountSessionBrokenFallback")}</span>
      </div>
      <div className="flex items-start gap-1.5 rounded-control bg-elevated p-2">
        <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
        <code className="min-w-0 flex-1 break-all font-mono text-micro text-primary">
          {command}
        </code>
        <CopyButton
          text={command}
          label="Copia il comando per rinnovare la sessione"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onOpenSession ? (
          <Button variant="soft" size="sm" onClick={onOpenSession}>
            {t("media.accountRenewSession")}
          </Button>
        ) : null}
        {onRetry ? (
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export interface ActionMenuItem {
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

/** Menu contestuale discreto (⋯ / ⋮) con chiusura su click esterno ed Escape. */
export function ActionMenuButton({
  ariaLabel,
  items,
  icon,
  variant = "ghost",
  className,
}: {
  ariaLabel: string;
  items: ActionMenuItem[];
  icon?: ReactNode;
  variant?: "ghost" | "soft" | "surface";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  const hasPositionClass = /\b(?:static|relative|absolute|fixed|sticky)\b/.test(
    className ?? "",
  );

  return (
    <div ref={rootRef} className={cn(!hasPositionClass && "relative", className)}>
      <IconButton
        size="sm"
        variant={variant === "surface" ? "ghost" : variant}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={cn(
          variant === "surface" &&
            "bg-surface/90 text-primary shadow-soft hover:bg-surface",
        )}
      >
        {icon ?? <MoreVertical className="h-3.5 w-3.5" aria-hidden />}
      </IconButton>
      {open ? (
        <div
          id={menuId}
          role="menu"
          className="motion-pop-in absolute right-0 top-full z-[var(--z-overlay)] mt-1 min-w-[11rem] overflow-hidden rounded-control bg-surface py-1 shadow-lift ring-1 ring-subtle"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                "tap-target flex w-full items-center px-3 py-2 text-left text-meta transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated",
                item.danger ? "text-danger" : "text-primary",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Traduce il valore di privacy della playlist in etichetta leggibile e tono del Chip. */
export function playlistPrivacyMeta(privacy: string | null | undefined): {
  label: string;
  tone: "accent" | "neutral";
} | null {
  const normalized = privacy?.trim().toUpperCase();
  if (!normalized) return null;
  if (normalized === "PUBLIC") {
    return { label: t("media.privacyPublic"), tone: "neutral" };
  }
  if (normalized === "PRIVATE") {
    return { label: t("media.privacyPrivate"), tone: "neutral" };
  }
  if (normalized === "UNLISTED") {
    return { label: t("media.privacyUnlisted"), tone: "neutral" };
  }
  return { label: privacy!.trim(), tone: "neutral" };
}
