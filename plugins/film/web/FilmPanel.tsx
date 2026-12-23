import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Clapperboard,
  Compass,
  ExternalLink,
  Film,
  Home,
  Link2,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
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
  IconButton,
  QueryRetryState,
  SectionHeader,
  UnderlineTabs,
} from "@/core/ui";
import {
  FilmApiError,
  deleteFilmProfile,
  fetchFilmCure,
  fetchFilmExplore,
  fetchFilmInstall,
  fetchFilmProfiles,
  fetchFilmRows,
  fetchFilmSnapshots,
  fetchFilmState,
  fetchFilmStatus,
  filmKeys,
  patchRenameFilmProfile,
  postActivateFilmProfile,
  postActivateFilmSnapshot,
  postCreateFilmProfile,
  postFilmCompile,
  postFilmDisconnect,
  postFilmExploreOrder,
  postFilmExploreToggle,
  postFilmOnboarding,
  putFilmCure,
  type FilmCureDto,
  type FilmExploreDto,
  type FilmExploreEntryDto,
  type FilmHydratedRowDto,
  type FilmInstallDto,
  type FilmProfileDto,
  type FilmProfilesDto,
  type FilmRowsDto,
  type FilmSnapshotDto,
  type FilmSnapshotsDto,
  type FilmStateDto,
  type FilmStatusDto,
  type YacaProfileTipo,
} from "./api";
import {
  conNome,
  conOrdine,
  conStato,
  muoviRiga,
  type CuraOperazione,
} from "./cureEditing";
import {
  ExploreSection,
  applyActiveOrderToGroups,
  getOrderedActiveEntries,
} from "./ExploreSection";
import {
  CreateProfileDialog,
  DeleteProfileDialog,
  RenameProfileDialog,
} from "./ProfileDialogs";
import { RowCard } from "./RowCard";
import { SnapshotsSection } from "./SnapshotsSection";
import { FILM_STRINGS } from "./strings";
import { useActiveFilmInstance } from "./useActiveFilmInstance";

const TOKEN_SECRET_KEY = "token";
/** Pausa dall'ultima modifica della cura prima di far partire `POST /compile`. */
export const COMPILE_DEBOUNCE_MS = 2000;

