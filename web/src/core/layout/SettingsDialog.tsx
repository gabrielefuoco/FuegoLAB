import { useEffect, useState } from "react";
import {
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Palette,
  Pin,
  Plus,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  InstanceSettingsPanel,
  type InstanceAgentOption,
  type InstanceDto,
} from "@/core/instances";
import { NotificationPreferencesPanel } from "@/core/notifications";
import { RoutinesPage } from "@/core/routines/RoutinesPage";
import { IconButton, ListRow, cn, useChangedAfterMount } from "@/core/ui";
import { AppearancePanel } from "./AppearancePanel";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";

/**
 * L'istanza attiva da amministrare (ticket 176): il pannello «Istanza» mostra nome, agenti
 * dentro e membri. Assente quando l'app non ha ancora un'istanza attiva.
 */
export interface SettingsInstance {
  instance: InstanceDto;
  /** Le definizioni d'agente dell'app (manifest): i candidati ad aggiungersi. */
  agents: readonly InstanceAgentOption[];
  /** L'istanza è stata cancellata: chi monta chiude il dialogo e sceglie dove andare. */
  onDeleted: (instanceId: string) => void;
}

export interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Nome dell'agente attivo: la seconda sezione parla di lui. */
  agentName?: string;
  /**
   * `true` se l'agente attivo dichiara `workspace: true` nel manifest. La riga «File, skill e
   * artefatti» esiste solo in quel caso: un agente senza workspace aprirebbe una pagina che
   * dice «Questo agente non ha un workspace» — meglio non offrirla.
   */
  agentHasWorkspace?: boolean;
  archivedCount: number;
  /** Porta alla pagina «File e skill», a pagina intera (ticket 183). */
  onOpenFiles: () => void;
  /** L'istanza attiva (ticket 176), con le definizioni d'agente dell'app. */
  instanceSettings?: SettingsInstance;
  /**
   * «Nuova istanza» (QA giro 3, D1): con l'istanza di default e una sola istanza il rail
   * non c'è e il «+» non era raggiungibile in 5 app su 7.
   */
  onNewInstance?: () => void;
}

type SettingsView = "main" | "routines" | "instance";

/**
 * Le impostazioni sono un **popup centrato**, non una sheet laterale: non c'è niente da
 * confrontare con quello che sta dietro, e un pannello che entra da destra sembrerebbe il
 * pannello dell'app.
 *
 * I gruppi: Profilo, Agente, più il pannello **Notifiche** (ticket 192) e — quando l'app
 * ha un'istanza attiva — **Istanza** (ticket 176): nome, agenti dentro, membri da
 * aggiungere e togliere, cancella istanza. Tema, accento e uscita restano nel Launcher:
 * un solo posto per ogni cosa.
 *
 * Le routine (ticket 211) si gestiscono da qui: la voce sta nel gruppo dell'agente ma
 * l'elenco è **globale** (tutte le routine con l'agente e l'app a cui appartengono, storico
 * dei run compreso). La vecchia rotta `/routines` non esiste più.
 *
 * La riga «File, skill e artefatti» compare **solo se l'agente attivo ha un workspace**
 * (`agentHasWorkspace`): un agente senza workspace non ne ha uno da mostrare, e la pagina
 * l'avrebbe detto solo dopo averla aperta.
 */
