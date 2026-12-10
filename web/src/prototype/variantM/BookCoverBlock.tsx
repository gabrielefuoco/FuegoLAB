// PROTOTIPO — Mix M («Capsule su carta morbida»). Usa e getta.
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
  const dimensions =
    size === "lg" ? "h-24 w-16 rounded-[20px]" : "h-[68px] w-12 rounded-2xl";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center border border-dashed border-[var(--m-hairline-strong)] bg-[var(--m-tint-lavender)] text-[var(--m-text-secondary)]`}
      >
        <BookOpen className="h-4 w-4 opacity-80" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} flex shrink-0 items-center justify-center`}
      style={{
        backgroundColor: `color-mix(in srgb, ${coverTone} 86%, var(--m-paper))`,
        boxShadow: "var(--m-shadow-soft)",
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
