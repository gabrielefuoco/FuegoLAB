// PROTOTIPO — A2.2b («Due fasce leggere + pannello trascinabile»). Usa e getta.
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
    size === "lg" ? "h-24 w-16 rounded-[18px]" : "h-[68px] w-12 rounded-[14px]";
  const initialSize = size === "lg" ? "text-2xl" : "text-lg";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (!hasCover || !coverTone) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center border border-dashed border-[var(--a2-hairline-strong)] bg-[var(--a2-paper-soft)] text-[var(--a2-text-muted)]`}
      >
        <BookOpen className="h-4 w-4 opacity-65" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} flex shrink-0 items-center justify-center`}
      style={{
        backgroundColor: `color-mix(in srgb, ${coverTone} 84%, var(--a2-paper))`,
        boxShadow: "var(--a2-shadow-soft)",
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
