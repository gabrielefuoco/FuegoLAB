import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronRight, ListMusic, Music } from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import {
  Chip,
  ErrorBanner,
  ListRow,
  QueryRetryState,
  SearchField,
  SegmentedControl,
  SectionHeader,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  fetchCatalogItems,
  fetchCollectionItems,
  fetchCollections,
  fetchProposals,
  fetchYtmStatus,
  formatDay,
  formatDuration,
  mediaKeys,
  type MediaCollectionItemDto,
  type MediaItemDto,
  type MediaProposalDto,
  type YtmSessionStatus,
} from "./api";
import { proposalHeader, proposalSummary } from "./proposalLabels";
import { SessionPanel } from "./SessionPanel";
import { useActiveMediaInstance } from "./useActiveMediaInstance";

/**
 * Il pannello dell'agente **musica** (ticket 200): il **Catalogo** dell'istanza con la
 * ricerca (tutti i brani, non solo quelli dentro una raccolta), le raccolte con i loro
 * brani (titolo, artista, durata), la coda delle proposte in attesa — le stesse
 * `pending_actions` della card HITL in chat, cliccabili per aprire la chat — e la scheda
 * **Sessione** (impostazioni: stato vivo/morto e comando per rinnovarla, ticket 197).
 *
 * Il Catalogo è la prima scheda e quella che si apre: è la vista più utile (tutto il
 * catalogo, cercabile), mentre le Raccolte sono un sottoinsieme.
 *
 * Nella coda ci sono anche gli spunti che il `video` lascia al `musica`
 * (`media.music_proposal`, etichetta «Spunto dal video»): la riga apre la **chat del
 * video**, e il guscio ne ricava l'agente da `chat.agentId` (l'URL non nomina l'agente
 * quando c'è una chat: `shellPath` in `core/layout/shell.ts`).
 *
 * Con sessione morta un avviso chiaro sta in cima al pannello: i tool del musica si
 * fermano e non si riparano da soli.
 */

type MusicaTab = "catalog" | "collections" | "queue" | "session";

export function MusicaPanel() {
  const { instanceId, name, role, loading } = useActiveMediaInstance();
  if (loading) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        {t("media.instanceLoading")}
      </div>
    );
  }
  if (!instanceId) {
    return (
      <div className="space-y-2 px-4 py-5 text-meta text-secondary">
        {t("media.instanceMissing")}
      </div>
    );
  }
  return (
    <MusicaPanelView
      instanceId={instanceId}
      instanceName={name}
      role={role}
    />
  );
}

export interface MusicaPanelViewProps {
  instanceId: string;
  instanceName?: string | null;
  role?: string | null;
}

