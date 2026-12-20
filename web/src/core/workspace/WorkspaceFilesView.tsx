import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  FileText,
  Folder,
  Loader2,
  RefreshCw,
  Upload,
} from "lucide-react";
import type { WorkspaceEntryDto, WorkspaceUsageDto } from "@fuegolab/shared/workspace";
import {
  Button,
  ConfirmDeleteButton,
  Tooltip,
  useToast,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { t } from "@/core/i18n/strings.it";
import { formatSize } from "@/core/attachments/api";
import {
  deleteWorkspaceEntry,
  downloadWorkspaceFile,
  listWorkspace,
  uploadWorkspaceFile,
  workspaceUsage,
  type WorkspaceTarget,
} from "./api";

export interface WorkspaceFilesViewProps extends WorkspaceTarget {
  /** Nome dell'agente, per non far confondere i workspace quando sono più di uno. */
  agentName?: string;
  /** La vista è a schermo: si legge solo quando lo è (una pagina, non una sheet). */
  active: boolean;
}

/**
 * Il workspace di un agente, visto dall'utente: sfoglia, scarica, carica in `inbox/`,
 * elimina. È nel **core**, quindi ogni app con un agente che ha un workspace ce l'ha —
 * senza scrivere un pannello per plugin.
 *
 * Vive nella pagina «File» (prima scheda): era una sheet, e le sheet si aprono da un'icona
 * nell'header che ora non esiste più.
 */
export function WorkspaceFilesView({
  appId,
  agentId,
  instanceId,
  agentName,
  active,
}: WorkspaceFilesViewProps) {
  const { showToast } = useToast();
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<WorkspaceEntryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [usage, setUsage] = useState<WorkspaceUsageDto | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const target: WorkspaceTarget = { appId, agentId, instanceId };

  /**
   * Cifra "spazio usato": non c'è una quota, e non c'è una barra. Si ricalcola dopo ogni
   * modifica (upload, cancellazione) perché è l'unico momento in cui cambia davvero.
   */
  const refreshUsage = useCallback(async () => {
    setUsage(await workspaceUsage({ appId, agentId, instanceId }));
  }, [appId, agentId, instanceId]);

  const load = useCallback(
    async (nextPath: string) => {
      setLoading(true);
      try {
        const listing = await listWorkspace(target, nextPath);
        setEntries(listing.entries);
        setPath(listing.path);
      } catch (error) {
        showToast(error instanceof Error ? error.message : t("common.unknownError"), "error");
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [appId, agentId, instanceId, showToast],
  );

  useEffect(() => {
    if (!active) return;
    setConfirming(null);
    void load(path);
    void refreshUsage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const usageLine = usage
    ? t(usage.partial ? "files.usagePartial" : "files.usage", {
        size: formatSize(usage.bytes),
        files: usage.files,
      })
    : null;

  const goUp = () => {
    const parent = path.split("/").slice(0, -1).join("/");
    void load(parent);
  };

  const handleDownload = async (entry: WorkspaceEntryDto) => {
    setBusy(entry.path);
    const result = await downloadWorkspaceFile(target, entry);
    setBusy(null);
    if (!result.ok) showToast(result.message ?? t("common.unknownError"), "error");
  };

  const handleDelete = async (entry: WorkspaceEntryDto) => {
    if (confirming !== entry.path) {
      setConfirming(entry.path);
      return;
    }
    setBusy(entry.path);
    const result = await deleteWorkspaceEntry(target, entry);
    setBusy(null);
    setConfirming(null);
    if (result.ok) {
      showToast(t("files.deletedToast"), "info");
      void load(path);
      void refreshUsage();
    } else {
      showToast(result.message ?? t("common.unknownError"), "error");
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files?.length) return;
    let uploaded = 0;
    for (const file of Array.from(files)) {
      setBusy(file.name);
      const result = await uploadWorkspaceFile(target, file);
      if (result.ok) uploaded += 1;
      else showToast(result.message, "error");
    }
    setBusy(null);
    // Il toast di successo solo se qualcosa è entrato davvero (prima diceva «caricato»
    // anche dopo un 404 — QA UI 2026-12-18).
    if (uploaded > 0) showToast(t("files.uploadedToast"), "info");
    await load(path);
    await refreshUsage();
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-micro tabular-nums text-muted">
        {agentName ? `${agentName} · ` : ""}
        {path === "" ? t("files.panelRoot") : `/${path}`}
        {usageLine ? ` · ${usageLine}` : ""}
      </p>

      <div className="flex items-center gap-2">
        {path !== "" ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={goUp}
            leadingIcon={<ArrowLeft className="h-3.5 w-3.5" />}
          >
            {t("files.up")}
          </Button>
        ) : null}
        {/* Aggiorna accanto a «Carica»: la stessa riga di comandi, non un'icona sciolta a
            sinistra. Il bottone con testo cresce a 44px col dito (`tap-target`). */}
        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip label={t("files.refresh")} side="bottom">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void load(path);
                void refreshUsage();
              }}
              aria-label={t("files.refresh")}
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </Button>
          </Tooltip>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => inputRef.current?.click()}
            leadingIcon={<Upload className="h-3.5 w-3.5" />}
          >
            {t("files.upload")}
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void handleUpload(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {loading && entries.length === 0 ? (
        <div
          role="status"
          aria-label={t("common.loading")}
          className="divide-y divide-[var(--border-subtle)]"
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <Skeleton className="h-4 w-4 shrink-0" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-3 w-12 shrink-0" />
            </div>
          ))}
        </div>
      ) : null}

      {entries.length === 0 && !loading ? (
        <p className="px-2 py-6 text-center text-meta text-muted">{t("files.empty")}</p>
      ) : null}

      <ul className="divide-y divide-[var(--border-subtle)]">
        {entries.map((entry) => (
          <li key={entry.path} className="flex items-center gap-2">
            <Tooltip
              label={entry.type === "dir" ? t("files.open") : t("files.download")}
              side="top"
            >
              <button
                type="button"
                onClick={() =>
                  entry.type === "dir" ? void load(entry.path) : void handleDownload(entry)
                }
                className="tap-target flex min-w-0 flex-1 items-center gap-2 rounded-control px-2 py-2 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60 hover:text-accent"
              >
                {entry.type === "dir" ? (
                  <Folder className="h-4 w-4 shrink-0 text-secondary" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-muted" />
                )}
                <span className="min-w-0 truncate text-body text-primary">{entry.name}</span>
                {entry.type === "file" ? (
                  <span className="shrink-0 text-micro tabular-nums text-muted">
                    {formatSize(entry.size)}
                  </span>
                ) : null}
              </button>
            </Tooltip>

            {busy === entry.path || busy === entry.name ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
            ) : null}

            <ConfirmDeleteButton
              confirming={confirming === entry.path}
              onTrigger={() => void handleDelete(entry)}
              label={t("files.deleteAria", { name: entry.name })}
              confirmLabel={t("files.confirmDelete")}
              confirmShortLabel={t("files.confirmShort")}
            />
          </li>
        ))}
      </ul>

      <p className="px-1 pt-2 text-micro text-muted">{t("files.hint")}</p>
    </div>
  );
}
