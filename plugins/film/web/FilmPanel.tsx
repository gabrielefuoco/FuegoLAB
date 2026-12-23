import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clapperboard,
  Link2,
  LogOut,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import {
  deleteInstanceSecret,
  putInstanceSecret,
} from "@/core/instances/api";
import {
  Button,
  Chip,
  ErrorBanner,
  FieldInput,
  QueryRetryState,
  SectionHeader,
} from "@/core/ui";
import {
  fetchFilmStatus,
  filmKeys,
  postFilmDisconnect,
  postFilmOnboarding,
  type FilmProfileDto,
  type FilmStatusDto,
  type YacaProfileTipo,
} from "./api";
import { FILM_STRINGS } from "./strings";
import { useActiveFilmInstance } from "./useActiveFilmInstance";

const TOKEN_SECRET_KEY = "token";

function tipoLabel(tipo: YacaProfileTipo): string {
  if (tipo === "anime") return FILM_STRINGS.profileTypeAnime;
  if (tipo === "bambini") return FILM_STRINGS.profileTypeBambini;
  return FILM_STRINGS.profileTypeGenerale;
}

function tipoTone(tipo: YacaProfileTipo): "accent" | "neutral" {
  if (tipo === "anime") return "accent";
  return "neutral";
}

export interface FilmPanelProps {
  instanceId?: string | null;
  instanceName?: string | null;
  role?: string | null;
  loading?: boolean;
}

/**
 * Pannello laterale dell'app YACA (`film`).
 *
 * - Non collegato: form «Collega YACA» (email + password Stremio) per il titolare; il
 *   server scambia la chiave con YACA e restituisce il token, che questo pannello salva
 *   nel Core con `putInstanceSecret` (perché il plugin server ha solo `getSecret`).
 * - Collegato: elenco dei profili-persona con tipo (`generale|anime|bambini`), profilo
 *   attivo evidenziato e azione «Disconnetti» (revoca remota best effort + cancellazione
 *   del segreto locale con `deleteInstanceSecret`).
 */
export function FilmPanel(props: FilmPanelProps) {
  if (props.instanceId !== undefined) {
    return <FilmPanelContent {...props} />;
  }
  return <FilmPanelConnected />;
}

function FilmPanelConnected() {
  const { instanceId, name, role, loading } = useActiveFilmInstance();
  return (
    <FilmPanelContent
      instanceId={instanceId}
      instanceName={name}
      role={role}
      loading={loading}
    />
  );
}

function FilmPanelContent({
  instanceId = null,
  instanceName = null,
  role = null,
  loading = false,
}: FilmPanelProps) {
  if (loading) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        {FILM_STRINGS.instanceLoading}
      </div>
    );
  }
  if (!instanceId) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        {FILM_STRINGS.noInstance}
      </div>
    );
  }
  return (
    <FilmPanelView
      instanceId={instanceId}
      instanceName={instanceName}
      role={role}
    />
  );
}

export interface FilmPanelViewProps {
  instanceId: string;
  instanceName?: string | null;
  role?: string | null;
}

