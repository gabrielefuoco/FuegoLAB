import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, RefreshCw, X } from "lucide-react";
import type {
  BookDeletePayload,
  BookEditionCandidate,
  BookStatus,
  BookUpsertPayload,
} from "@personal-os/shared/books";
import type { PendingAction } from "@personal-os/shared/hitl";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { ResponsiveSheet, SegmentedControl, Stepper } from "@/core/ui";
import { useBookDetailOpener } from "../booksContext";
import {
  applyEditionToDraft,
  parseBookUpsertResult,
  todayIso,
} from "../bookUtils";

const STATUS_OPTIONS = [
  { value: "read", label: "Letto" },
  { value: "to_read", label: "Da leggere" },
] as const;

export function BookCoverThumb({
  src,
  title,
  sizeClass = "h-20 w-14",
  iconClass = "h-5 w-5",
}: {
  src?: string | null;
  title: string;
  sizeClass?: string;
  iconClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={`${sizeClass} shrink-0 overflow-hidden rounded-md border border-subtle bg-canvas`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted">
          <BookOpen className={iconClass} />
        </div>
      )}
    </div>
  );
}

function BookUpsertBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<BookUpsertPayload>) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const dateInputId = useId();
  const alternatives = draft.alternatives ?? [];

  const handleStatusChange = (status: BookStatus) => {
    if (status === "to_read") {
      onDraftChange({ status, rating: null, readAt: null });
    } else {
      onDraftChange({ status, readAt: draft.readAt ?? todayIso() });
    }
  };

  const handleSelectEdition = (chosen: BookEditionCandidate) => {
    onDraftChange(applyEditionToDraft(draft, chosen));
    setPickerOpen(false);
  };

  const editionSheet = (
    <ResponsiveSheet
      open={pickerOpen}
      onClose={() => setPickerOpen(false)}
      title="Scegli edizione"
      subtitle={draft.metadata.title}
    >
      <div className="divide-y divide-subtle">
        {alternatives.map((alt, idx) => (
          <button
            key={alt.externalId ?? `${alt.title}-${idx}`}
            type="button"
            onClick={() => handleSelectEdition(alt)}
            className="flex w-full items-center gap-3 py-3 text-left transition-colors hover:bg-elevated"
          >
            <BookCoverThumb
              src={alt.coverUrl}
              title={alt.title}
              sizeClass="h-14 w-10"
              iconClass="h-4 w-4"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-primary">
                {alt.title}
              </div>
              <div className="truncate text-xs text-secondary">
                {alt.authors.join(", ") || "Autore sconosciuto"}
                {alt.publishedYear ? ` · ${alt.publishedYear}` : ""}
              </div>
              {alt.isbn13 && (
                <div className="mt-0.5 text-[11px] tabular-nums text-muted">
                  ISBN {alt.isbn13}
                </div>
              )}
            </div>
          </button>
        ))}
      </div>
    </ResponsiveSheet>
  );

  return (
    <div className="space-y-3">
      {/* Metadati libro + trigger cambio edizione */}
      <div className="flex gap-3">
        <BookCoverThumb
          src={draft.metadata.coverUrl}
          title={draft.metadata.title}
        />

        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-semibold leading-snug text-primary">
            {draft.metadata.title}
          </div>
          <div className="mt-0.5 truncate text-xs text-secondary">
            {draft.metadata.authors.join(", ") || "Autore sconosciuto"}
            {draft.metadata.publishedYear
              ? ` · ${draft.metadata.publishedYear}`
              : ""}
          </div>

          {alternatives.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setPickerOpen(true)}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline disabled:opacity-45"
            >
              <RefreshCw className="h-3 w-3" />
              Cambia edizione ({alternatives.length})
            </button>
          )}
        </div>
      </div>

      {/* Switch Letto / Da leggere + Stepper 1-10 */}
      <div className="flex items-center justify-between gap-2">
        <SegmentedControl
          size="sm"
          disabled={disabled}
          ariaLabel="Stato lettura"
          className="bg-canvas"
          value={draft.status}
          onChange={handleStatusChange}
          options={STATUS_OPTIONS}
        />

        {draft.status === "read" && (
          <Stepper
            value={draft.rating}
            onChange={(rating) => onDraftChange({ rating })}
            min={1}
            max={10}
            initialUpValue={7}
            initialDownValue={5}
            allowClear
            disabled={disabled}
            suffix="/10"
            ariaLabel="Voto libro"
          />
        )}
      </div>

      {/* Data lettura (solo per Letto) */}
      {draft.status === "read" && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <label htmlFor={dateInputId} className="text-muted">
            Data lettura
          </label>
          <input
            id={dateInputId}
            type="date"
            disabled={disabled}
            value={draft.readAt ?? todayIso()}
            onChange={(e) => onDraftChange({ readAt: e.target.value || null })}
            className="rounded-md border border-subtle bg-canvas px-2 py-1 text-xs text-primary focus:border-strong focus:outline-none disabled:opacity-50"
          />
        </div>
      )}

      {/* Nota personale */}
      <textarea
        rows={2}
        disabled={disabled}
        value={draft.notes ?? ""}
        onChange={(e) => onDraftChange({ notes: e.target.value || null })}
        placeholder="Nota personale (opzionale)..."
        className="w-full resize-none rounded-lg border border-subtle bg-canvas px-2.5 py-2 text-xs text-primary placeholder:text-muted focus:border-strong focus:outline-none disabled:opacity-50"
      />

      {/* Foglio fixed montato sul body per non essere tagliato dall'overflow-x del carosello */}
      {typeof document !== "undefined"
        ? createPortal(editionSheet, document.body)
        : editionSheet}
    </div>
  );
}

