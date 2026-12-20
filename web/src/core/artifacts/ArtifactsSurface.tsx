import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  stripArtifactFrontmatter,
  type ArtifactDto,
  type ArtifactStatus,
} from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  IconButton,
  QueryRetryState,
  SearchField,
  cn,
  useChangedAfterMount,
  useToast,
} from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { Input } from "@/core/ui/shadcn/input";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { AssistantBody } from "@/core/widgets/AssistantBody";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";
import { useDataVersion } from "@/core/data";
import { artifactChatPrompt, requestArtifactDraft } from "./chatDraft";
import { composeArtifactQuestion } from "./askAgent";
import { downloadArtifact } from "./download";
import {
  artifactTagOptions,
  filterArtifacts,
  formatArtifactDate,
  groupArtifactsByFolder,
  type ArtifactSortBy,
} from "./group";
import { useArtifactContentQuery, useArtifactMutations } from "./queries";
import {
  ArtifactSelectionAction,
  type ArtifactAskKind,
  type ArtifactSelection,
} from "./selection";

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

function statusLabel(status: ArtifactStatus): string {
  return status === "bozza"
    ? t("artifactsLibrary.statusBozza")
    : t("artifactsLibrary.statusPubblicata");
}

/** Come si mostra una proprietà del frontmatter che non è fra le cinque standard. */
function propertyValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return t("artifactsLibrary.propNone");
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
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
 * La **scheda** dell'artefatto (ticket 202): le proprietà lette dal frontmatter — le
 * cinque standard del Core più quelle dell'app, che restano nel frontmatter grezzo. È una
 * copia indicizzata: il file comanda, e si rilegge registrandolo di nuovo.
 */
