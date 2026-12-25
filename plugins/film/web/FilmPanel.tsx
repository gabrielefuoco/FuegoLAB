import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Compass,
  Home,
  LogOut,
  RefreshCw,
  Settings,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import {
  Button,
  ErrorBanner,
  QueryRetryState,
  UnderlineTabs,
} from "@/core/ui";
import {
  FilmApiError,
  fetchFilmCure,
  fetchFilmExplore,
  fetchFilmInstall,
  fetchFilmProfiles,
  fetchFilmRows,
  fetchFilmSnapshots,
  fetchFilmState,
  fetchFilmStatus,
  fetchFilmStremioAddons,
  fetchFilmStremioProfiles,
  filmKeys,
  postActivateFilmSnapshot,
  postFilmCompile,
  postFilmDisconnect,
  postFilmExploreOrder,
  postFilmExploreToggle,
  postFilmInstallYaca,
  postFilmUpdateYaca,
  putFilmCure,
  type FilmCureDto,
  type FilmExploreDto,
  type FilmExploreEntryDto,
  type FilmHydratedRowDto,
  type FilmInstallDto,
  type FilmProfilesDto,
  type FilmRowsDto,
  type FilmSnapshotsDto,
  type FilmStateDto,
  type FilmStatusDto,
  type FilmStremioAddonsDto,
  type FilmStremioProfilesDto,
} from "./api";
import {
  conNome,
  conOrdine,
  conStato,
  muoviRiga,
  type CuraOperazione,
} from "../shared/cureEditing";
import {
  ExploreSection,
  applyActiveOrderToGroups,
  getOrderedActiveEntries,
} from "./ExploreSection";
import {
  CompactProfileSelector,
  CompileBannerView,
  ConnectionStatusCard,
  HomeAlertsBanner,
  InstallCard,
  ProfileSwitcherCard,
  RowsSection,
  StateBannerCard,
  type CompileBannerState,
} from "./FilmHomeSections";
import { OnboardingForm } from "./OnboardingForm";
import {
  CreateProfileDialog,
  DeleteProfileDialog,
  DuplicateProfileDialog,
  RenameProfileDialog,
} from "./ProfileDialogs";
import { SnapshotsSection } from "./SnapshotsSection";
import { useActiveFilmInstance } from "./useActiveFilmInstance";
import { useFilmProfileActions } from "./useFilmProfileActions";
import { useSerializedWriteQueue } from "./useSerializedWriteQueue";

/** Pausa dall'ultima modifica della cura prima di far partire `POST /compile`. */
export const COMPILE_DEBOUNCE_MS = 2000;

type FilmPanelTab = "home" | "esplora" | "impostazioni";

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
 *   server scambia la chiave con YACA e salva il token direttamente nello store cifrato
 *   del Core tramite `setSecret`, senza mai restituirlo al browser.
 * - Collegato: elenco dei profili-persona con tipo (`generale|anime|bambini`), profilo
 *   attivo evidenziato e azione «Disconnetti» (il server revoca in best effort e cancella
 *   sempre il segreto locale con `deleteSecret`).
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
        {t("film.instanceLoading")}
      </div>
    );
  }
  if (!instanceId) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        {t("film.noInstance")}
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

    try {
      const res = await postFilmDisconnect(instanceId);
      if (!res.revoked && res.warning) {
        setNotice(res.warning);
      }
      await queryClient.invalidateQueries({ queryKey: keys.status });
    } catch (err) {
      setDisconnectError(
        err instanceof Error ? err.message : t("film.disconnectError"),
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const status = statusQuery.data;

  // Radice scorrevole allineata a Libri/Viaggi (`scroll-slim ... overflow-y-auto`):
  // il wrapper interno a flusso blocco impedisce al flex parent di comprimere le sezioni.
  // Niente `SectionHeader` interno perché il `PanelHeader` del Core mostra già «YACA».
  return (
    <div
      data-testid="film-panel-scroll"
      className="scroll-slim min-h-0 flex-1 overflow-y-auto bg-canvas"
    >
      <div className="space-y-4 px-4 py-4">
        {notice ? (
          <div
            role="status"
            className="border-l-2 border-accent pl-3 py-0.5 text-micro text-secondary"
          >
            {notice}
          </div>
        ) : null}

        {disconnectError ? <ErrorBanner message={disconnectError} /> : null}

        {statusQuery.isLoading && !status ? (
          <p className="py-2 text-meta text-secondary">
            {t("film.statusLoading")}
          </p>
        ) : null}

        {statusQuery.isError && !status ? (
          <QueryRetryState
            message={
              statusQuery.error instanceof Error
                ? statusQuery.error.message
                : t("film.statusErrorTitle")
            }
            onRetry={refreshStatus}
          />
        ) : null}

        {status?.status === "error" ? (
          <div className="space-y-3 border-t border-subtle pt-4">
            <ErrorBanner
              message={status.error ?? t("film.statusErrorTitle")}
            />
            <p className="text-micro text-secondary">
              {t("film.reconnectHint")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
                loading={statusQuery.isFetching}
                onClick={refreshStatus}
              >
                {t("film.retryButton")}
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
                    ? t("film.disconnectLoading")
                    : t("film.disconnectButton")}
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
            <p className="py-2 text-meta text-secondary">
              {t("film.memberReadOnly")}
            </p>
          )
        ) : null}

        {status?.status === "ok" && status.connected ? (
          <ConnectedView
            instanceId={instanceId}
            userId={userId}
            status={status}
            statusRefreshing={statusQuery.isFetching}
            statusError={
              statusQuery.isError
                ? statusQuery.error instanceof Error
                  ? statusQuery.error.message
                  : t("film.statusErrorTitle")
                : null
            }
            onRefreshStatus={refreshStatus}
            isOwner={isOwner}
            disconnecting={disconnecting}
            onDisconnect={() => void handleDisconnect()}
          />
        ) : null}
      </div>
    </div>
  );
}

