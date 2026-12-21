import type { ComponentType } from "react";
import type { LucideProps } from "lucide-react";

export interface IconProps extends LucideProps {
  icon: ComponentType<LucideProps>;
}

/**
 * Wrapper minimale per icone lineari Lucide con tratto 1.5px di default (D8).
 */
export function Icon({ icon: LucideIcon, strokeWidth = 1.5, ...rest }: IconProps) {
  return <LucideIcon aria-hidden="true" strokeWidth={strokeWidth} {...rest} />;
}
