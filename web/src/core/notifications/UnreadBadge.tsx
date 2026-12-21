import { cn } from "@/core/ui/cn";

/**
 * Il pallino con il **numero** delle non lette (ticket 192). `null` quando è zero: un
 * pallino vuoto non è un dato.
 */
export function UnreadBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-badge bg-accent px-1 text-micro font-medium leading-none tabular-nums text-accent-on ring-2 ring-surface",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
