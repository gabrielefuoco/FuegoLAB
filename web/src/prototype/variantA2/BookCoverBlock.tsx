// PROTOTIPO — Direzione A2 («Carta morbida»). Usa e getta.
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
  const dimensions = size === "lg" ? "h-24 w-16" : "h-[70px] w-12";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} a2-control flex shrink-0 items-center justify-center border border-dashed border-strong bg-surface/65 text-muted`}
      >
        <BookOpen className="h-4 w-4 opacity-60" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} a2-control flex shrink-0 items-center justify-center`}
      style={{
        backgroundColor: `color-mix(in srgb, ${coverTone} 84%, var(--a2-paper))`,
        boxShadow: "var(--a2-shadow-soft)",
      }}
    >
      <span
        className={`${initialSize} font-light tracking-tight text-white/95 select-none`}
      >
        {initial}
      </span>
    </div>
  );
}
