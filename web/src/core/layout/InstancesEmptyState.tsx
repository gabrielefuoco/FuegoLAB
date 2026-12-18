import type { ComponentType } from "react";
import { House, Loader2, Plus } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button } from "@/core/ui";
import { BrandMark } from "./BrandMark";

export interface InstancesEmptyStateProps {
  appName: string;
  appIcon?: ComponentType<{ className?: string }>;
  /** Apre il dialogo di creazione della prima istanza. */
  onCreate: () => void;
  /** Torna al Launcher: senza rail e senza colonna è l'unica via d'uscita. */
  onHome: () => void;
}

/**
 * Lo stato vuoto di un'app **senza istanza di default** (Viaggi, Studio): non c'è niente da
 * mostrare finché la prima istanza non esiste, e il modo per farla nascere è qui, grande
 * quanto merita — non un «+» da trovare in un rail che non c'è.
 *
 * Il titolo è il **nome dell'app** (`h1`, es. «File»): dice in che app si è. Il messaggio
 * «Qui non c'è ancora niente» viene dopo, come testo secondario.
 */
export function InstancesEmptyState({
  appName,
  appIcon: Icon,
  onCreate,
  onHome,
}: InstancesEmptyStateProps) {
  return (
    <div className="relative flex h-full min-h-0 flex-1 items-center justify-center bg-canvas p-6">
      <button
        type="button"
        onClick={onHome}
        aria-label={t("launcher.backToLauncher")}
        className="tap-target tap-target-square absolute left-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-control bg-surface text-secondary shadow-soft ring-1 ring-subtle transition-colors hover:text-primary"
      >
        <House className="h-4 w-4" />
      </button>
      <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-card bg-surface p-6 text-center shadow-soft ring-1 ring-subtle">
        <span className="flex h-12 w-12 items-center justify-center rounded-card bg-accent-soft text-accent">
          {Icon ? (
            <Icon className="h-6 w-6" />
          ) : (
            <BrandMark className="h-9 w-9" />
          )}
        </span>
        <div className="space-y-1">
          {/* Il titolo è il **nome dell'app** (si sa in che app si è); il messaggio dice che
              è vuota, non il contrario. */}
          <h1 className="text-title font-semibold text-primary">{appName}</h1>
          <p className="text-body text-secondary">
            {t("shell.emptyInstancesTitle")}
          </p>
          <p className="text-meta text-muted">{t("shell.emptyInstancesBody")}</p>
        </div>
        <Button leadingIcon={<Plus className="h-4 w-4" />} onClick={onCreate}>
          {t("shell.emptyInstancesAction")}
        </Button>
      </div>
    </div>
  );
}

/** L'attesa breve di un'app senza default mentre la lista delle istanze arriva. */
export function InstancesLoadingState() {
  return (
    <div
      role="status"
      className="flex h-full min-h-0 flex-1 items-center justify-center gap-2 bg-canvas text-meta text-muted"
    >
      <Loader2 className="h-4 w-4 animate-spin" />
      <span>{t("shell.loadingInstances")}</span>
    </div>
  );
}
