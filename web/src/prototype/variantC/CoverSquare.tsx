// PROTOTIPO — usa e getta. Blocco-copertina minimale per Direzione C ("Strumento").

interface CoverSquareProps {
  title: string;
  tone: string | null;
  size?: "xs" | "sm";
}

export function CoverSquare({ title, tone, size = "xs" }: CoverSquareProps) {
  const initial = title.trim().charAt(0).toUpperCase() || "?";
  const dims = size === "xs" ? "h-[18px] w-[18px] text-[10px]" : "h-6 w-6 text-[11px]";

  if (!tone) {
    return (
      <span
        aria-hidden="true"
        className={`proto-c-mono inline-flex ${dims} shrink-0 items-center justify-center rounded-[2px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-muted)]`}
      >
        {initial}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`proto-c-mono inline-flex ${dims} shrink-0 items-center justify-center rounded-[2px] font-semibold text-white`}
      style={{ backgroundColor: tone }}
    >
      {initial}
    </span>
  );
}
