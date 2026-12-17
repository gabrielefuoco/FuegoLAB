import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Download,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, IconButton, useToast } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { Input } from "@/core/ui/shadcn/input";
import { AssistantBody } from "@/core/widgets/AssistantBody";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";
import { useDataVersion } from "@/core/data";
import { artifactChatPrompt, requestArtifactDraft } from "./chatDraft";
import { downloadArtifact } from "./download";
import { groupArtifactsByDate } from "./group";
import { useArtifactContentQuery, useArtifactMutations } from "./queries";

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
 * Le azioni di un artefatto stanno in un menu, non su card sempre aperte: rinomina ed
 * elimina sono gesti rari e distruttivi (l'elimina ha la conferma a due tempi come le
 * chat). Eliminare toglie l'artefatto dalle viste, non il file dal workspace.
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

/**
 * Il documento dell'artefatto aperto: il file è la verità, quindi si legge dal server.
 *
 * Markdown → lo stesso motore della chat (`AssistantBody`: prosa, widget `openui-lang`,
 * embed, mermaid, HTML sanificato). Pagina HTML → un `iframe` **sandbox** senza
 * same-origin: non tocca i cookie né il dominio dell'app. Il contenuto si può anche
 * scaricare così com'è.
 */
function ArtifactDocument({
  artifact,
  toolProvider,
}: {
  artifact: ArtifactDto;
  toolProvider?: WidgetToolProvider;
}) {
  const dataVersion = useDataVersion();
  const { showToast } = useToast();
  const contentQuery = useArtifactContentQuery(artifact.id);

  if (contentQuery.isPending) {
    return <p className="text-meta text-muted">{t("artifacts.loading")}</p>;
  }
  if (contentQuery.isError) {
    return (
      <p className="text-meta text-danger">
        {contentQuery.error instanceof Error
          ? contentQuery.error.message
          : t("artifacts.loadError")}
      </p>
    );
  }
  const { kind, content } = contentQuery.data;
  const scarica = () => {
    try {
      downloadArtifact(artifact, content);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : t("artifactsSurface.downloadError"),
        "error",
      );
    }
  };
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-micro text-muted">
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{artifact.path}</span>
        </p>
        <Button
          size="sm"
          variant="ghost"
          onClick={scarica}
          aria-label={t("artifactsSurface.downloadAria", { title: artifact.title })}
          leadingIcon={<Download className="h-3.5 w-3.5" />}
        >
          {t("artifactsSurface.download")}
        </Button>
      </div>
      {kind === "html" ? (
        <iframe
          key={`artifact-html-${artifact.id}-${dataVersion}`}
          title={artifact.title}
          sandbox=""
          srcDoc={content}
          className="h-[70vh] w-full rounded-card border border-line bg-white"
        />
      ) : (
        <div key={`artifact-md-${artifact.id}-${dataVersion}`} className="min-w-0">
          <AssistantBody text={content} {...(toolProvider ? { toolProvider } : {})} />
        </div>
      )}
    </div>
  );
}

export interface ArtifactsSurfaceProps {
  appId: string;
  /** Gli artefatti dell'istanza attiva, caricati da `AppWorkspace` (una sola fonte). */
  artifacts: ArtifactDto[];
  error: string | null;
  /** Un artefatto è cambiato (rinomina, elimina, aggiorna): la cornice rilegge la lista. */
  onChanged: () => void;
  /** L'artefatto aperto (controllato dalla cornice: serve anche alla presenza). */
  openId: string | null;
  onOpenId: (id: string | null) => void;
  toolProvider?: WidgetToolProvider;
}

/**
 * La superficie **Artefatti** (ticket 183): il terzo pannello, di pari importanza alla chat.
 *
 * Non è più una scheda dentro la pagina File: elenca i documenti dell'istanza **per data**
 * (oggi in cima, archivio sotto) e ne apre uno alla volta. La chat resta montata dietro
 * (`AppWorkspace` la nasconde, non la smonta): lo stream continua.
 *
 * `?artefatto=<id>` è solo un ingresso (notifica, palette dei comandi): l'aperto resta
 * pilotato dalla cornice, così anche il battito di presenza sa **quale** documento si sta
 * guardando (`artifactId`) e la notifica di 182 tace solo in quel caso.
 */
