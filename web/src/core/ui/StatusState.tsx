import { t } from "@/core/i18n/strings.it";
import { Button } from "./Button";
import { cn } from "./cn";

export interface ErrorBannerProps {
  message: string;
  size?: "sm" | "md";
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

/** Banner inline per errori di form, invio o flusso conversazionale. */
export function ErrorBanner({
  message,
  size = "md",
  onDismiss,
  dismissLabel,
  className,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-control border border-danger bg-danger-soft text-danger",
        size === "sm" ? "px-2 py-1 text-micro" : "px-3 py-2 text-meta",
        onDismiss && "flex items-center justify-between gap-2",
        className,
      )}
    >
      <span>{message}</span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="tap-target shrink-0 underline hover:opacity-80"
        >
          {dismissLabel ?? t("common.close")}
        </button>
      ) : null}
    </div>
  );
}

export interface QueryRetryStateProps {
  message: string;
  onRetry: () => void;
  retryLabel?: string;
  className?: string;
}

/** Stato di errore centrato per query fallite con azione di ripristino «Riprova». */
export function QueryRetryState({
  message,
  onRetry,
  retryLabel,
  className,
}: QueryRetryStateProps) {
  return (
    <div role="alert" className={cn("px-6 py-10 text-center", className)}>
      <p className="text-meta text-secondary">{message}</p>
      <Button
        variant="soft"
        size="sm"
        onClick={onRetry}
        className="mt-3"
      >
        {retryLabel ?? t("common.retry")}
      </Button>
    </div>
  );
}
