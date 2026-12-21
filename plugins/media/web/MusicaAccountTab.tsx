import { useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  ListMusic,
  MoreHorizontal,
  Music,
  Plus,
  Users,
} from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, QueryRetryState, cn } from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  ActionMenuButton,
  SessionBrokenCard,
  ThumbnailImage,
  playlistPrivacyMeta,
  type ActionMenuItem,
} from "./AccountShared";
import {
  fetchAccountHistory,
  fetchAccountLikedSongs,
  fetchAccountPlaylists,
  fetchAccountStatus,
  fetchAccountSubscriptions,
  isSessionAuthError,
  mediaKeys,
  retryUnlessSessionError,
  type MediaAccountPlaylist,
  type MediaAccountStatus,
  type MediaAccountTrack,
} from "./api";
import { useMediaDraft } from "./mediaDraftContext";

export interface MusicaAccountTabProps {
  instanceId: string;
  instanceName?: string | null;
  isOwner: boolean;
  onOpenSession: () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t("media.loadError");
}

function statusDotClass(state: MediaAccountStatus["music"]["state"] | undefined): string {
  if (state === "viva") return "bg-success";
  if (state === "morta") return "bg-danger";
  return "bg-muted";
}

function musicStatusText(status: MediaAccountStatus["music"]): string {
  if (status.state === "viva") return t("media.accountMusicActive");
  if (status.state === "morta") return t("media.accountMusicDead");
  return t("media.accountMusicAbsent");
}

function videoStatusText(status: MediaAccountStatus["video"]): string {
  if (status.state === "viva") return t("media.accountVideoConnected");
  if (status.state === "morta") return t("media.accountVideoDead");
  return t("media.accountVideoAbsent");
}

function normalizeThumbnailKey(src: string): string {
  const hashIdx = src.indexOf("#");
  const withoutHash = hashIdx >= 0 ? src.slice(0, hashIdx) : src;
  const queryIdx = withoutHash.indexOf("?");
  const pathPart = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const queryPart = queryIdx >= 0 ? withoutHash.slice(queryIdx) : "";

  const normalizedPath = pathPart
    // Parametri Google FIFE in coda al path (`=s192`, `=w226-h226-l90-rj`, ...)
    .replace(/=[^/]+$/, "")
    // Varianti di taglia nel nome file (`-s192`, `-192.png`, `-576.png`)
    .replace(
      /(?:-s\d{2,5}|-\d{3,5})(\.[a-z0-9]{2,5})?$/i,
      (_match, ext: string | undefined) => ext ?? "",
    );

  return `${normalizedPath}${queryPart}`;
}

