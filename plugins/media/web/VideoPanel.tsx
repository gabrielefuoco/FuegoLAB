import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Plus, Video as VideoIcon } from "lucide-react";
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
  SegmentedControl,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  addChannelFromUrl,
  deleteChannel,
  fetchChannels,
  fetchVideos,
  formatDay,
  mediaKeys,
  patchChannel,
  type MediaChannelDto,
  type MediaVideoDto,
} from "./api";
import { useActiveMediaInstance } from "./useActiveMediaInstance";
import { VideoAccountTab } from "./VideoAccountTab";
import { VideoDetail } from "./VideoDetail";

/**
 * Il pannello dell'agente **video** (ticket 200 + Account): i canali seguiti dell'istanza,
 * i video del catalogo con dettaglio e trascrizione, e la scheda **Account** con i video
 * piaciuti, Guarda dopo ed eventuale cronologia YouTube.
 */

type VideoTab = "channels" | "videos" | "account";

export function VideoPanel() {
  const { instanceId, name, loading } = useActiveMediaInstance();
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
  return <VideoPanelView instanceId={instanceId} instanceName={name} />;
}

export interface VideoPanelViewProps {
  instanceId: string;
  instanceName?: string | null;
}

export function VideoPanelView({
  instanceId,
  instanceName = null,
}: VideoPanelViewProps) {
  const [tab, setTab] = useState<VideoTab>("channels");
  // Il video aperto nel dettaglio (dentro il pannello, non una rotta nuova).
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const tabAnimated = useChangedAfterMount(tab);
  const detailAnimated = useChangedAfterMount(selectedVideoId);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="shrink-0 space-y-2.5 border-b border-subtle bg-surface px-4 pb-3 pt-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 truncate text-body font-semibold text-primary">
            <VideoIcon className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            {instanceName ?? t("media.panelVideo")}
          </h2>
        </div>
        <SegmentedControl<VideoTab>
          ariaLabel={t("media.panelVideo")}
          size="sm"
          fullWidth
          value={tab}
          onChange={(next) => {
            setSelectedVideoId(null);
            setTab(next);
          }}
          options={[
            { value: "channels", label: t("media.tabChannels") },
            { value: "videos", label: t("media.tabVideos") },
            { value: "account", label: t("media.tabAccount") },
          ]}
        />
      </div>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto pt-3">
        <div key={tab} className={cn(tabAnimated && "motion-rise-fast")}>
          {tab === "channels" ? (
            <ChannelsTab instanceId={instanceId} />
          ) : tab === "account" ? (
            <VideoAccountTab instanceId={instanceId} />
          ) : selectedVideoId ? (
            <div key={selectedVideoId} className={cn(detailAnimated && "motion-rise-fast")}>
              <VideoDetail
                instanceId={instanceId}
                videoId={selectedVideoId}
                onBack={() => setSelectedVideoId(null)}
              />
            </div>
          ) : (
            <div className={cn(detailAnimated && "motion-rise-fast")}>
              <VideosTab
                instanceId={instanceId}
                onSelect={(videoId) => setSelectedVideoId(videoId)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t("media.loadError");
}

function ChannelsTab({ instanceId }: { instanceId: string }) {
  const userId = useCurrentUserId();
  const queryClient = useQueryClient();
  const keys = mediaKeys(userId, instanceId);
  const [url, setUrl] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const channelsQuery = useQuery({
    queryKey: keys.channels,
    queryFn: () => fetchChannels(instanceId),
    ...volatileQueryOptions,
  });
  const channels = useMemo(
    () => channelsQuery.data ?? [],
    [channelsQuery.data],
  );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: keys.channels });

  const addMutation = useMutation({
    mutationFn: (value: string) => addChannelFromUrl(instanceId, value),
    onSuccess: () => {
      setUrl("");
      setAddError(null);
      void invalidate();
    },
    onError: (error) => setAddError(errorMessage(error)),
  });

  const toggleMutation = useMutation({
    mutationFn: (channel: MediaChannelDto) =>
      patchChannel(instanceId, channel.id, { active: !channel.active }),
    onSuccess: () => {
      setActionError(null);
      setBusyId(null);
      void invalidate();
    },
    onError: (error) => {
      setActionError(errorMessage(error));
      setBusyId(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (channelId: string) => deleteChannel(instanceId, channelId),
    onSuccess: () => {
      setActionError(null);
      setConfirmDeleteId(null);
      setBusyId(null);
      void invalidate();
    },
    onError: (error) => {
      setActionError(errorMessage(error));
      setConfirmDeleteId(null);
      setBusyId(null);
    },
  });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = url.trim();
    if (!value) return;
    setAddError(null);
    addMutation.mutate(value);
  };

  return (
    <div className="space-y-3">
      <form onSubmit={onSubmit} className="space-y-2 px-4">
        <div className="flex items-end gap-2">
          <FieldInput
            label={t("media.channelAddLabel")}
            density="compact"
            type="text"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={t("media.channelAddPlaceholder")}
            aria-label={t("media.channelAddAria")}
            disabled={addMutation.isPending}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            variant="soft"
            size="sm"
            className="shrink-0"
            loading={addMutation.isPending}
            disabled={url.trim().length === 0}
            leadingIcon={<Plus className="h-3.5 w-3.5" />}
          >
            {t("media.channelAddSubmit")}
          </Button>
        </div>
        {addError ? (
          <ErrorBanner size="sm" message={addError} onDismiss={() => setAddError(null)} />
        ) : null}
      </form>

      {actionError ? (
        <div className="px-4">
          <ErrorBanner
            size="sm"
            message={actionError}
            onDismiss={() => setActionError(null)}
          />
        </div>
      ) : null}

      {channelsQuery.isLoading ? (
        <div
          role="status"
          aria-label={t("media.loading")}
          className="divide-y divide-subtle border-t border-subtle"
        >
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-7 w-16 rounded-control" />
            </div>
          ))}
        </div>
      ) : channelsQuery.isError && channels.length === 0 ? (
        <div className="px-4">
          <QueryRetryState
            message={errorMessage(channelsQuery.error)}
            onRetry={() => void channelsQuery.refetch()}
          />
        </div>
      ) : channels.length === 0 ? (
        <p className="px-4 py-6 text-center text-meta text-secondary">
          {t("media.channelsEmpty")}
        </p>
      ) : (
        <ul className="border-t border-subtle">
          {channels.map((channel) => (
            <li key={channel.id}>
              <ListRow
                className={cn(
                  "transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                  busyId === channel.id && "opacity-60",
                )}
                title={
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate">{channel.name}</span>
                    <Chip size="sm">
                      {channel.active
                        ? t("media.channelActive")
                        : t("media.channelInactive")}
                    </Chip>
                  </span>
                }
                subtitle={channel.channelId}
                trailing={
                  <div className="flex items-center gap-1">
                    <IconButton
                      size="sm"
                      variant={channel.active ? "soft" : "ghost"}
                      aria-pressed={channel.active}
                      aria-label={t("media.channelToggleAria", {
                        name: channel.name,
                      })}
                      disabled={busyId === channel.id}
                      onClick={() => {
                        setBusyId(channel.id);
                        toggleMutation.mutate(channel);
                      }}
                    >
                      {channel.active ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden />
                      )}
                    </IconButton>
                    <ConfirmDeleteButton
                      confirming={confirmDeleteId === channel.id}
                      disabled={busyId === channel.id}
                      label={t("media.channelRemoveAria", {
                        name: channel.name,
                      })}
                      confirmLabel={t("common.confirmDelete")}
                      onTrigger={() => {
                        if (confirmDeleteId === channel.id) {
                          setBusyId(channel.id);
                          deleteMutation.mutate(channel.id);
                          return;
                        }
                        setConfirmDeleteId(channel.id);
                      }}
                    />
                  </div>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VideosTab({
  instanceId,
  onSelect,
}: {
  instanceId: string;
  onSelect: (videoId: string) => void;
}) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const videosQuery = useQuery({
    queryKey: keys.videos,
    queryFn: () => fetchVideos(instanceId),
    ...volatileQueryOptions,
  });
  const videos: MediaVideoDto[] = useMemo(
    () => videosQuery.data ?? [],
    [videosQuery.data],
  );

  if (videosQuery.isLoading) {
    return (
      <div
        role="status"
        aria-label={t("media.loading")}
        className="divide-y divide-subtle border-t border-subtle"
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-5 w-16 rounded-control" />
          </div>
        ))}
      </div>
    );
  }

  if (videosQuery.isError && videos.length === 0) {
    return (
      <div className="px-4">
        <QueryRetryState
          message={errorMessage(videosQuery.error)}
          onRetry={() => void videosQuery.refetch()}
        />
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-meta text-secondary">
        {t("media.videosEmpty")}
      </p>
    );
  }

  return (
    <ul className="border-t border-subtle">
      {videos.map((video) => {
        const date = formatDay(video.firstSeenAt);
        const subtitle = [video.channelTitle, date]
          .filter((part): part is string => Boolean(part))
          .join(" · ");
        return (
          <li key={video.id}>
            <ListRow
              title={video.title}
              subtitle={subtitle}
              onClick={() => onSelect(video.videoId)}
              trailing={
                <Chip size="sm">
                  {video.transcribed
                    ? t("media.videoTranscribedYes")
                    : t("media.videoTranscribedNo")}
                </Chip>
              }
            />
          </li>
        );
      })}
    </ul>
  );
}
