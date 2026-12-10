import { FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import type { AttachmentDto } from "@personal-os/shared/apps";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui/cn";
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
        "inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--bg-elevated)] py-1 pl-2.5 pr-1.5 text-[11px] text-[var(--text-secondary)]",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => void downloadAttachment(attachment)}
        title={t("chat.attachmentDownload")}
        className="inline-flex min-w-0 items-center gap-1.5 transition-colors hover:text-[var(--text-primary)]"
      >
        {iconFor(attachment.mime)}
        <span className="max-w-[16rem] truncate">{attachment.filename}</span>
        <span className="shrink-0 tabular-nums opacity-70">
          {formatSize(attachment.size)}
        </span>
      </button>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("chat.attachmentRemove")}
          title={t("chat.attachmentRemove")}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </span>
  );
}
