import type { ReactNode } from "react";
import { Check, Clock, X } from "lucide-react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui/cn";

export interface HitlReceiptRowProps {
  status: PendingAction["status"];
  title: string;
  summary?: ReactNode;
  rejectedTitle?: string;
  /** Disattivabile per ricevute che esprimono già il rifiuto nel testo (es. "Mantenuto: …"). */
  strikeRejected?: boolean;
  /** Passare `null` per omettere l'etichetta «Scartato» a destra. */
  rejectedLabel?: ReactNode;
  tone?: "accent" | "danger";
  icon?: ReactNode;
  action?: { label: string; onClick: () => void };
}

/**
 * Riga compatta di ricevuta per le azioni HITL risolte o in attesa.
 * Unifica layout, stati e tipografia tra i renderer dei plugin e del core.
 */
export function HitlReceiptRow({
  status,
  title,
  summary,
  rejectedTitle,
  strikeRejected = true,
  rejectedLabel = t("hitl.rejected"),
  tone = "accent",
  icon,
  action,
}: HitlReceiptRowProps) {
  if (status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-meta text-muted">
        <X className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className={cn("truncate", strikeRejected && "line-through")}>
          {rejectedTitle ?? title}
        </span>
        {rejectedLabel !== null && rejectedLabel !== undefined && (
          <span className="ml-auto shrink-0">{rejectedLabel}</span>
        )}
      </div>
    );
  }

  if (status === "pending" || status === "expired") {
    return (
      <div className="flex items-center gap-2 text-meta text-secondary">
        {icon ?? <Clock className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />}
        <span className="truncate">{title}</span>
        <span className="ml-auto shrink-0 text-muted">
          {summary ??
            (status === "expired"
              ? t("hitl.statusExpired")
              : t("hitl.statusPending"))}
        </span>
      </div>
    );
  }

  const hasSummary =
    summary !== undefined && summary !== null && summary !== "";

  return (
    <div className="flex items-center gap-2 text-meta">
      {icon ?? (
        <Check
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            tone === "danger" ? "text-danger" : "text-accent",
          )}
          aria-hidden
        />
      )}
      <span className="truncate font-medium text-primary">{title}</span>
      {hasSummary && (
        <span className="ml-auto shrink-0 tabular-nums text-secondary">
          {summary}
        </span>
      )}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={cn(
            "shrink-0 font-medium text-accent hover:underline",
            !hasSummary && "ml-auto",
          )}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