function BookUpsertReceipt({
  action,
  onQuickEdit,
}: {
  action: PendingAction<BookUpsertPayload>;
  onQuickEdit?: () => void;
}) {
  const detailOpener = useBookDetailOpener();
  const parsed = parseBookUpsertResult(action.result);
  const title = parsed?.title ?? action.payload.metadata.title;
  const status = parsed?.status ?? action.payload.status;
  const rating = parsed ? parsed.rating : action.payload.rating;
  const bookId = parsed?.bookId ?? action.payload.bookId;

  if (action.status === "rejected") {
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <X className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate line-through">{title}</span>
        <span className="ml-auto shrink-0">Scartato</span>
      </div>
    );
  }

  const handleEdit =
    onQuickEdit ??
    (bookId && detailOpener
      ? () => detailOpener.openBookById(bookId)
      : undefined);

  return (
    <div className="flex items-center gap-2 text-xs">
      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="truncate font-medium text-primary">{title}</span>
      <span className="ml-auto shrink-0 text-secondary tabular-nums">
        {status === "read" ? "Letto" : "Da leggere"}
        {status === "read" && rating !== null ? ` · ${rating}/10` : ""}
      </span>
      {handleEdit && (
        <button
          type="button"
          onClick={handleEdit}
          className="shrink-0 font-medium text-accent hover:underline"
        >
          Modifica
        </button>
      )}
    </div>
  );
}

function BookDeleteBody({ draft }: HitlCardBodyProps<BookDeletePayload>) {
  return (
    <div className="space-y-2.5">
      <div className="flex gap-3">
        <BookCoverThumb
          src={draft.coverUrl}
          title={draft.title}
          sizeClass="h-16 w-11"
          iconClass="h-4 w-4"
        />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-semibold text-primary">
            {draft.title}
          </div>
          <div className="mt-0.5 truncate text-xs text-secondary">
            {draft.authors.join(", ") || "Autore sconosciuto"}
          </div>
        </div>
      </div>
      {draft.reason && (
        <p className="rounded-lg bg-canvas px-2.5 py-2 text-xs text-muted">
          {draft.reason}
        </p>
      )}
    </div>
  );
}

function BookDeleteReceipt({
  action,
}: {
  action: PendingAction<BookDeletePayload>;
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-secondary">
      {action.status === "confirmed" ? (
        <>
          <Check className="h-3.5 w-3.5 shrink-0 text-danger" />
          <span className="truncate">Rimosso: {action.payload.title}</span>
        </>
      ) : (
        <>
          <X className="h-3.5 w-3.5 shrink-0 text-muted" />
          <span className="truncate text-muted">
            Mantenuto: {action.payload.title}
          </span>
        </>
      )}
    </div>
  );
}

const bookUpsertRenderer: HitlRendererEntry<BookUpsertPayload> = {
  getHeader: (draft) => {
    if (draft.mode === "update") {
      return { label: "Aggiorna libro", tone: "neutral" };
    }
    return {
      label:
        draft.status === "read" ? "+ Aggiungi a Letti" : "+ Aggiungi a Da leggere",
      tone: "accent",
    };
  },
  CardBody: BookUpsertBody,
  ReceiptRow: BookUpsertReceipt,
};

const bookDeleteRenderer: HitlRendererEntry<BookDeletePayload> = {
  getHeader: () => ({ label: "Rimuovi libro", tone: "danger" }),
  CardBody: BookDeleteBody,
  ReceiptRow: BookDeleteReceipt,
};

export const bookHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "book.upsert": bookUpsertRenderer,
  "book.delete": bookDeleteRenderer,
};
