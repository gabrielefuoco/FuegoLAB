import { useEffect, useState } from "react";
import type { AttachmentDto } from "@fuegolab/shared/apps";
import { Download, ExternalLink, Loader2, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, IconButton } from "@/core/ui";
import { cn } from "@/core/ui/cn";
import {
  Dialog,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/core/ui/shadcn/dialog";
import { downloadAttachment, fetchAttachmentBlob, formatSize } from "./api";
import { previewKind, TEXT_PREVIEW_MAX_CHARS, type PreviewKind } from "./preview";

/**
 * Anteprima di un allegato senza scaricarlo (ticket 169).
 *
 * Perché il contenuto passa da `fetchAttachmentBlob`: l'endpoint `/api/attachments/:id` è
 * protetto dai cookie e risponde `Content-Disposition: attachment`. Un `href` o un `src`
 * grezzo non porta credenziali e non verrebbe mai mostrato: si scarica il blob e si mostra
 * un object URL, che è anche l'unico modo per far vedere un PDF in `<iframe>`.
 */
type StatoAnteprima =
  | { fase: "carico" }
  | { fase: "pronto"; url: string | null; testo: string; troncato: boolean }
  | { fase: "errore"; messaggio: string };

export interface AttachmentPreviewDialogProps {
  /** `null` = dialogo chiuso. */
  attachment: AttachmentDto | null;
  onClose: () => void;
}

export function AttachmentPreviewDialog({
  attachment,
  onClose,
}: AttachmentPreviewDialogProps) {
  // Smontare il dialogo quando è chiuso evita di lasciare un Radix in ascolto per ogni pillola
  // di una chat lunga.
  if (!attachment) return null;
  return <Anteprima attachment={attachment} onClose={onClose} />;
}

function Anteprima({
  attachment,
  onClose,
}: {
  attachment: AttachmentDto;
  onClose: () => void;
}) {
  const kind = previewKind(attachment.mime, attachment.filename);
  const [stato, setStato] = useState<StatoAnteprima>({ fase: "carico" });
  const [tentativo, setTentativo] = useState(0);
  const [erroreScarica, setErroreScarica] = useState<string | null>(null);

  useEffect(() => {
    if (!kind) {
      setStato({ fase: "errore", messaggio: t("chat.attachmentPreviewError") });
      return;
    }
    let annullato = false;
    let objectUrl: string | null = null;
    setStato({ fase: "carico" });

    void (async () => {
      const esito = await fetchAttachmentBlob(attachment);
      if (annullato) return;
      if (!esito.ok) {
        setStato({ fase: "errore", messaggio: esito.message });
        return;
      }
      try {
        if (kind === "text") {
          const intero = await esito.blob.text();
          if (annullato) return;
          const troncato = intero.length > TEXT_PREVIEW_MAX_CHARS;
          setStato({
            fase: "pronto",
            url: null,
            testo: troncato ? intero.slice(0, TEXT_PREVIEW_MAX_CHARS) : intero,
            troncato,
          });
        } else {
          objectUrl = URL.createObjectURL(esito.blob);
          setStato({ fase: "pronto", url: objectUrl, testo: "", troncato: false });
        }
      } catch {
        if (!annullato) {
          setStato({ fase: "errore", messaggio: t("chat.attachmentPreviewError") });
        }
      }
    })();

    return () => {
      annullato = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment, kind, tentativo]);

  const scarica = async () => {
    setErroreScarica(null);
    const esito = await downloadAttachment(attachment);
    if (!esito.ok) {
      setErroreScarica(esito.message ?? t("chat.attachmentPreviewError"));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        className={cn(
          // Telefono: foglio dal basso che sta nello schermo, il contenuto scorre dentro.
          "inset-x-0 bottom-0 max-h-[88dvh] w-full rounded-t-[var(--radius-sheet)]",
          // Da `sm` in su: riquadro centrato, largo abbastanza per un PDF.
          "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[85dvh] sm:w-[min(56rem,calc(100%-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-panel",
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-subtle px-4 py-3">
          <div className="min-w-0">
            <SheetTitle className="truncate text-title font-medium text-primary">
              {attachment.filename}
            </SheetTitle>
            <SheetDescription className="truncate text-meta text-muted">
              {formatSize(attachment.size)}
              {attachment.mime ? ` · ${attachment.mime}` : ""}
            </SheetDescription>
          </div>
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto bg-canvas p-4">
          <ContenutoAnteprima
            kind={kind}
            attachment={attachment}
            stato={stato}
            onRiprova={() => setTentativo((n) => n + 1)}
            onErroreImmagine={(messaggio) =>
              setStato({ fase: "errore", messaggio })
            }
          />
        </div>

        {erroreScarica && (
          <p className="shrink-0 border-t border-danger bg-danger-soft px-4 py-2 text-meta text-danger">
            {erroreScarica}
          </p>
        )}

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-subtle px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Download className="h-3.5 w-3.5" />}
            onClick={() => void scarica()}
          >
            {t("chat.attachmentDownloadAction")}
          </Button>
        </div>
      </SheetContent>
    </Dialog>
  );
}

function ContenutoAnteprima({
  kind,
  attachment,
  stato,
  onRiprova,
  onErroreImmagine,
}: {
  kind: PreviewKind | null;
  attachment: AttachmentDto;
  stato: StatoAnteprima;
  onRiprova: () => void;
  onErroreImmagine: (messaggio: string) => void;
}) {
  if (stato.fase === "carico") {
    return (
      <div className="flex items-center gap-2 py-8 text-meta text-secondary">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        <span>{t("chat.attachmentPreviewLoading")}</span>
      </div>
    );
  }

  if (stato.fase === "errore") {
    return (
      <div className="flex flex-col items-start gap-2 rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger">
        <span>
          {t("chat.attachmentPreviewError")} — {stato.messaggio}
        </span>
        <Button variant="ghost" size="sm" onClick={onRiprova}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  if (kind === "image" && stato.url) {
    return (
      <div className="flex items-center justify-center">
        <img
          src={stato.url}
          alt={attachment.filename}
          onError={() => onErroreImmagine(t("chat.attachmentPreviewError"))}
          className="max-h-[60dvh] max-w-full rounded-control object-contain"
        />
      </div>
    );
  }

  if (kind === "pdf" && stato.url) {
    return (
      <div className="flex flex-col gap-2">
        {/* Il PDF si apre da un object URL: nessun contenuto remoto, nessuno script. */}
        <iframe
          src={stato.url}
          title={attachment.filename}
          className="h-[60dvh] w-full rounded-control border border-subtle bg-surface"
        />
        {/* Fallback: su iOS e su alcuni browser il PDF in iframe non si disegna. */}
        <a
          href={stato.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 self-start text-meta text-accent hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          {t("chat.attachmentPreviewOpenTab")}
        </a>
      </div>
    );
  }

  if (kind === "text") {
    return (
      <div className="flex flex-col gap-2">
        <pre className="scroll-slim max-h-[56dvh] overflow-auto whitespace-pre-wrap break-words rounded-control border border-subtle bg-surface p-3 text-meta text-secondary">
          {stato.testo}
        </pre>
        {stato.troncato && (
          <p className="text-meta text-muted">
            {t("chat.attachmentPreviewTruncated")}
          </p>
        )}
      </div>
    );
  }

  return (
    <p className="text-meta text-secondary">
      {t("chat.attachmentPreviewError")}
    </p>
  );
}