function thumbnailSizeHint(src: string): number {
  const match = src.match(
    /(?:=[swh](\d{2,5})|-s(\d{2,5})|-(\d{3,5})(?:\.[a-z0-9]{2,5})?)(?:[^/?#]*)?(?:[?#].*)?$/i,
  );
  if (!match) return 0;
  return Number.parseInt(match[1] ?? match[2] ?? match[3] ?? "0", 10) || 0;
}

/** Deduplica per immagine base, preferendo la variante a risoluzione maggiore. */
export function dedupePlaylistThumbnails(thumbnails: readonly string[]): string[] {
  const chosen: Array<{ key: string; src: string; size: number }> = [];
  const indexByKey = new Map<string, number>();

  for (const raw of thumbnails) {
    const src = raw.trim();
    if (!src) continue;
    const key = normalizeThumbnailKey(src);
    const size = thumbnailSizeHint(src);
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      indexByKey.set(key, chosen.length);
      chosen.push({ key, src, size });
    } else if (size > chosen[existingIdx]!.size) {
      chosen[existingIdx] = { key, src, size };
    }
  }

  return chosen.map((entry) => entry.src);
}

function PlaylistMosaic({ thumbnails }: { thumbnails: string[] }) {
  const urls = dedupePlaylistThumbnails(thumbnails).slice(0, 4);

  if (urls.length <= 1) {
    return (
      <div className="aspect-square overflow-hidden rounded-control bg-elevated">
        <ThumbnailImage
          src={urls[0] ?? null}
          alt=""
          fallback={<Music className="h-7 w-7 opacity-50" aria-hidden />}
          className="h-full w-full"
        />
      </div>
    );
  }

  if (urls.length === 2) {
    return (
      <div className="grid aspect-square grid-cols-2 grid-rows-1 gap-0.5 overflow-hidden rounded-control bg-elevated">
        {urls.map((src, idx) => (
          <ThumbnailImage
            key={`${src}-${idx}`}
            src={src}
            alt=""
            fallback={<Music className="h-5 w-5 opacity-50" aria-hidden />}
            className="h-full w-full"
          />
        ))}
      </div>
    );
  }

  if (urls.length === 3) {
    return (
      <div className="grid aspect-square grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-control bg-elevated">
        <ThumbnailImage
          src={urls[0]}
          alt=""
          fallback={<Music className="h-5 w-5 opacity-50" aria-hidden />}
          className="row-span-2 h-full w-full"
        />
        {urls.slice(1).map((src, idx) => (
          <ThumbnailImage
            key={`${src}-${idx}`}
            src={src}
            alt=""
            fallback={<Music className="h-4 w-4 opacity-50" aria-hidden />}
            className="h-full w-full"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="grid aspect-square grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-control bg-elevated">
      {urls.map((src, idx) => (
        <ThumbnailImage
          key={`${src}-${idx}`}
          src={src}
          alt=""
          fallback={<Music className="h-4 w-4 opacity-50" aria-hidden />}
          className="h-full w-full"
        />
      ))}
    </div>
  );
}

function TrackRailCard({
  track,
  onAddToPlaylist,
}: {
  track: MediaAccountTrack;
  onAddToPlaylist: (track: MediaAccountTrack) => void;
}) {
  const artists = track.artists.join(", ");
  return (
    <article className="w-32 shrink-0 snap-start space-y-1.5">
      <div className="relative">
        <ThumbnailImage
          src={track.thumbUrl}
          alt={track.title}
          fallback={<Music className="h-7 w-7" aria-hidden />}
          className="h-32 w-32 rounded-card shadow-soft"
        />
        <ActionMenuButton
          variant="surface"
          ariaLabel={t("media.accountTrackMenuAria", { title: track.title })}
          className="absolute right-1.5 top-1.5"
          items={[
            {
              label: t("media.accountTrackAddToPlaylist"),
              onSelect: () => onAddToPlaylist(track),
            },
          ]}
        />
      </div>
      <div className="min-w-0">
        <div className="line-clamp-2 text-meta font-medium leading-tight text-primary">
          {track.title}
        </div>
        {artists ? (
          <div className="mt-0.5 truncate text-micro text-muted">{artists}</div>
        ) : null}
      </div>
    </article>
  );
}

function PlaylistCard({
  playlist,
  menuItems,
}: {
  playlist: MediaAccountPlaylist;
  menuItems: ActionMenuItem[];
}) {
  const privacy = playlistPrivacyMeta(playlist.privacy);
  const countLabel =
    playlist.itemCount === 1
      ? t("media.accountPlaylistTrackSingular")
      : t("media.accountPlaylistTracksCount", { count: playlist.itemCount });

  return (
    <article className="relative flex flex-col rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle">
      <div className="relative">
        <PlaylistMosaic thumbnails={playlist.thumbnails} />
        {menuItems.length > 0 ? (
          <ActionMenuButton
            variant="surface"
            icon={<MoreHorizontal className="h-3.5 w-3.5" aria-hidden />}
            ariaLabel={t("media.accountPlaylistMenuAria", {
              title: playlist.title,
            })}
            className="absolute right-1.5 top-1.5"
            items={menuItems}
          />
        ) : null}
      </div>
      <div className="mt-2 truncate text-meta font-medium text-primary">
        {playlist.title}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-micro text-muted">
        <span className="tabular-nums">{countLabel}</span>
        {privacy ? (
          <Chip size="sm" tone={privacy.tone}>
            {privacy.label}
          </Chip>
        ) : null}
      </div>
    </article>
  );
}

export function MusicaAccountTab({
  instanceId,
  instanceName = null,
  isOwner,
  onOpenSession,
}: MusicaAccountTabProps) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const openDraft = useMediaDraft();

  const accountQuery = useQuery({
    queryKey: keys.account,
    queryFn: () => fetchAccountStatus(instanceId),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const playlistsQuery = useQuery({
    queryKey: keys.accountPlaylists,
    queryFn: () => fetchAccountPlaylists(instanceId),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const likedQuery = useQuery({
    queryKey: keys.accountLikedSongs,
    queryFn: () => fetchAccountLikedSongs(instanceId, 20),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const subsQuery = useQuery({
    queryKey: keys.accountSubscriptions,
    queryFn: () => fetchAccountSubscriptions(instanceId),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const historyQuery = useQuery({
    queryKey: keys.accountHistory,
    queryFn: () => fetchAccountHistory(instanceId, 20),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const account = accountQuery.data;
  const displayName =
    account?.music.accountName?.trim() ||
    instanceName?.trim() ||
    t("media.accountFallbackName");
  const initial = displayName.charAt(0).toUpperCase() || "A";

  const sessionAuthFailure = [
    accountQuery.error,
    playlistsQuery.error,
    likedQuery.error,
    subsQuery.error,
    historyQuery.error,
  ].find((err) => isSessionAuthError(err));

  const sessionStateBroken =
    isOwner &&
    (account?.music.state === "morta" || account?.music.state === "assente");

  const showSessionBanner = Boolean(sessionAuthFailure) || sessionStateBroken;

  const playlists = playlistsQuery.data ?? [];
  const likedSongs = likedQuery.data ?? [];
  const subscriptions = subsQuery.data ?? [];
  const history = historyQuery.data ?? [];

  const handleAddTrackDraft = (track: MediaAccountTrack) => {
    openDraft(t("media.draftAddTrackToPlaylist", { title: track.title }));
  };

  return (
    <div className="space-y-5 px-4 pb-6">
      {/* Card stato account */}
      {accountQuery.isLoading ? (
        <div
          role="status"
          aria-label={t("media.accountLoading")}
          className="flex items-center gap-3 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle"
        >
          <Skeleton className="h-10 w-10 rounded-control shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ) : accountQuery.isError && !isSessionAuthError(accountQuery.error) ? (
        <QueryRetryState
          message={errorMessage(accountQuery.error)}
          onRetry={() => void accountQuery.refetch()}
        />
      ) : account ? (
        <div className="flex items-center gap-3 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
          <div
            aria-hidden="true"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-accent text-title font-medium text-accent-on"
          >
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium text-primary">
              {displayName}
            </div>
            <div className="mt-0.5 flex items-start gap-1.5 text-micro leading-snug text-secondary">
              <span
                className={cn(
                  "mt-1 inline-block h-2 w-2 shrink-0 rounded-badge",
                  statusDotClass(account.music.state),
                )}
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">
                {musicStatusText(account.music)} · {videoStatusText(account.video)}
              </span>
            </div>
          </div>
          {isOwner ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSession}
              className="shrink-0"
            >
              {t("media.accountManage")}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Stato sessione assente / scaduta (409/503 o state morta/assente) */}
      {showSessionBanner ? (
        <SessionBrokenCard
          message={
            sessionAuthFailure instanceof Error
              ? sessionAuthFailure.message
              : undefined
          }
          instanceId={instanceId}
          onOpenSession={isOwner ? onOpenSession : undefined}
          onRetry={() => {
            void accountQuery.refetch();
            void playlistsQuery.refetch();
            void likedQuery.refetch();
            void subsQuery.refetch();
            void historyQuery.refetch();
          }}
        />
      ) : null}

      {/* Piaciuti in musica */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-meta font-medium text-primary">
            {t("media.accountLikedSongsTitle")}
          </h3>
        </div>
        {likedQuery.isLoading ? (
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} className="w-32 shrink-0 space-y-1.5">
                <Skeleton className="h-32 w-32 rounded-card" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : likedQuery.isError ? (
          isSessionAuthError(likedQuery.error) ? null : (
            <QueryRetryState
              message={errorMessage(likedQuery.error)}
              onRetry={() => void likedQuery.refetch()}
            />
          )
        ) : likedSongs.length === 0 ? (
          <p className="text-meta text-muted">{t("media.accountLikedSongsEmpty")}</p>
        ) : (
          <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 no-scrollbar">
            {likedSongs.map((track) => (
              <TrackRailCard
                key={track.videoId}
                track={track}
                onAddToPlaylist={handleAddTrackDraft}
              />
            ))}
          </div>
        )}
      </section>

      {/* Playlist del tuo account */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-meta font-medium text-primary">
            {t("media.accountPlaylistsTitle")}
          </h3>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openDraft(t("media.draftCreatePlaylist"))}
          >
            {t("media.accountPlaylistNewLink")}
          </Button>
        </div>

        {playlistsQuery.isLoading ? (
          <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-3">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="space-y-2 rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle"
              >
                <Skeleton className="aspect-square w-full rounded-control" />
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : playlistsQuery.isError ? (
          isSessionAuthError(playlistsQuery.error) ? null : (
            <QueryRetryState
              message={errorMessage(playlistsQuery.error)}
              onRetry={() => void playlistsQuery.refetch()}
            />
          )
        ) : (
          <div className="space-y-2">
            {playlists.length === 0 ? (
              <p className="text-meta text-muted">
                {t("media.accountPlaylistsEmpty")}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-3">
              {playlists.map((playlist) => {
                const items: ActionMenuItem[] = playlist.editable
                  ? [
                      {
                        label: t("media.accountActionRename"),
                        onSelect: () =>
                          openDraft(
                            t("media.draftRenamePlaylist", {
                              title: playlist.title,
                            }),
                          ),
                      },
                      {
                        label: t("media.accountActionPrivacy"),
                        onSelect: () =>
                          openDraft(
                            t("media.draftChangePrivacy", {
                              title: playlist.title,
                            }),
                          ),
                      },
                      {
                        label: t("media.accountActionAddTracks"),
                        onSelect: () =>
                          openDraft(
                            t("media.draftAddTracksToPlaylist", {
                              title: playlist.title,
                            }),
                          ),
                      },
                      {
                        label: t("media.accountActionDelete"),
                        danger: true,
                        onSelect: () =>
                          openDraft(
                            t("media.draftDeletePlaylist", {
                              title: playlist.title,
                            }),
                          ),
                      },
                    ]
                  : [];

                return (
                  <PlaylistCard
                    key={playlist.id}
                    playlist={playlist}
                    menuItems={items}
                  />
                );
              })}

              <button
                type="button"
                onClick={() => openDraft(t("media.draftCreatePlaylist"))}
                className="tap-target flex min-h-36 flex-col items-center justify-center gap-1 rounded-card border border-dashed border-strong p-3 text-center text-meta text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden />
                <span>{t("media.accountPlaylistCreateCard")}</span>
                <span className="text-micro text-muted">
                  {t("media.accountPlaylistCreateHint")}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Canali iscritti */}
      <section className="space-y-2">
        <h3 className="text-meta font-medium text-primary">
          {t("media.accountSubscriptionsTitle")}
        </h3>
        {subsQuery.isLoading ? (
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
                <Skeleton className="h-12 w-12 rounded-control" />
                <Skeleton className="h-2.5 w-12" />
              </div>
            ))}
          </div>
        ) : subsQuery.isError ? (
          isSessionAuthError(subsQuery.error) ? null : (
            <QueryRetryState
              message={errorMessage(subsQuery.error)}
              onRetry={() => void subsQuery.refetch()}
            />
          )
        ) : subscriptions.length === 0 ? (
          <p className="text-meta text-muted">
            {t("media.accountSubscriptionsEmpty")}
          </p>
        ) : (
          <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 no-scrollbar">
            {subscriptions.map((sub) => (
              <div
                key={sub.channelId}
                className="flex w-16 shrink-0 flex-col items-center gap-1.5"
              >
                <ThumbnailImage
                  src={sub.thumbUrl}
                  alt={sub.name}
                  fallback={<Users className="h-5 w-5" aria-hidden />}
                  className="h-12 w-12 rounded-control shadow-soft"
                />
                <span className="line-clamp-2 text-center text-micro leading-tight text-secondary">
                  {sub.name}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Ultimi ascolti / Cronologia */}
      <section className="space-y-2">
        <h3 className="text-meta font-medium text-primary">
          {t("media.accountHistoryTitle")}
        </h3>
        {historyQuery.isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex items-center gap-3 rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle"
              >
                <Skeleton className="h-10 w-10 rounded-control shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : historyQuery.isError ? (
          isSessionAuthError(historyQuery.error) ? null : (
            <QueryRetryState
              message={errorMessage(historyQuery.error)}
              onRetry={() => void historyQuery.refetch()}
            />
          )
        ) : history.length === 0 ? (
          <p className="text-meta text-muted">{t("media.accountHistoryEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {history.map((item, idx) => {
              const subtitle = [item.artists.join(", "), item.album ?? ""]
                .filter((part) => part.length > 0)
                .join(" · ");
              return (
                <li
                  key={`${item.videoId}-${idx}`}
                  className="flex items-center gap-3 rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle"
                >
                  <ThumbnailImage
                    src={item.thumbUrl}
                    alt={item.title}
                    fallback={<ListMusic className="h-4 w-4" aria-hidden />}
                    className="h-10 w-10 shrink-0 rounded-control"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-meta font-medium text-primary">
                      {item.title}
                    </div>
                    {subtitle ? (
                      <div className="truncate text-micro text-muted">
                        {subtitle}
                      </div>
                    ) : null}
                  </div>
                  <ActionMenuButton
                    ariaLabel={t("media.accountTrackMenuAria", {
                      title: item.title,
                    })}
                    items={[
                      {
                        label: t("media.accountTrackAddToPlaylist"),
                        onSelect: () => handleAddTrackDraft(item),
                      },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
