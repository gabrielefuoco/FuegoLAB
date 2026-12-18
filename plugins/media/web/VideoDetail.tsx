import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { Markdown } from "@/core/markdown/Markdown";
import {
  Button,
  Chip,
  ErrorBanner,
  QueryRetryState,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  fetchTranscriptMarkdown,
  fetchVideos,
  formatDay,
  mediaKeys,
  transcribeVideo,
} from "./api";

/**
 * Il dettaglio di un video del catalogo, dentro il pannello Video: titolo, canale, data,
 * link a YouTube, stato della trascrizione e — se c'è — il markdown della trascrizione
 * letto dal workspace dell'istanza (`out/transcripts/<videoId>.md`).
 *
 * Per i video non ancora trascritti c'è il pulsante **Trascrivi**: chiama la rotta
 * `POST /api/media/videos/:id/transcribe`, che fa lo stesso lavoro del tool dell'agente
 * `video` (soli sottotitoli), senza bisogno di una chat. Al successo il video torna
 * «trascritto» e la trascrizione compare qui.
 */

export interface VideoDetailProps {
  instanceId: string;
  videoId: string;
  onBack: () => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * Il file della trascrizione è un documento per il modello: titolo del video, link, canale,
 * lingua e poi l'intestazione `## Trascrizione` con il parlato (`server/subtitles.ts`).
 * Nel dettaglio del video titolo, canale e link sono già in cima e la sezione ha il suo
 * titolo: si rende solo il parlato, così «Trascrizione» non compare due volte di fila.
 * Se il file non ha quell'intestazione (trascrizioni vecchie) si mostra com'è.
 */
export function transcriptBody(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+Trascrizione\s*$/i.test(line));
  if (start === -1) return markdown;
  return lines
    .slice(start + 1)
    .join("\n")
    .trim();
}

export function VideoDetail({ instanceId, videoId, onBack }: VideoDetailProps) {
  const userId = useCurrentUserId();
  const keys = mediaKeys(userId, instanceId);
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const videosQuery = useQuery({
    queryKey: keys.videos,
    queryFn: () => fetchVideos(instanceId),
    ...volatileQueryOptions,
  });
  const video = useMemo(
    () => (videosQuery.data ?? []).find((entry) => entry.videoId === videoId) ?? null,
    [videosQuery.data, videoId],
  );
  const transcribed = video?.transcribed === true;

  // La trascrizione si carica solo alla selezione e solo se il video è trascritto.
  const transcriptQuery = useQuery({
    queryKey: keys.transcript(videoId),
    queryFn: () => fetchTranscriptMarkdown(instanceId, videoId),
    ...volatileQueryOptions,
    enabled: transcribed,
  });

  const transcribeMutation = useMutation({
    mutationFn: () => transcribeVideo(instanceId, videoId),
    onSuccess: async () => {
      setActionError(null);
      // Il video diventa «trascritto» e la trascrizione si rilegge dal workspace.
      await queryClient.invalidateQueries({ queryKey: keys.videos });
      await queryClient.invalidateQueries({ queryKey: keys.transcript(videoId) });
    },
    onError: (error) => {
      setActionError(errorMessage(error, t("media.transcribeError")));
    },
  });

  const backButton = (
    <div className="px-4">
      <Button
        variant="ghost"
        size="sm"
        onClick={onBack}
        leadingIcon={<ArrowLeft className="h-3.5 w-3.5" />}
      >
        {t("media.videoBack")}
      </Button>
    </div>
  );

  if (!video) {
    if (videosQuery.isLoading) {
      return (
        <div className="space-y-3">
          {backButton}
          <div role="status" aria-label={t("media.loading")} className="space-y-2 px-4 py-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      );
    }
    if (videosQuery.isError) {
      return (
        <div className="space-y-3">
          {backButton}
          <div className="px-4">
            <QueryRetryState
              message={errorMessage(videosQuery.error, t("media.loadError"))}
              onRetry={() => void videosQuery.refetch()}
            />
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-3">
        {backButton}
        <p className="px-4 py-6 text-center text-meta text-secondary">
          {t("media.videoNotFound")}
        </p>
      </div>
    );
  }

  const date = formatDay(video.firstSeenAt);
  const youtubeUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`;

  return (
    <div className="space-y-3 pb-4">
      {backButton}

      <div className="min-w-0 space-y-1.5 px-4">
        <h3 className="break-words text-body font-semibold text-primary">
          {video.title}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-micro text-secondary">
          <Chip size="sm" tone={video.transcribed ? "accent" : "neutral"}>
            {video.transcribed
              ? t("media.videoTranscribedYes")
              : t("media.videoTranscribedNo")}
          </Chip>
          {video.channelTitle ? (
            <span className="min-w-0 max-w-full truncate">
              {t("media.videoChannelLabel")}: {video.channelTitle}
            </span>
          ) : null}
          {date ? (
            <span className="text-muted">
              {t("media.videoAddedLabel")} {date}
            </span>
          ) : null}
        </div>
        <a
          href={youtubeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tap-target inline-flex min-h-11 items-center gap-1 text-meta font-medium text-accent underline-offset-2 hover:underline"
        >
          {t("media.videoOpenYoutube")}
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
        </a>
      </div>

      {!video.transcribed ? (
        <div className="space-y-2 px-4">
          <Button
            variant="soft"
            size="sm"
            loading={transcribeMutation.isPending}
            onClick={() => transcribeMutation.mutate()}
          >
            {transcribeMutation.isPending
              ? t("media.transcribePending")
              : t("media.transcribeSubmit")}
          </Button>
          {actionError ? (
            <ErrorBanner
              size="sm"
              message={actionError}
              onDismiss={() => setActionError(null)}
            />
          ) : null}
        </div>
      ) : (
        <section className="space-y-2 border-t border-subtle px-4 pt-3">
          <h4 className="text-meta font-semibold text-primary">
            {t("media.transcriptTitle")}
          </h4>
          {transcriptQuery.isLoading ? (
            <div role="status" aria-label={t("media.transcriptLoading")} className="space-y-2 py-2">
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-5/6" />
              <Skeleton className="h-3.5 w-4/6" />
            </div>
          ) : transcriptQuery.isError ? (
            <div className="space-y-2">
              <ErrorBanner
                size="sm"
                message={errorMessage(
                  transcriptQuery.error,
                  t("media.transcriptError"),
                )}
              />
              <QueryRetryState
                message={t("media.transcriptError")}
                onRetry={() => void transcriptQuery.refetch()}
              />
            </div>
          ) : (
            <div className="motion-rise-fast min-w-0">
              <Markdown
                source={transcriptBody(transcriptQuery.data ?? "")}
                className="text-meta text-primary"
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
