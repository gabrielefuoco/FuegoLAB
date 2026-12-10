// PROTOTIPO — Shell «focus». Usa e getta.
import { BookOpen } from "lucide-react";

export interface BookCoverBlockProps {
  title: string;
  coverTone: string;
  hasCover?: boolean;
  size?: "md" | "lg";
  styleVariant: "A1" | "A2";
}

export function BookCoverBlock({
  title,
  coverTone,
  hasCover = true,
  size = "md",
  styleVariant,
}: BookCoverBlockProps) {
  const dimensions = size === "lg" ? "h-24 w-16" : "h-[68px] w-12";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center rounded-[12px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-muted)]`}
      >
        <BookOpen className="h-4 w-4 opacity-65" />
      </div>
    );
  }

  const mixSurface =
    styleVariant === "A2" ? "var(--a2-paper)" : "var(--a1-surface)";

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} flex shrink-0 items-center justify-center rounded-[12px]`}
      style={{
        backgroundColor: `color-mix(in srgb, ${coverTone} 84%, ${mixSurface})`,
        boxShadow: styleVariant === "A2" ? "var(--a2-shadow-soft)" : undefined,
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