export function MusicaPanelView({
  instanceId,
  instanceName = null,
  role = "owner",
}: MusicaPanelViewProps) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const [tab, setTab] = useState<MusicaTab>("catalog");
  const tabAnimated = useChangedAfterMount(tab);
  const isOwner = role === "owner";

  const collectionsQuery = useQuery({
    queryKey: keys.collections,
    queryFn: () => fetchCollections(instanceId),
    ...volatileQueryOptions,
  });
  const itemsQuery = useQuery({
    queryKey: keys.items,
    queryFn: () => fetchCatalogItems(instanceId),
    ...volatileQueryOptions,
  });
  const proposalsQuery = useQuery({
    queryKey: keys.proposals,
    queryFn: () => fetchProposals(instanceId),
    ...volatileQueryOptions,
  });
  const statusQuery = useQuery<YtmSessionStatus>({
    queryKey: keys.ytmStatus,
    queryFn: () => fetchYtmStatus(instanceId),
    ...volatileQueryOptions,
    enabled: isOwner,
  });

  const collections = useMemo(
    () => collectionsQuery.data ?? [],
    [collectionsQuery.data],
  );
  const collectionQueries = useQueries({
    queries: collections.map((collection) => ({
      queryKey: keys.collectionItems(collection.id),
      queryFn: () => fetchCollectionItems(instanceId, collection.id),
      ...volatileQueryOptions,
    })),
  });
  const itemsByVideoId = useMemo(() => {
    const map = new Map<string, MediaItemDto>();
    for (const item of itemsQuery.data ?? []) map.set(item.videoId, item);
    return map;
  }, [itemsQuery.data]);

  const proposals = useMemo(
    () => proposalsQuery.data ?? [],
    [proposalsQuery.data],
  );
  const status = statusQuery.data;
  const sessionBroken =
    isOwner && (status?.state === "morta" || status?.state === "assente");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2.5 px-4 pt-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 truncate text-body font-semibold text-primary">
            <Music className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            {instanceName ?? t("media.panelMusica")}
          </h2>
        </div>
        {sessionBroken ? (
          <ErrorBanner
            size="sm"
            message={
              status?.state === "assente"
                ? t("media.sessionNotSetBanner")
                : t("media.sessionDeadBanner")
            }
          />
        ) : null}
        <SegmentedControl<MusicaTab>
          ariaLabel={t("media.panelMusica")}
          size="sm"
          fullWidth
          scrollable
          value={tab}
          onChange={setTab}
          options={[
            { value: "catalog", label: t("media.tabCatalog") },
            { value: "collections", label: t("media.tabCollections") },
            {
              value: "queue",
              label: t("media.tabQueue"),
              ...(proposals.length > 0
                ? { badge: String(proposals.length) }
                : {}),
            },
            { value: "session", label: t("media.tabSession") },
          ]}
        />
      </div>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto pt-3">
        <div key={tab} className={cn(tabAnimated && "motion-rise-fast")}>
          {tab === "catalog" ? <CatalogTab instanceId={instanceId} /> : null}
          {tab === "collections" ? (
            <CollectionsTab
              collectionsQuery={collectionsQuery}
              collections={collections}
              collectionQueries={collectionQueries}
              itemsByVideoId={itemsByVideoId}
            />
          ) : null}
          {tab === "queue" ? (
            <QueueTab
              instanceId={instanceId}
              proposalsQuery={proposalsQuery}
              proposals={proposals}
            />
          ) : null}
          {tab === "session" ? (
            <SessionPanel
              instanceId={instanceId}
              instanceName={instanceName}
              role={role}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Attesa fra l'ultimo tasto e la chiamata al server (ricerca del catalogo). */
const CATALOG_DEBOUNCE_MS = 250;

/**
 * La tab **Catalogo**: tutti i brani dell'istanza (`kind=music`), cercabili per titolo,
 * artisti o album. La ricerca è filtrata dal server (`q`, case-insensitive) e parte con
 * un debounce di 250 ms: niente richiesta a ogni tasto. Le righe sono di sola lettura.
 */
function CatalogTab({ instanceId }: { instanceId: string }) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
    }, CATALOG_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const catalogQuery = useQuery({
    queryKey: keys.catalog(debounced),
    queryFn: () =>
      fetchCatalogItems(instanceId, {
        kind: "music",
        ...(debounced ? { q: debounced } : {}),
        limit: 500,
      }),
    ...volatileQueryOptions,
  });
  const items = useMemo(
    () => catalogQuery.data ?? [],
    [catalogQuery.data],
  );

  return (
    <div className="space-y-3">
      <div className="px-4">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder={t("media.catalogSearchPlaceholder")}
          ariaLabel={t("media.catalogSearchAria")}
          clearAriaLabel={t("media.catalogSearchClearAria")}
          variant="bordered"
        />
      </div>

      {catalogQuery.isError && items.length === 0 ? (
        <div className="px-4">
          <ErrorBanner
            message={
              catalogQuery.error instanceof Error
                ? catalogQuery.error.message
                : t("media.loadError")
            }
          />
          <QueryRetryState
            message={t("media.loadError")}
            onRetry={() => void catalogQuery.refetch()}
          />
        </div>
      ) : catalogQuery.isLoading ? (
        <div
          role="status"
          aria-label={t("media.catalogLoading")}
          className="divide-y divide-subtle border-t border-subtle"
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
              <Skeleton className="h-3 w-10 shrink-0" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="px-4 py-6 text-center text-meta text-secondary">
          {debounced
            ? t("media.catalogNoResults", { query: debounced })
            : t("media.catalogEmpty")}
        </p>
      ) : (
        <ul className="border-t border-subtle">
          {items.map((item) => {
            const artists = item.artists.join(", ");
            const subtitle = [artists, item.album ?? ""]
              .filter((part) => part.length > 0)
              .join(" · ");
            const duration = formatDuration(item.durationMs);
            return (
              <li key={item.id}>
                <ListRow
                  title={item.title || t("media.trackUnknown")}
                  subtitle={subtitle.length > 0 ? subtitle : undefined}
                  trailing={
                    duration ? (
                      <span className="text-micro tabular-nums text-muted">
                        {duration}
                      </span>
                    ) : undefined
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CollectionsTab({
  collectionsQuery,
  collections,
  collectionQueries,
  itemsByVideoId,
}: {
  collectionsQuery: {
    isError: boolean;
    error: unknown;
    isFetching: boolean;
    refetch: () => unknown;
  };
  collections: Array<{
    id: string;
    name: string;
    remotePlaylistId: string | null;
    description: string | null;
  }>;
  collectionQueries: Array<{
    data?: MediaCollectionItemDto[];
    isLoading: boolean;
    isError: boolean;
  }>;
  itemsByVideoId: Map<string, MediaItemDto>;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (collectionsQuery.isError && collections.length === 0) {
    return (
      <div className="px-4">
        <ErrorBanner
          message={
            collectionsQuery.error instanceof Error
              ? collectionsQuery.error.message
              : t("media.loadError")
          }
        />
        <QueryRetryState
          message={t("media.loadError")}
          onRetry={() => void collectionsQuery.refetch()}
        />
      </div>
    );
  }

  if (collections.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-meta text-secondary">
        {t("media.collectionsEmpty")}
      </p>
    );
  }

  return (
    <ul className="divide-y divide-subtle border-t border-subtle">
      {collections.map((collection, index) => {
        const query = collectionQueries[index];
        const rows = query?.data ?? [];
        const count = query?.isLoading ? null : rows.length;
        const expanded = expandedId === collection.id;
        return (
          <li key={collection.id}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() =>
                setExpandedId((prev) =>
                  prev === collection.id ? null : collection.id,
                )
              }
              className="tap-target flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium text-primary">
                  {collection.name}
                </div>
                <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-micro text-secondary">
                  <span className="tabular-nums">
                    {count === null
                      ? "…"
                      : count === 1
                        ? t("media.collectionTrackSingular")
                        : t("media.collectionTracksCount", { count })}
                  </span>
                  {collection.remotePlaylistId ? (
                    <>
                      <Chip size="sm" tone="accent">
                        {t("media.youtubeMusicLinked")}
                      </Chip>
                      <span className="min-w-0 truncate font-mono text-micro text-muted">
                        {collection.remotePlaylistId}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
              <ChevronRight
                className={cn(
                  "h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                  expanded && "rotate-90",
                )}
                aria-hidden
              />
            </button>
            {expanded ? (
              <div className="motion-disclosure-in">
                <div className="motion-disclosure-inner bg-canvas px-4 pb-3">
                  {query?.isError ? (
                    <ErrorBanner size="sm" message={t("media.loadError")} />
                  ) : rows.length === 0 ? (
                    <p className="py-2 text-meta text-muted">
                      {t("media.collectionsEmpty")}
                    </p>
                  ) : (
                    <ul className="divide-y divide-subtle border-t border-subtle">
                      {rows.map((row) => {
                        const item = itemsByVideoId.get(row.videoId);
                        const artists = (item?.artists ?? []).join(", ");
                        const duration = formatDuration(item?.durationMs);
                        return (
                          <li
                            key={row.id}
                            className="flex min-h-11 min-w-0 items-center gap-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-meta font-medium text-primary">
                                {item?.title ?? t("media.trackUnknown")}
                              </div>
                              {artists ? (
                                <div className="truncate text-micro text-secondary">
                                  {artists}
                                </div>
                              ) : null}
                            </div>
                            {duration ? (
                              <span className="shrink-0 text-micro tabular-nums text-muted">
                                {duration}
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function QueueTab({
  instanceId,
  proposalsQuery,
  proposals,
}: {
  instanceId: string;
  proposalsQuery: {
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  proposals: MediaProposalDto[];
}) {
  const navigate = useNavigate();

  if (proposalsQuery.isError && proposals.length === 0) {
    return (
      <div className="px-3">
        <ErrorBanner
          message={
            proposalsQuery.error instanceof Error
              ? proposalsQuery.error.message
              : t("media.loadError")
          }
        />
        <QueryRetryState
          message={t("media.loadError")}
          onRetry={() => void proposalsQuery.refetch()}
        />
      </div>
    );
  }

  if (proposals.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-meta text-secondary">
        {t("media.queueEmpty")}
      </p>
    );
  }

  return (
    <>
      <SectionHeader
        title={t("media.tabQueue")}
        icon={<ListMusic className="h-3.5 w-3.5" />}
      />
      <ul className="divide-y divide-subtle">
        {proposals.map((proposal) => {
          const header = proposalHeader(proposal.actionType, proposal.payload);
          const summary = proposalSummary(proposal.payload);
          const date = formatDay(proposal.createdAt);
          return (
            <li key={proposal.id}>
              <button
                type="button"
                onClick={() =>
                  // La chat è quella che ha scritto la proposta: per uno spunto del video è
                  // la chat del `video`, e il guscio apre l'agente giusto da `chat.agentId`.
                  navigate(
                    `/media/i/${encodeURIComponent(instanceId)}/chat/${encodeURIComponent(proposal.chatId)}`,
                  )
                }
                aria-label={`${header.label}${summary ? `: ${summary}` : ""} — ${t("media.queueOpenChat")}`}
                className="group/row tap-target flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Chip size="sm" tone={header.tone}>
                      {header.label}
                    </Chip>
                    {date ? (
                      <span className="text-micro text-muted">{date}</span>
                    ) : null}
                  </div>
                  {summary ? (
                    <div className="mt-1 truncate text-meta text-secondary">
                      {summary}
                    </div>
                  ) : null}
                </div>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                  aria-hidden
                />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
