import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  FileText,
  FolderOpen,
  FolderUp,
  Loader2,
  Paperclip,
  Upload,
} from "lucide-react";
import { ATTACHMENT_ACCEPT, formatBytes } from "@fuegolab/shared/attachments";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  ConfirmDeleteButton,
  ErrorBanner,
  ResponsiveSheet,
} from "@/core/ui";
import type { TripDocument, TripStage } from "../../types";
import { listWorkspace, tripsKeys } from "../tripsApi";
import { mimeFromFilename, parentWorkspacePath } from "../tripUtils";

export interface StageWalletSheetProps {
  open: boolean;
  stage: TripStage | null;
  instanceId: string;
  documents: readonly TripDocument[];
  busy: boolean;
  onClose: () => void;
  onAttach: (entry: { file: string; fileName: string; fileType: string }) => void;
  onUpload: (file: File) => void;
  onOpen: (doc: TripDocument) => void;
  onDelete: (doc: TripDocument) => void;
}

type WalletRoot = "inbox" | "out";

/**
 * Il «wallet» di una tappa (ticket 179): i biglietti e le prenotazioni della tappa, che
 * nel Core sono **file del workspace del viaggio** (`inbox/` o `out/`) agganciati alla
 * tappa (ticket 177). Da qui si allega un file già nel workspace, se ne carica uno nuovo
 * nell'inbox, si apre con l'anteprima del core (ticket 169) e si toglie il riferimento.
 *
 * Porta `StageWalletModal` di Viaggetto: là c'era l'upload su Supabase Storage, qui il
 * file vive su disco nel workspace dell'istanza e il documento è solo il riferimento.
 */
export function StageWalletSheet({
  open,
  stage,
  instanceId,
  documents,
  busy,
  onClose,
  onAttach,
  onUpload,
  onOpen,
  onDelete,
}: StageWalletSheetProps) {
  const userId = useCurrentUserId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [root, setRoot] = useState<WalletRoot>("inbox");
  const [subPath, setSubPath] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRoot("inbox");
    setSubPath("");
    setConfirmId(null);
  }, [open, stage?.id]);

  const folderPath = subPath ? `${root}/${subPath}` : root;
  const listing = useQuery({
    queryKey: tripsKeys(userId, instanceId).workspace(folderPath),
    queryFn: () => listWorkspace(instanceId, folderPath),
    enabled: open && Boolean(instanceId),
    ...volatileQueryOptions,
  });
  const allEntries = listing.data?.entries ?? [];
  // Un file già allegato alla tappa non si ripropone nell'elenco con «Allega»: dopo
  // l'upload compariva il doppione a un click (QA giro 3, D7).
  const attachedFiles = new Set(documents.map((doc) => doc.file));
  const entries = allEntries.filter(
    (entry) => entry.type === "dir" || !attachedFiles.has(entry.path),
  );

  const changeRoot = (next: WalletRoot) => {
    setRoot(next);
    setSubPath("");
  };

  const enterDirectory = (name: string) => {
    setSubPath((prev) => (prev ? `${prev}/${name}` : name));
  };

  const goUp = () => {
    setSubPath((prev) => parentWorkspacePath(prev) ?? "");
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("trips.walletTitle")}
      {...(stage ? { subtitle: stage.activityTitle } : {})}
    >
      <div className="flex flex-col gap-4">
        {/* ── documenti della tappa ─────────────────────────────────────────── */}
        {documents.length === 0 ? (
          <p className="rounded-control border border-dashed border-subtle px-3 py-4 text-center text-meta text-muted">
            {t("trips.walletEmpty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {documents.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center gap-2 rounded-control border border-subtle bg-surface px-3 py-2"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-meta font-medium text-primary">{doc.fileName}</p>
                  <p className="truncate text-micro text-muted">{doc.file}</p>
                </div>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpen(doc)}>
                  {t("trips.walletOpen")}
                </Button>
                <ConfirmDeleteButton
                  confirming={confirmId === doc.id}
                  label={t("trips.walletDelete")}
                  confirmLabel={t("common.confirmDelete")}
                  disabled={busy}
                  onTrigger={() => {
                    if (confirmId === doc.id) {
                      setConfirmId(null);
                      onDelete(doc);
                      return;
                    }
                    setConfirmId(doc.id);
                  }}
                />
              </li>
            ))}
          </ul>
        )}

        {/* ── aggiungi dal workspace del viaggio ───────────────────────────── */}
        <section className="flex flex-col gap-2">
          <h3 className="text-micro font-semibold uppercase tracking-wider text-muted">
            {t("trips.walletWorkspaceTitle")}
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={root === "inbox" ? "soft" : "ghost"}
              size="sm"
              onClick={() => changeRoot("inbox")}
            >
              {t("trips.walletFolderInbox")}
            </Button>
            <Button
              variant={root === "out" ? "soft" : "ghost"}
              size="sm"
              onClick={() => changeRoot("out")}
            >
              {t("trips.walletFolderOut")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              leadingIcon={<Upload className="h-3.5 w-3.5" />}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {busy ? t("trips.walletUploading") : t("trips.walletUpload")}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept={ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) onUpload(file);
              }}
            />
          </div>
          <p className="text-micro text-muted">{t("trips.walletUploadHint")}</p>

          <div className="flex items-center gap-2 text-micro text-secondary">
            {subPath && (
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={<FolderUp className="h-3.5 w-3.5" />}
                onClick={goUp}
                aria-label={t("trips.walletFolderUp")}
              >
                {t("trips.walletFolderUp")}
              </Button>
            )}
            <code className="truncate rounded-control bg-elevated px-2 py-0.5">{folderPath}/</code>
          </div>

          {listing.isLoading ? (
            <p className="flex items-center gap-2 py-2 text-meta text-secondary">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
              {t("trips.walletLoadingFiles")}
            </p>
          ) : listing.isError ? (
            <ErrorBanner
              message={listing.error instanceof Error ? listing.error.message : t("trips.loadWorkspaceError")}
              size="sm"
            />
          ) : entries.length === 0 ? (
            <p className="rounded-control border border-dashed border-subtle px-3 py-4 text-center text-meta text-muted">
              {t("trips.walletFolderEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-control border border-subtle">
              {entries.map((entry) =>
                entry.type === "dir" ? (
                  <li key={entry.path} className="border-b border-subtle last:border-b-0">
                    <button
                      type="button"
                      onClick={() => enterDirectory(entry.name)}
                      className="tap-target flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-elevated"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-meta text-primary">
                        {entry.name}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                    </button>
                  </li>
                ) : (
                  <li
                    key={entry.path}
                    className="flex items-center gap-2 border-b border-subtle px-3 py-2 last:border-b-0"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-meta text-primary">{entry.name}</p>
                      <p className="text-micro text-muted">{formatBytes(entry.size)}</p>
                    </div>
                    <Button
                      variant="soft"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        onAttach({
                          file: entry.path,
                          fileName: entry.name,
                          fileType: mimeFromFilename(entry.name),
                        })
                      }
                    >
                      {t("trips.walletAttach")}
                    </Button>
                  </li>
                ),
              )}
            </ul>
          )}
        </section>
      </div>
    </ResponsiveSheet>
  );
}
