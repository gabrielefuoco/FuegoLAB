import { useState } from "react";
import { ArrowLeft, FolderOpen, Pin, Sparkles, Trash2 } from "lucide-react";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";
import type { StringKey } from "@/core/i18n/strings.it";
import { Chip, IconButton, SegmentedControl, useToast } from "@/core/ui";
import { WidgetRenderer } from "@/core/widgets/WidgetRenderer";
import { WidgetShell } from "@/core/widgets/WidgetShell";
import { summarizeWidgetSpec } from "@/core/artifacts/summarizeSpec";
import type { WidgetBlockKind } from "@/core/artifacts/summarizeSpec";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";
import { useArtifactMutations } from "@/core/artifacts/queries";
import { useDataVersion } from "@/core/data";
import { WorkspaceFilesView } from "@/core/workspace/WorkspaceFilesView";
import { WorkspaceSkillsView } from "@/core/workspace/WorkspaceSkillsView";
import type { FileTab } from "./shell";

/** Un blocco dello spec, con il nome che l'utente legge. */
const ETICHETTA_BLOCCO: Record<WidgetBlockKind, StringKey> = {
  kpi: "artifacts.blockKpi",
  table: "artifacts.blockTable",
  chart: "artifacts.blockChart",
  form: "artifacts.blockForm",
  list: "artifacts.blockList",
};

export interface FilePageProps {
  appId: string;
  /** Il primo agente con un workspace: la pagina è del core, non del plugin. */
  agent: { id: string; name: string } | null;
  tab: FileTab;
  onTab: (tab: FileTab) => void;
  /** La scheda «Artefatti», caricata da `AppWorkspace` (una sola fonte per i conteggi). */
  artifacts: ArtifactDto[];
  artifactsError: string | null;
  onArtifactsChanged: () => void;
  toolProvider?: WidgetToolProvider;
}

/**
 * «File» è una **pagina**, non un pannello: sostituisce la chat invece di affiancarsi.
 *
 * Due schede a vista piena, ognuna con lo spazio che serve: file e skill dell'agente da una
 * parte (le skill erano una sheet: sono file del workspace, quindi stanno qui), artefatti
 * dall'altra. La chat non si smonta comunque: è nascosta, lo stream continua.
 */
