import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  FileText,
  Folder,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import type { WorkspaceEntryDto, WorkspaceUsageDto } from "@fuegolab/shared/workspace";
import { ResponsiveSheet, useToast } from "@/core/ui";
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

export interface WorkspaceFilesSheetProps extends WorkspaceTarget {
  /** Nome dell'agente, per non far confondere i workspace quando sono più di uno. */
  agentName?: string;
  open: boolean;
  onClose: () => void;
}

/**
 * Il workspace di un agente, visto dall'utente: sfoglia, scarica, carica in `inbox/`,
 * elimina. È nel **core**, quindi ogni app con un agente che ha un workspace ce l'ha —
 * senza scrivere un pannello per plugin.
 */
export function WorkspaceFilesSheet({
  appId,
  agentId,
  agentName,
  open,
  onClose,
}: WorkspaceFilesSheetProps) {
  const { showToast } = useToast();
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<WorkspaceEntryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [usage, setUsage] = useState<WorkspaceUsageDto | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const target: WorkspaceTarget = { appId, agentId };

  /**
   * Cifra "spazio usato": non c'è una quota, e non c'è una barra. Si ricalcola dopo ogni
   * modifica (upload, cancellazione) perché è l'unico momento in cui cambia davvero.
   */
  const refreshUsage = useCallback(async () => {
    setUsage(await workspaceUsage({ appId, agentId }));
  }, [appId, agentId]);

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
    [appId, agentId, showToast],
  );

  useEffect(() => {
    if (!open) return;
    setConfirming(null);
    void load(path);
    void refreshUsage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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
    for (const file of Array.from(files)) {
      setBusy(file.name);
      const result = await uploadWorkspaceFile(target, file);
      if (!result.ok) showToast(result.message, "error");
    }
    setBusy(null);
    showToast(t("files.uploadedToast"), "info");
    await load(path);
    await refreshUsage();
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("files.panelTitle")}
      subtitle={[
        agentName,
        path === "" ? t("files.panelRoot") : `/${path}`,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <div className="flex flex-col gap-2 p-1">
        <div className="flex items-center gap-2">
          {path !== "" ? (
            <button
              type="button"
              onClick={goUp}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("files.up")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              void load(path);
              void refreshUsage();
            }}
            aria-label={t("files.refresh")}
            title={t("files.refresh")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-medium text-[var(--accent)] hover:opacity-90"
          >
            <Upload className="h-3.5 w-3.5" />
            {t("files.upload")}
          </button>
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

        {usageLine ? (
          <p className="px-2 text-[11px] tabular-nums text-[var(--text-muted)]">{usageLine}</p>
        ) : null}

        {entries.length === 0 && !loading ? (
          <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">
            {t("files.empty")}
          </p>
        ) : null}

        <ul className="divide-y divide-[var(--border-subtle)]">
          {entries.map((entry) => (
            <li key={entry.path} className="flex items-center gap-2 py-2">
              <button
                type="button"
                onClick={() =>
                  entry.type === "dir" ? void load(entry.path) : void handleDownload(entry)
                }
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                title={entry.type === "dir" ? t("files.open") : t("files.download")}
              >
                {entry.type === "dir" ? (
                  <Folder className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                )}
                <span className="min-w-0 truncate text-sm text-[var(--text-primary)]">
                  {entry.name}
                </span>
                {entry.type === "file" ? (
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                    {formatSize(entry.size)}
                  </span>
                ) : null}
              </button>

              {busy === entry.path || busy === entry.name ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)]" />
              ) : null}

              <button
                type="button"
                onClick={() => void handleDelete(entry)}
                aria-label={
                  confirming === entry.path ? t("files.confirmDelete") : t("files.delete")
                }
                title={confirming === entry.path ? t("files.confirmDelete") : t("files.delete")}
                className={
                  confirming === entry.path
                    ? "inline-flex h-7 items-center rounded-full bg-[var(--danger-soft)] px-2 text-[11px] font-medium text-[var(--danger)]"
                    : "inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--danger)]"
                }
              >
                {confirming === entry.path ? t("files.confirmShort") : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            </li>
          ))}
        </ul>

        <p className="px-2 pt-2 text-[11px] text-[var(--text-muted)]">
          {t("files.hint")}
        </p>
      </div>
    </ResponsiveSheet>
  );
}
