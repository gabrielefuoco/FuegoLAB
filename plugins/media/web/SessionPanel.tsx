import { useQuery } from "@tanstack/react-query";
import { KeyRound, Music, RefreshCw, Terminal } from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import {
  Button,
  Chip,
  CopyButton,
  ErrorBanner,
  QueryRetryState,
  SectionHeader,
} from "@/core/ui";
import {
  fetchYtmStatus,
  formatSessionDate,
  mediaKeys,
  type YtmSessionStatus,
} from "./api";
import { useActiveMediaInstance } from "./useActiveMediaInstance";

/**
 * Il pannello **Sessione** del plugin Media (ticket 197): stato della sessione YouTube
 * Music dell'istanza (viva/morta + data) e comando da copiare per rinnovarla.
 *
 * Lo vede solo il titolare: il membro semplice non può caricare né rinnovare il segreto
 * (e il server risponde 403). Il valore del segreto non arriva mai al client.
 *
 * Ticket 200: la scheda **Sessione** del pannello Musica monta `SessionPanel` con
 * l'istanza già risolta (`instanceId`/`role`); senza prop la risolve dal guscio (pannello
 * condiviso del plugin).
 */
export interface SessionPanelProps {
  /** L'istanza di cui mostrare la sessione; `undefined` = si legge dal guscio. */
  instanceId?: string | null;
  instanceName?: string | null;
  role?: string | null;
  loading?: boolean;
}

export function SessionPanel(props: SessionPanelProps) {
  if (props.instanceId !== undefined) {
    return <SessionPanelContent {...props} />;
  }
  return <SessionPanelConnected />;
}

function SessionPanelConnected() {
  const { instanceId, name, role, loading } = useActiveMediaInstance();
  return (
    <SessionPanelContent
      instanceId={instanceId}
      instanceName={name}
      role={role}
      loading={loading}
    />
  );
}

function SessionPanelContent({
  instanceId = null,
  instanceName = null,
  role = null,
  loading = false,
}: SessionPanelProps) {
  if (loading) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        Carico l'istanza Media…
      </div>
    );
  }
  if (!instanceId) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        Nessuna istanza Media attiva.
      </div>
    );
  }
  if (role !== "owner") {
    return (
      <div className="space-y-2 px-4 py-5">
        <SectionHeader title="Sessione YouTube Music" icon={<Music className="h-3.5 w-3.5" />} />
        <p className="text-meta text-secondary">
          Solo il titolare dell'istanza «{instanceName ?? instanceId}» può vedere e rinnovare la
          sessione YouTube Music. I membri la usano in lettura, senza poterla cambiare.
        </p>
      </div>
    );
  }
  return <SessionPanelView instanceId={instanceId} instanceName={instanceName} />;
}

export interface SessionPanelViewProps {
  instanceId: string;
  instanceName?: string | null;
}

export function SessionPanelView({
  instanceId,
  instanceName = null,
}: SessionPanelViewProps) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const query = useQuery<YtmSessionStatus>({
    queryKey: keys.ytmStatus,
    queryFn: () => fetchYtmStatus(instanceId),
    ...volatileQueryOptions,
  });

  const status = query.data;
  const reload = () => {
    if (query.isFetching) return;
    void query.refetch({ cancelRefetch: false });
  };

  const stateLabel =
    status?.state === "viva"
      ? "viva"
      : status?.state === "morta"
        ? "morta"
        : status?.state === "assente"
          ? "non impostata"
          : status?.state === "sconosciuta"
            ? "non verificabile"
            : "…";
  const tone =
    status?.state === "viva"
      ? "accent"
      : status?.state === "morta"
        ? "danger"
        : "neutral";
  const captured = formatSessionDate(status?.updatedAt);
  const checked = formatSessionDate(status?.checkedAt);
  const command =
    status?.command ?? `bun run ytm-login -- --instance ${instanceId}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <SectionHeader
        title="Sessione YouTube Music"
        icon={<Music className="h-3.5 w-3.5" aria-hidden="true" />}
      />
      <div className="space-y-4 px-4 py-4">
        <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-meta text-secondary">Stato</span>
            <Chip size="sm" tone={tone}>
              {status?.state === "viva" ? (
                <span className="h-1.5 w-1.5 shrink-0 rounded-badge bg-current" aria-hidden="true" />
              ) : null}
              {stateLabel}
            </Chip>
            {status?.live ? (
              <span className="text-micro text-muted">account riconosciuto</span>
            ) : null}
          </div>
          <dl className="mt-3 space-y-1 text-meta">
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted">Istanze</dt>
              <dd className="min-w-0 truncate text-primary">
                {instanceName ? `${instanceName} (${instanceId})` : instanceId}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted">Catturata</dt>
              <dd className="text-primary">{captured ?? "nessuna data"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted">Verificata</dt>
              <dd className="text-primary">{checked ?? "—"}</dd>
            </div>
          </dl>
          {status?.message ? (
            <p className="mt-2 text-micro text-secondary">{status.message}</p>
          ) : null}
          {status?.state === "morta" || status?.state === "assente" ? (
            <p className="mt-2 text-micro text-secondary">
              La sessione non si ripara da sola: rinnovala con il comando qui sotto. Una
              sessione morta ferma i tool del musica con un errore chiaro.
            </p>
          ) : null}
          <div className="mt-3">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={query.isFetching}
              onClick={reload}
            >
              Controlla ora
            </Button>
          </div>
        </div>

        <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
          <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
            <KeyRound className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            Rinnova la sessione
          </div>
          <p className="mt-1 text-micro text-secondary">
            Lancia questo comando sul tuo PC: apre una finestra di login Google, tiene solo i
            cookie YouTube e salva il segreto nell'istanza. Il valore non si mostra mai.
          </p>
          <div className="mt-2 flex items-start gap-1.5 rounded-control bg-elevated p-2">
            <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
            <code className="min-w-0 flex-1 break-all font-mono text-micro text-primary">
              {command}
            </code>
            <CopyButton text={command} label="Copia il comando per rinnovare la sessione" />
          </div>
          <p className="mt-2 text-micro text-muted">
            Senza browser: aggiungi <code className="font-mono">--manual --file &lt;header.txt&gt;</code>.
            In un'istanza condivisa la sessione è del titolare: le scritture vanno sul suo
            account YouTube Music.
          </p>
        </div>

        {query.isError && status ? (
          <ErrorBanner
            message={
              query.error instanceof Error
                ? query.error.message
                : "Impossibile leggere lo stato della sessione."
            }
          />
        ) : null}
        {query.isError && !status ? (
          <QueryRetryState
            message={
              query.error instanceof Error
                ? query.error.message
                : "Stato della sessione non disponibile."
            }
            onRetry={() => void query.refetch()}
          />
        ) : null}
      </div>
    </div>
  );
}
