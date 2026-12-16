import { useNavigate } from "react-router-dom";
import type { InboxRoutineRun } from "@fuegolab/shared/inbox";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, cn } from "@/core/ui";
import {
  appAgentLabel,
  formatInboxWhen,
  routineReason,
  routineStatusLabel,
} from "./inboxLabels";

/**
 * Gli ultimi run di routine nel launcher (ticket 168): un fallimento in background smette
 * di essere invisibile finché non si apre `/routines`. Ogni riga dice **cosa** (nome),
 * **dove** (app · agente), **com'è andata** (stato) e **quando**; il motivo compare solo
 * quando c'è, in colore di pericolo se il run è fallito.
 *
 * Il launcher non amministra le routine: si legge, e il link porta a `/routines`.
 */
export interface LauncherRoutinesSectionProps {
  runs: InboxRoutineRun[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

export function LauncherRoutinesSection({
  runs,
  hasMore,
  loadingMore,
  onLoadMore,
}: LauncherRoutinesSectionProps) {
  const navigate = useNavigate();

  return (
    <section aria-label={t("launcher.inboxRoutinesTitle")} className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-meta font-medium uppercase tracking-wider text-muted">
          {t("launcher.inboxRoutinesTitle")}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => navigate("/routines")}
        >
          {t("launcher.inboxRoutinesOpen")}
        </Button>
      </div>

      {runs.length === 0 ? (
        <p className="rounded-card bg-surface px-4 py-6 text-center text-meta text-secondary shadow-soft">
          {t("launcher.inboxRoutinesEmpty")}
        </p>
      ) : (
        <ul className="divide-y divide-subtle overflow-hidden rounded-card border border-subtle bg-surface shadow-soft">
          {runs.map((run) => {
            const reason = routineReason(run);
            return (
              <li
                key={run.id}
                className="flex items-start justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-body text-primary">
                    {run.routineName}
                  </p>
                  <p className="truncate text-meta text-muted">
                    {appAgentLabel(run.appId, run.agentId)}
                  </p>
                  {reason !== null && (
                    <p
                      className={cn(
                        "text-meta",
                        run.status === "failed" ? "text-danger" : "text-secondary",
                      )}
                    >
                      {reason}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Chip
                    size="sm"
                    {...(run.status === "failed" ? { tone: "danger" as const } : {})}
                  >
                    {routineStatusLabel(run.status)}
                  </Chip>
                  <span className="text-meta tabular-nums text-muted">
                    {formatInboxWhen(run.endedAt ?? run.createdAt)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <Button
          variant="secondary"
          size="sm"
          fullWidth
          className="mt-3"
          loading={loadingMore}
          disabled={loadingMore}
          onClick={onLoadMore}
        >
          {t("launcher.inboxShowMore")}
        </Button>
      )}
    </section>
  );
}
