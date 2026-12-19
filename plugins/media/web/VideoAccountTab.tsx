import { useQuery } from "@tanstack/react-query";
import { Video as VideoIcon } from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { QueryRetryState } from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  ActionMenuButton,
  SessionBrokenCard,
  ThumbnailImage,
  type ActionMenuItem,
} from "./AccountShared";
import {
  fetchAccountStatus,
  fetchAccountVideoHistory,
  fetchAccountVideoLiked,
  fetchAccountWatchLater,
  isSessionAuthError,
  mediaKeys,
  retryUnlessSessionError,
  type MediaAccountVideo,
} from "./api";
import { useMediaDraft } from "./mediaDraftContext";

export interface VideoAccountTabProps {
  instanceId: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t("media.loadError");
}

function VideoAccountList({
  items,
  isLoading,
  isError,
  error,
  emptyLabel,
  onRetry,
  buildMenuItems,
}: {
  items: MediaAccountVideo[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  emptyLabel: string;
  onRetry: () => void;
  buildMenuItems: (item: MediaAccountVideo) => ActionMenuItem[];
}) {
  if (isLoading) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle"
          >
            <Skeleton className="aspect-video w-24 shrink-0 rounded-control" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (isError) {
    if (isSessionAuthError(error)) return null;
    return <QueryRetryState message={errorMessage(error)} onRetry={onRetry} />;
  }

  if (items.length === 0) {
    return <p className="text-meta text-muted">{emptyLabel}</p>;
  }

  return (
    <ul className="space-y-2">
      {items.map((video) => (
        <li
          key={video.videoId}
          className="flex items-center gap-3 rounded-card bg-surface p-2.5 shadow-soft ring-1 ring-subtle"
        >
          <ThumbnailImage
            src={video.thumbUrl}
            alt={video.title}
            fallback={<VideoIcon className="h-4 w-4" aria-hidden />}
            className="aspect-video w-24 shrink-0 rounded-control"
          />
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2 text-meta font-medium leading-tight text-primary">
              {video.title}
            </div>
            {video.channelTitle ? (
              <div className="mt-0.5 truncate text-micro text-muted">
                {video.channelTitle}
              </div>
            ) : null}
          </div>
          <ActionMenuButton
            ariaLabel={t("media.accountVideoMenuAria", { title: video.title })}
            items={buildMenuItems(video)}
          />
        </li>
      ))}
    </ul>
  );
}

export function VideoAccountTab({ instanceId }: VideoAccountTabProps) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const openDraft = useMediaDraft();

  const accountQuery = useQuery({
    queryKey: keys.account,
    queryFn: () => fetchAccountStatus(instanceId),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const likedQuery = useQuery({
    queryKey: keys.accountVideoLiked,
    queryFn: () => fetchAccountVideoLiked(instanceId, 20),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const watchLaterQuery = useQuery({
    queryKey: keys.accountWatchLater,
    queryFn: () => fetchAccountWatchLater(instanceId, 20),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const historyQuery = useQuery({
    queryKey: keys.accountVideoHistory,
    queryFn: () => fetchAccountVideoHistory(instanceId, 20),
    ...volatileQueryOptions,
    retry: retryUnlessSessionError,
  });

  const sessionAuthFailure = [
    accountQuery.error,
    likedQuery.error,
    watchLaterQuery.error,
    historyQuery.error,
  ].find((err) => isSessionAuthError(err));

  const videoStateBroken =
    accountQuery.data?.video.state === "morta" ||
    accountQuery.data?.video.state === "assente";

  const showSessionBanner = Boolean(sessionAuthFailure) || videoStateBroken;

  return (
    <div className="space-y-5 px-4 pb-6">
      {showSessionBanner ? (
        <SessionBrokenCard
          message={
            sessionAuthFailure instanceof Error
              ? sessionAuthFailure.message
              : undefined
          }
          instanceId={instanceId}
          onRetry={() => {
            void accountQuery.refetch();
            void likedQuery.refetch();
            void watchLaterQuery.refetch();
            void historyQuery.refetch();
          }}
        />
      ) : null}

      <section className="space-y-2">
        <h3 className="text-meta font-medium text-primary">
          {t("media.accountVideoLikedTitle")}
        </h3>
        <VideoAccountList
          items={likedQuery.data ?? []}
          isLoading={likedQuery.isLoading}
          isError={likedQuery.isError}
          error={likedQuery.error}
          emptyLabel={t("media.accountVideoLikedEmpty")}
          onRetry={() => void likedQuery.refetch()}
          buildMenuItems={(video) => [
            {
              label: t("media.accountVideoAddToPlaylist"),
              onSelect: () =>
                openDraft(
                  t("media.draftAddVideoToPlaylist", { title: video.title }),
                ),
            },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-meta font-medium text-primary">
          {t("media.accountWatchLaterTitle")}
        </h3>
        <VideoAccountList
          items={watchLaterQuery.data ?? []}
          isLoading={watchLaterQuery.isLoading}
          isError={watchLaterQuery.isError}
          error={watchLaterQuery.error}
          emptyLabel={t("media.accountWatchLaterEmpty")}
          onRetry={() => void watchLaterQuery.refetch()}
          buildMenuItems={(video) => [
            {
              label: t("media.accountVideoAddToPlaylist"),
              onSelect: () =>
                openDraft(
                  t("media.draftAddVideoToPlaylist", { title: video.title }),
                ),
            },
            {
              label: t("media.accountVideoRemoveWatchLater"),
              onSelect: () =>
                openDraft(
                  t("media.draftRemoveWatchLater", { title: video.title }),
                ),
            },
            {
              label: t("media.accountVideoLike"),
              onSelect: () =>
                openDraft(t("media.draftLikeVideo", { title: video.title })),
            },
          ]}
        />
      </section>

      {/* Sezione opzionale: esposta solo se la rotta /video/history è disponibile sul backend */}
      {historyQuery.data !== null &&
      (historyQuery.data !== undefined ||
        (historyQuery.isError && !isSessionAuthError(historyQuery.error))) ? (
        <section className="space-y-2">
          <h3 className="text-meta font-medium text-primary">
            {t("media.accountVideoHistoryTitle")}
          </h3>
          <VideoAccountList
            items={historyQuery.data ?? []}
            isLoading={false}
            isError={historyQuery.isError}
            error={historyQuery.error}
            emptyLabel={t("media.accountHistoryEmpty")}
            onRetry={() => void historyQuery.refetch()}
            buildMenuItems={(video) => [
              {
                label: t("media.accountVideoAddToPlaylist"),
                onSelect: () =>
                  openDraft(
                    t("media.draftAddVideoToPlaylist", { title: video.title }),
                  ),
              },
              {
                label: t("media.accountVideoLike"),
                onSelect: () =>
                  openDraft(t("media.draftLikeVideo", { title: video.title })),
              },
            ]}
          />
        </section>
      ) : null}
    </div>
  );
}
