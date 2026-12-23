import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Clapperboard,
  Compass,
  ExternalLink,
  Film,
  Home,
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
  CopyButton,
  ErrorBanner,
  FieldInput,
  QueryRetryState,
  SectionHeader,
  UnderlineTabs,
} from "@/core/ui";
import {
  fetchFilmInstall,
  fetchFilmProfiles,
  fetchFilmRows,
  fetchFilmState,
  fetchFilmStatus,
  filmKeys,
  postActivateFilmProfile,
  postFilmDisconnect,
  postFilmOnboarding,
  type FilmHydratedRowDto,
  type FilmInstallDto,
  type FilmProfileDto,
  type FilmProfilesDto,
  type FilmRowsDto,
  type FilmStateDto,
  type FilmStatusDto,
  type YacaProfileTipo,
} from "./api";
import { FILM_STRINGS } from "./strings";
import { useActiveFilmInstance } from "./useActiveFilmInstance";

const TOKEN_SECRET_KEY = "token";

type FilmPanelTab = "home" | "esplora";

function formatItalianDateTime(iso: string | null): string {
  if (!iso) return "";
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
            instanceId={instanceId}
            userId={userId}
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
  instanceId: string;
  userId: string;
  status: FilmStatusDto;
  isOwner: boolean;
  refreshing: boolean;
  disconnecting: boolean;
  onRefresh: () => void;
  onDisconnect: () => void;
}