export function FilePage({
  appId,
  agent,
  tab,
  onTab,
  artifacts,
  artifactsError,
  onArtifactsChanged,
  toolProvider,
}: FilePageProps) {
  const { showToast } = useToast();
  const [apertoId, setApertoId] = useState<string | null>(null);
  const { remove } = useArtifactMutations(appId);
  // Cambia a ogni invalidazione: il widget si rimonta e il suo `Query()` riparte,
  // mentre la pagina resta montata (e non perde scroll e stato).
  const dataVersion = useDataVersion();
  const aperto = artifacts.find((artifact) => artifact.id === apertoId) ?? null;

  const rimuovi = async (artifact: ArtifactDto) => {
    try {
      await remove.mutateAsync(artifact.id);
      if (apertoId === artifact.id) setApertoId(null);
      onArtifactsChanged();
      showToast(t("shell.artifactRemoved"), "info");
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("common.unknownError"), "error");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-3 pt-16 shadow-[0_1px_0_0_var(--border-subtle)] md:px-6 md:pt-3">
        <SegmentedControl
          ariaLabel={t("shell.fileTabsAria")}
          semantics="tabs"
          value={tab}
          onChange={(next) => onTab(next as FileTab)}
          options={[
            { value: "file", label: t("shell.fileTabFiles"), icon: FolderOpen },
            {
              value: "artifacts",
              label: t("artifacts.title"),
              icon: Pin,
              ...(artifacts.length > 0 ? { count: artifacts.length } : {}),
            },
          ]}
        />
      </div>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {tab === "file" ? (
          agent ? (
            <div className="grid gap-4 p-4 md:grid-cols-2 md:gap-6 md:p-6">
              <section className="min-w-0 space-y-2">
                <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <FolderOpen className="h-3.5 w-3.5" /> {t("shell.workspaceSection")}
                </h2>
                <div className="rounded-card bg-surface p-3 shadow-soft">
                  <WorkspaceFilesView
                    appId={appId}
                    agentId={agent.id}
                    agentName={agent.name}
                    active
                  />
                </div>
              </section>

              <section className="min-w-0 space-y-2">
                <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <Sparkles className="h-3.5 w-3.5" /> {t("shell.skillsSection")}
                </h2>
                <div className="rounded-card bg-surface p-3 shadow-soft">
                  <WorkspaceSkillsView appId={appId} agentId={agent.id} active />
                </div>
                <p className="px-1 text-micro text-muted">{t("shell.skillsPageHint")}</p>
              </section>
            </div>
          ) : (
            <p className="p-6 text-center text-meta text-muted">
              {t("shell.noWorkspaceAgent")}
            </p>
          )
        ) : aperto ? (
          <div className="space-y-3 p-4 md:p-6">
            <button
              type="button"
              onClick={() => setApertoId(null)}
              className="inline-flex items-center gap-1.5 text-meta text-accent hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("shell.artifactBackToAll")}
            </button>
            <h2 className="text-title font-medium text-primary">{aperto.title}</h2>
            <WidgetShell variant="page">
              <WidgetRenderer
                key={`artifact-${aperto.id}-${dataVersion}`}
                response={aperto.spec}
                {...(toolProvider ? { toolProvider } : {})}
              />
            </WidgetShell>
          </div>
        ) : (
          <div className="p-4 md:p-6">
            {artifactsError ? (
              <p className="text-meta text-danger">{artifactsError}</p>
            ) : artifacts.length === 0 ? (
              <p className="text-meta text-muted">{t("artifacts.empty")}</p>
            ) : (
              // `min-w-0` sul grid item: senza, il `min-content` del figlio allarga la cella e la
              // pagina sfonda la finestra (misurato a 390: section 586 su viewport 390).
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
                {artifacts.map((artifact) => {
                  const sintesi = summarizeWidgetSpec(artifact.spec);
                  return (
                  <div
                    key={artifact.id}
                    className="flex min-w-0 flex-col rounded-card bg-surface p-4 shadow-soft"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setApertoId(artifact.id)}
                        aria-label={t("shell.artifactPreview")}
                        className="min-w-0 flex-1 text-left"
                      >
                        <h3 className="truncate text-title font-medium text-primary">
                          {artifact.title}
                        </h3>
                        <p className="mt-1 text-meta text-muted">
                          {artifact.scope === "global"
                            ? t("artifacts.global")
                            : artifact.pinnedAt
                              ? new Date(artifact.pinnedAt).toLocaleDateString("it-IT")
                              : ""}
                        </p>
                      </button>
                      {artifact.scope === "global" ? null : (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          onClick={() => void rimuovi(artifact)}
                          aria-label={t("artifacts.removeAria", { title: artifact.title })}
                          title={t("artifacts.removeAria", { title: artifact.title })}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconButton>
                      )}
                    </div>
                    {/*
                     * L'anteprima è una **sintesi**, non un ritaglio. Prima era un
                     * `WidgetRenderer` intero dentro 160 px con `overflow-hidden` e
                     * `pointer-events-none`: la tabella cominciava a y=511 e il 50–100% delle
                     * colonne era irraggiungibile — oltre a far partire una `Query()` per card.
                     */}
                    <button
                      type="button"
                      onClick={() => setApertoId(artifact.id)}
                      aria-label={t("artifacts.openAria", { title: artifact.title })}
                      className="mt-3 block w-full cursor-pointer rounded-control bg-canvas px-3 py-2.5 text-left transition-colors hover:bg-elevated"
                    >
                      {sintesi.blocks.length > 0 ? (
                        <span className="flex flex-wrap items-center gap-1">
                          {sintesi.blocks.map((blocco) => (
                            <Chip key={blocco} size="sm">
                              {t(ETICHETTA_BLOCCO[blocco])}
                            </Chip>
                          ))}
                        </span>
                      ) : (
                        <span className="text-micro text-muted">
                          {t("artifacts.blockText")}
                        </span>
                      )}
                      {sintesi.subtitle ? (
                        <span className="mt-2 block truncate text-micro text-muted">
                          {sintesi.subtitle}
                        </span>
                      ) : null}
                      <span className="mt-1 block text-micro text-accent">
                        {t("artifacts.open")}
                      </span>
                    </button>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
