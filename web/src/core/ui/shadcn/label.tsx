import * as React from "react";
import { cn } from "../cn";

/** Etichetta di campo sui token tipografici A2.2. */
export function Label({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"label">) {
  return (
    <label
      className={cn(
        "text-meta font-medium text-secondary peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
