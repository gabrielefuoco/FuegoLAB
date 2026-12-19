import { useId } from "react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui";
import { computeStars, formatRating } from "../bookUtils";

export interface StarRatingProps {
  rating: number | null;
  size?: "sm" | "lg";
  showNumber?: boolean;
  className?: string;
}

const STAR_PATH =
  "M12 2.25l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.14l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.25z";

/**
 * Stelle di valutazione con mezze stelle (scala 0–10 a passi 0,5).
 * Usa SVG per rendere la mezza stella in modo uniforme su tutti i sistemi.
 */
export function StarRating({
  rating,
  size = "sm",
  showNumber = false,
  className,
}: StarRatingProps) {
  const clipId = useId();
  const { full, half, empty } = computeStars(rating);
  const iconSize = size === "lg" ? "h-5 w-5" : "h-3.5 w-3.5";
  const formatted = formatRating(rating);

  const items: Array<"full" | "half" | "empty"> = [
    ...Array.from({ length: full }, () => "full" as const),
    ...(half ? (["half"] as const) : []),
    ...Array.from({ length: empty }, () => "empty" as const),
  ];

  return (
    <span
      className={cn("inline-flex items-center gap-1.5", className)}
      aria-label={
        rating !== null
          ? t("books.ratingStarsAria", { rating: formatted })
          : t("books.ratingUnrated")
      }
    >
      <span className="inline-flex items-center gap-0.5 text-accent" aria-hidden="true">
        {items.map((kind, index) => (
          <svg
            key={index}
            viewBox="0 0 24 24"
            className={iconSize}
            fill="none"
          >
            {kind === "full" && (
              <path d={STAR_PATH} fill="currentColor" />
            )}
            {kind === "empty" && (
              <path d={STAR_PATH} fill="currentColor" opacity={0.22} />
            )}
            {kind === "half" && (
              <>
                <defs>
                  <clipPath id={`${clipId}-half-${index}`}>
                    <rect x="0" y="0" width="12" height="24" />
                  </clipPath>
                </defs>
                <path d={STAR_PATH} fill="currentColor" opacity={0.22} />
                <path
                  d={STAR_PATH}
                  fill="currentColor"
                  clipPath={`url(#${clipId}-half-${index})`}
                />
              </>
            )}
          </svg>
        ))}
      </span>
      {showNumber && rating !== null && (
        <span className="text-micro font-medium tabular-nums text-muted">
          {formatted}
        </span>
      )}
    </span>
  );
}
