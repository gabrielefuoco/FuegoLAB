// PROTOTIPO — Direzione A1 («Tono su tono»). Usa e getta.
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
  const dimensions = size === "lg" ? "h-24 w-16" : "h-[68px] w-12";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center rounded-[12px] bg-[var(--a1-recessed)] text-[var(--a1-text-muted)]`}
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
        backgroundColor: `color-mix(in srgb, ${coverTone} 84%, var(--a1-surface))`,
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
