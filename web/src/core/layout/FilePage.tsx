import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  FolderOpen,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";
import type { StringKey } from "@/core/i18n/strings.it";
import { Button, Chip, IconButton, SegmentedControl, useToast } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { Input } from "@/core/ui/shadcn/input";
import { WidgetRenderer } from "@/core/widgets/WidgetRenderer";
import { WidgetShell } from "@/core/widgets/WidgetShell";
import { summarizeWidgetSpec } from "@/core/artifacts/summarizeSpec";
import type { WidgetBlockKind } from "@/core/artifacts/summarizeSpec";
import { artifactChatPrompt, requestArtifactDraft } from "@/core/artifacts/chatDraft";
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

/** Rinomina in linea: `Enter` conferma, `Esc` annulla, il resto resta sul campo. */
function ArtifactNameForm({
  initial,
  ariaLabel,
  onConfirm,
  onCancel,
}: {
  initial: string;
  ariaLabel: string;
  onConfirm: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm(value.trim());
      }}
    >
      <Input
        autoFocus
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        aria-label={ariaLabel}
      />
    </form>
  );
}

/**
 * Le azioni di un artefatto stanno in un menu, non su card sempre aperte: rinomina ed elimina
 * sono gesti rari e distruttivi (l'elimina ha la conferma a due tempi come le chat). Le viste
 * generali del plugin non si toccano da qui: il server risponderebbe 404.
 */