interface ConnectedViewProps {
  instanceId: string;
  userId: string;
  status: FilmStatusDto;
  statusRefreshing: boolean;
  statusError: string | null;
  onRefreshStatus: () => void;
  isOwner: boolean;
  disconnecting: boolean;
  onDisconnect: () => void;
}

function ConnectedView({
  instanceId,
  userId,
  status,
  statusRefreshing,
  statusError,
  onRefreshStatus,
  isOwner,
  disconnecting,
  onDisconnect,
}: ConnectedViewProps) {
  const queryClient = useQueryClient();
  const keys = filmKeys(userId, instanceId);
  const [activeTab, setActiveTab] = useState<FilmPanelTab>("home");
  const [installOpen, setInstallOpen] = useState(false);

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
  const [yacaActionError, setYacaActionError] = useState<string | null>(null);
  const [yacaActionNotice, setYacaActionNotice] = useState<string | null>(null);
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
  const cureWriteQueue = useSerializedWriteQueue();
  const exploreWriteQueue = useSerializedWriteQueue();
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
    enabled: activeTab === "impostazioni" && installOpen,
    ...volatileQueryOptions,
  });

  const stremioAddonsQuery = useQuery<FilmStremioAddonsDto>({
    queryKey: keys.stremioAddons,
    queryFn: () => fetchFilmStremioAddons(instanceId),
    enabled: activeTab === "impostazioni",
    ...volatileQueryOptions,
  });

  const stremioProfilesQuery = useQuery<FilmStremioProfilesDto>({
    queryKey: keys.stremioProfiles,
    queryFn: () => fetchFilmStremioProfiles(instanceId),
    enabled: activeTab === "impostazioni",
    ...volatileQueryOptions,
  });

  const yacaAddonMutation = useMutation({
    mutationFn: (action: "installa" | "aggiorna") =>
      action === "installa"
        ? postFilmInstallYaca(instanceId)
        : postFilmUpdateYaca(instanceId),
    onMutate: () => {
      setYacaActionError(null);
      setYacaActionNotice(null);
    },
    onSuccess: async (res) => {
      const versione = res.versione ?? "—";
      if (res.azione === "installato") {
        setYacaActionNotice(t("film.yacaInstallSuccess", { versione }));
      } else if (res.versionePrecedente && res.versione) {
        setYacaActionNotice(
          t("film.yacaUpdateSuccess", {
            da: res.versionePrecedente,
            a: res.versione,
          }),
        );
      } else {
        setYacaActionNotice(t("film.yacaUpdateSuccessSingle", { versione }));
      }
      await queryClient.invalidateQueries({ queryKey: keys.stremioAddons });
    },
    onError: (err) => {
      setYacaActionError(
        err instanceof Error ? err.message : t("film.yacaActionError"),
      );
    },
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
    if (cureQuery.data && cureWriteQueue.getInFlight() === 0) {
      cureStateRef.current = {
        operazioni: cureQuery.data.operazioni,
        versione: cureQuery.data.versione,
      };
    }
  }, [cureQuery.data, cureWriteQueue]);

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
    cureWriteQueue.reset();
    exploreWriteQueue.reset();
    profileEpochRef.current += 1;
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
  }, [
    applyOptimisticExplore,
    applyOptimisticRows,
    clearCompileTimer,
    cureWriteQueue,
    exploreWriteQueue,
  ]);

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
        if (exploreWriteQueue.getInFlight() === 0) {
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
          message: t("film.compileConflictNotice"),
        });
      } else {
        setCompileBanner({
          phase: "error",
          message:
            err instanceof Error
              ? err.message
              : t("film.apiCompileError"),
        });
      }
      // In caso di fallimento la viva precedente resta attiva: ricarichiamo stato e righe
      // reali invece di mantenere uno stato ottimista non compilato.
      applyOptimisticRows(null);
      if (exploreWriteQueue.getInFlight() === 0) {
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
    exploreWriteQueue,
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
        setCuraNoticeError(t("film.curaLoadError"));
        return Promise.resolve(false);
      }

      setCuraNoticeError(null);
      setRestoreNotice(null);
      applyOptimisticRows(applyOptimistic(baseRows));

      const profileEpochAtEnqueue = profileEpochRef.current;

      return cureWriteQueue.enqueue(async (ctx): Promise<boolean> => {
        if (!mountedRef.current || profileEpochRef.current !== profileEpochAtEnqueue) {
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
            err instanceof Error ? err.message : t("film.curaSaveError");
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
          ctx.invalidate();
          applyOptimisticRows(null);
          if (
            err instanceof FilmApiError &&
            err.status === 409 &&
            err.code === "conflitto_versione"
          ) {
            clearCompileTimer();
            setCompileBanner({ phase: "idle" });
            setCuraNoticeError(t("film.curaConflictError"));
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: keys.cure }),
              queryClient.invalidateQueries({ queryKey: keys.state }),
              queryClient.invalidateQueries({ queryKey: keys.rows }),
            ]);
          } else {
            const message =
              err instanceof Error ? err.message : t("film.curaSaveError");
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
        }
      }, false);
    },
    [
      applyOptimisticRows,
      clearCompileTimer,
      cureWriteQueue,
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

      const profileEpochAtEnqueue = profileEpochRef.current;

      void exploreWriteQueue.enqueue(async (ctx) => {
        if (!mountedRef.current || profileEpochRef.current !== profileEpochAtEnqueue) {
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
            if (ctx.inFlightCount() === 1) {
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
          ctx.invalidate();
          applyOptimisticExplore(null);
          setExploreActionError(
            err instanceof Error ? err.message : t("film.exploreSaveError"),
          );
          await queryClient.invalidateQueries({ queryKey: keys.explore });
        }
      }, undefined);
    },
    [
      applyOptimisticExplore,
      exploreQuery.data,
      exploreWriteQueue,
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

  const profileActions = useFilmProfileActions({
    instanceId,
    userId,
    activeProfileId,
    onActiveProfileChanging: resetEditingState,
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
      setRestoreNotice(t("film.snapshotRestoreSuccess"));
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
          : t("film.snapshotRestoreError"),
      );
    },
  });

  const canEditRows = Boolean(cureQuery.data) && !restoreSnapshotMutation.isPending;

  const tabItems = [
    { id: "home" as const, label: t("film.tabHome"), icon: Home },
    { id: "esplora" as const, label: t("film.tabEsplora"), icon: Compass },
    { id: "impostazioni" as const, label: t("film.tabImpostazioni"), icon: Settings },
  ];

  return (
    <div className="space-y-4">
      <UnderlineTabs
        items={tabItems}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel={t("film.tabsAriaLabel")}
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
          <CompactProfileSelector
            profiles={profiles}
            activeProfileId={activeProfileId}
            switchingId={
              profileActions.activateMutation.isPending
                ? profileActions.activateMutation.variables ?? null
                : null
            }
            error={profileActions.switchError}
            notice={profileActions.profileNotice}
            onSelect={(profileId) => {
              if (profileActions.activateMutation.isPending) return;
              if (profileId === activeProfileId) return;
              profileActions.activateMutation.mutate(profileId);
            }}
            onManageProfiles={() => setActiveTab("impostazioni")}
          />

          <HomeAlertsBanner
            state={stateQuery.data}
            compileBanner={compileBanner}
            curaNoticeError={curaNoticeError}
          />

          {cureQuery.isError && !cureQuery.data ? (
            <QueryRetryState
              message={
                cureQuery.error instanceof Error
                  ? cureQuery.error.message
                  : t("film.curaLoadError")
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
        </div>
      ) : activeTab === "esplora" ? (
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
                <div className="pb-1">
                  <CompileBannerView compileBanner={compileBanner} />
                </div>
              ) : null
            }
            onToggle={handleToggleExplore}
            onMove={handleMoveExplore}
            onRetry={() => void exploreQuery.refetch({ cancelRefetch: false })}
          />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="film-panel-impostazioni"
          aria-labelledby="film-tab-impostazioni"
          className="space-y-4"
        >
          <ProfileSwitcherCard
            profiles={profiles}
            activeProfileId={activeProfileId}
            switchingId={
              profileActions.activateMutation.isPending
                ? profileActions.activateMutation.variables ?? null
                : null
            }
            error={profileActions.switchError ?? profileActions.linkStremioError}
            notice={profileActions.profileNotice}
            stremioProfiles={stremioProfilesQuery.data ?? null}
            linkingProfileId={profileActions.linkingProfileId}
            onOpenCreate={() => {
              profileActions.setCreateProfileError(null);
              profileActions.setCreateDialogOpen(true);
            }}
            onOpenRename={(profile) => {
              profileActions.setRenameProfileError(null);
              profileActions.setRenamingProfile(profile);
            }}
            onOpenDuplicate={(profile) => {
              profileActions.setDuplicateProfileError(null);
              profileActions.setDuplicatingProfile(profile);
            }}
            onOpenDelete={(profile) => {
              profileActions.setDeleteProfileError(null);
              profileActions.setDeletingProfile(profile);
            }}
            onLinkStremio={(profileId, stremioProfiloId) => {
              void profileActions.handleLinkStremio(profileId, stremioProfiloId);
            }}
          />

          <CreateProfileDialog
            open={profileActions.createDialogOpen}
            submitting={profileActions.createProfilePending}
            error={profileActions.createProfileError}
            onClose={() => {
              profileActions.setCreateDialogOpen(false);
              profileActions.setCreateProfileError(null);
            }}
            onSubmit={profileActions.handleCreateProfile}
          />

          <RenameProfileDialog
            profile={profileActions.renamingProfile}
            submitting={profileActions.renameProfilePending}
            error={profileActions.renameProfileError}
            onClose={() => {
              profileActions.setRenamingProfile(null);
              profileActions.setRenameProfileError(null);
            }}
            onSubmit={profileActions.handleRenameProfile}
          />

          <DuplicateProfileDialog
            profile={profileActions.duplicatingProfile}
            stremioProfiles={stremioProfilesQuery.data ?? null}
            submitting={profileActions.duplicateProfilePending}
            error={profileActions.duplicateProfileError}
            onClose={() => {
              profileActions.setDuplicatingProfile(null);
              profileActions.setDuplicateProfileError(null);
            }}
            onSubmit={profileActions.handleDuplicateProfile}
          />

          <DeleteProfileDialog
            profile={profileActions.deletingProfile}
            isActive={
              profileActions.deletingProfile !== null &&
              (activeProfileId !== null
                ? profileActions.deletingProfile.id === activeProfileId
                : profileActions.deletingProfile.attivo)
            }
            submitting={profileActions.deleteProfilePending}
            error={profileActions.deleteProfileError}
            onClose={() => {
              profileActions.setDeletingProfile(null);
              profileActions.setDeleteProfileError(null);
            }}
            onConfirm={profileActions.handleDeleteProfile}
          />

          <ConnectionStatusCard
            status={status}
            refreshing={statusRefreshing}
            error={statusError}
            onRefresh={onRefreshStatus}
          />

          <StateBannerCard
            query={stateQuery}
            compileBanner={compileBanner}
            curaNoticeError={curaNoticeError}
            onRetry={() => void stateQuery.refetch({ cancelRefetch: false })}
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

          <InstallCard
            open={installOpen}
            query={installQuery}
            addonQuery={stremioAddonsQuery}
            actionPending={
              yacaAddonMutation.isPending
                ? (yacaAddonMutation.variables ?? null)
                : null
            }
            actionNotice={yacaActionNotice}
            actionError={yacaActionError}
            onToggle={() => setInstallOpen((prev) => !prev)}
            onRetry={() => void installQuery.refetch({ cancelRefetch: false })}
            onRetryAddons={() =>
              void stremioAddonsQuery.refetch({ cancelRefetch: false })
            }
            onInstallYaca={() => {
              if (yacaAddonMutation.isPending) return;
              yacaAddonMutation.mutate("installa");
            }}
            onUpdateYaca={() => {
              if (yacaAddonMutation.isPending) return;
              yacaAddonMutation.mutate("aggiorna");
            }}
          />

          {isOwner ? (
            <section className="flex justify-end border-t border-subtle pt-4">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<LogOut className="h-3.5 w-3.5" />}
                loading={disconnecting}
                onClick={onDisconnect}
              >
                {disconnecting
                  ? t("film.disconnectLoading")
                  : t("film.disconnectButton")}
              </Button>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