type CompileBannerState =
  | { phase: "idle" }
  | { phase: "pending" }
  | { phase: "compiling" }
  | { phase: "ok"; durataMs?: number }
  | { phase: "conflict"; message: string }
  | { phase: "error"; message: string };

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
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createProfileError, setCreateProfileError] = useState<string | null>(null);
  const [createProfilePending, setCreateProfilePending] = useState(false);
  const [renamingProfile, setRenamingProfile] = useState<FilmProfileDto | null>(null);
  const [renameProfileError, setRenameProfileError] = useState<string | null>(null);
  const [renameProfilePending, setRenameProfilePending] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState<FilmProfileDto | null>(null);
  const [deleteProfileError, setDeleteProfileError] = useState<string | null>(null);
  const [deleteProfilePending, setDeleteProfilePending] = useState(false);

  const [optimisticRows, setOptimisticRows] = useState<FilmHydratedRowDto[] | null>(
    null,
  );
  const [curaNoticeError, setCuraNoticeError] = useState<string | null>(null);
  const [rowRenameErrors, setRowRenameErrors] = useState<Record<string, string>>({});
  const [compileBanner, setCompileBanner] = useState<CompileBannerState>({
    phase: "idle",
  });
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [optimisticExplore, setOptimisticExplore] = useState<FilmExploreDto | null>(
    null,
  );
  const [exploreActionError, setExploreActionError] = useState<string | null>(null);
  const [exploreResetNonce, setExploreResetNonce] = useState(0);

  const cureStateRef = useRef<{ operazioni: CuraOperazione[]; versione: number } | null>(
    null,
  );
  const optimisticRowsRef = useRef<FilmHydratedRowDto[] | null>(null);
  const optimisticExploreRef = useRef<FilmExploreDto | null>(null);
  const inFlightWritesRef = useRef(0);
  const inFlightExploreWritesRef = useRef(0);
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const exploreWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const writeEpochRef = useRef(0);
  const exploreWriteEpochRef = useRef(0);
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const profileEpochRef = useRef(0);
  const mountedRef = useRef(true);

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

  const cureQuery = useQuery<FilmCureDto>({
    queryKey: keys.cure,
    queryFn: () => fetchFilmCure(instanceId),
    ...volatileQueryOptions,
  });

  const snapshotsQuery = useQuery<FilmSnapshotsDto>({
    queryKey: keys.snapshots,
    queryFn: () => fetchFilmSnapshots(instanceId),
    ...volatileQueryOptions,
  });

  const exploreQuery = useQuery<FilmExploreDto>({
    queryKey: keys.explore,
    queryFn: () => fetchFilmExplore(instanceId),
    enabled: activeTab === "esplora",
    ...volatileQueryOptions,
  });

  const installQuery = useQuery<FilmInstallDto>({
    queryKey: keys.install,
    queryFn: () => fetchFilmInstall(instanceId),
    enabled: installOpen,
    ...volatileQueryOptions,
  });

  const clearCompileTimer = useCallback(() => {
    if (compileTimerRef.current !== null) {
      clearTimeout(compileTimerRef.current);
      compileTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearCompileTimer();
    };
  }, [clearCompileTimer]);

  // Allinea il riferimento locale della cura con il server solo quando non ci sono
  // scritture in volo, così un refetch in background non sovrascrive la versione locale.
  useEffect(() => {
    if (cureQuery.data && inFlightWritesRef.current === 0) {
      cureStateRef.current = {
        operazioni: cureQuery.data.operazioni,
        versione: cureQuery.data.versione,
      };
    }
  }, [cureQuery.data]);

  const activeProfileId =
    profilesQuery.data?.activeProfileId ?? status.activeProfileId;
  const profiles = profilesQuery.data?.profiles ?? status.profiles;

  const displayedRows = optimisticRows ?? rowsQuery.data?.righe ?? [];

  const applyOptimisticRows = useCallback(
    (next: FilmHydratedRowDto[] | null) => {
      optimisticRowsRef.current = next;
      setOptimisticRows(next);
    },
    [],
  );

  const applyOptimisticExplore = useCallback(
    (next: FilmExploreDto | null) => {
      optimisticExploreRef.current = next;
      setOptimisticExplore(next);
    },
    [],
  );

  const displayedExplore = optimisticExplore ?? exploreQuery.data ?? null;

  const resetEditingState = useCallback(() => {
    clearCompileTimer();
    writeEpochRef.current += 1;
    exploreWriteEpochRef.current += 1;
    profileEpochRef.current += 1;
    inFlightWritesRef.current = 0;
    inFlightExploreWritesRef.current = 0;
    cureStateRef.current = null;
    applyOptimisticRows(null);
    applyOptimisticExplore(null);
    setCuraNoticeError(null);
    setExploreActionError(null);
    setExploreResetNonce((n) => n + 1);
    setRowRenameErrors({});
    setCompileBanner({ phase: "idle" });
    setRestoreError(null);
    setRestoreNotice(null);
  }, [applyOptimisticExplore, applyOptimisticRows, clearCompileTimer]);

  const runCompile = useCallback(async () => {
    const epochAtStart = profileEpochRef.current;
    clearCompileTimer();
    if (!mountedRef.current) return;
    setCompileBanner({ phase: "compiling" });

    try {
      const compiled = await postFilmCompile(instanceId);
      if (!mountedRef.current || profileEpochRef.current !== epochAtStart) return;
      setCompileBanner({ phase: "ok", durataMs: compiled.durataMs });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.state }),
        queryClient.invalidateQueries({ queryKey: keys.rows }),
        queryClient.invalidateQueries({ queryKey: keys.snapshots }),
        queryClient.invalidateQueries({ queryKey: keys.cure }),
        queryClient.invalidateQueries({ queryKey: keys.explore }),
      ]);
      if (mountedRef.current && profileEpochRef.current === epochAtStart) {
        applyOptimisticRows(null);
        if (inFlightExploreWritesRef.current === 0) {
          applyOptimisticExplore(null);
        }
      }
    } catch (err) {
      if (!mountedRef.current || profileEpochRef.current !== epochAtStart) return;
      if (
        err instanceof FilmApiError &&
        (err.code === "compilazione_in_corso" || err.status === 409)
      ) {
        setCompileBanner({
          phase: "conflict",
          message: FILM_STRINGS.compileConflictNotice,
        });
      } else {
        setCompileBanner({
          phase: "error",
          message:
            err instanceof Error
              ? err.message
              : "Impossibile compilare la home su YACA.",
        });
      }
      // In caso di fallimento la viva precedente resta attiva: ricarichiamo stato e righe
      // reali invece di mantenere uno stato ottimista non compilato.
      applyOptimisticRows(null);
      if (inFlightExploreWritesRef.current === 0) {
        applyOptimisticExplore(null);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.state }),
        queryClient.invalidateQueries({ queryKey: keys.rows }),
        queryClient.invalidateQueries({ queryKey: keys.snapshots }),
        queryClient.invalidateQueries({ queryKey: keys.cure }),
        queryClient.invalidateQueries({ queryKey: keys.explore }),
      ]);
    }
  }, [
    applyOptimisticExplore,
    applyOptimisticRows,
    clearCompileTimer,
    instanceId,
    keys,
    queryClient,
  ]);

  const scheduleCompile = useCallback(() => {
    clearCompileTimer();
    setCompileBanner({ phase: "pending" });
    compileTimerRef.current = setTimeout(() => {
      compileTimerRef.current = null;
      void runCompile();
    }, COMPILE_DEBOUNCE_MS);
  }, [clearCompileTimer, runCompile]);

  /**
   * Serializza le scritture `PUT /api/film/cure` così due gesti ravvicinati usano in
   * sequenza la `versione` aggiornata dal server evitando conflitti 409 auto-inflitti.
   */
  const enqueueCureWrite = useCallback(
    (
      buildOps: (ops: readonly CuraOperazione[]) => CuraOperazione[],
      applyOptimistic: (rows: FilmHydratedRowDto[]) => FilmHydratedRowDto[],
      options?: { rowIdForError?: string },
    ): Promise<boolean> => {
      const baseRows = optimisticRowsRef.current ?? rowsQuery.data?.righe ?? [];
      if (!cureStateRef.current) {
        setCuraNoticeError(FILM_STRINGS.curaLoadError);
        return Promise.resolve(false);
      }

      setCuraNoticeError(null);
      setRestoreNotice(null);
      applyOptimisticRows(applyOptimistic(baseRows));

      const epochAtEnqueue = writeEpochRef.current;
      const profileEpochAtEnqueue = profileEpochRef.current;
      inFlightWritesRef.current += 1;

      const task = writeChainRef.current.then(async (): Promise<boolean> => {
        if (
          !mountedRef.current ||
          writeEpochRef.current !== epochAtEnqueue ||
          profileEpochRef.current !== profileEpochAtEnqueue
        ) {
          return false;
        }

        const current = cureStateRef.current;
        if (!current) {
          applyOptimisticRows(null);
          return false;
        }

        let nextOps: CuraOperazione[];
        try {
          nextOps = buildOps(current.operazioni);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : FILM_STRINGS.curaSaveError;
          applyOptimisticRows(null);
          if (options?.rowIdForError) {
            setRowRenameErrors((prev) => ({
              ...prev,
              [options.rowIdForError!]: message,
            }));
          } else {
            setCuraNoticeError(message);
          }
          return false;
        }

        try {
          const saved = await putFilmCure(instanceId, {
            operazioni: nextOps,
            expectedVersion: current.versione,
          });
          if (
            !mountedRef.current ||
            profileEpochRef.current !== profileEpochAtEnqueue
          ) {
            return false;
          }
          cureStateRef.current = {
            operazioni: saved.operazioni,
            versione: saved.versione,
          };
          queryClient.setQueryData<FilmCureDto>(keys.cure, saved);
          queryClient.setQueryData<FilmStateDto | undefined>(
            keys.state,
            (prev) =>
              prev
                ? {
                    ...prev,
                    cura: {
                      versione: saved.versione,
                      operazioni: saved.operazioni.length,
                      aggiornataIl: saved.aggiornataIl,
                    },
                  }
                : prev,
          );
          if (options?.rowIdForError) {
            setRowRenameErrors((prev) => {
              if (!(options.rowIdForError! in prev)) return prev;
              const copy = { ...prev };
              delete copy[options.rowIdForError!];
              return copy;
            });
          }
          scheduleCompile();
          return true;
        } catch (err) {
          if (
            !mountedRef.current ||
            profileEpochRef.current !== profileEpochAtEnqueue
          ) {
            return false;
          }
          writeEpochRef.current += 1;
          applyOptimisticRows(null);
          if (
            err instanceof FilmApiError &&
            err.status === 409 &&
            err.code === "conflitto_versione"
          ) {
            clearCompileTimer();
            setCompileBanner({ phase: "idle" });
            setCuraNoticeError(FILM_STRINGS.curaConflictError);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: keys.cure }),
              queryClient.invalidateQueries({ queryKey: keys.state }),
              queryClient.invalidateQueries({ queryKey: keys.rows }),
            ]);
          } else {
            const message =
              err instanceof Error ? err.message : FILM_STRINGS.curaSaveError;
            if (options?.rowIdForError) {
              setRowRenameErrors((prev) => ({
                ...prev,
                [options.rowIdForError!]: message,
              }));
            } else {
              setCuraNoticeError(message);
            }
          }
          return false;
        } finally {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        }
      });

      writeChainRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [
      applyOptimisticRows,
      clearCompileTimer,
      instanceId,
      keys,
      queryClient,
      rowsQuery.data?.righe,
      scheduleCompile,
    ],
  );

  const handleToggleRow = useCallback(
    (rowId: string, nextOn: boolean) => {
      void enqueueCureWrite(
        (ops) => conStato(ops, rowId, nextOn),
        (rows) =>
          rows.map((row) =>
            row.rowId === rowId
              ? { ...row, stato: nextOn ? "accesa" : "spenta" }
              : row,
          ),
      );
    },
    [enqueueCureWrite],
  );

  const handleRenameRow = useCallback(
    (rowId: string, nextName: string) =>
      enqueueCureWrite(
        (ops) => conNome(ops, rowId, nextName),
        (rows) =>
          rows.map((row) =>
            row.rowId === rowId ? { ...row, nome: nextName } : row,
          ),
        { rowIdForError: rowId },
      ),
    [enqueueCureWrite],
  );

  const handleMoveRow = useCallback(
    (rowId: string, direction: "su" | "giu") => {
      const currentRows = optimisticRowsRef.current ?? rowsQuery.data?.righe ?? [];
      const currentIds = currentRows.map((row) => row.rowId);
      const nextIds = muoviRiga(currentIds, rowId, direction);
      if (nextIds.every((id, index) => id === currentIds[index])) return;

      const byId = new Map(currentRows.map((row) => [row.rowId, row]));
      void enqueueCureWrite(
        (ops) => conOrdine(ops, nextIds, currentIds),
        () =>
          nextIds
            .map((id, idx) => {
              const row = byId.get(id);
              return row ? { ...row, ordine: idx + 1 } : null;
            })
            .filter((row): row is FilmHydratedRowDto => row !== null),
      );
    },
    [enqueueCureWrite, rowsQuery.data?.righe],
  );

  /**
   * Serializza le scritture Esplora (`attiva` e `ordine`) così due gesti ravvicinati
   * inviano sempre a YACA la permutazione esatta `ids` aggiornata.
   */
  const enqueueExploreWrite = useCallback(
    (
      optimisticNext: FilmExploreDto,
      execute: () => Promise<{ attivi: string[]; configVersion: string | null }>,
    ) => {
      setExploreActionError(null);
      applyOptimisticExplore(optimisticNext);

      const epochAtEnqueue = exploreWriteEpochRef.current;
      const profileEpochAtEnqueue = profileEpochRef.current;
      inFlightExploreWritesRef.current += 1;

      const task = exploreWriteChainRef.current.then(async () => {
        if (
          !mountedRef.current ||
          exploreWriteEpochRef.current !== epochAtEnqueue ||
          profileEpochRef.current !== profileEpochAtEnqueue
        ) {
          return;
        }
        try {
          const result = await execute();
          if (
            !mountedRef.current ||
            profileEpochRef.current !== profileEpochAtEnqueue
          ) {
            return;
          }
          const base = optimisticExploreRef.current ?? exploreQuery.data;
          if (base) {
            const updated: FilmExploreDto = {
              ...base,
              gruppi: applyActiveOrderToGroups(base.gruppi, result.attivi),
              configVersion: result.configVersion ?? base.configVersion,
            };
            queryClient.setQueryData<FilmExploreDto>(keys.explore, updated);
            if (inFlightExploreWritesRef.current === 1) {
              applyOptimisticExplore(null);
            }
          }
          scheduleCompile();
        } catch (err) {
          if (
            !mountedRef.current ||
            profileEpochRef.current !== profileEpochAtEnqueue
          ) {
            return;
          }
          exploreWriteEpochRef.current += 1;
          applyOptimisticExplore(null);
          setExploreActionError(
            err instanceof Error ? err.message : FILM_STRINGS.exploreSaveError,
          );
          await queryClient.invalidateQueries({ queryKey: keys.explore });
        } finally {
          inFlightExploreWritesRef.current = Math.max(
            0,
            inFlightExploreWritesRef.current - 1,
          );
        }
      });

      exploreWriteChainRef.current = task.then(
        () => undefined,
        () => undefined,
      );
    },
    [
      applyOptimisticExplore,
      exploreQuery.data,
      keys.explore,
      queryClient,
      scheduleCompile,
    ],
  );

  const handleToggleExplore = useCallback(
    (entry: FilmExploreEntryDto, nextActive: boolean) => {
      const base = optimisticExploreRef.current ?? exploreQuery.data;
      if (!base) return;
      const currentIds = getOrderedActiveEntries(base.gruppi).map((item) => item.id);
      const nextIds = nextActive
        ? currentIds.includes(entry.id)
          ? currentIds
          : [...currentIds, entry.id]
        : currentIds.filter((id) => id !== entry.id);

      const optimisticNext: FilmExploreDto = {
        ...base,
        gruppi: applyActiveOrderToGroups(base.gruppi, nextIds),
      };
      enqueueExploreWrite(optimisticNext, () =>
        postFilmExploreToggle(instanceId, {
          id: entry.id,
          attivo: nextActive,
        }),
      );
    },
    [enqueueExploreWrite, exploreQuery.data, instanceId],
  );

  const handleMoveExplore = useCallback(
    (catalogId: string, direction: "su" | "giu") => {
      const base = optimisticExploreRef.current ?? exploreQuery.data;
      if (!base) return;
      const currentIds = getOrderedActiveEntries(base.gruppi).map((item) => item.id);
      const nextIds = muoviRiga(currentIds, catalogId, direction);
      if (nextIds.every((id, index) => id === currentIds[index])) return;

      const optimisticNext: FilmExploreDto = {
        ...base,
        gruppi: applyActiveOrderToGroups(base.gruppi, nextIds),
      };
      enqueueExploreWrite(optimisticNext, () =>
        postFilmExploreOrder(instanceId, { ids: nextIds }),
      );
    },
    [enqueueExploreWrite, exploreQuery.data, instanceId],
  );

  const activateMutation = useMutation({
    mutationFn: (profileId: string) =>
      postActivateFilmProfile(instanceId, profileId),
    onMutate: () => {
      setSwitchError(null);
      setProfileNotice(null);
      resetEditingState();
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
        queryClient.invalidateQueries({ queryKey: keys.cure }),
        queryClient.invalidateQueries({ queryKey: keys.snapshots }),
        queryClient.invalidateQueries({ queryKey: keys.explore }),
        queryClient.invalidateQueries({ queryKey: keys.install }),
      ]);
    },
    onError: (err) => {
      setSwitchError(
        err instanceof Error ? err.message : FILM_STRINGS.profileSwitchError,
      );
    },
  });

  const restoreSnapshotMutation = useMutation({
    mutationFn: (snapshotId: string) =>
      postActivateFilmSnapshot(instanceId, snapshotId),
    onMutate: () => {
      setRestoreError(null);
      setRestoreNotice(null);
    },
    onSuccess: async () => {
      clearCompileTimer();
      applyOptimisticRows(null);
      setCompileBanner({ phase: "idle" });
      setRestoreNotice(FILM_STRINGS.snapshotRestoreSuccess);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.state }),
        queryClient.invalidateQueries({ queryKey: keys.rows }),
        queryClient.invalidateQueries({ queryKey: keys.snapshots }),
        queryClient.invalidateQueries({ queryKey: keys.cure }),
      ]);
    },
    onError: (err) => {
      setRestoreError(
        err instanceof Error
          ? err.message
          : FILM_STRINGS.snapshotRestoreError,
      );
    },
  });

  const handleCreateProfile = useCallback(
    async (values: { nome: string; emoji?: string }): Promise<boolean> => {
      setCreateProfilePending(true);
      setCreateProfileError(null);
      setProfileNotice(null);
      try {
        const result = await postCreateFilmProfile(instanceId, values);
        queryClient.setQueryData<FilmProfilesDto>(keys.profiles, {
          profiles: result.profiles,
          activeProfileId: result.activeProfileId,
        });
        queryClient.setQueryData<FilmStatusDto>(keys.status, (prev) =>
          prev
            ? {
                ...prev,
                profiles: result.profiles,
                activeProfileId: result.activeProfileId,
              }
            : prev,
        );
        setProfileNotice(
          FILM_STRINGS.profileCreatedNotice(result.profilo?.name ?? values.nome),
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.status }),
          queryClient.invalidateQueries({ queryKey: keys.profiles }),
        ]);
        return true;
      } catch (err) {
        setCreateProfileError(
          err instanceof Error ? err.message : FILM_STRINGS.profileCreateError,
        );
        return false;
      } finally {
        setCreateProfilePending(false);
      }
    },
    [instanceId, keys.profiles, keys.status, queryClient],
  );

  const handleRenameProfile = useCallback(
    async (profileId: string, nome: string): Promise<boolean> => {
      setRenameProfilePending(true);
      setRenameProfileError(null);
      setProfileNotice(null);
      try {
        const result = await patchRenameFilmProfile(instanceId, profileId, {
          nome,
        });
        queryClient.setQueryData<FilmProfilesDto>(keys.profiles, {
          profiles: result.profiles,
          activeProfileId: result.activeProfileId,
        });
        queryClient.setQueryData<FilmStatusDto>(keys.status, (prev) =>
          prev
            ? {
                ...prev,
                profiles: result.profiles,
                activeProfileId: result.activeProfileId,
              }
            : prev,
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.status }),
          queryClient.invalidateQueries({ queryKey: keys.profiles }),
          queryClient.invalidateQueries({ queryKey: keys.state }),
        ]);
        return true;
      } catch (err) {
        setRenameProfileError(
          err instanceof Error ? err.message : FILM_STRINGS.profileRenameError,
        );
        return false;
      } finally {
        setRenameProfilePending(false);
      }
    },
    [instanceId, keys.profiles, keys.state, keys.status, queryClient],
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string): Promise<boolean> => {
      const targetName =
        deletingProfile?.id === profileId ? deletingProfile.name : profileId;
      const wasActive =
        activeProfileId !== null
          ? profileId === activeProfileId
          : Boolean(deletingProfile?.attivo);
      setDeleteProfilePending(true);
      setDeleteProfileError(null);
      setProfileNotice(null);
      try {
        const result = await deleteFilmProfile(instanceId, profileId);
        if (wasActive) resetEditingState();
        queryClient.setQueryData<FilmProfilesDto>(keys.profiles, {
          profiles: result.profiles,
          activeProfileId: result.activeProfileId,
        });
        queryClient.setQueryData<FilmStatusDto>(keys.status, (prev) =>
          prev
            ? {
                ...prev,
                profiles: result.profiles,
                activeProfileId: result.activeProfileId,
              }
            : prev,
        );
        setProfileNotice(FILM_STRINGS.profileDeletedNotice(targetName));
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.status }),
          queryClient.invalidateQueries({ queryKey: keys.profiles }),
          queryClient.invalidateQueries({ queryKey: keys.state }),
          queryClient.invalidateQueries({ queryKey: keys.rows }),
          queryClient.invalidateQueries({ queryKey: keys.cure }),
          queryClient.invalidateQueries({ queryKey: keys.snapshots }),
          queryClient.invalidateQueries({ queryKey: keys.explore }),
          queryClient.invalidateQueries({ queryKey: keys.install }),
        ]);
        return true;
      } catch (err) {
        setDeleteProfileError(
          err instanceof Error ? err.message : FILM_STRINGS.profileDeleteError,
        );
        return false;
      } finally {
        setDeleteProfilePending(false);
      }
    },
    [
      activeProfileId,
      deletingProfile,
      instanceId,
      keys,
      queryClient,
      resetEditingState,
    ],
  );

  const handleRefreshAll = () => {
    setSwitchError(null);
    setCuraNoticeError(null);
    setExploreActionError(null);
    setRestoreError(null);
    setExploreResetNonce((n) => n + 1);
    onRefresh();
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.profiles }),
      queryClient.invalidateQueries({ queryKey: keys.state }),
      queryClient.invalidateQueries({ queryKey: keys.rows }),
      queryClient.invalidateQueries({ queryKey: keys.cure }),
      queryClient.invalidateQueries({ queryKey: keys.snapshots }),
      queryClient.invalidateQueries({ queryKey: keys.explore }),
      ...(installOpen
        ? [queryClient.invalidateQueries({ queryKey: keys.install })]
        : []),
    ]);
  };

  const anyRefreshing =
    refreshing ||
    stateQuery.isFetching ||
    rowsQuery.isFetching ||
    cureQuery.isFetching ||
    snapshotsQuery.isFetching ||
    exploreQuery.isFetching;

  const canEditRows = Boolean(cureQuery.data) && !restoreSnapshotMutation.isPending;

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
            notice={profileNotice}
            onSelect={(profileId) => {
              if (activateMutation.isPending) return;
              if (profileId === activeProfileId) return;
              activateMutation.mutate(profileId);
            }}
            onOpenCreate={() => {
              setCreateProfileError(null);
              setCreateDialogOpen(true);
            }}
            onOpenRename={(profile) => {
              setRenameProfileError(null);
              setRenamingProfile(profile);
            }}
            onOpenDelete={(profile) => {
              setDeleteProfileError(null);
              setDeletingProfile(profile);
            }}
          />

          <CreateProfileDialog
            open={createDialogOpen}
            submitting={createProfilePending}
            error={createProfileError}
            onClose={() => {
              setCreateDialogOpen(false);
              setCreateProfileError(null);
            }}
            onSubmit={handleCreateProfile}
          />

          <RenameProfileDialog
            profile={renamingProfile}
            submitting={renameProfilePending}
            error={renameProfileError}
            onClose={() => {
              setRenamingProfile(null);
              setRenameProfileError(null);
            }}
            onSubmit={handleRenameProfile}
          />

          <DeleteProfileDialog
            profile={deletingProfile}
            isActive={
              deletingProfile !== null &&
              (activeProfileId !== null
                ? deletingProfile.id === activeProfileId
                : deletingProfile.attivo)
            }
            submitting={deleteProfilePending}
            error={deleteProfileError}
            onClose={() => {
              setDeletingProfile(null);
              setDeleteProfileError(null);
            }}
            onConfirm={handleDeleteProfile}
          />

          <StateBannerCard
            query={stateQuery}
            compileBanner={compileBanner}
            curaNoticeError={curaNoticeError}
            onRetry={() => void stateQuery.refetch({ cancelRefetch: false })}
          />

          <InstallCard
            open={installOpen}
            query={installQuery}
            onToggle={() => setInstallOpen((prev) => !prev)}
            onRetry={() => void installQuery.refetch({ cancelRefetch: false })}
          />

          {cureQuery.isError && !cureQuery.data ? (
            <QueryRetryState
              message={
                cureQuery.error instanceof Error
                  ? cureQuery.error.message
                  : FILM_STRINGS.curaLoadError
              }
              onRetry={() => void cureQuery.refetch({ cancelRefetch: false })}
            />
          ) : null}

          <RowsSection
            state={stateQuery.data}
            query={rowsQuery}
            rows={displayedRows}
            canEdit={canEditRows}
            renameErrors={rowRenameErrors}
            onClearRenameError={(rowId) =>
              setRowRenameErrors((prev) => {
                if (!(rowId in prev)) return prev;
                const copy = { ...prev };
                delete copy[rowId];
                return copy;
              })
            }
            onToggle={handleToggleRow}
            onRename={handleRenameRow}
            onMove={handleMoveRow}
            onRetry={() => void rowsQuery.refetch({ cancelRefetch: false })}
          />

          <SnapshotsSection
            query={snapshotsQuery}
            restoringId={
              restoreSnapshotMutation.isPending
                ? restoreSnapshotMutation.variables ?? null
                : null
            }
            restoreError={restoreError}
            restoreNotice={restoreNotice}
            onRestore={(snapshot) => {
              if (restoreSnapshotMutation.isPending) return;
              restoreSnapshotMutation.mutate(snapshot.id);
            }}
            onRetry={() => void snapshotsQuery.refetch({ cancelRefetch: false })}
          />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="film-panel-esplora"
          aria-labelledby="film-tab-esplora"
          className="space-y-4"
        >
          <ExploreSection
            instanceId={instanceId}
            query={exploreQuery}
            displayedData={displayedExplore}
            resetKey={`${activeProfileId ?? ""}:${exploreResetNonce}`}
            actionError={exploreActionError}
            compileBannerNode={
              compileBanner.phase !== "idle" ? (
                <div className="rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
                  <CompileBannerView compileBanner={compileBanner} />
                </div>
              ) : null
            }
            onToggle={handleToggleExplore}
            onMove={handleMoveExplore}
            onRetry={() => void exploreQuery.refetch({ cancelRefetch: false })}
          />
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
  notice: string | null;
  onSelect: (profileId: string) => void;
  onOpenCreate: () => void;
  onOpenRename: (profile: FilmProfileDto) => void;
  onOpenDelete: (profile: FilmProfileDto) => void;
}

