import { useState } from "react";
import { cn } from "@/core/ui/cn";
import {
  parseYouTubeId,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
} from "./youtube";

/**
 * Player YouTube **lazy**: all'apertura c'è solo una facciata cliccabile (miniatura +
 * play), nessun iframe. Il click monta l'iframe di youtube-nocookie; il video id è
 * sempre validato da `parseYouTubeId`/`isValidYouTubeId` prima di arrivare qui.
 */
export interface YouTubeEmbedProps {
  videoId: string;
  title?: string;
  className?: string;
}

export function YouTubeEmbed({ videoId, title, className }: YouTubeEmbedProps) {
  const [playing, setPlaying] = useState(false);
  const safeId = parseYouTubeId(videoId);
  if (!safeId) return null;
  const label = title ?? `Video YouTube ${safeId}`;

  if (playing) {
    return (
      <div
        className={cn("md-youtube md-youtube-playing", className)}
        data-youtube-id={safeId}
      >
        <iframe
          src={youtubeEmbedUrl(safeId, true)}
          title={label}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    );
  }

  return (
    <div className={cn("md-youtube", className)} data-youtube-id={safeId}>
      <button
        type="button"
        className="md-youtube-facade"
        onClick={() => setPlaying(true)}
        aria-label={`Riproduci il video: ${label}`}
      >
        <img src={youtubeThumbnailUrl(safeId)} alt="" loading="lazy" />
        <span className="md-youtube-play" aria-hidden="true">
          ▶
        </span>
      </button>
    </div>
  );
}
