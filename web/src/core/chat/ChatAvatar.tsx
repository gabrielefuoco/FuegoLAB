import type { ComponentType } from "react";
import { cn } from "@/core/ui/cn";

/**
 * L'avatar di una bolla (ticket 173), stile Telegram: cerchio con l'immagine del profilo
 * se c'è, altrimenti le iniziali del nome; per l'agente c'è l'icona che il plugin dichiara
 * (o l'iniziale del suo nome).
 *
 * `aria-hidden` di proposito: il nome sta scritto accanto alla bolla (o è l'agente stesso),
 * quindi l'avatar è decorazione e non deve essere letto due volte.
 */
export interface ChatAvatarProps {
  name: string;
  /** URL dell'immagine del profilo (`ChatAuthorDto.image`), `null` = iniziali. */
  image?: string | null;
  /** L'icona dell'agente, se il plugin la dichiara. */
  icon?: ComponentType<{ className?: string }>;
  /** `agent` = cerchio pieno d'accento; `user` = tinta neutra. */
  tone?: "user" | "agent";
  size?: "sm" | "md";
  className?: string;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function ChatAvatar({
  name,
  image,
  icon: Icon,
  tone = "user",
  size = "md",
  className,
}: ChatAvatarProps) {
  const dims = size === "sm" ? "size-6 text-micro" : "size-8 text-meta";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-control font-semibold",
        dims,
        tone === "agent"
          ? "bg-accent text-accent-on"
          : "bg-elevated text-secondary ring-1 ring-subtle",
        className,
      )}
    >
      {Icon ? (
        <Icon className="h-4 w-4" />
      ) : image ? (
        <img src={image} alt="" className="h-full w-full object-cover" />
      ) : (
        <span>{initialsOf(name)}</span>
      )}
    </span>
  );
}