export function FilmPanelView({
  instanceId,
  instanceName = null,
  role = null,
}: FilmPanelViewProps) {
  const userId = useCurrentUserId();
  const queryClient = useQueryClient();
  const keys = filmKeys(userId, instanceId);
  const isOwner = role === "owner";

  const [notice, setNotice] = useState<string | null>(null);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  const statusQuery = useQuery<FilmStatusDto>({
    queryKey: keys.status,
    queryFn: () => fetchFilmStatus(instanceId),
    ...volatileQueryOptions,
  });

  const refreshStatus = () => {
    setDisconnectError(null);
    void statusQuery.refetch({ cancelRefetch: false });
  };

  const handleDisconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setDisconnectError(null);
    setNotice(null);

    let remoteWarning: string | undefined;
    try {
      const res = await postFilmDisconnect(instanceId);
      if (!res.revoked) {
        remoteWarning = res.warning ?? FILM_STRINGS.disconnectFallbackWarning;
      }
    } catch {
      remoteWarning = FILM_STRINGS.disconnectFallbackWarning;
    }

    // Il segreto locale si cancella comunque: se YACA è giù l'utente non resta bloccato.
    try {
      await deleteInstanceSecret(instanceId, TOKEN_SECRET_KEY);
      if (remoteWarning) setNotice(remoteWarning);
      await queryClient.invalidateQueries({ queryKey: keys.status });
    } catch (err) {
      setDisconnectError(
        err instanceof Error ? err.message : FILM_STRINGS.disconnectError,
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const status = statusQuery.data;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <SectionHeader
        title={instanceName ? `${FILM_STRINGS.appName} · ${instanceName}` : FILM_STRINGS.appName}
        icon={<Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />}
      />

      <div className="space-y-4 px-4 py-4">
        {notice ? (
          <div
            role="status"
            className="rounded-card border border-subtle bg-surface px-3 py-2 text-micro text-secondary"
          >
            {notice}
          </div>
        ) : null}

        {disconnectError ? <ErrorBanner message={disconnectError} /> : null}

        {statusQuery.isLoading && !status ? (
          <div className="rounded-card bg-surface p-4 text-meta text-secondary shadow-soft ring-1 ring-subtle">
            {FILM_STRINGS.statusLoading}
          </div>
        ) : null}

        {statusQuery.isError && !status ? (
          <QueryRetryState
            message={
              statusQuery.error instanceof Error
                ? statusQuery.error.message
                : FILM_STRINGS.statusErrorTitle
            }
            onRetry={refreshStatus}
          />
        ) : null}

        {status?.status === "error" ? (
          <div className="space-y-3 rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
            <ErrorBanner
              message={status.error ?? FILM_STRINGS.statusErrorTitle}
            />
            <p className="text-micro text-secondary">
              {FILM_STRINGS.reconnectHint}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
                loading={statusQuery.isFetching}
                onClick={refreshStatus}
              >
                {FILM_STRINGS.retryButton}
              </Button>
              {isOwner ? (
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon={<LogOut className="h-3.5 w-3.5" />}
                  loading={disconnecting}
                  onClick={() => void handleDisconnect()}
                >
                  {disconnecting
                    ? FILM_STRINGS.disconnectLoading
                    : FILM_STRINGS.disconnectButton}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {status?.status === "disconnected" ? (
          isOwner ? (
            <OnboardingForm
              instanceId={instanceId}
              onConnected={async (result) => {
                setNotice(null);
                setDisconnectError(null);
                // Aggiorna subito i profili e poi riallinea col server.
                queryClient.setQueryData<FilmStatusDto>(keys.status, {
                  connected: true,
                  status: "ok",
                  profiles: result.profiles,
                  activeProfileId: result.activeProfileId,
                  baseUrl: status.baseUrl,
                });
                await queryClient.invalidateQueries({ queryKey: keys.status });
              }}
            />
          ) : (
            <div className="rounded-card bg-surface p-4 text-meta text-secondary shadow-soft ring-1 ring-subtle">
              {FILM_STRINGS.memberReadOnly}
            </div>
          )
        ) : null}

        {status?.status === "ok" && status.connected ? (
          <ConnectedView
            status={status}
            isOwner={isOwner}
            refreshing={statusQuery.isFetching}
            disconnecting={disconnecting}
            onRefresh={refreshStatus}
            onDisconnect={() => void handleDisconnect()}
          />
        ) : null}
      </div>
    </div>
  );
}

interface OnboardingFormProps {
  instanceId: string;
  onConnected: (result: {
    profiles: FilmProfileDto[];
    activeProfileId: string | null;
  }) => Promise<void>;
}

function OnboardingForm({ instanceId, onConnected }: OnboardingFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError(FILM_STRINGS.connectValidationError);
      return;
    }

    setSubmitting(true);
    setError(null);
    const currentPassword = password;
    setPassword("");

    try {
      const response = await postFilmOnboarding(instanceId, {
        email: trimmedEmail,
        password: currentPassword,
      });

      // Scrittura del segreto attraverso le rotte del titolare del Core:
      // il plugin server ha solo `getSecret`, quindi salva qui e butta subito il riferimento.
      try {
        await putInstanceSecret(instanceId, TOKEN_SECRET_KEY, response.token);
      } catch (secretErr) {
        const detail =
          secretErr instanceof Error ? ` ${secretErr.message}` : "";
        setError(`${FILM_STRINGS.connectSaveSecretError}${detail}`);
        return;
      }

      await onConnected({
        profiles: response.profiles,
        activeProfileId: response.activeProfileId,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossibile collegare l'account YACA.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle"
      noValidate
    >
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <Link2 className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <span>{FILM_STRINGS.connectTitle}</span>
        </div>
        <p className="text-micro text-secondary">
          {FILM_STRINGS.connectSubtitle}
        </p>
      </div>

      <div className="space-y-3">
        <FieldInput
          type="email"
          name="email"
          autoComplete="username"
          label={FILM_STRINGS.emailLabel}
          placeholder={FILM_STRINGS.emailPlaceholder}
          value={email}
          disabled={submitting}
          onChange={(e) => setEmail(e.target.value)}
        />
        <FieldInput
          type="password"
          name="password"
          autoComplete="current-password"
          label={FILM_STRINGS.passwordLabel}
          placeholder={FILM_STRINGS.passwordPlaceholder}
          value={password}
          disabled={submitting}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <Button
        type="submit"
        variant="primary"
        size="sm"
        loading={submitting}
      >
        {submitting ? FILM_STRINGS.connectLoading : FILM_STRINGS.connectSubmit}
      </Button>
    </form>
  );
}

interface ConnectedViewProps {
  status: FilmStatusDto;
  isOwner: boolean;
  refreshing: boolean;
  disconnecting: boolean;
  onRefresh: () => void;
  onDisconnect: () => void;
}

function ConnectedView({
  status,
  isOwner,
  refreshing,
  disconnecting,
  onRefresh,
  onDisconnect,
}: ConnectedViewProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Chip size="sm" tone="accent">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-badge bg-current"
                aria-hidden="true"
              />
              {FILM_STRINGS.connectedBadge}
            </Chip>
            <span className="text-micro text-muted truncate">
              {FILM_STRINGS.serverLabel}: {status.baseUrl}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            loading={refreshing}
            onClick={onRefresh}
          >
            {FILM_STRINGS.refreshButton}
          </Button>
        </div>
      </div>

      <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
        <div className="mb-3 flex items-center gap-1.5 text-meta font-medium text-primary">
          <UserRound className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <span>{FILM_STRINGS.profilesTitle}</span>
        </div>

        {status.profiles.length === 0 ? (
          <p className="text-meta text-secondary">
            {FILM_STRINGS.profilesEmpty}
          </p>
        ) : (
          <ul className="space-y-2" aria-label={FILM_STRINGS.profilesTitle}>
            {status.profiles.map((profile) => {
              const isActive =
                profile.attivo ||
                (status.activeProfileId !== null &&
                  profile.id === status.activeProfileId);
              return (
                <li
                  key={profile.id}
                  data-profile-id={profile.id}
                  data-active={isActive ? "true" : "false"}
                  className="flex items-center justify-between gap-2 rounded-control border border-subtle bg-elevated px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {profile.emoji ? (
                      <span aria-hidden="true" className="shrink-0 text-body">
                        {profile.emoji}
                      </span>
                    ) : null}
                    <span className="truncate text-meta font-medium text-primary">
                      {profile.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Chip size="sm" tone={tipoTone(profile.tipo)}>
                      {tipoLabel(profile.tipo)}
                    </Chip>
                    {isActive ? (
                      <Chip size="sm" tone="accent">
                        {FILM_STRINGS.profileActive}
                      </Chip>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {isOwner ? (
        <div className="flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<LogOut className="h-3.5 w-3.5" />}
            loading={disconnecting}
            onClick={onDisconnect}
          >
            {disconnecting
              ? FILM_STRINGS.disconnectLoading
              : FILM_STRINGS.disconnectButton}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
