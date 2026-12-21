import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  Info,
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
  CollectionView,
  IconButton,
  QueryRetryState,
  ResponsiveSheet,
  cn,
  useChangedAfterMount,
  useToast,
  type FilterGroup,
  type FilterValue,
  type FilterValues,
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
  artifactFolderOptions,
  artifactReadingTime,
  artifactTagOptions,
  filterArtifacts,
  folderOf,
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

const STANDARD_FM_KEYS = new Set(["title", "date", "tags", "status", "order"]);
const READING_FM_KEYS = new Set([
  "readingTime",
  "reading_time",
  "readTime",
  "read_time",
  "readingMinutes",
  "reading_minutes",
  "durata",
  "duration",
  "tempo_lettura",
]);

type StatusTabId = "all" | ArtifactStatus;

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
  if (value === null || value === undefined || value === "") {
    return t("artifactsLibrary.propNone");
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Normalizza un valore scalare di frontmatter per i filtri dello sheet. */
function scalarFilterValue(value: unknown): FilterValue | null {
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed.length <= 48) return trimmed;
  }
  return null;
}

/** Costruisce gruppi di filtro dinamici per le proprietà extra del frontmatter. */
function buildExtraPropertyGroups(artifacts: readonly ArtifactDto[]): FilterGroup[] {
  const buckets = new Map<string, Map<string, { value: FilterValue; count: number }>>();
  for (const artifact of artifacts) {
    const fm = artifact.frontmatter;
    if (!fm || typeof fm !== "object") continue;
    for (const [key, raw] of Object.entries(fm)) {
      if (STANDARD_FM_KEYS.has(key) || READING_FM_KEYS.has(key)) continue;
      const val = scalarFilterValue(raw);
      if (val === null) continue;
      const id = String(val);
      let map = buckets.get(key);
      if (!map) {
        map = new Map();
        buckets.set(key, map);
      }
      const existing = map.get(id);
      if (existing) existing.count += 1;
      else map.set(id, { value: val, count: 1 });
    }
  }
  const groups: FilterGroup[] = [];
  for (const [key, map] of [...buckets.entries()].sort(([a], [b]) =>
    a.localeCompare(b, "it"),
  )) {
    if (map.size === 0 || map.size > 12) continue;
    const label = key.replace(/[-_]+/g, " ");
    groups.push({
      id: `prop:${key}`,
      label: label.charAt(0).toUpperCase() + label.slice(1),
      kind: "chips",
      multiple: true,
      options: [...map.values()]
        .sort((a, b) => String(a.value).localeCompare(String(b.value), "it"))
        .map((entry) => ({
          value: entry.value,
          label:
            typeof entry.value === "boolean"
              ? entry.value
                ? "Sì"
                : "No"
              : String(entry.value),
          count: entry.count,
        })),
    });
  }
  return groups;
}

/**
 * Menu delle azioni di un artefatto in lista: rinomina ed elimina (conferma a due tempi).
 */
