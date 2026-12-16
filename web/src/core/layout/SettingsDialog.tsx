import { ChevronRight, FileText, Palette, Pin, Sparkles, User, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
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

/**
 * Le impostazioni sono un **popup centrato**, non una sheet laterale: non c'è niente da
 * confrontare con quello che sta dietro, e un pannello che entra da destra sembrerebbe il
 * pannello dell'app.
 *
 * Due gruppi e niente di più. Tema, accento e uscita restano nel Launcher: un solo posto per
 * ogni cosa, e una riga che lo dice invece di duplicare i controlli.
 */
export function SettingsDialog({
  open,
  onClose,
  agentName,
  archivedCount,
  onOpenFiles,
}: SettingsDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent size="lg" aria-label={t("shell.settings")}>
        <DialogHeader>
          <div>
            <DialogTitle>{t("shell.settings")}</DialogTitle>
            <DialogDescription>{t("shell.settingsSubtitle")}</DialogDescription>
          </div>
          <DialogClose asChild>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={t("common.close")}
            >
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
                leading={<FileText className="h-4 w-4 text-muted" />}
                title={t("shell.agentFilesTitle")}
                subtitle={t("shell.agentFilesHint")}
                trailing={<ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />}
                onClick={onOpenFiles}
              />
              <ListRow
                leading={<Pin className="h-4 w-4 text-muted" />}
                title={t("shell.historyTitle")}
                subtitle={t("shell.historyHint", { count: archivedCount })}
              />
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
