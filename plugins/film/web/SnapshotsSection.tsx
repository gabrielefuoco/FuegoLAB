import { History, RotateCcw } from "lucide-react";
import type { useQuery } from "@tanstack/react-query";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ErrorBanner, QueryRetryState } from "@/core/ui";
import type { FilmSnapshotDto, FilmSnapshotsDto } from "./api";

function formatSnapshotDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("it-IT", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toLocaleString("it-IT");
  }
}

export interface SnapshotsSectionProps {
  query: ReturnType<typeof useQuery<FilmSnapshotsDto>>;
  restoringId: string | null;
  restoreError: string | null;
  restoreNotice: string | null;
  onRestore: (snapshot: FilmSnapshotDto) => void;
  onRetry: () => void;
}

/**
 * Elenco cronologico delle istantanee del profilo attivo con azione «Torna a questa».
 */
export function SnapshotsSection({
  query,
  restoringId,
  restoreError,
  restoreNotice,
  onRestore,
  onRetry,
}: SnapshotsSectionProps) {
  return (
    <section
      data-testid="film-snapshots-section"
      aria-label={t("film.snapshotsTitle")}
      className="space-y-3 border-t border-subtle pt-4"
    >
      <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
        <History className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
        <h3>{t("film.snapshotsTitle")}</h3>
      </div>

      {restoreError ? <ErrorBanner message={restoreError} /> : null}
      {restoreNotice ? (
        <div
          role="status"
          className="border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
        >
          {restoreNotice}
        </div>
      ) : null}

      {query.isLoading && !query.data ? (
        <p className="text-micro text-secondary">
          {t("film.snapshotsLoading")}
        </p>
      ) : null}

      {query.isError && !query.data ? (
        <QueryRetryState
          message={
            query.error instanceof Error
              ? query.error.message
              : t("film.snapshotsError")
          }
          onRetry={onRetry}
        />
      ) : null}

      {query.data && query.data.istantanee.length === 0 ? (
        <p className="text-micro text-secondary">
          {t("film.snapshotsEmpty")}
        </p>
      ) : null}

      {query.data && query.data.istantanee.length > 0 ? (
        <ul className="divide-y divide-subtle">
          {query.data.istantanee.map((snapshot) => {
            const isRestoring = restoringId === snapshot.id;
            const rowsLabel =
              snapshot.righe.length === 1
                ? t("film.snapshotRowsSingular")
                : t("film.snapshotRowsPlural", { count: snapshot.righe.length });
            return (
              <li
                key={snapshot.id}
                data-snapshot-id={snapshot.id}
                data-snapshot-live={snapshot.viva ? "true" : "false"}
                className="space-y-1.5 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-data font-medium text-primary tabular-nums">
                      {formatSnapshotDate(snapshot.creataIl)}
                    </span>
                    <Chip
                      size="sm"
                      tone={snapshot.esito === "ok" ? "accent" : "danger"}
                    >
                      {snapshot.esito === "ok"
                        ? t("film.snapshotOkBadge")
                        : t("film.snapshotErrorBadge")}
                    </Chip>
                    {snapshot.viva ? (
                      <Chip size="sm" tone="accent">
                        {t("film.snapshotLiveBadge")}
                      </Chip>
                    ) : null}
                    <span className="text-micro text-muted">{rowsLabel}</span>
                  </div>

                  {!snapshot.viva ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={isRestoring}
                      disabled={restoringId !== null && !isRestoring}
                      leadingIcon={<RotateCcw className="h-3.5 w-3.5" />}
                      onClick={() => onRestore(snapshot)}
                    >
                      {isRestoring
                        ? t("film.snapshotRestoring")
                        : t("film.snapshotRestoreButton")}
                    </Button>
                  ) : null}
                </div>

                {snapshot.esito === "errore" && snapshot.errore?.message ? (
                  <p className="text-micro text-danger">
                    {snapshot.errore.message}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