function ArtifactListMenu({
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
          variant="bare"
          size="sm"
          aria-label={t("artifacts.actionsAria", { title: artifact.title })}
          className={className}
        >
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRename(artifact)}>
          <Pencil className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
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
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          {confirmDelete ? t("common.confirmDelete") : t("artifacts.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Menu `⋯` del lettore (D14): Aggiorna, Scarica, Dettagli (sheet con frontmatter e file),
 * più Rinomina ed Elimina.
 */
function ArtifactReaderMenu({
  artifact,
  canDownload,
  refreshing,
  onRefresh,
  onDownload,
  onOpenDetails,
  onRename,
  onDelete,
}: {
  artifact: ArtifactDto;
  canDownload: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onDownload: () => void;
  onOpenDetails: () => void;
  onRename: () => void;
  onDelete: () => void;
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
          variant="bare"
          aria-label={t("artifactsReader.readerActionsAria")}
        >
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={refreshing} onSelect={onRefresh}>
          <RefreshCw
            className={cn("h-3.5 w-3.5 text-muted", refreshing && "animate-spin")}
            strokeWidth={1.5}
          />
          {t("artifacts.refresh")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canDownload} onSelect={onDownload}>
          <Download className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
          {t("artifactsSurface.download")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenDetails}>
          <Info className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
          {t("artifactsReader.details")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRename}>
          <Pencil className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
          {t("artifacts.rename")}
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="danger"
          onSelect={(event) => {
            if (!confirmDelete) {
              event.preventDefault();
              setConfirmDelete(true);
              return;
            }
            onDelete();
          }}
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          {confirmDelete ? t("common.confirmDelete") : t("artifacts.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Sheet dei **Dettagli** dell'artefatto (D14): proprietà del frontmatter e file.
 */
function ArtifactDetailsSheet({
  artifact,
  open,
  onClose,
}: {
  artifact: ArtifactDto;
  open: boolean;
  onClose: () => void;
}) {
  const extra = Object.entries(artifact.frontmatter).filter(
    ([key]) => !STANDARD_FM_KEYS.has(key),
  );
  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("artifactsReader.detailsTitle")}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-body">
        <dt className="text-meta text-muted">{t("artifactsReader.propFile")}</dt>
        <dd className="min-w-0 break-all text-data text-primary">{artifact.path}</dd>
        <dt className="text-meta text-muted">{t("artifactsLibrary.propDate")}</dt>
        <dd className="min-w-0 text-data text-primary">
          {formatArtifactDate(artifact)}
        </dd>
        <dt className="text-meta text-muted">{t("artifactsLibrary.propStatus")}</dt>
        <dd className="min-w-0 text-meta text-primary">
          {artifact.status
            ? statusLabel(artifact.status)
            : t("artifactsLibrary.propNone")}
        </dd>
        <dt className="text-meta text-muted">{t("artifactsLibrary.propTags")}</dt>
        <dd className="flex min-w-0 flex-wrap gap-1.5 text-meta text-primary">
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
            <dt className="text-meta text-muted">{t("artifactsLibrary.propOrder")}</dt>
            <dd className="min-w-0 text-data text-primary">{artifact.order}</dd>
          </>
        ) : null}
        {extra.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="truncate text-meta text-muted">{key}</dt>
            <dd className="min-w-0 break-words text-meta text-primary">
              {propertyValue(value)}
            </dd>
          </div>
        ))}
      </dl>
    </ResponsiveSheet>
  );
}

/**
 * Il documento ripete spesso il titolo come `# ...`: la cornice lo mostra già come H1,
 * quindi la prima intestazione identica si toglie (un solo H1 per pagina).
 */
function senzaTitoloDuplicato(content: string, title: string): string {
  const match = /^\s*#\s+(.+?)\s*(?:\r?\n)+/.exec(content);
  if (!match) return content;
  const norm = (value: string) =>
    value
      .replace(/[«»"'`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  if (norm(match[1]!) !== norm(title)) return content;
  return content.slice(match[0].length);
}

/**
 * Vista **Lettore** (D14): header a una riga (`← Tutte` | `Modifica in chat` + `⋯`),
 * titolo serif `text-display`, corpo editoriale (`md-editorial`) e sheet `Dettagli`.
 */
function ArtifactReader({
  artifact,
  animated,
  renaming,
  refreshing,
  toolProvider,
  onBack,
  onEditInChat,
  onRefresh,
  onStartRename,
  onConfirmRename,
  onCancelRename,
  onDelete,
  onAsk,
}: {
  artifact: ArtifactDto;
  animated: boolean;
  renaming: boolean;
  refreshing: boolean;
  toolProvider?: WidgetToolProvider;
  onBack: () => void;
  onEditInChat: () => void;
  onRefresh: () => void;
  onStartRename: () => void;
  onConfirmRename: (title: string) => void;
  onCancelRename: () => void;
  onDelete: () => void;
  onAsk: (selection: ArtifactSelection, kind: ArtifactAskKind) => void;
}) {
  const dataVersion = useDataVersion();
  const { showToast } = useToast();
  const contentQuery = useArtifactContentQuery(artifact.id);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const handleDownload = () => {
    if (!contentQuery.data) return;
    try {
      downloadArtifact(artifact, contentQuery.data.content);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : t("artifactsSurface.downloadError"),
        "error",
      );
    }
  };

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div
        key={artifact.id}
        className={cn(
          "mx-auto w-full max-w-4xl space-y-5 p-4 md:p-6",
          animated && "motion-rise-fast",
        )}
      >
        <header className="flex items-center gap-2 border-b border-subtle pb-2">
          <button
            type="button"
            onClick={onBack}
            className="tap-target mr-auto inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-meta text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span>{t("artifactsReader.statusAll")}</span>
          </button>
          <Button
            size="sm"
            variant="soft"
            onClick={onEditInChat}
            className="shrink-0 whitespace-nowrap"
            leadingIcon={<MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />}
          >
            {t("artifacts.editInChat")}
          </Button>
          <ArtifactReaderMenu
            artifact={artifact}
            canDownload={Boolean(contentQuery.data)}
            refreshing={refreshing}
            onRefresh={onRefresh}
            onDownload={handleDownload}
            onOpenDetails={() => setDetailsOpen(true)}
            onRename={onStartRename}
            onDelete={onDelete}
          />
        </header>

        {renaming ? (
          <ArtifactNameForm
            initial={artifact.title}
            ariaLabel={t("artifacts.renameAria", { title: artifact.title })}
            onConfirm={onConfirmRename}
            onCancel={onCancelRename}
          />
        ) : (
          <h1 className="min-w-0 break-words text-display font-medium text-primary">
            {artifact.title}
          </h1>
        )}

        {contentQuery.isPending ? (
          <div role="status" aria-label={t("artifacts.loading")} className="space-y-2.5 py-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-5/6" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ) : contentQuery.isError ? (
          <QueryRetryState
            message={t("artifacts.loadError")}
            onRetry={() => void contentQuery.refetch()}
          />
        ) : contentQuery.data.kind === "html" ? (
          <iframe
            key={`artifact-html-${artifact.id}-${dataVersion}`}
            title={artifact.title}
            sandbox=""
            srcDoc={contentQuery.data.content}
            className="h-[70vh] w-full rounded-card border border-border bg-white"
          />
        ) : (
          <div
            key={`artifact-body-${artifact.id}-${dataVersion}`}
            className="md-editorial min-w-0"
          >
            <ArtifactSelectionAction onAsk={onAsk}>
              <AssistantBody
                text={senzaTitoloDuplicato(
                  stripArtifactFrontmatter(contentQuery.data.content),
                  artifact.title,
                )}
                {...(toolProvider ? { toolProvider } : {})}
              />
            </ArtifactSelectionAction>
          </div>
        )}

        <ArtifactDetailsSheet
          artifact={artifact}
          open={detailsOpen}
          onClose={() => setDetailsOpen(false)}
        />
      </div>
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
 * La superficie **Artefatti** (D14): stato in `UnderlineTabs`, filtri nello sheet
 * `Filtri` (`CollectionView`), cartelle come intestazioni leggibili e righe piatte
 * con hairline. La chat resta montata dietro (`AppWorkspace` la nasconde, non la smonta).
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
  const [query, setQuery] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTabId>("all");
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [folderFilters, setFolderFilters] = useState<string[]>([]);
  const [extraFilters, setExtraFilters] = useState<Record<string, FilterValue[]>>({});
  const [sortBy, setSortBy] = useState<ArtifactSortBy>("date");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [toggledFolders, setToggledFolders] = useState<Record<string, boolean>>({});
  const { remove, rename, invalidate } = useArtifactMutations(appId);
  const openAnimated = useChangedAfterMount(openId);
  const aperto = artifacts.find((artifact) => artifact.id === openId) ?? null;

  const statusCounts = useMemo(() => {
    let bozze = 0;
    let pubblicate = 0;
    for (const artifact of artifacts) {
      if (artifact.status === "bozza") bozze += 1;
      else if (artifact.status === "pubblicata") pubblicate += 1;
    }
    return { all: artifacts.length, bozza: bozze, pubblicata: pubblicate };
  }, [artifacts]);

  const tagOptions = useMemo(() => artifactTagOptions(artifacts), [artifacts]);
  const folderOptions = useMemo(() => artifactFolderOptions(artifacts), [artifacts]);
  const extraPropertyGroups = useMemo(
    () => buildExtraPropertyGroups(artifacts),
    [artifacts],
  );

  const filterGroups = useMemo<FilterGroup[]>(() => {
    const groups: FilterGroup[] = [];
    if (tagOptions.length > 0) {
      const counts = new Map<string, number>();
      for (const artifact of artifacts) {
        for (const tag of artifact.tags) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
      groups.push({
        id: "tags",
        label: t("artifactsLibrary.tagsLabel"),
        kind: "chips",
        multiple: true,
        options: tagOptions.map((tag) => ({
          value: tag,
          label: tag,
          count: counts.get(tag) ?? 0,
        })),
      });
    }
    if (folderOptions.length > 0) {
      groups.push({
        id: "folders",
        label: t("artifactsReader.filterFolder"),
        kind: "chips",
        multiple: true,
        options: folderOptions.map((folder) => ({
          value: folder.key,
          label: folder.label,
          count: folder.count,
        })),
      });
    }
    groups.push(...extraPropertyGroups);
    groups.push({
      id: "sort",
      label: t("artifactsReader.filterSort"),
      kind: "chips",
      multiple: false,
      options: [
        { value: "date", label: t("artifactsReader.sortDate") },
        { value: "order", label: t("artifactsReader.sortOrder") },
      ],
    });
    return groups;
  }, [artifacts, extraPropertyGroups, folderOptions, tagOptions]);

  const filterValues = useMemo<FilterValues>(() => {
    const values: FilterValues = {
      tags: tagFilters,
      folders: folderFilters,
      sort: sortBy,
    };
    for (const [key, list] of Object.entries(extraFilters)) {
      values[`prop:${key}`] = list;
    }
    return values;
  }, [extraFilters, folderFilters, sortBy, tagFilters]);

  const activeFilterCount = useMemo(() => {
    let count = tagFilters.length + folderFilters.length;
    for (const list of Object.values(extraFilters)) count += list.length;
    if (sortBy !== "date") count += 1;
    return count;
  }, [extraFilters, folderFilters.length, sortBy, tagFilters.length]);

  const filtrati = useMemo(() => {
    const status = statusTab === "all" ? null : statusTab;
    const base = filterArtifacts(artifacts, { status, tags: tagFilters });
    return base.filter((artifact) => {
      if (folderFilters.length > 0 && !folderFilters.includes(folderOf(artifact))) {
        return false;
      }
      for (const [key, wanted] of Object.entries(extraFilters)) {
        if (wanted.length === 0) continue;
        const val = scalarFilterValue(artifact.frontmatter[key]);
        if (val === null || !wanted.includes(val)) return false;
      }
      return true;
    });
  }, [artifacts, extraFilters, folderFilters, statusTab, tagFilters]);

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

  const toggleFolder = (folder: string) => {
    setToggledFolders((prev) => (prev[folder] ? prev : { ...prev, [folder]: true }));
    setCollapsed((prev) => ({ ...prev, [folder]: !prev[folder] }));
  };

  const applyFilters = (next: FilterValues) => {
    setTagFilters(
      Array.isArray(next.tags)
        ? next.tags.filter((v): v is string => typeof v === "string")
        : [],
    );
    setFolderFilters(
      Array.isArray(next.folders)
        ? next.folders.filter((v): v is string => typeof v === "string")
        : [],
    );
    setSortBy(next.sort === "order" ? "order" : "date");
    const nextExtra: Record<string, FilterValue[]> = {};
    for (const [key, val] of Object.entries(next)) {
      if (!key.startsWith("prop:")) continue;
      if (Array.isArray(val) && val.length > 0) {
        nextExtra[key.slice("prop:".length)] = val;
      }
    }
    setExtraFilters(nextExtra);
  };

  const azzeraFiltri = () => {
    setQuery("");
    setStatusTab("all");
    setTagFilters([]);
    setFolderFilters([]);
    setExtraFilters({});
    setSortBy("date");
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

  const modificaInChat = (artifact: ArtifactDto) => {
    const primo = location.pathname.split("/").filter(Boolean)[0];
    const basePath = primo ? `/${primo}` : `/${appId}`;
    const destinazione = artifact.chatId
      ? `${basePath}/chat/${encodeURIComponent(artifact.chatId)}`
      : basePath;
    navigate(destinazione);
    requestArtifactDraft(artifactChatPrompt(artifact), !artifact.chatId);
  };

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
      <ArtifactReader
        artifact={aperto}
        animated={openAnimated}
        renaming={renamingId === aperto.id}
        refreshing={refreshingId === aperto.id}
        onBack={() => {
          onOpenId(null);
          setRenamingId(null);
        }}
        onEditInChat={() => modificaInChat(aperto)}
        onRefresh={() => void aggiorna(aperto)}
        onStartRename={() => setRenamingId(aperto.id)}
        onConfirmRename={(title) => void confermaRinomina(aperto, title)}
        onCancelRename={() => setRenamingId(null)}
        onDelete={() => void rimuovi(aperto)}
        onAsk={(selection, kind) => chiediInChat(aperto, selection, kind)}
        {...(toolProvider ? { toolProvider } : {})}
      />
    );
  }

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
        {error ? (
          <QueryRetryState
            message={t("artifactsSurface.listLoadError")}
            onRetry={onChanged}
          />
        ) : artifacts.length === 0 ? (
          <p className="text-meta text-muted">{t("artifacts.empty")}</p>
        ) : (
          <CollectionView
            tabs={[
              {
                id: "all",
                label: t("artifactsReader.statusAll"),
                count: statusCounts.all,
              },
              {
                id: "bozza",
                label: t("artifactsReader.statusDrafts"),
                count: statusCounts.bozza,
              },
              {
                id: "pubblicata",
                label: t("artifactsReader.statusPublished"),
                count: statusCounts.pubblicata,
              },
            ]}
            activeTab={statusTab}
            onTabChange={(id) => setStatusTab(id as StatusTabId)}
            tabsAriaLabel={t("artifactsLibrary.statusFilterAria")}
            search={{
              value: query,
              onChange: setQuery,
              placeholder: t("artifactsLibrary.searchPlaceholder"),
              ariaLabel: t("artifactsLibrary.searchAria"),
            }}
            filters={{
              activeCount: activeFilterCount,
              groups: filterGroups,
              values: filterValues,
              onApply: applyFilters,
              onReset: () => {
                setTagFilters([]);
                setFolderFilters([]);
                setExtraFilters({});
                setSortBy("date");
              },
              title: t("artifactsLibrary.filtersAria"),
            }}
            isEmpty={gruppi.length === 0}
            empty={
              <div className="space-y-2 py-4">
                <p className="text-meta text-muted">{t("artifactsLibrary.noMatches")}</p>
                <Button size="sm" variant="secondary" onClick={azzeraFiltri}>
                  {t("artifactsLibrary.clearFilters")}
                </Button>
              </div>
            }
          >
            <div className="space-y-6 pt-1">
              {gruppi.map((gruppo) => {
                const chiuso = Boolean(collapsed[gruppo.key]);
                return (
                  <section
                    key={gruppo.key || "__radice"}
                    aria-label={gruppo.label}
                    className="space-y-1"
                  >
                    <button
                      type="button"
                      aria-expanded={!chiuso}
                      aria-label={t("artifactsLibrary.collapseAria", {
                        folder: gruppo.label,
                      })}
                      onClick={() => toggleFolder(gruppo.key)}
                      className="tap-target -mx-1 flex items-center gap-1.5 rounded-control px-1 py-1 text-micro font-medium uppercase tracking-wider text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary"
                    >
                      <ChevronDown
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className={cn(
                          "h-3.5 w-3.5 shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                          chiuso && "-rotate-90",
                        )}
                      />
                      <span className="truncate">{gruppo.label}</span>
                      <span className="text-data tabular-nums text-muted">
                        {gruppo.artifacts.length}
                      </span>
                    </button>
                    {chiuso ? null : (
                      <div
                        className={
                          toggledFolders[gruppo.key] ? "motion-disclosure-in" : undefined
                        }
                      >
                        <div
                          className={
                            toggledFolders[gruppo.key]
                              ? "motion-disclosure-inner"
                              : undefined
                          }
                        >
                          <div className="divide-y divide-subtle border-y border-subtle">
                            {gruppo.artifacts.map((artifact) => {
                              const readingTime = artifactReadingTime(artifact);
                              const metaLine = readingTime
                                ? `${formatArtifactDate(artifact)} · ${readingTime}`
                                : formatArtifactDate(artifact);
                              return (
                                <div
                                  key={artifact.id}
                                  className="group/row flex min-w-0 items-center gap-3 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/40"
                                >
                                  {renamingId === artifact.id ? (
                                    <ArtifactNameForm
                                      initial={artifact.title}
                                      ariaLabel={t("artifacts.renameAria", {
                                        title: artifact.title,
                                      })}
                                      onConfirm={(title) =>
                                        void confermaRinomina(artifact, title)
                                      }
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
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span className="min-w-0 truncate text-title font-medium text-primary">
                                          {artifact.title}
                                        </span>
                                        {artifact.status === "bozza" ? (
                                          <span className="inline-flex shrink-0 items-center rounded-badge bg-accent-soft px-1.5 py-0.5 text-micro font-medium text-accent-ink">
                                            {t("artifactsLibrary.statusBozza")}
                                          </span>
                                        ) : null}
                                      </div>
                                      <p className="mt-0.5 truncate text-data text-muted">
                                        {metaLine}
                                      </p>
                                    </button>
                                  )}
                                  <ArtifactListMenu
                                    artifact={artifact}
                                    onRename={(next) => setRenamingId(next.id)}
                                    onDelete={(next) => void rimuovi(next)}
                                    className="shrink-0 text-muted opacity-0 transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </CollectionView>
        )}
      </div>
    </div>
  );
}