function ProfileSwitcherCard({
  profiles,
  activeProfileId,
  switchingId,
  error,
  notice,
  onSelect,
  onOpenCreate,
  onOpenRename,
  onOpenDelete,
}: ProfileSwitcherCardProps) {
  return (
    <div className="rounded-card bg-surface p-4 shadow-soft ring-1 ring-subtle">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <UserRound className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <span>{FILM_STRINGS.profilesTitle}</span>
        </div>
        <div className="flex items-center gap-2">
          {switchingId ? (
            <span className="text-micro text-muted">
              {FILM_STRINGS.profileSwitching}
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="h-3.5 w-3.5" />}
            disabled={switchingId !== null}
            onClick={onOpenCreate}
          >
            {FILM_STRINGS.profileNewButton}
          </Button>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="mb-3 rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-secondary"
        >
          {notice}
        </div>
      ) : null}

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
                className="flex items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={isActive}
                  disabled={switchingId !== null}
                  onClick={() => onSelect(profile.id)}
                  className={
                    isActive
                      ? "flex min-w-0 flex-1 cursor-default items-center justify-between gap-2 rounded-control border border-accent bg-elevated px-3 py-2 text-left transition-colors"
                      : "flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-left transition-colors hover:border-strong hover:bg-surface disabled:cursor-wait disabled:opacity-60"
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
                <IconButton
                  size="sm"
                  variant="ghost"
                  disabled={switchingId !== null}
                  aria-label={FILM_STRINGS.profileRenameButtonLabel(profile.name)}
                  onClick={() => onOpenRename(profile)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  size="sm"
                  variant="ghost"
                  disabled={switchingId !== null}
                  aria-label={FILM_STRINGS.profileDeleteButtonLabel(profile.name)}
                  onClick={() => onOpenDelete(profile)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconButton>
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
  compileBanner,
  curaNoticeError,
  onRetry,
}: {
  query: ReturnType<typeof useQuery<FilmStateDto>>;
  compileBanner: CompileBannerState;
  curaNoticeError: string | null;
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

      {curaNoticeError ? <ErrorBanner message={curaNoticeError} /> : null}

      <CompileBannerView compileBanner={compileBanner} />

      {compileBanner.phase !== "error" &&
      state.compilata?.esito === "errore" &&
      state.compilata.errore?.message ? (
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

function CompileBannerView({
  compileBanner,
}: {
  compileBanner: CompileBannerState;
}) {
  if (compileBanner.phase === "pending") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-secondary"
      >
        {FILM_STRINGS.compilePendingNotice}
      </div>
    );
  }
  if (compileBanner.phase === "compiling") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="flex items-center gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-primary"
      >
        <Loader2
          className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
          aria-hidden="true"
        />
        <span>{FILM_STRINGS.compileInProgressNotice}</span>
      </div>
    );
  }
  if (compileBanner.phase === "ok") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-primary"
      >
        {compileBanner.durataMs !== undefined
          ? FILM_STRINGS.compileSuccessWithDuration(compileBanner.durataMs)
          : FILM_STRINGS.compileSuccessNotice}
      </div>
    );
  }
  if (compileBanner.phase === "conflict") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="flex items-start gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-primary"
      >
        <AlertTriangle
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
          aria-hidden="true"
        />
        <span>{compileBanner.message}</span>
      </div>
    );
  }
  if (compileBanner.phase === "error") {
    return (
      <div data-testid="film-compile-banner" className="space-y-1">
        <ErrorBanner message={compileBanner.message} />
        <p className="text-micro text-secondary">
          {FILM_STRINGS.compileFailedKeepLive}
        </p>
      </div>
    );
  }
  return null;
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
  rows,
  canEdit,
  renameErrors,
  onClearRenameError,
  onToggle,
  onRename,
  onMove,
  onRetry,
}: {
  state?: FilmStateDto;
  query: ReturnType<typeof useQuery<FilmRowsDto>>;
  rows: FilmHydratedRowDto[];
  canEdit: boolean;
  renameErrors: Record<string, string>;
  onClearRenameError: (rowId: string) => void;
  onToggle: (rowId: string, nextOn: boolean) => void;
  onRename: (rowId: string, nextName: string) => Promise<boolean>;
  onMove: (rowId: string, direction: "su" | "giu") => void;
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
  if (rows.length === 0) {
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
            {FILM_STRINGS.rowsTruncatedNotice(rows.length, data.totaleRighe)}
          </span>
        ) : null}
      </div>

      {rows.map((row, index) => (
        <RowCard
          key={row.rowId}
          row={row}
          isFirst={index === 0}
          isLast={index === rows.length - 1}
          canEdit={canEdit}
          renameError={renameErrors[row.rowId] ?? null}
          onClearRenameError={() => onClearRenameError(row.rowId)}
          onToggle={onToggle}
          onRename={onRename}
          onMove={onMove}
        />
      ))}
    </section>
  );
}
