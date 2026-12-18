import { t } from "@/core/i18n/strings.it";
import { WorkspaceFilesView } from "@/core/workspace/WorkspaceFilesView";
import { useActiveFilesInstance } from "./useActiveFilesInstance";

/**
 * Il **pannello** dell'agente `file-editor` (ticket 208): i file del workspace dell'istanza
 * attiva — sfoglia, scarica, carica in `inbox/`, elimina.
 *
 * Non c'è una vista nuova da scrivere: il browser file è quello del core
 * (`WorkspaceFilesView`), lo stesso che la pagina «File e skill» delle impostazioni mostra
 * per ogni agente con un workspace. Qui risolve solo l'**istanza attiva** con
 * `useActiveFilesInstance` (la stessa regola del guscio) e lo monta.
 */
export function FilesPanel() {
  const { instanceId, loading } = useActiveFilesInstance();

  if (loading) {
    return (
      <div className="px-4 py-5 text-meta text-secondary">
        {t("files.panelInstanceLoading")}
      </div>
    );
  }
  if (!instanceId) {
    return (
      <div className="px-4 py-5 text-meta text-secondary">
        {t("files.panelInstanceMissing")}
      </div>
    );
  }

  return (
    <div className="p-3 md:p-4">
      <WorkspaceFilesView
        appId="files"
        agentId="file-editor"
        instanceId={instanceId}
        agentName={t("files.editorName")}
        active
      />
    </div>
  );
}
