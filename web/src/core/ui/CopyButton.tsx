import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/core/lib/clipboard";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";

export interface CopyButtonProps {
  /** Testo originale, non il DOM renderizzato. */
  text: string;
  label?: string;
  className?: string;
  /** Durata del feedback "Copiato" in ms. */
  feedbackMs?: number;
}

/**
 * Copia `text` negli appunti e conferma per un attimo. Sui messaggi si usa l'etichetta
 * "Copia messaggio"; l'esito è annunciato via `aria-live` (lo screen reader non vede
 * l'icona cambiare).
 */
export function CopyButton({
  text,
  label,
  className,
  feedbackMs = 1500,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  const copyLabel = label ?? t("common.copy");

  const handleCopy = async () => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), feedbackMs);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleCopy()}
        aria-label={copied ? t("common.copied") : copyLabel}
        title={copied ? t("common.copied") : copyLabel}
        className={cn(
          "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]",
          copied && "text-[var(--accent)] hover:text-[var(--accent)]",
          className,
        )}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </>
  );
}