export function SettingsDialog({
  open,
  onClose,
  agentName,
  agentHasWorkspace = false,
  archivedCount,
  onOpenFiles,
  instanceSettings,
  onNewInstance,
}: SettingsDialogProps) {
  const [view, setView] = useState<SettingsView>("main");
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setView("main");
      setAppearanceOpen(false);
    }
  }, [open]);

  // Se l'istanza sparisce mentre il pannello è aperto (cancellata, o cambio app), si torna
  // alle impostazioni invece di restare su una vista senza dati.
  const vista: SettingsView =
    view === "instance" && !instanceSettings ? "main" : view;
  const vistaAnimated = useChangedAfterMount(vista);

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="lg"
        aria-label={t("shell.settings")}
        className={cn(
          "overflow-hidden!",
          vista === "routines" && "h-[85dvh] max-w-2xl!",
        )}
      >
        {vista === "routines" ? (
          <>
            <DialogHeader>
              <div className="flex min-w-0 items-center gap-2">
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setView("main")}
                  aria-label={t("notifications.routinesBackAria")}
                >
                  <ChevronLeft className="h-4 w-4" />
                </IconButton>
                <div className="min-w-0">
                  <DialogTitle>{t("routines.title")}</DialogTitle>
                  <DialogDescription className="truncate">
                    {t("notifications.routinesEntryHint")}
                  </DialogDescription>
                </div>
              </div>
              <DialogClose asChild>
                <IconButton size="sm" variant="ghost" aria-label={t("common.close")}>
                  <X className="h-4 w-4" />
                </IconButton>
              </DialogClose>
            </DialogHeader>
            <div
              key="routines"
              className={cn(
                "min-h-0 flex-1 overflow-hidden",
                vistaAnimated && "motion-rise-fast",
              )}
            >
              <RoutinesPage
                embedded
                activeAppId={instanceSettings?.instance.appId}
                activeInstanceId={instanceSettings?.instance.id ?? null}
              />
            </div>
          </>
        ) : vista === "instance" && instanceSettings ? (
          <>
            <DialogHeader>
              <div className="flex min-w-0 items-center gap-2">
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setView("main")}
                  aria-label={t("instanceSettings.backAria")}
                >
                  <ChevronLeft className="h-4 w-4" />
                </IconButton>
                <div className="min-w-0">
                  <DialogTitle>{t("instanceSettings.title")}</DialogTitle>
                  <DialogDescription className="truncate">
                    {instanceSettings.instance.name}
                  </DialogDescription>
                </div>
              </div>
              <DialogClose asChild>
                <IconButton size="sm" variant="ghost" aria-label={t("common.close")}>
                  <X className="h-4 w-4" />
                </IconButton>
              </DialogClose>
            </DialogHeader>
            <div
              key="instance"
              className={cn(
                "scroll-slim min-h-0 flex-1 overflow-y-auto",
                vistaAnimated && "motion-rise-fast",
              )}
            >
              <InstanceSettingsPanel
                instance={instanceSettings.instance}
                agents={instanceSettings.agents}
                onDeleted={instanceSettings.onDeleted}
              />
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <div>
                <DialogTitle>{t("shell.settings")}</DialogTitle>
                <DialogDescription>{t("shell.settingsSubtitle")}</DialogDescription>
              </div>
              <DialogClose asChild>
                <IconButton size="sm" variant="ghost" aria-label={t("common.close")}>
                  <X className="h-4 w-4" />
                </IconButton>
              </DialogClose>
            </DialogHeader>

            <div
              key="main"
              className={cn(
                "scroll-slim -mx-5 min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-1",
                vistaAnimated && "motion-rise-fast",
              )}
            >
              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <User className="h-3.5 w-3.5" /> {t("shell.profileGroup")}
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas [&>*:last-child]:border-b-0">
                  <ListRow
                    leading={<Palette className="h-4 w-4 text-muted" />}
                    title={t("shell.appearanceTitle")}
                    subtitle={t("shell.appearanceHint")}
                    trailing={
                      <ChevronRight
                        className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                        aria-hidden="true"
                      />
                    }
                    onClick={() => setAppearanceOpen(true)}
                  />
                </div>
              </section>

              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <Sparkles className="h-3.5 w-3.5" />{" "}
                  {agentName
                    ? t("shell.agentGroup", { name: agentName })
                    : t("shell.agentGroupFallback")}
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas [&>*:last-child]:border-b-0">
                  <ListRow
                    leading={<Clock className="h-4 w-4 text-muted" />}
                    title={t("routines.title")}
                    subtitle={t("notifications.routinesEntryHint")}
                    trailing={
                      <ChevronRight
                        className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                        aria-hidden="true"
                      />
                    }
                    onClick={() => setView("routines")}
                  />
                  {agentHasWorkspace ? (
                    <ListRow
                      leading={<FileText className="h-4 w-4 text-muted" />}
                      title={t("shell.agentFilesTitle")}
                      subtitle={t("filesPage.settingsHint")}
                      trailing={
                        <ChevronRight
                          className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                          aria-hidden="true"
                        />
                      }
                      onClick={onOpenFiles}
                    />
                  ) : null}
                  <ListRow
                    leading={<Pin className="h-4 w-4 text-muted" />}
                    title={t("shell.historyTitle")}
                    subtitle={t("shell.historyHint", { count: archivedCount })}
                  />
                </div>
              </section>

              {instanceSettings || onNewInstance ? (
                <section className="space-y-1">
                  <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                    <Building2 className="h-3.5 w-3.5" />{" "}
                    {t("instanceSettings.groupTitle")}
                  </h3>
                  <div className="overflow-hidden rounded-card bg-canvas [&>*:last-child]:border-b-0">
                    {instanceSettings ? (
                      <ListRow
                        leading={<Building2 className="h-4 w-4 text-muted" />}
                        title={instanceSettings.instance.name}
                        subtitle={
                          instanceSettings.instance.role === "owner"
                            ? t("instanceSettings.entryHint")
                            : t("instanceSettings.entryHintReadOnly")
                        }
                        trailing={
                          <ChevronRight
                            className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                            aria-hidden="true"
                          />
                        }
                        onClick={() => setView("instance")}
                      />
                    ) : null}
                    {onNewInstance ? (
                      <ListRow
                        leading={<Plus className="h-4 w-4 text-accent" />}
                        title={t("shell.newInstance")}
                        subtitle={t("shell.newInstanceHint")}
                        trailing={
                          <ChevronRight
                            className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                            aria-hidden="true"
                          />
                        }
                        onClick={onNewInstance}
                      />
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <Bell className="h-3.5 w-3.5" />{" "}
                  {t("notifications.preferencesTitle")}
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas [&>*:last-child]:border-b-0">
                  <NotificationPreferencesPanel />
                </div>
                <p className="px-1 pt-1 text-micro text-muted">
                  {t("notifications.preferencesHint")}
                </p>
              </section>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
    {appearanceOpen ? (
      <AppearancePanel open onClose={() => setAppearanceOpen(false)} />
    ) : null}
    </>
  );
}
