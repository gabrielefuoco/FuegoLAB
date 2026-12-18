import { useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Sparkles,
  Star,
} from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  ConfirmDeleteButton,
  ErrorBanner,
  FieldInput,
  IconButton,
  ListRow,
  QueryRetryState,
  SearchField,
  SegmentedControl,
  cn,
  useToast,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  briefingKeys,
  createSource,
  deleteSource,
  discoverFeed,
  fetchBriefingNow,
  fetchSources,
  updateSource,
  type BriefingSource,
  type BriefingSourceTier,
  type FeedDiscoveryResult,
} from "./api";
import {
  filterSources,
  formatBriefingDate,
  groupSourcesByTier,
} from "./briefingUtils";
import { useActiveBriefingInstance } from "./useActiveBriefingInstance";

/**
 * Il **pannello Fonti** del Briefing (ticket 187): la faccia dell'app.
 *
 * Le fonti sono dell'**istanza** attiva (`useActiveBriefingInstance`): nome, tipo
 * (RSS/YouTube), tier importante/normale (cambia in un click), attiva o sospesa, ultimo
 * fetch riuscito e stato dell'ultimo errore. «Aggiungi fonte» incolla un URL, la
 * **discovery** la fa il server (la stessa del tool `briefing_add_source`), poi si conferma
 * nome e tier. «Genera adesso» manda il messaggio al Curatore nella chat dell'istanza.
 *
 * Un elenco di 41 fonti in un pannello stretto non ci sta a memoria: ricerca + due gruppi
 * (Importanti, Normali). Su telefono il pannello è già una vista piena (lo fa la cornice)
 * e ogni comando ha il bersaglio touch da 44 px (`.tap-target`).
 */
export interface SourcesPanelProps {
  /** «Genera adesso»: la cornice manda il messaggio al Curatore e apre la chat. */
  onGenerateNow: () => void;
  /**
   * L'istanza di cui mostrare le fonti. La `RootComponent` non la passa: la risolve
   * `SourcesPanel` dal guscio (`useActiveBriefingInstance`). È una prop per i test, che
   * così non hanno bisogno di una sessione per montare il pannello.
   */
  instanceId?: string | null;
}

type DiscoveryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; result: FeedDiscoveryResult }
  | { status: "failed"; message: string };

/**
 * Il pannello Fonti **collegato al guscio**: l'istanza attiva si legge dalla route e
 * dalle istanze dell'app (come fa Viaggi), poi il contenuto è `SourcesPanelView`.
 */
export function SourcesPanel(props: SourcesPanelProps) {
  if (props.instanceId !== undefined) return <SourcesPanelView {...props} />;
  return <SourcesPanelConnected {...props} />;
}

function SourcesPanelConnected(props: SourcesPanelProps) {
  const { instanceId, loading } = useActiveBriefingInstance();
  return (
    <SourcesPanelView
      {...props}
      instanceId={instanceId}
      instanceLoading={loading}
    />
  );
}

export interface SourcesPanelViewProps extends SourcesPanelProps {
  /** `true` mentre la lista delle istanze sta arrivando (solo il guscio lo sa). */
  instanceLoading?: boolean;
}

