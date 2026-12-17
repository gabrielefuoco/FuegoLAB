import { useEffect, useState } from "react";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Palette,
  Pin,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { NotificationPreferencesPanel } from "@/core/notifications";
import { RoutinesPage } from "@/core/routines/RoutinesPage";
import { IconButton, ListRow } from "@/core/ui";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";

export interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Nome dell'agente attivo: la seconda sezione parla di lui. */
  agentName?: string;
  archivedCount: number;
  /** Porta alla pagina «File», scheda «File e skill». */
  onOpenFiles: () => void;
}

type SettingsView = "main" | "routines";

/**
 * Le impostazioni sono un **popup centrato**, non una sheet laterale: non c'è niente da
 * confrontare con quello che sta dietro, e un pannello che entra da destra sembrerebbe il
 * pannello dell'app.
 *
 * Due gruppi e niente di più: Profilo, Agente, più il pannello **Notifiche** (ticket 192).
 * Tema, accento e uscita restano nel Launcher: un solo posto per ogni cosa.
 *
 * Le routine (ticket 211) si gestiscono da qui: la voce sta nel gruppo dell'agente ma
 * l'elenco è **globale** (tutte le routine con l'agente e l'app a cui appartengono, storico
 * dei run compreso). La vecchia rotta `/routines` non esiste più.
 */
export function SettingsDialog({
  open,
  onClose,
  agentName,
  archivedCount,
  onOpenFiles,
}: SettingsDialogProps) {
  const [view, setView] = useState<SettingsView>("main");

  useEffect(() => {
    if (!open) setView("main");
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="lg"
        aria-label={t("shell.settings")}
        className={
          view === "routines"
            ? "h-[85dvh] max-w-2xl! overflow-hidden!"
            : undefined
        }
      >
        {view === "routines" ? (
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
            <div className="min-h-0 flex-1 overflow-hidden">
              <RoutinesPage embedded />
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

            <div className="space-y-6">
              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <User className="h-3.5 w-3.5" /> {t("shell.profileGroup")}
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas">
                  <ListRow
                    leading={<Sparkles className="h-4 w-4 text-muted" />}
                    title={t("shell.modelTitle")}
                    subtitle={t("shell.modelHint")}
                  />
                  <ListRow
                    leading={<Palette className="h-4 w-4 text-muted" />}
                    title={t("shell.appearanceTitle")}
                    subtitle={t("shell.appearanceHint")}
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
                <div className="overflow-hidden rounded-card bg-canvas">
                  <ListRow
                    leading={<Clock className="h-4 w-4 text-muted" />}
                    title={t("routines.title")}
                    subtitle={t("notifications.routinesEntryHint")}
                    trailing={
                      <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />
                    }
                    onClick={() => setView("routines")}
                  />
                  <ListRow
                    leading={<FileText className="h-4 w-4 text-muted" />}
                    title={t("shell.agentFilesTitle")}
                    subtitle={t("shell.agentFilesHint")}
                    trailing={
                      <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />
                    }
                    onClick={onOpenFiles}
                  />
                  <ListRow
                    leading={<Pin className="h-4 w-4 text-muted" />}
                    title={t("shell.historyTitle")}
                    subtitle={t("shell.historyHint", { count: archivedCount })}
                  />
                </div>
              </section>

              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <Bell className="h-3.5 w-3.5" />{" "}
                  {t("notifications.preferencesTitle")}
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas">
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
  );
}
