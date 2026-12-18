import type { ReactNode } from "react";
import { cn } from "./cn";

export interface ListRowProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  className?: string;
  children?: ReactNode;
}

export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onClick,
  active = false,
  className,
  children,
}: ListRowProps) {
  const content = children ?? (
    <>
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1">
        {title !== undefined && (
          <div className="truncate text-body font-medium text-primary">
            {title}
          </div>
        )}
        {subtitle !== undefined && (
          <div className="truncate text-meta text-secondary">{subtitle}</div>
        )}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </>
  );

  const baseClass = cn(
    "group/row flex w-full items-center gap-3 border-b border-subtle px-4 py-3 text-left transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)]",
    active && "bg-elevated",
    onClick && "cursor-pointer hover:bg-elevated active:bg-elevated/80",
    className,
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
}
