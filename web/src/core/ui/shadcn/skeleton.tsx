import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../cn";

/** Segnaposto animato durante il caricamento dei contenuti, sui token A2.2. */
export function Skeleton({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-control bg-elevated", className)}
      {...props}
    />
  );
}
