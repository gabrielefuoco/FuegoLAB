import { FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import type { AttachmentDto } from "@fuegolab/shared/apps";
import { t } from "@/core/i18n/strings.it";
import { Tooltip, cn } from "@/core/ui";
import { downloadAttachment, formatSize } from "./api";

function iconFor(mime: string) {
  if (mime.startsWith("image/")) return <ImageIcon className="h-3.5 w-3.5" />;
  if (mime === "application/pdf") return <FileText className="h-3.5 w-3.5" />;
  return <Paperclip className="h-3.5 w-3.5" />;
}

export interface AttachmentPillProps {
  attachment: AttachmentDto;
  /** Se presente mostra la "x" (allegati ancora da inviare). */
  onRemove?: () => void;
  className?: string;
}

/** Pillola di un allegato: click per scaricare, "x" per toglierlo prima dell'invio. */
export function AttachmentPill({
  attachment,
  onRemove,
  className,
}: AttachmentPillProps) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-pill bg-elevated py-1 pl-3 pr-1.5 text-micro text-secondary pointer-coarse:py-0 pointer-coarse:pr-0.5",
        className,
      )}
    >
      <Tooltip label={t("chat.attachmentDownload")} side="top">
        <button
          type="button"
          onClick={() => void downloadAttachment(attachment)}
          className="tap-target inline-flex min-w-0 items-center gap-1.5 transition-colors hover:text-primary pointer-coarse:min-w-11"
        >
          {iconFor(attachment.mime)}
          <span className="max-w-[16rem] truncate">{attachment.filename}</span>
          <span className="shrink-0 tabular-nums opacity-70">
            {formatSize(attachment.size)}
          </span>
        </button>
      </Tooltip>
      {onRemove ? (
        <Tooltip label={t("chat.attachmentRemove")} side="top">
          <button
            type="button"
            onClick={onRemove}
            aria-label={t("chat.attachmentRemove")}
            className="tap-target inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-accent-soft hover:text-accent pointer-coarse:min-w-11 pointer-coarse:rounded-pill"
          >
            <X className="h-3 w-3" />
          </button>
        </Tooltip>
      ) : null}
    </span>
  );
}