export function ArtifactsSurface({
  appId,
  artifacts,
  error,
  onChanged,
  openId,
  onOpenId,
  toolProvider,
}: ArtifactsSurfaceProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast } = useToast();
  const artefattoDaQuery = new URLSearchParams(location.search).get("artefatto");
  useEffect(() => {
    if (artefattoDaQuery) onOpenId(artefattoDaQuery);
  }, [artefattoDaQuery, onOpenId]);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const { remove, rename, invalidate } = useArtifactMutations(appId);
  const aperto = artifacts.find((artifact) => artifact.id === openId) ?? null;

  const rimuovi = async (artifact: ArtifactDto) => {
    try {
      await remove.mutateAsync(artifact.id);
      if (openId === artifact.id) onOpenId(null);
      if (renamingId === artifact.id) setRenamingId(null);
      onChanged();
      showToast(t("shell.artifactRemoved"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("common.unknownError"), "error");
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
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("artifacts.renameError"), "error");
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
    // Con una chat aperta l'agente si deriva da lei; senza, si torna alla radice dell'app
    // come faceva la pagina File: la bozza nel composer dice già cosa chiedere.
    const destinazione = artifact.chatId
      ? `${basePath}/chat/${encodeURIComponent(artifact.chatId)}`
      : basePath;
    navigate(destinazione);
    requestArtifactDraft(artifactChatPrompt(artifact), !artifact.chatId);
  };

  /**
   * Rilegge il documento dal disco (e rifà partire le `Query()` dei widget): `invalidate`
   * fa avanzare `dataVersion` e invalida la lista, lo stesso canale delle mutazioni.
   */
  const aggiorna = async (artifact: ArtifactDto) => {
    setRefreshingId(artifact.id);
    try {
      await invalidate();
      showToast(t("artifacts.refreshed"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("artifacts.refreshError"), "error");
    } finally {
      setRefreshingId(null);
    }
  };

  if (aperto) {
    return (
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl space-y-3 p-4 md:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenId(null);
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
            <ArtifactMenu
              artifact={aperto}
              onRename={(artifact) => setRenamingId(artifact.id)}
              onDelete={(artifact) => void rimuovi(artifact)}
            />
          </div>
          {renamingId === aperto.id ? (
            <ArtifactNameForm
              initial={aperto.title}
              ariaLabel={t("artifacts.renameAria", { title: aperto.title })}
              onConfirm={(title) => void confermaRinomina(aperto, title)}
              onCancel={() => setRenamingId(null)}
            />
          ) : null}
          <h1 className="min-w-0 truncate text-title font-semibold text-primary">
            {aperto.title}
          </h1>
          <ArtifactDocument
            artifact={aperto}
            {...(toolProvider ? { toolProvider } : {})}
          />
        </div>
      </div>
    );
  }

  const gruppi = groupArtifactsByDate(artifacts);

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
        {error ? (
          <p className="text-meta text-danger">{error}</p>
        ) : artifacts.length === 0 ? (
          <p className="text-meta text-muted">{t("artifacts.empty")}</p>
        ) : (
          <div className="space-y-6">
            {gruppi.map((gruppo) => (
              <section key={gruppo.key} aria-label={gruppo.label} className="space-y-2">
                <h2 className="px-1 text-micro font-medium uppercase tracking-wider text-muted">
                  {gruppo.label}
                </h2>
                {/* `min-w-0` sul grid item: senza, il `min-content` del figlio allarga la cella e la
                    pagina sfonda la finestra (misurato a 390: section 586 su viewport 390). */}
                <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
                  {gruppo.artifacts.map((artifact) => (
                    <div
                      key={artifact.id}
                      className="group/card flex min-w-0 flex-col rounded-card bg-canvas p-4 shadow-soft"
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
                            onClick={() => onOpenId(artifact.id)}
                            aria-label={t("artifacts.openAria", { title: artifact.title })}
                            className="min-w-0 flex-1 text-left"
                          >
                            <h3 className="truncate text-title font-medium text-primary">
                              {artifact.title}
                            </h3>
                            <p className="mt-1 truncate text-meta text-muted">
                              {artifact.path}
                            </p>
                          </button>
                        )}
                        <ArtifactMenu
                          artifact={artifact}
                          onRename={(next) => setRenamingId(next.id)}
                          onDelete={(next) => void rimuovi(next)}
                          className="shrink-0 text-muted opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Chip size="sm">
                          {artifact.kind === "html"
                            ? t("artifacts.kindHtml")
                            : t("artifacts.kindMd")}
                        </Chip>
                        <span className="min-w-0 flex-1 truncate text-micro text-muted">
                          {new Date(artifact.updatedAt).toLocaleDateString("it-IT")}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
