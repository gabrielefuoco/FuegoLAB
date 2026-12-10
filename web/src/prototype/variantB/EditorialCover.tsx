import { BookOpen } from "lucide-react";

export interface EditorialCoverProps {
  title: string;
  coverTone: string;
  missing?: boolean;
  size?: "sm" | "md";
}

/**
 * Copertina editoriale monocroma: blocco in scala di grigi con iniziale serif,
 * come piccola illustrazione di un indice. Se `missing` è true, mostra il telaio vuoto.
 */
export function EditorialCover({
  title,
  coverTone,
  missing = false,
  size = "sm",
}: EditorialCoverProps) {
  const dimensions = size === "md" ? "h-16 w-11" : "h-[52px] w-9";
  const initial = title.trim().charAt(0).toUpperCase() || "?";

  if (missing) {
    return (
      <div
        aria-hidden="true"
        className={`${dimensions} flex shrink-0 items-center justify-center border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-muted)]`}
      >
        <BookOpen className="h-3.5 w-3.5 opacity-70" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimensions} relative flex shrink-0 items-center justify-center overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-surface)]`}
    >
      {/* Tono della copertina convertito in velatura monocroma */}
      <span
        className="absolute inset-0 opacity-20 grayscale"
        style={{ backgroundColor: coverTone }}
      />
      {/* Filetto verticale a simulare la piega del dorso */}
      <span className="absolute inset-y-0 left-1 w-px bg-[var(--border-strong)]" />
      <span className="b-serif relative text-base leading-none text-[var(--text-primary)]">
        {initial}
      </span>
    </div>
  );
}