function ArtifactPropertiesCard({ artifact }: { artifact: ArtifactDto }) {
  const standard = new Set(["title", "date", "tags", "status", "order"]);
  const extra = Object.entries(artifact.frontmatter).filter(([key]) => !standard.has(key));
  return (
    <section
      aria-label={t("artifactsLibrary.propertiesTitle")}
      className="rounded-card bg-canvas p-3 shadow-soft ring-1 ring-subtle"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-meta">
        <dt className="text-muted">{t("artifactsLibrary.propDate")}</dt>
        <dd className="min-w-0 text-primary">{formatArtifactDate(artifact)}</dd>
        <dt className="text-muted">{t("artifactsLibrary.propStatus")}</dt>
        <dd className="min-w-0 text-primary">
          {artifact.status ? statusLabel(artifact.status) : t("artifactsLibrary.propNone")}
        </dd>
        <dt className="text-muted">{t("artifactsLibrary.propTags")}</dt>
        <dd className="flex min-w-0 flex-wrap gap-1.5 text-primary">
          {artifact.tags.length > 0
            ? artifact.tags.map((tag) => (
                <Chip key={tag} size="sm">
                  {tag}
                </Chip>
              ))
            : t("artifactsLibrary.propNone")}
        </dd>
        {artifact.order !== null ? (
          <>
            <dt className="text-muted">{t("artifactsLibrary.propOrder")}</dt>
            <dd className="min-w-0 text-primary">{artifact.order}</dd>
          </>
        ) : null}
        {extra.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="truncate text-muted">{key}</dt>
            <dd className="min-w-0 break-words text-primary">{propertyValue(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Il documento dell'artefatto aperto: il file è la verità, quindi si legge dal server.
 *
 * Markdown → lo stesso motore della chat (`AssistantBody`: prosa, widget `openui-lang`,
 * embed, mermaid, HTML sanificato), **senza il frontmatter**: le proprietà stanno nella
 * scheda, non fra le righe da leggere. Pagina HTML → un `iframe` **sandbox** senza
 * same-origin: non tocca i cookie né il dominio dell'app. Il contenuto si può anche
 * scaricare così com'è.
 */
/**
 * Il documento ripete spesso il titolo come `# ...`: la cornice lo mostra già come H1,
 * quindi la prima intestazione identica si toglie (un solo H1 per pagina — QA UI 2026-12-18).
 */
function senzaTitoloDuplicato(markdown: string, title: string): string {
  const match = /^\s*#\s+(.+?)\s*(?:\r?\n)+/.exec(markdown);
  if (!match) return markdown;
  const norm = (value: string) =>
    value
      .replace(/[«»"'`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  if (norm(match[1]!) !== norm(title)) return markdown;
  return markdown.slice(match[0].length);
}

function ArtifactDocument({
  artifact,
  toolProvider,
  onAsk,
}: {
  artifact: ArtifactDto;
  toolProvider?: WidgetToolProvider;
  /** Selezione nel markdown → «chiedi all'agente» (ticket 203). */
  onAsk?: (selection: ArtifactSelection, kind: ArtifactAskKind) => void;
}) {
  const dataVersion = useDataVersion();
  const { showToast } = useToast();
  const contentQuery = useArtifactContentQuery(artifact.id);

  if (contentQuery.isPending) {
    return (
      <div role="status" aria-label={t("artifacts.loading")} className="space-y-2.5 py-2">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    );
  }
  if (contentQuery.isError) {
    return (
      <QueryRetryState
        message={t("artifacts.loadError")}
        onRetry={() => void contentQuery.refetch()}
      />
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
          <ArtifactSelectionAction onAsk={onAsk ?? (() => {})}>
            <AssistantBody
              text={senzaTitoloDuplicato(stripArtifactFrontmatter(content), artifact.title)}
              {...(toolProvider ? { toolProvider } : {})}
            />
          </ArtifactSelectionAction>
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
 * Non è più una scheda dentro la pagina File: elenca i documenti dell'istanza come una
 * **libreria** (ticket 202) — raggruppati per **cartella** (collassabile), filtrabili per
 * proprietà (`status`, `tag`) e ordinabili (per `date` del documento o per `order` delle
 * serie) — e ne apre uno alla volta. La chat resta montata dietro (`AppWorkspace` la
 * nasconde, non la smonta): lo stream continua.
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

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  // La libreria: ricerca, filtri per proprietà, ordinamento, cartelle chiuse.
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ArtifactStatus | null>(null);
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<ArtifactSortBy>("date");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [toggledFolders, setToggledFolders] = useState<Record<string, boolean>>({});
  const { remove, rename, invalidate } = useArtifactMutations(appId);
  const openAnimated = useChangedAfterMount(openId);
  const aperto = artifacts.find((artifact) => artifact.id === openId) ?? null;

  const tagOptions = useMemo(() => artifactTagOptions(artifacts), [artifacts]);
  const filtrati = useMemo(
    () => filterArtifacts(artifacts, { status: statusFilter, tags: tagFilters }),
    [artifacts, statusFilter, tagFilters],
  );
  const cercati = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return filtrati;
    return filtrati.filter((artifact) =>
      [artifact.title, artifact.path, ...(artifact.tags ?? [])].some((value) =>
        (value ?? "").toLowerCase().includes(q),
      ),
    );
  }, [filtrati, query]);
  const gruppi = useMemo(
    () => groupArtifactsByFolder(cercati, { by: sortBy }),
    [cercati, sortBy],
  );

  const toggleTag = (tag: string) => {
    setTagFilters((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };
  const toggleFolder = (folder: string) => {
    setToggledFolders((prev) => (prev[folder] ? prev : { ...prev, [folder]: true }));
    setCollapsed((prev) => ({ ...prev, [folder]: !prev[folder] }));
  };
  const azzeraFiltri = () => {
    setQuery("");
    setStatusFilter(null);
    setTagFilters([]);
  };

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

  /**
   * «Chiedi all'agente» su un passaggio (ticket 203): stessa strada di «Modifica in chat»
   * — si va alla chat (quella che ha prodotto l'artefatto, o una nuova dell'agente
   * attivo) e si lascia la bozza nel composer, **senza inviarla**. La citazione è testo,
   * col contesto minimo: titolo e path dell'artefatto, la sezione più vicina.
   */
  const chiediInChat = (
    artifact: ArtifactDto,
    selection: ArtifactSelection,
    kind: ArtifactAskKind,
  ) => {
    const primo = location.pathname.split("/").filter(Boolean)[0];
    const basePath = primo ? `/${primo}` : `/${appId}`;
    const testo = composeArtifactQuestion({
      quote: selection.quote,
      artifact: { title: artifact.title, path: artifact.path },
      section: selection.section,
      instruction:
        kind === "explain"
          ? t("artifactAsk.instructionExplain")
          : t("artifactAsk.instructionAsk"),
    });
    const destinazione = artifact.chatId
      ? `${basePath}/chat/${encodeURIComponent(artifact.chatId)}`
      : basePath;
    navigate(destinazione);
    requestArtifactDraft(testo, !artifact.chatId);
  };

  if (aperto) {
    return (
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        <div
          key={aperto.id}
          className={cn(
            "mx-auto w-full max-w-4xl space-y-3 p-4 md:p-6",
            openAnimated && "motion-rise-fast",
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenId(null);
                setRenamingId(null);
              }}
              className="tap-target mr-auto inline-flex items-center gap-1.5 text-meta text-accent hover:underline"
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
          <h1 className="min-w-0 break-words text-title font-medium text-primary">
            {aperto.title}
          </h1>
          <ArtifactPropertiesCard artifact={aperto} />
          <ArtifactDocument
            artifact={aperto}
            onAsk={(selection, kind) => chiediInChat(aperto, selection, kind)}
            {...(toolProvider ? { toolProvider } : {})}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
        {error ? (
          <QueryRetryState
            message={t("artifactsSurface.listLoadError")}
            onRetry={onChanged}
          />
        ) : artifacts.length === 0 ? (
          <p className="text-meta text-muted">{t("artifacts.empty")}</p>
        ) : (
          <div className="space-y-5">
            {/* La barra della libreria: filtri per proprietà e ordinamento. */}
            <div
              role="group"
              aria-label={t("artifactsLibrary.filtersAria")}
              className="flex flex-wrap items-center gap-x-4 gap-y-2"
            >
              <SearchField
                variant="pill"
                value={query}
                onChange={setQuery}
                placeholder={t("artifactsLibrary.searchPlaceholder")}
                ariaLabel={t("artifactsLibrary.searchAria")}
                clearAriaLabel={t("common.clearSearch")}
                className="min-w-0 flex-1 basis-56"
              />
              <div
                role="group"
                aria-label={t("artifactsLibrary.statusFilterAria")}
                className="flex flex-wrap items-center gap-1.5"
              >
                <Chip
                  size="sm"
                  active={statusFilter === null}
                  aria-pressed={statusFilter === null}
                  onClick={() => setStatusFilter(null)}
                >
                  {t("artifactsLibrary.statusAll")}
                </Chip>
                {(["bozza", "pubblicata"] as const).map((status) => (
                  <Chip
                    key={status}
                    size="sm"
                    active={statusFilter === status}
                    aria-pressed={statusFilter === status}
                    onClick={() => setStatusFilter(statusFilter === status ? null : status)}
                  >
                    {statusLabel(status)}
                  </Chip>
                ))}
              </div>
              {tagOptions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-micro uppercase tracking-wider text-muted">
                    {t("artifactsLibrary.tagsLabel")}
                  </span>
                  {tagOptions.map((tag) => {
                    const attivo = tagFilters.includes(tag);
                    return (
                      <Chip
                        key={tag}
                        size="sm"
                        active={attivo}
                        aria-pressed={attivo}
                        aria-label={t("artifactsLibrary.tagFilterAria", { tag })}
                        onClick={() => toggleTag(tag)}
                      >
                        {tag}
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
              <div
                role="group"
                aria-label={t("artifactsLibrary.sortAria")}
                className="flex min-w-0 flex-wrap items-center gap-1.5 sm:ml-auto"
              >
                <span className="text-micro uppercase tracking-wider text-muted">
                  {t("artifactsLibrary.sortLabel")}
                </span>
                {(["date", "order"] as const).map((sort) => (
                  <Chip
                    key={sort}
                    size="sm"
                    active={sortBy === sort}
                    aria-pressed={sortBy === sort}
                    aria-label={
                      sort === "date"
                        ? t("artifactsLibrary.sortDateAria")
                        : t("artifactsLibrary.sortOrderAria")
                    }
                    onClick={() => setSortBy(sort)}
                  >
                    {sort === "date"
                      ? t("artifactsLibrary.sortDate")
                      : t("artifactsLibrary.sortOrder")}
                  </Chip>
                ))}
              </div>
            </div>

            {gruppi.length === 0 ? (
              <div className="space-y-2">
                <p className="text-meta text-muted">{t("artifactsLibrary.noMatches")}</p>
                <Button size="sm" variant="secondary" onClick={azzeraFiltri}>
                  {t("artifactsLibrary.clearFilters")}
                </Button>
              </div>
            ) : (
              <div className="space-y-5">
                {gruppi.map((gruppo) => {
                  const chiuso = Boolean(collapsed[gruppo.key]);
                  return (
                    <section
                      key={gruppo.key || "__radice"}
                      aria-label={gruppo.label}
                      className="space-y-2"
                    >
                      <button
                        type="button"
                        aria-expanded={!chiuso}
                        aria-label={t("artifactsLibrary.collapseAria", {
                          folder: gruppo.label,
                        })}
                        onClick={() => toggleFolder(gruppo.key)}
                        className="tap-target -my-1 flex items-center gap-1.5 rounded-control px-1 py-1 text-micro font-medium uppercase tracking-wider text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary"
                      >
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                            chiuso && "-rotate-90",
                          )}
                        />
                        <span className="truncate">{gruppo.label}</span>
                        <span className="text-muted">({gruppo.artifacts.length})</span>
                      </button>
                      {chiuso ? null : (
                        /* `min-w-0` sul grid item: senza, il `min-content` del figlio allarga la cella e la
                           pagina sfonda la finestra (misurato a 390: section 586 su viewport 390). */
                        <div className={toggledFolders[gruppo.key] ? "motion-disclosure-in" : undefined}>
                          <div className={toggledFolders[gruppo.key] ? "motion-disclosure-inner" : undefined}>
                            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
                              {gruppo.artifacts.map((artifact) => (
                                <div
                                  key={artifact.id}
                                  className="motion-card-lift group/card flex min-w-0 flex-col rounded-card bg-canvas p-4 shadow-soft ring-1 ring-subtle"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    {renamingId === artifact.id ? (
                                      <ArtifactNameForm
                                        initial={artifact.title}
                                        ariaLabel={t("artifacts.renameAria", {
                                          title: artifact.title,
                                        })}
                                        onConfirm={(title) => void confermaRinomina(artifact, title)}
                                        onCancel={() => setRenamingId(null)}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => onOpenId(artifact.id)}
                                        aria-label={t("artifacts.openAria", {
                                          title: artifact.title,
                                        })}
                                        className="min-w-0 flex-1 text-left"
                                      >
                                        <h3 className="line-clamp-2 break-words text-title font-medium text-primary">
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
                                      className="shrink-0 text-muted opacity-0 transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                                    />
                                  </div>
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <Chip size="sm">
                                      {artifact.kind === "html"
                                        ? t("artifacts.kindHtml")
                                        : t("artifacts.kindMd")}
                                    </Chip>
                                    {artifact.status ? (
                                      <Chip
                                        size="sm"
                                        tone={artifact.status === "bozza" ? "accent" : "neutral"}
                                      >
                                        {statusLabel(artifact.status)}
                                      </Chip>
                                    ) : null}
                                    {artifact.tags.map((tag) => (
                                      <Chip key={tag} size="sm">
                                        {tag}
                                      </Chip>
                                    ))}
                                    <span className="ml-auto shrink-0 whitespace-nowrap text-micro text-muted">
                                      {formatArtifactDate(artifact)}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </section>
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
