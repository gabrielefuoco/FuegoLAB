/**
 * Parsing degli URL YouTube per l'embed del renderer ricco.
 *
 * Un link YouTube da solo su una riga (o una fence ```youtube) diventa un player
 * lazy: qui si riconoscono le forme canoniche dell'URL, senza toccare il DOM.
 */
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidYouTubeId(id: string | null | undefined): id is string {
  return typeof id === "string" && YOUTUBE_ID_RE.test(id);
}

/** Accetta un URL YouTube (watch, youtu.be, shorts, embed, live) o un id nudo di 11 char. */
export function parseYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/^m\./, "")
    .replace(/^music\./, "");
  const isYouTube =
    host === "youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "youtu.be";
  if (!isYouTube) return null;

  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    return isValidYouTubeId(id) ? id : null;
  }

  if (url.pathname === "/watch") {
    const id = url.searchParams.get("v");
    return isValidYouTubeId(id) ? id : null;
  }

  const match = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname);
  if (match && isValidYouTubeId(match[1])) return match[1];
  return null;
}

export function youtubeEmbedUrl(videoId: string, autoplay = false): string {
  const base = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
  return autoplay ? `${base}?autoplay=1` : base;
}

export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}
