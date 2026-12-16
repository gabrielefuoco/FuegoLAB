import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../cn";

/**
 * Tabella semantica (`<table>`) portata sui token A2.2, con scroll orizzontale
 * contenuto su schermi stretti. Zero dipendenze esterne.
 */
export function Table({
  className,
  ...props
}: ComponentPropsWithoutRef<"table">) {
  return (
    <div className="scroll-slim relative w-full overflow-x-auto">
      <table
        className={cn("w-full caption-bottom border-collapse text-meta", className)}
        {...props}
      />
    </div>
  );
}

export function TableHeader({
  className,
  ...props
}: ComponentPropsWithoutRef<"thead">) {
  return (
    <thead
      className={cn("border-b border-subtle bg-surface/60", className)}
      {...props}
    />
  );
}

export function TableBody({
  className,
  ...props
}: ComponentPropsWithoutRef<"tbody">) {
  return (
    <tbody
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

export function TableFooter({
  className,
  ...props
}: ComponentPropsWithoutRef<"tfoot">) {
  return (
    <tfoot
      className={cn("border-t border-subtle bg-surface/60 font-medium", className)}
      {...props}
    />
  );
}

export function TableRow({
  className,
  ...props
}: ComponentPropsWithoutRef<"tr">) {
  return (
    <tr
      className={cn(
        "border-b border-subtle transition-colors hover:bg-elevated/50",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({
  className,
  ...props
}: ComponentPropsWithoutRef<"th">) {
  return (
    <th
      className={cn(
        "px-2 py-1.5 text-left align-middle text-micro font-medium uppercase tracking-wider text-muted",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  ...props
}: ComponentPropsWithoutRef<"td">) {
  return (
    <td
      className={cn("px-2 py-2 align-middle text-meta text-primary", className)}
      {...props}
    />
  );
}

export function TableCaption({
  className,
  ...props
}: ComponentPropsWithoutRef<"caption">) {
  return (
    <caption
      className={cn("mt-2 text-micro text-muted", className)}
      {...props}
    />
  );
}
