import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Loader2, X } from "lucide-react";
import type {
  ChatQueueHoldReason,
  ChatQueueItemDto,
  ChatQueueSnapshot,
  ChatQueueStatus,
} from "@fuegolab/shared/queue";
import { cn } from "@/core/ui/cn";
import { Button, IconButton } from "@/core/ui";
import { t, type StringKey } from "@/core/i18n/strings.it";

/**
 * Ispettore della coda (ticket 167).
 *
 * La striscia (ticket 152) diceva **quante** richieste aspettano; qui si vede **cosa** aspetta
 * e si toglie un singolo elemento. Il popover non esiste in Radix fra le dipendenze del
 * progetto: invece di aggiungerne una per un pannello che vive in un punto solo, il pannello
 * è posizionato sopra la striscia (`bottom-full`) e chiuso da Escape, dal bottone e dal tocco
 * fuori — le tre cose che servono, senza un secondo design system.
 */
const HOLD_LABEL: Record<ChatQueueHoldReason, StringKey> = {
  paused: "chat.queuePausedLabel",
  "server-busy": "chat.queueHeldServerBusy",
};

const STATUS_LABEL: Record<ChatQueueStatus, StringKey> = {
  queued: "chat.queueStatusQueued",
  starting: "chat.queueStatusStarting",
  running: "chat.queueStatusRunning",
  completed: "chat.queueStatusCompleted",
  failed: "chat.queueStatusFailed",
  cancelled: "chat.queueStatusCancelled",
  interrupted: "chat.queueStatusInterrupted",
};

/** Il testo nell'etichetta accessibile del bottone: abbastanza per riconoscere la riga. */
function shortText(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 40 ? `${oneLine.slice(0, 40)}…` : oneLine;
}

export interface QueueInspectorProps {
  queue: ChatQueueSnapshot;
  /** Rilegge la coda dal server: la fotografia può non portare gli elementi. */
  onRefresh: () => void;
  onTogglePaused: () => void;
  onCancel: (itemId: string) => void;
  /** Elemento in attesa di risposta dalla `DELETE`: la sua riga mostra il caricamento. */
  cancellingId: string | null;
}

export function QueueInspector({
  queue,
  onRefresh,
  onTogglePaused,
  onCancel,
  cancellingId,
}: QueueInspectorProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const visibile = queue.waiting > 0 || queue.paused;

  // La striscia sparisce quando la coda si svuota (o si riprende a vuoto): un pannello
  // aperto su una coda che non c'è più resterebbe orfano sopra il composer.
  useEffect(() => {
    if (!visibile) setOpen(false);
  }, [visibile]);

  // Un'altra chat è un'altra coda: il pannello non si eredita.
  useEffect(() => {
    setOpen(false);
  }, [queue.chatId]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // In fase di cattura su `window`: l'overlay di sviluppo di OpenUI ferma l'Escape
      // prima di `document`, e un pannello che non si chiude da tastiera è un pannello rotto.
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    // In cattura: il tocco fuori chiude prima che un altro controllo lo consumi.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  const toggleOpen = useCallback(() => {
    const next = !open;
    setOpen(next);
    // Senza elementi nella fotografia l'elenco sarebbe vuoto e ingannevole: si rilegge.
    if (next && queue.items.length === 0) onRefresh();
  }, [onRefresh, open, queue.items.length]);

  if (!visibile) return null;

  const items = queue.items;

  return (
    <div ref={wrapRef} className="relative mb-2">
      <div className="flex items-center justify-between gap-2 rounded-pill bg-surface px-3 py-1.5 ring-1 ring-subtle">
        <button
          ref={triggerRef}
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={panelId}
          className="tap-target flex min-w-0 flex-1 items-center gap-1.5 text-left text-meta text-secondary transition-colors hover:text-primary"
        >
          <span className="min-w-0 truncate">
            {queue.waiting === 1
              ? t("chat.queueWaitingOne")
              : t("chat.queueWaitingMany", { n: String(queue.waiting) })}
            {queue.paused ? ` \u00b7 ${t("chat.queuePausedLabel")}` : ""}
            {items.some((item) => item.holdReason === "server-busy")
              ? ` \u00b7 ${t("chat.queueHeldServerBusy")}`
              : ""}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "h-3 w-3 shrink-0 text-muted transition-transform",
              open && "rotate-180",
            )}
          />
        </button>
        <Button size="sm" variant="ghost" className="shrink-0" onClick={onTogglePaused}>
          {queue.paused ? t("chat.queueResume") : t("chat.queuePause")}
        </Button>
      </div>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={t("chat.queueAria")}
          tabIndex={-1}
          className="absolute bottom-full left-0 right-0 z-[var(--z-floating)] mb-2 flex max-h-[min(24rem,50dvh)] flex-col overflow-hidden rounded-panel bg-surface p-3 text-primary shadow-lift ring-1 ring-subtle outline-none"
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="min-w-0 truncate text-meta font-medium text-primary">
              {t("chat.queuePanelTitle")}
            </span>
            <IconButton
              size="sm"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              aria-label={t("common.close")}
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </div>

          {items.length === 0 ? (
            <p className="px-1 py-2 text-meta text-muted">{t("chat.queueEmpty")}</p>
          ) : (
            <ul className="scroll-slim flex min-h-0 flex-col gap-2 overflow-y-auto">
              {items.map((item) => (
                <QueueRow
                  key={item.id}
                  item={item}
                  cancelling={cancellingId === item.id}
                  onCancel={() => onCancel(item.id)}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function QueueRow({
  item,
  cancelling,
  onCancel,
}: {
  item: ChatQueueItemDto;
  cancelling: boolean;
  onCancel: () => void;
}) {
  // `position` è null quando l'elemento non aspetta più (è partito): lì il numero non esiste
  // e al suo posto gira l'indicatore del turno in corso.
  const inCorso = item.position === null;
  const motivo = item.holdReason ? t(HOLD_LABEL[item.holdReason]) : null;

  return (
    <li className="flex items-start gap-2 rounded-control bg-canvas px-3 py-2 ring-1 ring-subtle">
      <span className="flex w-6 shrink-0 justify-center pt-1 text-micro text-muted">
        {item.position !== null ? (
          `#${item.position}`
        ) : (
          <Loader2 aria-hidden className="h-3 w-3 animate-spin text-accent" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 break-words text-body text-primary">
          {item.text}
        </p>
        <p className="mt-1 text-meta text-muted">
          {t(STATUS_LABEL[item.status])}
          {motivo ? ` \u00b7 ${motivo}` : ""}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0"
        loading={cancelling}
        onClick={onCancel}
        aria-label={t("chat.queueItemCancelAria", { text: shortText(item.text) })}
      >
        {t("common.cancel")}
      </Button>
    </li>
  );
}