/** Il contenuto del pannello: un'istanza già risolta e nient'altro che fonti. */
export function SourcesPanelView({
  onGenerateNow,
  instanceId = null,
  instanceLoading = false,
}: SourcesPanelViewProps) {
  const userId = useCurrentUserId();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const keys = briefingKeys(userId, instanceId ?? "nessuna-istanza");

  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addUrl, setAddUrl] = useState("");
  const [addName, setAddName] = useState("");
  const [addTier, setAddTier] = useState<BriefingSourceTier>("normal");
  const [discovery, setDiscovery] = useState<DiscoveryState>({ status: "idle" });
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<{
    important: boolean;
    normal: boolean;
  }>({ important: false, normal: false });
  const [toggledGroups, setToggledGroups] = useState<{
    important: boolean;
    normal: boolean;
  }>({ important: false, normal: false });
  const nonceRef = useRef(0);

  const toggleGroup = (group: "important" | "normal") => {
    setToggledGroups((prev) => (prev[group] ? prev : { ...prev, [group]: true }));
    setCollapsedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  };

  const sourcesQuery = useQuery<BriefingSource[]>({
    queryKey: keys.sources,
    queryFn: () => fetchSources(instanceId!),
    ...volatileQueryOptions,
    enabled: Boolean(instanceId),
  });
  const sources = useMemo(() => sourcesQuery.data ?? [], [sourcesQuery.data]);
  const visible = useMemo(() => filterSources(sources, search), [sources, search]);
  const groups = useMemo(() => groupSourcesByTier(visible), [visible]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: keys.sources });

  const resetAddForm = () => {
    setAddUrl("");
    setAddName("");
    setAddTier("normal");
    setDiscovery({ status: "idle" });
    setAddOpen(false);
  };

  const runDiscovery = async (event?: FormEvent) => {
    event?.preventDefault();
    const url = addUrl.trim();
    if (!url || !instanceId || discovery.status === "loading") return;
    nonceRef.current += 1;
    const nonce = nonceRef.current;
    setDiscovery({ status: "loading" });
    try {
      const result = await discoverFeed(url);
      if (nonce !== nonceRef.current) return;
      setDiscovery({ status: "done", result });
      if (result.ok) {
        setAddName(result.feed.title.slice(0, 200));
      }
    } catch (error) {
      if (nonce !== nonceRef.current) return;
      setDiscovery({
        status: "failed",
        message:
          error instanceof Error && error.message.trim()
            ? error.message
            : t("briefing.discoverFailed"),
      });
    }
  };

  const submitAdd = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!instanceId || adding) return;
    if (discovery.status !== "done" || !discovery.result.ok) return;
    const name = addName.trim();
    if (!name) return;
    setAdding(true);
    try {
      await createSource(instanceId, {
        name,
        url: discovery.result.feed.url,
        kind: discovery.result.feed.kind,
        tier: addTier,
      });
      showToast(t("briefing.added", { name }), "success");
      resetAddForm();
      await invalidate();
    } catch (error) {
      showToast(
        error instanceof Error && error.message.trim()
          ? error.message
          : t("briefing.addFailed"),
        "error",
      );
    } finally {
      setAdding(false);
    }
  };

  const refreshNow = async () => {
    if (!instanceId || refreshing) return;
    setRefreshing(true);
    try {
      const result = await fetchBriefingNow(instanceId);
      // I fallimenti si dicono: con 14 fonti YouTube in 503 il toast diceva solo
      // «Fonti aggiornate: 11 nuovi item» (QA UI 2026-12-18).
      const uno = result.totalInserted === 1;
      const unErrore = result.errors === 1;
      if (result.errors > 0) {
        const message =
          result.totalInserted > 0
            ? uno && unErrore
              ? t("briefing.refreshDonePartialOneOne")
              : uno
                ? t("briefing.refreshDonePartialOneError", { errors: result.errors })
                : unErrore
                  ? t("briefing.refreshDonePartialOneItem", { count: result.totalInserted })
                  : t("briefing.refreshDonePartial", {
                      count: result.totalInserted,
                      errors: result.errors,
                    })
            : unErrore
              ? t("briefing.refreshFailedSourcesOne")
              : t("briefing.refreshFailedSources", { errors: result.errors });
        showToast(message, result.totalInserted > 0 ? "info" : "error");
      } else {
        showToast(
          result.totalInserted > 0
            ? uno
              ? t("briefing.refreshDoneOne")
              : t("briefing.refreshDone", { count: result.totalInserted })
            : t("briefing.refreshNone"),
          "success",
        );
      }
      await invalidate();
    } catch (error) {
      showToast(
        error instanceof Error && error.message.trim()
          ? error.message
          : t("briefing.refreshFailed"),
        "error",
      );
    } finally {
      setRefreshing(false);
    }
  };

  const toggleTier = async (source: BriefingSource) => {
    if (!instanceId || busyId) return;
    const nextTier: BriefingSourceTier =
      source.tier === "important" ? "normal" : "important";
    setBusyId(source.id);
    try {
      await updateSource(instanceId, source.id, { tier: nextTier });
      await invalidate();
    } catch {
      showToast(t("briefing.updateFailed"), "error");
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = async (source: BriefingSource) => {
    if (!instanceId || busyId) return;
    setBusyId(source.id);
    try {
      await updateSource(instanceId, source.id, { active: !source.active });
      await invalidate();
    } catch {
      showToast(t("briefing.updateFailed"), "error");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (source: BriefingSource) => {
    if (!instanceId || busyId) return;
    if (confirmDeleteId !== source.id) {
      setConfirmDeleteId(source.id);
      return;
    }
    setBusyId(source.id);
    try {
      await deleteSource(instanceId, source.id);
      setConfirmDeleteId(null);
      showToast(t("briefing.deleted"), "info");
      await invalidate();
    } catch {
      showToast(t("briefing.deleteFailed"), "error");
    } finally {
      setBusyId(null);
    }
  };

  const found =
    discovery.status === "done" && discovery.result.ok
      ? discovery.result.feed
      : null;
  const discoveryError =
    discovery.status === "failed"
      ? discovery.message
      : discovery.status === "done" && !discovery.result.ok
        ? discovery.result.message
        : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <header className="relative z-10 shrink-0 space-y-3 bg-surface px-4 pb-3 pt-1 shadow-[var(--ui-bar-shadow)]">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="soft"
            size="sm"
            leadingIcon={<Sparkles className="h-3.5 w-3.5" />}
            onClick={onGenerateNow}
          >
            {t("briefing.generateNow")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            loading={refreshing}
            disabled={refreshing || sources.length === 0}
            onClick={() => void refreshNow()}
          >
            {refreshing ? t("briefing.refreshing") : t("briefing.refreshNow")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="h-3.5 w-3.5" />}
            aria-expanded={addOpen}
            onClick={() => {
              if (addOpen) resetAddForm();
              else setAddOpen(true);
            }}
          >
            {t("briefing.addSource")}
          </Button>
        </div>

        {addOpen ? (
          <div className="motion-disclosure-in">
            <div className="motion-disclosure-inner">
              <form
                onSubmit={(event) => void runDiscovery(event)}
                className="space-y-2 rounded-control bg-elevated p-3"
                aria-label={t("briefing.addSourceTitle")}
              >
                <FieldInput
                  label={t("briefing.urlLabel")}
                  surface="surface"
                  type="url"
                  inputMode="url"
                  autoFocus
                  placeholder={t("briefing.urlPlaceholder")}
                  value={addUrl}
                  onChange={(event) => {
                    setAddUrl(event.target.value);
                    // Un URL nuovo invalida la discovery precedente: si ricomincia.
                    if (discovery.status !== "idle") setDiscovery({ status: "idle" });
                  }}
                  aria-label={t("briefing.urlAria")}
                  className="tap-target w-full"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={discovery.status === "loading"}
                  disabled={!addUrl.trim()}
                  fullWidth
                >
                  {discovery.status === "loading"
                    ? t("briefing.discovering")
                    : t("briefing.discover")}
                </Button>

                {discoveryError ? <ErrorBanner size="sm" message={discoveryError} /> : null}

                {found ? (
                  <div className="motion-rise-fast space-y-2 border-t border-subtle pt-2">
                    <p className="text-meta text-secondary">
                      {t("briefing.feedFound", {
                        title: found.title || found.url,
                      })}
                      {" · "}
                      {t("briefing.feedMeta", {
                        kind:
                          found.kind === "youtube"
                            ? t("briefing.kindYoutube")
                            : t("briefing.kindRss"),
                        items: found.items,
                      })}
                      {found.latestPublishedAt
                        ? ` · ${t("briefing.feedLatest", {
                            date: formatBriefingDate(found.latestPublishedAt) ?? "",
                          })}`
                        : null}
                    </p>
                    <FieldInput
                      label={t("briefing.nameLabel")}
                      surface="surface"
                      value={addName}
                      onChange={(event) => setAddName(event.target.value)}
                      aria-label={t("briefing.nameAria")}
                      maxLength={200}
                      className="tap-target w-full"
                    />
                    <div className="space-y-1">
                      <span className="block text-meta text-secondary">
                        {t("briefing.tierLabel")}
                      </span>
                      <SegmentedControl
                        ariaLabel={t("briefing.tierLabel")}
                        size="sm"
                        fullWidth
                        semantics="toggle"
                        value={addTier}
                        onChange={(value: string) =>
                          setAddTier(value as BriefingSourceTier)
                        }
                        options={[
                          { value: "normal", label: t("briefing.tierNormal") },
                          { value: "important", label: t("briefing.tierImportant") },
                        ]}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={adding}
                        disabled={!addName.trim()}
                        onClick={() => void submitAdd()}
                        fullWidth
                      >
                        {adding ? t("briefing.adding") : t("briefing.confirmAdd")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={resetAddForm}
                      >
                        {t("common.cancel")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </form>
            </div>
          </div>
        ) : null}

        {sources.length > 0 ? (
          <SearchField
            variant="pill"
            value={search}
            onChange={setSearch}
            placeholder={t("briefing.searchPlaceholder")}
            ariaLabel={t("briefing.searchAria")}
            clearAriaLabel={t("common.clearSearch")}
          />
        ) : null}
      </header>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {instanceLoading || sourcesQuery.isLoading ? (
          <div
            role="status"
            aria-label={t("briefing.loading")}
            className="divide-y divide-subtle"
          >
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
                <Skeleton className="h-7 w-20 rounded-pill" />
              </div>
            ))}
          </div>
        ) : sourcesQuery.isError ? (
          <QueryRetryState
            message={t("briefing.loadError")}
            onRetry={() => void sourcesQuery.refetch()}
          />
        ) : sources.length === 0 ? (
          <p className="px-6 py-10 text-center text-meta text-secondary">
            {t("briefing.empty")}
          </p>
        ) : visible.length === 0 ? (
          <p className="px-6 py-10 text-center text-meta text-secondary">
            {t("briefing.emptySearch")}
          </p>
        ) : (
          <>
            {groups.important.length > 0 ? (
              <section aria-label={t("briefing.tierImportant")}>
                <button
                  type="button"
                  aria-expanded={!collapsedGroups.important}
                  onClick={() => toggleGroup("important")}
                  className="tap-target flex w-full items-center justify-between border-b border-subtle bg-surface/60 px-4 py-2 text-left text-micro font-semibold uppercase tracking-wider text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60 hover:text-primary"
                >
                  <span>
                    {t("briefing.groupImportant", {
                      count: groups.important.length,
                    })}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                      collapsedGroups.important && "-rotate-90",
                    )}
                    aria-hidden="true"
                  />
                </button>
                {!collapsedGroups.important ? (
                  <div className={toggledGroups.important ? "motion-disclosure-in" : undefined}>
                    <div className={toggledGroups.important ? "motion-disclosure-inner" : undefined}>
                      {groups.important.map((source) => (
                        <SourceRow
                          key={source.id}
                          source={source}
                          busy={busyId === source.id}
                          confirmingDelete={confirmDeleteId === source.id}
                          onToggleTier={() => void toggleTier(source)}
                          onToggleActive={() => void toggleActive(source)}
                          onDelete={() => void confirmDelete(source)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}
            {groups.normal.length > 0 ? (
              <section aria-label={t("briefing.tierNormal")}>
                <button
                  type="button"
                  aria-expanded={!collapsedGroups.normal}
                  onClick={() => toggleGroup("normal")}
                  className="tap-target flex w-full items-center justify-between border-b border-subtle bg-surface/60 px-4 py-2 text-left text-micro font-semibold uppercase tracking-wider text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60 hover:text-primary"
                >
                  <span>
                    {t("briefing.groupNormal", {
                      count: groups.normal.length,
                    })}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                      collapsedGroups.normal && "-rotate-90",
                    )}
                    aria-hidden="true"
                  />
                </button>
                {!collapsedGroups.normal ? (
                  <div className={toggledGroups.normal ? "motion-disclosure-in" : undefined}>
                    <div className={toggledGroups.normal ? "motion-disclosure-inner" : undefined}>
                      {groups.normal.map((source) => (
                        <SourceRow
                          key={source.id}
                          source={source}
                          busy={busyId === source.id}
                          confirmingDelete={confirmDeleteId === source.id}
                          onToggleTier={() => void toggleTier(source)}
                          onToggleActive={() => void toggleActive(source)}
                          onDelete={() => void confirmDelete(source)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function SourceRow({
  source,
  busy,
  confirmingDelete,
  onToggleTier,
  onToggleActive,
  onDelete,
}: {
  source: BriefingSource;
  busy: boolean;
  confirmingDelete: boolean;
  onToggleTier: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}) {
  const important = source.tier === "important";
  const lastFetch = formatBriefingDate(source.lastFetchAt);
  const lastErrorAt = formatBriefingDate(source.lastErrorAt);
  const kindLabel =
    source.kind === "youtube" ? t("briefing.kindYoutube") : t("briefing.kindRss");
  const tierLabel = important
    ? t("briefing.tierImportant")
    : t("briefing.tierNormal");

  return (
    <ListRow
      className={cn(
        // `flex-wrap` + `basis-56`: a 390px i tre comandi a destra (tier, occhio, cestino)
        // prendevano 190px e il nome della fonte restava con 150px — «Simon Willison's …».
        // Con la base di 224px i comandi vanno a capo e il nome ha tutta la riga.
        "flex-wrap transition-[opacity,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/50",
        busy && "opacity-60",
      )}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-body font-medium text-primary">
            {source.name}
          </span>
          <Chip size="sm" tone="accent">
            {kindLabel}
          </Chip>
          {source.category ? <Chip size="sm">{source.category}</Chip> : null}
          <Chip size="sm" tone={source.active ? "neutral" : "danger"}>
            {source.active ? t("briefing.active") : t("briefing.paused")}
          </Chip>
        </div>
        <p className="mt-1 text-meta text-secondary">
          {lastFetch
            ? t("briefing.lastFetch", { date: lastFetch })
            : t("briefing.neverFetched")}
        </p>
        {source.lastError ? (
          <p role="status" className="mt-1 break-words text-meta text-danger">
            {source.lastErrorAt && lastErrorAt
              ? t("briefing.lastError", {
                  date: lastErrorAt,
                  message: source.lastError,
                })
              : t("briefing.lastErrorNoDate", { message: source.lastError })}
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleTier}
          aria-pressed={important}
          aria-label={t("briefing.tierAria", {
            name: source.name,
            tier: tierLabel,
          })}
          className={cn(
            "tap-target inline-flex h-8 items-center gap-1 rounded-pill px-3 text-micro font-medium transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98]",
            important
              ? "bg-accent-soft text-accent hover:bg-accent hover:text-accent-fg"
              : "bg-elevated text-secondary hover:text-primary",
          )}
        >
          <Star
            className={important ? "h-3.5 w-3.5 fill-current" : "h-3.5 w-3.5"}
            aria-hidden
          />
          {tierLabel}
        </button>
        <IconButton
          size="sm"
          variant={source.active ? "soft" : "ghost"}
          className="tap-target-square"
          aria-pressed={source.active}
          aria-label={t("briefing.toggleActiveAria", { name: source.name })}
          onClick={onToggleActive}
        >
          {source.active ? (
            <Eye className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <EyeOff className="h-3.5 w-3.5" aria-hidden />
          )}
        </IconButton>
        <ConfirmDeleteButton
          confirming={confirmingDelete}
          onTrigger={onDelete}
          label={t("briefing.deleteAria", { name: source.name })}
          confirmLabel={t("common.confirmDelete")}
        />
      </div>
    </ListRow>
  );
}
