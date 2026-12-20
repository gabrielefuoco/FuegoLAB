import { ArrowLeft, FolderOpen, Sparkles, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { IconButton } from "@/core/ui";
import { WorkspaceFilesView } from "@/core/workspace/WorkspaceFilesView";
import { WorkspaceSkillsView } from "@/core/workspace/WorkspaceSkillsView";

export interface FilePageProps {
  appId: string;
  /** L'istanza attiva: il workspace è il suo (ticket 170). Senza, il server risponde 404. */
  instanceId?: string | null;
  /** L'agente attivo con un workspace: i file e le skill sono i suoi. */
  agent: { id: string; name: string } | null;
  /** Torna alle impostazioni (la pagina si raggiunge da lì, in modo secondario). */
  onBack?: () => void;
  onClose?: () => void;
}

/**
 * I **File** del workspace, a pagina intera — ma **dentro le impostazioni** (ticket 183).
 *
 * Non sono più una superficie della cornice: la pillola ha `chat | panel | artifacts` e il
 * vecchio `/books/file` non è più una pagina (ricade sulla chat). Qui si arriva dalla riga
 * «File, skill e artefatti» delle impostazioni; il workspace dell'agente è lo stesso di
 * prima (`WorkspaceFilesView` + `WorkspaceSkillsView`, spostati non riscritti).
 *
 * La pagina copre la cornice senza smontarla: la chat resta montata dietro.
 */
export function FilePage({ appId, instanceId, agent, onBack, onClose }: FilePageProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <header className="flex h-14 shrink-0 items-center gap-2 px-3 md:h-12 md:px-4">
        {onBack ? (
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onBack}
            aria-label={t("filesPage.backToSettings")}
          >
            <ArrowLeft className="h-4 w-4" />
          </IconButton>
        ) : null}
        <h1 className="min-w-0 flex-1 truncate text-title font-semibold text-primary">
          {t("filesPage.title")}
        </h1>
        {agent ? (
          <span className="hidden min-w-0 truncate text-meta text-muted sm:block">
            {agent.name}
          </span>
        ) : null}
        {onClose ? (
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </IconButton>
        ) : null}
      </header>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {agent ? (
          <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 md:grid-cols-2 md:gap-6 md:p-6">
            <section className="min-w-0 space-y-2">
              <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                <FolderOpen className="h-3.5 w-3.5" /> {t("shell.workspaceSection")}
              </h2>
              <div className="rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
                <WorkspaceFilesView
                  appId={appId}
                  agentId={agent.id}
                  instanceId={instanceId ?? null}
                  agentName={agent.name}
                  active
                />
              </div>
            </section>

            <section className="min-w-0 space-y-2">
              <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                <Sparkles className="h-3.5 w-3.5" /> {t("shell.skillsSection")}
              </h2>
              <div className="rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
                <WorkspaceSkillsView
                  appId={appId}
                  agentId={agent.id}
                  instanceId={instanceId ?? null}
                  active
                />
              </div>
              <p className="px-1 text-micro text-muted">{t("shell.skillsPageHint")}</p>
            </section>
          </div>
        ) : (
          <p className="p-6 text-center text-meta text-muted">
            {t("shell.noWorkspaceAgent")}
          </p>
        )}
      </div>
    </div>
  );
}