function ArtifactMenu({
  artifact,
  onRename,
  onDelete,
  className,
}: {
  artifact: ArtifactDto;
  onRename: (artifact: ArtifactDto) => void;
  onDelete: (artifact: ArtifactDto) => void;
  className?: string;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) setConfirmDelete(false);
      }}
    >
      <DropdownMenuTrigger asChild>
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={t("artifacts.actionsAria", { title: artifact.title })}
          className={className}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRename(artifact)}>
          <Pencil className="h-3.5 w-3.5 text-muted" />
          {t("artifacts.rename")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="danger"
          onSelect={(event) => {
            if (!confirmDelete) {
              event.preventDefault();
              setConfirmDelete(true);
              return;
            }
            onDelete(artifact);
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {confirmDelete ? t("common.confirmDelete") : t("artifacts.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast } = useToast();
  // `?artefatto=<id>` (ticket 192): il click su una notifica di tipo artefatto apre
  // direttamente la sua scheda. Il query param è solo un ingresso: la scheda resta
  // pilotata da `apertoId`, come quando si clicca la riga nell'elenco.
  const artefattoDaQuery = new URLSearchParams(location.search).get("artefatto");
  const [apertoId, setApertoId] = useState<string | null>(artefattoDaQuery);
  useEffect(() => {
    if (artefattoDaQuery) setApertoId(artefattoDaQuery);
  }, [artefattoDaQuery]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const { remove, rename, invalidate } = useArtifactMutations(appId);
  // Cambia a ogni invalidazione: il widget si rimonta e il suo `Query()` riparte,
  // mentre la pagina resta montata (e non perde scroll e stato).
  const dataVersion = useDataVersion();
  const aperto = artifacts.find((artifact) => artifact.id === apertoId) ?? null;

  const rimuovi = async (artifact: ArtifactDto) => {
    try {
      await remove.mutateAsync(artifact.id);
      if (apertoId === artifact.id) setApertoId(null);
      if (renamingId === artifact.id) setRenamingId(null);
      onArtifactsChanged();
      showToast(t("shell.artifactRemoved"), "info");
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("common.unknownError"), "error");
    }
  };

  const confermaRinomina = async (artifact: ArtifactDto, title: string) => {
    if (!title) {
      showToast(t("artifacts.renameEmpty"), "error");
      return;
    }
    if (title === artifact.title) {
      setRenamingId(null);
      return;
    }
    try {
      await rename.mutateAsync({ id: artifact.id, title });
      setRenamingId(null);
      showToast(t("artifacts.renamed"), "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("artifacts.renameError"), "error");
    }
  };

  /**
   * Apre la chat e lascia la richiesta nel composer, senza inviarla: la persona può
   * correggerla prima di premere Invio. Se l'artefatto è nato in una chat si torna lì,
   * altrimenti la chat è nuova. Il percorso della chat resta quello canonico della cornice.
   */
  const modificaInChat = (artifact: ArtifactDto) => {
    const primo = location.pathname.split("/").filter(Boolean)[0];
    const basePath = primo ? `/${primo}` : `/${appId}`;
    const target = artifact.chatId
      ? `${basePath}/chat/${encodeURIComponent(artifact.chatId)}`
      : basePath;
    navigate(target);
    requestArtifactDraft(artifactChatPrompt(artifact), !artifact.chatId);
  };

  /**
   * `invalidate` fa avanzare `dataVersion` (il widget si rimonta e la sua `Query()` riparte)
   * e invalida la lista: è lo stesso canale delle mutazioni, non un secondo meccanismo.
   */
  const aggiorna = async (artifact: ArtifactDto) => {
    setRefreshingId(artifact.id);
    try {
      await invalidate();
      showToast(t("artifacts.refreshed"), "info");
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("artifacts.refreshError"), "error");
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Le linguette della **pagina** (File e skill / Artefatti) stanno sotto la fascia dei
          comandi: la pillola delle superfici è a destra nella fascia, queste sono navigazione
          interna alla pagina — due livelli, due posti, nessuno che pesta l'altro. */}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-3 pb-2 pt-0 md:px-4">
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
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setApertoId(null);
                  setRenamingId(null);
                }}
                className="mr-auto inline-flex items-center gap-1.5 text-meta text-accent hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("shell.artifactBackToAll")}
              </button>
              <Button
                size="sm"
                variant="soft"
                onClick={() => modificaInChat(aperto)}
                leadingIcon={<MessageSquare className="h-3.5 w-3.5" />}
              >
                {t("artifacts.editInChat")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void aggiorna(aperto)}
                loading={refreshingId === aperto.id}
                leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                {t("artifacts.refresh")}
              </Button>
              {aperto.scope === "global" ? null : (
                <ArtifactMenu
                  artifact={aperto}
                  onRename={(artifact) => setRenamingId(artifact.id)}
                  onDelete={(artifact) => void rimuovi(artifact)}
                />
              )}
            </div>
            {renamingId === aperto.id ? (
              <ArtifactNameForm
                initial={aperto.title}
                ariaLabel={t("artifacts.renameAria", { title: aperto.title })}
                onConfirm={(title) => void confermaRinomina(aperto, title)}
                onCancel={() => setRenamingId(null)}
              />
            ) : null}
            {/* Il titolo dell'artefatto è il `CardHeader` del widget: un `h2` sopra lo ripeteva
                due volte (visto a schermo: «La mia libreria» in sans e poi in mono). */}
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
                    className="group/card flex min-w-0 flex-col rounded-card bg-surface p-4 shadow-soft"
                  >
                    <div className="flex items-start justify-between gap-2">
                      {renamingId === artifact.id ? (
                        <ArtifactNameForm
                          initial={artifact.title}
                          ariaLabel={t("artifacts.renameAria", { title: artifact.title })}
                          onConfirm={(title) => void confermaRinomina(artifact, title)}
                          onCancel={() => setRenamingId(null)}
                        />
                      ) : (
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
                      )}
                      {artifact.scope === "global" ? null : (
                        <ArtifactMenu
                          artifact={artifact}
                          onRename={(next) => setRenamingId(next.id)}
                          onDelete={(next) => void rimuovi(next)}
                          className="shrink-0 text-muted opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                        />
                      )}
                    </div>
                    {/*
                     * La sintesi sta **nella** card, senza un secondo riquadro: chip dei blocchi e
                     * sottotitolo in riga. «Apri →» era ridondante — la card intera apre.
                     */}
                    <button
                      type="button"
                      onClick={() => {
                        setApertoId(artifact.id);
                        setRenamingId(null);
                      }}
                      aria-label={t("artifacts.openAria", { title: artifact.title })}
                      className="mt-2 flex flex-wrap items-center gap-1.5 text-left"
                    >
                      {sintesi.blocks.length > 0 ? (
                        sintesi.blocks.map((blocco) => (
                          <Chip key={blocco} size="sm">
                            {t(ETICHETTA_BLOCCO[blocco])}
                          </Chip>
                        ))
                      ) : (
                        <span className="text-micro text-muted">{t("artifacts.blockText")}</span>
                      )}
                      {sintesi.subtitle ? (
                        <span className="min-w-0 flex-1 truncate text-micro text-muted">
                          {sintesi.subtitle}
                        </span>
                      ) : null}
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
