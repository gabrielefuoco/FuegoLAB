import { useCallback, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, ImageOff, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { IconButton } from "./IconButton";
import { cn } from "./cn";
import { Dialog, DialogOverlay, DialogPortal } from "./shadcn/dialog";

export interface PhotoViewerItem {
  url: string;
  largeUrl?: string | null;
  alt?: string;
}

export interface PhotoViewerProps {
  open: boolean;
  onClose: () => void;
  photos: readonly PhotoViewerItem[];
  /** Indice iniziale (0-based) all'apertura del visore. */
  initialIndex?: number;
  /** Etichetta accessibile del dialogo (es. titolo del luogo). */
  title?: string;
}

const SWIPE_THRESHOLD_PX = 40;

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(Math.max(0, index), length - 1);
}

/**
 * Visore foto a schermo intero (lightbox) su `Dialog` Radix:
 * Portal, scroll-lock, `inert` sullo sfondo, trap e ripristino del focus,
 * navigazione prev/next (bottoni, tastiera, swipe touch) e fallback da `largeUrl` a `url`.
 */
export function PhotoViewer({
  open,
  onClose,
  photos,
  initialIndex = 0,
  title,
}: PhotoViewerProps) {
  const [index, setIndex] = useState(() => clampIndex(initialIndex, photos.length));
  const [fallbackToSmall, setFallbackToSmall] = useState<Record<number, boolean>>({});
  const [brokenPhotos, setBrokenPhotos] = useState<Record<number, boolean>>({});
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const wasOpenRef = useRef(false);

  // All'apertura (o al cambio di `initialIndex` mentre si apre) allinea l'indice e azzera i fallback.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setIndex(clampIndex(initialIndex, photos.length));
      setFallbackToSmall({});
      setBrokenPhotos({});
    } else if (open) {
      setIndex((prev) => clampIndex(prev, photos.length));
    }
    wasOpenRef.current = open;
  }, [open, initialIndex, photos.length]);

  const count = photos.length;
  const safeIndex = clampIndex(index, count);
  const hasMultiple = count > 1;
  const canPrev = hasMultiple && safeIndex > 0;
  const canNext = hasMultiple && safeIndex < count - 1;

  const goPrev = useCallback(() => {
    setIndex((prev) => (prev > 0 ? prev - 1 : prev));
  }, []);

  const goNext = useCallback(() => {
    setIndex((prev) => (prev < count - 1 ? prev + 1 : prev));
  }, [count]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (!hasMultiple) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, hasMultiple, goPrev, goNext, onClose]);

  if (count === 0) return null;

  const current = photos[safeIndex]!;
  const label = title?.trim() || current.alt?.trim() || t("photoViewer.titleFallback");
  const hasDistinctLarge =
    Boolean(current.largeUrl) && current.largeUrl !== current.url;
  const activeSrc =
    !fallbackToSmall[safeIndex] && current.largeUrl ? current.largeUrl : current.url;
  const isBroken = Boolean(brokenPhotos[safeIndex]);
  const counterLabel = t("photoViewer.counter", {
    index: safeIndex + 1,
    total: count,
  });

  const handleImageError = () => {
    if (!fallbackToSmall[safeIndex] && hasDistinctLarge) {
      setFallbackToSmall((prev) => ({ ...prev, [safeIndex]: true }));
      return;
    }
    setBrokenPhotos((prev) => ({ ...prev, [safeIndex]: true }));
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!hasMultiple || event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !hasMultiple || event.changedTouches.length === 0) return;
    const touch = event.changedTouches[0]!;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy) * 1.2) {
      return;
    }
    if (dx < 0) goNext();
    else goPrev();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPortal>
        <DialogOverlay className="bg-black/85 backdrop-blur-sm" />
        <DialogPrimitive.Content
          aria-modal="true"
          aria-label={label}
          aria-describedby={undefined}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
          className="motion-dialog-state fixed inset-0 z-[var(--z-overlay)] flex flex-col justify-between p-4 outline-none sm:p-6"
        >
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>

          {/* Barra superiore: titolo/contatore e chiusura (tap target >= 44px) */}
          <div className="pointer-events-none relative z-10 flex shrink-0 items-center justify-between gap-3">
            <div className="pointer-events-auto flex min-w-0 items-center gap-2">
              {title?.trim() && (
                <span className="truncate rounded-control bg-surface/90 px-3 py-1.5 text-meta font-medium text-primary shadow-lift ring-1 ring-subtle">
                  {title.trim()}
                </span>
              )}
              <span
                data-photoviewer-counter="true"
                className="shrink-0 rounded-control bg-surface/90 px-3 py-1.5 text-meta font-medium tabular-nums text-primary shadow-lift ring-1 ring-subtle"
              >
                {counterLabel}
              </span>
            </div>

            <IconButton
              size="lg"
              variant="surface"
              aria-label={t("common.close")}
              onClick={onClose}
              className="pointer-events-auto shadow-lift ring-1 ring-subtle"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </IconButton>
          </div>

          {/* Palco centrale: foto grande (click fuori dall'immagine chiude, swipe cambia foto) */}
          <div
            data-photoviewer-backdrop="true"
            onClick={(event) => {
              if (event.target === event.currentTarget) onClose();
            }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative flex min-h-0 flex-1 items-center justify-center py-4"
          >
            {hasMultiple && (
              <IconButton
                size="lg"
                variant="surface"
                aria-label={t("photoViewer.prevAria")}
                disabled={!canPrev}
                onClick={goPrev}
                className={cn(
                  "absolute left-1 top-1/2 z-10 -translate-y-1/2 shadow-lift ring-1 ring-subtle sm:left-3",
                )}
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </IconButton>
            )}

            {isBroken ? (
              <div
                data-photoviewer-fallback="true"
                className="flex flex-col items-center gap-2 rounded-card bg-surface/95 px-6 py-8 text-center text-meta text-secondary shadow-lift ring-1 ring-subtle"
              >
                <ImageOff className="h-6 w-6 text-muted" aria-hidden="true" />
                <span>{t("photoViewer.unavailable")}</span>
              </div>
            ) : (
              <img
                key={`${safeIndex}:${activeSrc}`}
                src={activeSrc}
                alt={current.alt ?? label}
                onError={handleImageError}
                className="motion-fade-in max-h-full max-w-full select-none rounded-card object-contain shadow-lift"
              />
            )}

            {hasMultiple && (
              <IconButton
                size="lg"
                variant="surface"
                aria-label={t("photoViewer.nextAria")}
                disabled={!canNext}
                onClick={goNext}
                className={cn(
                  "absolute right-1 top-1/2 z-10 -translate-y-1/2 shadow-lift ring-1 ring-subtle sm:right-3",
                )}
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </IconButton>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