function ConnectedView({
  instanceId,
  userId,
  status,
  isOwner,
  refreshing,
  disconnecting,
  onRefresh,
  onDisconnect,
}: ConnectedViewProps) {
  const queryClient = useQueryClient();
  const keys = filmKeys(userId, instanceId);
  const [activeTab, setActiveTab] = useState<FilmPanelTab>("home");
  const [installOpen, setInstallOpen] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const profilesQuery = useQuery<FilmProfilesDto>({
    queryKey: keys.profiles,
    queryFn: () => fetchFilmProfiles(instanceId),
    ...volatileQueryOptions,
  });

  const stateQuery = useQuery<FilmStateDto>({
    queryKey: keys.state,
    queryFn: () => fetchFilmState(instanceId),
    ...volatileQueryOptions,
  });

  const rowsQuery = useQuery<FilmRowsDto>({
    queryKey: keys.rows,
    queryFn: () => fetchFilmRows(instanceId),
    ...volatileQueryOptions,
  });

  const installQuery = useQuery<FilmInstallDto>({
    queryKey: keys.install,
    queryFn: () => fetchFilmInstall(instanceId),
    enabled: installOpen,
    ...volatileQueryOptions,
  });

  const activateMutation = useMutation({
    mutationFn: (profileId: string) =>
      postActivateFilmProfile(instanceId, profileId),
    onMutate: () => {
      setSwitchError(null);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData<FilmProfilesDto>(keys.profiles, {
        profiles: updated.profiles,
        activeProfileId: updated.activeProfileId,
      });
      queryClient.setQueryData<FilmStatusDto>(keys.status, (prev) =>
        prev
          ? {
              ...prev,
              profiles: updated.profiles,
              activeProfileId: updated.activeProfileId,
            }
          : prev,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.status }),
        queryClient.invalidateQueries({ queryKey: keys.profiles }),
        queryClient.invalidateQueries({ queryKey: keys.state }),
        queryClient.invalidateQueries({ queryKey: keys.rows }),
        queryClient.invalidateQueries({ queryKey: keys.install }),
      ]);
    },
    onError: (err) => {
      setSwitchError(
        err instanceof Error ? err.message : FILM_STRINGS.profileSwitchError,
      );
    },
  });

  const profiles = profilesQuery.data?.profiles ?? status.profiles;
  const activeProfileId =
    profilesQuery.data?.activeProfileId ?? status.activeProfileId;

  const handleRefreshAll = () => {
    setSwitchError(null);
    onRefresh();
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.profiles }),
      queryClient.invalidateQueries({ queryKey: keys.state }),
      queryClient.invalidateQueries({ queryKey: keys.rows }),
      ...(installOpen
        ? [queryClient.invalidateQueries({ queryKey: keys.install })]
        : []),
    ]);
  };

  const anyRefreshing =
    refreshing || stateQuery.isFetching || rowsQuery.isFetching;

  const tabItems = [
    { id: "home" as const, label: FILM_STRINGS.tabHome, icon: Home },
    { id: "esplora" as const, label: FILM_STRINGS.tabEsplora, icon: Compass },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Chip size="sm" tone="accent">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-badge bg-current"
                aria-hidden="true"
              />
              {FILM_STRINGS.connectedBadge}
            </Chip>
            <span className="truncate text-micro text-muted">
              {FILM_STRINGS.serverLabel}: {status.baseUrl}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={anyRefreshing}
              onClick={handleRefreshAll}
            >
              {FILM_STRINGS.refreshButton}
            </Button>
          </div>
        </div>
      </div>

      <UnderlineTabs
        items={tabItems}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel={FILM_STRINGS.tabsAriaLabel}
        tabId={(id) => `film-tab-${id}`}
        panelId={(id) => `film-panel-${id}`}
      />

      {activeTab === "home" ? (
        <div
          role="tabpanel"
          id="film-panel-home"
          aria-labelledby="film-tab-home"
          className="space-y-4"
        >
          <ProfileSwitcherCard
            profiles={profiles}
            activeProfileId={activeProfileId}
            switchingId={
              activateMutation.isPending ? activateMutation.variables ?? null : null
            }
            error={switchError}
            onSelect={(profileId) => {
              if (activateMutation.isPending) return;
              if (profileId === activeProfileId) return;
              activateMutation.mutate(profileId);
            }}
          />

          <StateBannerCard
            query={stateQuery}
            onRetry={() => void stateQuery.refetch({ cancelRefetch: false })}
          />

          <InstallCard
            open={installOpen}
            query={installQuery}
            onToggle={() => setInstallOpen((prev) => !prev)}
            onRetry={() => void installQuery.refetch({ cancelRefetch: false })}
          />

          <RowsSection
            state={stateQuery.data}
            query={rowsQuery}
            onRetry={() => void rowsQuery.refetch({ cancelRefetch: false })}
          />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="film-panel-esplora"
          aria-labelledby="film-tab-esplora"
          className="rounded-card bg-surface p-5 shadow-soft ring-1 ring-subtle"
        >
          <div className="flex items-start gap-3">
            <Compass
              className="mt-0.5 h-5 w-5 shrink-0 text-muted"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-body font-medium text-primary">
                {FILM_STRINGS.explorePlaceholderTitle}
              </p>
              <p className="text-meta text-secondary">
                {FILM_STRINGS.explorePlaceholderBody}
              </p>
            </div>
          </div>
        </div>
      )}

      {isOwner ? (
        <div className="flex justify-end pt-1">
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

interface ProfileSwitcherCardProps {
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
  switchingId: string | null;
  error: string | null;
  onSelect: (profileId: string) => void;
}

function ProfileSwitcherCard({
  profiles,
  activeProfileId,
  switchingId,
  error,
  onSelect,
}: ProfileSwitcherCardProps) {
  return (
    <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <UserRound className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <span>{FILM_STRINGS.profilesTitle}</span>
        </div>
        {switchingId ? (
          <span className="text-micro text-muted">
            {FILM_STRINGS.profileSwitching}
          </span>
        ) : null}
      </div>

      {error ? (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      ) : null}

      {profiles.length === 0 ? (
        <p className="text-meta text-secondary">{FILM_STRINGS.profilesEmpty}</p>
      ) : (
        <ul className="space-y-2" aria-label={FILM_STRINGS.profilesTitle}>
          {profiles.map((profile) => {
            const isActive =
              activeProfileId !== null
                ? profile.id === activeProfileId
                : profile.attivo;
            const isSwitching = switchingId === profile.id;
            return (
              <li
                key={profile.id}
                data-profile-id={profile.id}
                data-active={isActive ? "true" : "false"}
              >
                <button
                  type="button"
                  aria-pressed={isActive}
                  disabled={switchingId !== null}
                  onClick={() => onSelect(profile.id)}
                  className={
                    isActive
                      ? "flex w-full cursor-default items-center justify-between gap-2 rounded-control border border-accent bg-elevated px-3 py-2 text-left transition-colors"
                      : "flex w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-left transition-colors hover:border-strong hover:bg-surface disabled:cursor-wait disabled:opacity-60"
                  }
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
                    ) : isSwitching ? (
                      <span className="text-micro text-muted">…</span>
                    ) : null}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function StateBannerCard({
  query,
  onRetry,
}: {
  query: ReturnType<typeof useQuery<FilmStateDto>>;
  onRetry: () => void;
}) {
  if (query.isLoading && !query.data) {
    return (
      <div className="rounded-card bg-surface px-4 py-3 text-meta text-secondary shadow-soft ring-1 ring-subtle">
        {FILM_STRINGS.stateLoading}
      </div>
    );
  }
  if (query.isError && !query.data) {
    return (
      <QueryRetryState
        message={
          query.error instanceof Error
            ? query.error.message
            : FILM_STRINGS.stateError
        }
        onRetry={onRetry}
      />
    );
  }
  const state = query.data;
  if (!state) return null;

  const opsLabel =
    state.cura.operazioni === 1
      ? FILM_STRINGS.curaOperationsSingular
      : FILM_STRINGS.curaOperationsPlural;
  const signalsAfter = state.segnaliDopo;

  return (
    <div
      data-testid="film-state-banner"
      className="space-y-2.5 rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-meta font-medium text-primary">
          {FILM_STRINGS.stateTitle}
        </span>
        <Chip size="sm" tone="neutral">
          {FILM_STRINGS.curaVersionLabel} v{state.cura.versione} ·{" "}
          {state.cura.operazioni} {opsLabel}
        </Chip>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-micro text-secondary">
        <span>
          {FILM_STRINGS.compiledLabel}:{" "}
          {state.compilata?.il
            ? formatItalianDateTime(state.compilata.il)
            : FILM_STRINGS.notCompiledYet}
        </span>
        {state.compilata ? (
          <Chip
            size="sm"
            tone={state.compilata.esito === "ok" ? "accent" : "neutral"}
          >
            {state.compilata.esito === "ok"
              ? FILM_STRINGS.compileOk
              : FILM_STRINGS.compileError}
          </Chip>
        ) : null}
        <span className="tabular-nums">
          {FILM_STRINGS.signalsAfterLabel}: {signalsAfter}
        </span>
      </div>

      {state.compilata?.esito === "errore" && state.compilata.errore?.message ? (
        <ErrorBanner message={state.compilata.errore.message} />
      ) : null}

      {signalsAfter > 0 ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-primary"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
            aria-hidden="true"
          />
          <span>
            {signalsAfter === 1
              ? FILM_STRINGS.signalsAfterWarningSingular
              : FILM_STRINGS.signalsAfterWarningPlural(signalsAfter)}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function InstallCard({
  open,
  query,
  onToggle,
  onRetry,
}: {
  open: boolean;
  query: ReturnType<typeof useQuery<FilmInstallDto>>;
  onToggle: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<ExternalLink className="h-3.5 w-3.5" />}
          onClick={onToggle}
        >
          {open ? FILM_STRINGS.installHideButton : FILM_STRINGS.installButton}
        </Button>
      </div>

      {open ? (
        <div className="mt-3 space-y-2 border-t border-subtle pt-3">
          {query.isLoading && !query.data ? (
            <p className="text-micro text-secondary">
              {FILM_STRINGS.installLoading}
            </p>
          ) : null}
          {query.isError && !query.data ? (
            <QueryRetryState
              message={
                query.error instanceof Error
                  ? query.error.message
                  : FILM_STRINGS.installError
              }
              onRetry={onRetry}
            />
          ) : null}
          {query.data && query.data.ready && query.data.manifestUrl ? (
            <>
              <p className="text-micro text-secondary">
                {FILM_STRINGS.installHint}
              </p>
              <div className="flex items-center gap-2 rounded-control border border-subtle bg-elevated px-2.5 py-1.5">
                <code className="min-w-0 flex-1 truncate text-data text-primary">
                  {query.data.manifestUrl}
                </code>
                <CopyButton
                  text={query.data.manifestUrl}
                  label={FILM_STRINGS.installCopyLabel}
                />
              </div>
            </>
          ) : null}
          {query.data && !query.data.ready ? (
            <ErrorBanner
              message={
                query.data.message ?? FILM_STRINGS.installError
              }
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RowsSection({
  state,
  query,
  onRetry,
}: {
  state?: FilmStateDto;
  query: ReturnType<typeof useQuery<FilmRowsDto>>;
  onRetry: () => void;
}) {
  if (query.isLoading && !query.data) {
    return (
      <div className="rounded-card bg-surface p-4 text-meta text-secondary shadow-soft ring-1 ring-subtle">
        {FILM_STRINGS.rowsLoading}
      </div>
    );
  }
  if (query.isError && !query.data) {
    return (
      <QueryRetryState
        message={
          query.error instanceof Error
            ? query.error.message
            : FILM_STRINGS.rowsError
        }
        onRetry={onRetry}
      />
    );
  }

  const data = query.data;
  if (!data) return null;

  const hasSnapshot = Boolean(
    data.versioni.istantanea || state?.versioni.istantanea,
  );
  if (data.righe.length === 0) {
    return (
      <div
        data-testid="film-empty-snapshot"
        className="rounded-card bg-surface p-5 shadow-soft ring-1 ring-subtle"
      >
        <div className="flex items-start gap-3">
          <Film
            className="mt-0.5 h-5 w-5 shrink-0 text-muted"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="text-body font-medium text-primary">
              {hasSnapshot
                ? FILM_STRINGS.rowEmptyCards
                : FILM_STRINGS.rowsEmptyTitle}
            </p>
            <p className="text-meta text-secondary">
              {FILM_STRINGS.rowsEmptyBody}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3" aria-label={FILM_STRINGS.rowsTitle}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-meta font-medium text-primary">
          {FILM_STRINGS.rowsTitle}
        </h3>
        {data.troncato ? (
          <span className="text-micro text-muted">
            {FILM_STRINGS.rowsTruncatedNotice(
              data.righe.length,
              data.totaleRighe,
            )}
          </span>
        ) : null}
      </div>

      {data.righe.map((row) => (
        <RowCard key={row.rowId} row={row} />
      ))}
    </section>
  );
}

function RowCard({ row }: { row: FilmHydratedRowDto }) {
  return (
    <article
      data-row-id={row.rowId}
      data-row-order={row.ordine}
      className="space-y-2.5 rounded-card bg-surface p-3.5 shadow-soft ring-1 ring-subtle"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="min-w-0 truncate text-body font-medium text-primary">
          {row.nome}
        </h4>
        <div className="flex shrink-0 items-center gap-1.5">
          <Chip size="sm" tone="neutral">
            {row.origine === "agente"
              ? FILM_STRINGS.rowOriginAgent
              : FILM_STRINGS.rowOriginEngine}
          </Chip>
          {row.stato === "spenta" ? (
            <Chip size="sm" tone="neutral">
              {FILM_STRINGS.rowOffBadge}
            </Chip>
          ) : null}
        </div>
      </div>

      {row.cardErrore ? (
        <div className="rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-secondary">
          <span className="font-medium text-primary">
            {FILM_STRINGS.rowPreviewErrorPrefix}
          </span>{" "}
          {row.cardErrore}
        </div>
      ) : row.card.length === 0 ? (
        <p className="text-micro text-muted">{FILM_STRINGS.rowEmptyCards}</p>
      ) : row.cardSorgente === "titoli" ? (
        <div className="space-y-2">
          {row.cardNota ? (
            <p className="text-micro text-muted">{row.cardNota}</p>
          ) : null}
          <ul className="flex flex-wrap gap-1.5">
            {row.card.map((card) => (
              <li
                key={card.id}
                className="rounded-control border border-subtle bg-elevated px-2.5 py-1 text-micro text-primary"
              >
                {card.titolo ??
                  (card.tmdbId !== undefined
                    ? `TMDB ${card.tmdbId}`
                    : card.id)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {row.card.map((card) => (
            <div
              key={card.id}
              className="w-24 shrink-0 space-y-1"
            >
              <div className="aspect-[2/3] w-24 overflow-hidden rounded-control border border-subtle bg-elevated">
                {card.poster ? (
                  <img
                    src={card.poster}
                    alt={card.titolo ?? FILM_STRINGS.rowUntitled}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center px-1 text-center text-micro text-muted">
                    {FILM_STRINGS.rowNoPosterFallback}
                  </div>
                )}
              </div>
              <p
                className="line-clamp-2 text-micro font-medium leading-tight text-primary"
                title={card.titolo ?? undefined}
              >
                {card.titolo ?? FILM_STRINGS.rowUntitled}
              </p>
              {card.anno ? (
                <p className="text-micro text-muted tabular-nums">
                  {card.anno}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
