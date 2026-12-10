// PROTOTIPO — Shell «rail». Usa e getta.
import { BookOpen } from "lucide-react";

export interface BookCoverBlockProps {
  title: string;
  coverTone: string;
  hasCover?: boolean;
  size?: "md" | "lg";
}

export function BookCoverBlock({
  title,
  coverTone,
  hasCover = true,
  size = "md",
}: BookCoverBlockProps) {
  const dimensions = size === "lg" ? "h-24 w-16" : "h-[66px] w-12";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center rounded-[12px] bg-[var(--rail-recessed)] text-[var(--rail-text-muted)]`}
      >
        <BookOpen className="h-4 w-4 opacity-70" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} flex shrink-0 items-center justify-center rounded-[12px]`}
      style={{
        backgroundColor: `color-mix(in srgb, ${coverTone} 84%, var(--rail-surface))`,
        boxShadow: "var(--rail-shadow-card)",
      }}
    >
      <span
        className={`${initialSize} select-none font-light tracking-tight text-white/95`}
      >
        {initial}
      </span>
    </div>
  );
}
