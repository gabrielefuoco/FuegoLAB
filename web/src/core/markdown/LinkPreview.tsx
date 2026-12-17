import { useEffect, useState, type ReactNode } from "react";

/**
 * Anteprima OpenGraph di un link nudo, chiesta **al server** (`GET /api/link-preview`):
 * niente CORS e nessun IP del client esposto al sito. Se la preview non c'è (timeout,
 * host rifiutato, pagina senza OpenGraph) resta il link di sempre: fallimento silenzioso.
 */
export interface LinkPreviewData {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

export interface LinkPreviewProps {
  href: string;
  children: ReactNode;
}

const previewCache = new Map<string, LinkPreviewData | null>();

/** Solo per i test: azzera la cache di sessione delle anteprime. */
export function clearLinkPreviewCache(): void {
  previewCache.clear();
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function parsePreview(payload: unknown): LinkPreviewData | null {
  if (!payload || typeof payload !== "object") return null;
  const preview = (payload as { preview?: unknown }).preview;
  if (!preview || typeof preview !== "object") return null;
  const raw = preview as Record<string, unknown>;
  const url = isHttpUrl(raw.url) ? raw.url : null;
  if (!url) return null;
  const image = isHttpUrl(raw.image) ? raw.image : null;
  const data: LinkPreviewData = {
    url,
    title: stringOrNull(raw.title),
    description: stringOrNull(raw.description),
    image,
    siteName: stringOrNull(raw.siteName),
  };
  if (!data.title && !data.description && !data.image) return null;
  return data;
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function LinkPreview({ href, children }: LinkPreviewProps) {
  const [preview, setPreview] = useState<LinkPreviewData | null>(
    () => previewCache.get(href) ?? null,
  );

  useEffect(() => {
    if (previewCache.has(href)) {
      setPreview(previewCache.get(href) ?? null);
      return;
    }

    const controller = new AbortController();
    let alive = true;
    (async () => {
      try {
        const res = await fetch(
          `/api/link-preview?url=${encodeURIComponent(href)}`,
          {
            method: "GET",
            credentials: "include",
            headers: { accept: "application/json" },
            signal: controller.signal,
          },
        );
        if (!res.ok) {
          if (alive) setPreview(null);
          return;
        }
        const data = parsePreview(await res.json());
        if (!alive) return;
        previewCache.set(href, data);
        setPreview(data);
      } catch {
        // Fallimento silenzioso: resta il link.
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [href]);

  if (preview) {
    return (
      <div className="md-link-preview">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="md-link-preview-card"
        >
          {preview.image ? (
            <img
              className="md-link-preview-image"
              src={preview.image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="md-link-preview-body">
            <span className="md-link-preview-title">
              {preview.title ?? href}
            </span>
            {preview.description ? (
              <span className="md-link-preview-description">
                {preview.description}
              </span>
            ) : null}
            <span className="md-link-preview-site">
              {preview.siteName ?? hostnameOf(preview.url)}
            </span>
          </span>
        </a>
      </div>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="md-link-standalone"
    >
      {children}
    </a>
  );
}
