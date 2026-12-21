import { useSyncExternalStore } from "react";
import { RefreshCw, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui/cn";
import { getActiveStreamCount, shouldShowUpdateBanner, subscribeToStreams } from "./streamGate";
import { useAppUpdate } from "./useAppUpdate";

/**
 * «Nuova versione disponibile — ricarica» (ticket 157).
 *
 * Tre vincoli, in ordine di importanza:
 *
 * 1. **Non interrompe un turno.** Se un turno sta streammando l'avviso non compare: la
 *    ricarica butterebbe via la risposta a metà. Compare quando lo stream chiude, senza
 *    che l'utente debba fare niente.
 * 2. **È discreto.** Una striscia sopra la barra in basso, non un modale: la versione
 *    nuova non è un errore e non merita di fermare il lavoro. `role="status"` +
 *    `aria-live="polite"` perché chi usa uno screen reader lo senta senza essere
 *    interrotto.
 * 3. **Si può rimandare.** «Dopo» chiude l'avviso; torna al prossimo aggiornamento
 *    pubblicato, non a ogni respiro.
 */
export function UpdateBanner({ className }: { className?: string }) {
  const { needRefresh, applyUpdate, dismiss } = useAppUpdate();
  const activeStreams = useSyncExternalStore(
    subscribeToStreams,
    getActiveStreamCount,
    getActiveStreamCount,
  );

  if (!shouldShowUpdateBanner(needRefresh, activeStreams)) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "pointer-events-auto flex items-center gap-3 rounded-panel bg-surface px-3.5 py-3 text-meta text-primary shadow-lift ring-1 ring-subtle",
        className,
      )}
    >
      <RefreshCw className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t("pwa.updateAvailable")}</span>
      <button
        type="button"
        onClick={applyUpdate}
        className="shrink-0 rounded-control bg-accent px-3 py-1 text-micro font-semibold text-accent-on transition-opacity hover:opacity-90"
      >
        {t("pwa.reload")}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("pwa.later")}
        className="shrink-0 text-muted transition-colors hover:text-primary"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Il posto dove l'avviso vive: sopra la barra in basso, dentro la larghezza della colonna.
 * `pointer-events-none` sul contenitore, `auto` sulla striscia: la chat sotto resta
 * cliccabile dove la striscia non c'è.
 */
export function UpdateBannerSlot() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-[var(--z-overlay)] mx-auto flex w-full max-w-xl justify-center px-4">
      <UpdateBanner />
    </div>
  );
}
