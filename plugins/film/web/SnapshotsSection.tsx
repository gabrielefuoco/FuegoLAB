import { History, RotateCcw } from "lucide-react";
import type { useQuery } from "@tanstack/react-query";
import { Button, Chip, ErrorBanner, QueryRetryState } from "@/core/ui";
import type { FilmSnapshotDto, FilmSnapshotsDto } from "./api";
import { FILM_STRINGS } from "./strings";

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
      aria-label={FILM_STRINGS.snapshotsTitle}
      className="space-y-3 rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle"
    >
      <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
        <History className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
        <h3>{FILM_STRINGS.snapshotsTitle}</h3>
      </div>

      {restoreError ? <ErrorBanner message={restoreError} /> : null}
      {restoreNotice ? (
        <div
          role="status"
          className="rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-primary"
        >
          {restoreNotice}
        </div>
      ) : null}

      {query.isLoading && !query.data ? (
        <p className="text-micro text-secondary">
          {FILM_STRINGS.snapshotsLoading}
        </p>
      ) : null}

      {query.isError && !query.data ? (
        <QueryRetryState
          message={
            query.error instanceof Error
              ? query.error.message
              : FILM_STRINGS.snapshotsError
          }
          onRetry={onRetry}
        />
      ) : null}

      {query.data && query.data.istantanee.length === 0 ? (
        <p className="text-micro text-secondary">
          {FILM_STRINGS.snapshotsEmpty}
        </p>
      ) : null}

      {query.data && query.data.istantanee.length > 0 ? (
        <ul className="space-y-2">
          {query.data.istantanee.map((snapshot) => {
            const isRestoring = restoringId === snapshot.id;
            const rowsLabel =
              snapshot.righe.length === 1
                ? FILM_STRINGS.snapshotRowsSingular
                : FILM_STRINGS.snapshotRowsPlural(snapshot.righe.length);
            return (
              <li
                key={snapshot.id}
                data-snapshot-id={snapshot.id}
                data-snapshot-live={snapshot.viva ? "true" : "false"}
                className="space-y-1.5 rounded-control border border-subtle bg-elevated px-3 py-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-micro font-medium text-primary tabular-nums">
                      {formatSnapshotDate(snapshot.creataIl)}
                    </span>
                    <Chip
                      size="sm"
                      tone={snapshot.esito === "ok" ? "accent" : "danger"}
                    >
                      {snapshot.esito === "ok"
                        ? FILM_STRINGS.snapshotOkBadge
                        : FILM_STRINGS.snapshotErrorBadge}
                    </Chip>
                    {snapshot.viva ? (
                      <Chip size="sm" tone="accent">
                        {FILM_STRINGS.snapshotLiveBadge}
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
                        ? FILM_STRINGS.snapshotRestoring
                        : FILM_STRINGS.snapshotRestoreButton}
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
