import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, ChevronDown, RefreshCw } from "lucide-react";
import type {
  BookDeletePayload,
  BookEditionCandidate,
  BookStatus,
  BookUpsertPayload,
} from "@fuegolab/shared/books";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Button, ResponsiveSheet, SegmentedControl, Stepper, cn, ListRow } from "@/core/ui";
import { FieldInput, FieldTextarea } from "@/core/ui/Field";
import { useBookDetailOpener } from "../booksContext";
import {
  applyEditionToDraft,
  parseBookUpsertResult,
  todayIso,
} from "../bookUtils";

const STATUS_OPTIONS = [
  { value: "read", label: t("books.statusRead") },
  { value: "to_read", label: t("books.statusToRead") },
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

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div
      className={cn(
        sizeClass,
        "shrink-0 overflow-hidden rounded-card border border-subtle bg-elevated",
      )}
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
          <BookOpen className={iconClass} strokeWidth={1.5} aria-hidden="true" />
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
  const [detailsOpen, setDetailsOpen] = useState(false);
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
      title={t("books.chooseEdition")}
      subtitle={draft.metadata.title}
    >
      <div className="divide-y divide-subtle">
        {alternatives.map((alt, idx) => (
          <ListRow
            key={alt.externalId ?? `${alt.title}-${idx}`}
            onClick={() => handleSelectEdition(alt)}
            leading={
              <BookCoverThumb
                src={alt.coverUrl}
                title={alt.title}
                sizeClass="h-14 w-10"
                iconClass="h-4 w-4"
              />
            }
            title={alt.title}
            subtitle={
              <>
                {alt.authors.join(", ") || t("books.unknownAuthor")}
                {alt.publishedYear ? ` · ${alt.publishedYear}` : ""}
              </>
            }
          />
        ))}
      </div>
    </ResponsiveSheet>
  );

  return (
    <div className="space-y-3">
      {/* Metadati: copertina più grande, titolo e riga edizione */}
      <div className="flex gap-4">
        <BookCoverThumb
          src={draft.metadata.coverUrl}
          title={draft.metadata.title}
          sizeClass="h-24 w-16"
          iconClass="h-6 w-6"
        />

        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-title font-semibold text-primary">
            {draft.metadata.title}
          </div>
          <div className="mt-0.5 truncate text-meta text-secondary">
            {draft.metadata.authors.join(", ") || t("books.unknownAuthor")}
          </div>
          <div className="mt-1 text-micro text-muted">
            {[
              draft.metadata.publishedYear
                ? String(draft.metadata.publishedYear)
                : null,
              draft.metadata.isbn13
                ? t("books.isbnLabel", { isbn: draft.metadata.isbn13 })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      </div>

      {/* Stato (essenziale) + apertura dei dettagli */}
      <div className="flex items-center justify-between gap-2">
        <SegmentedControl
          size="sm"
          disabled={disabled}
          ariaLabel={t("books.readingStatusAria")}
          className="bg-canvas"
          value={draft.status}
          onChange={handleStatusChange}
          options={STATUS_OPTIONS}
        />

        <button
          type="button"
          disabled={disabled}
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((v) => !v)}
          className="tap-target inline-flex shrink-0 items-center gap-1 rounded-control px-2 py-1 text-micro font-medium text-accent-ink transition-colors hover:bg-accent-soft disabled:opacity-45"
        >
          {detailsOpen ? t("books.closeDetails") : t("books.editDetails")}
          <ChevronDown
            className={cn(
              "h-3 w-3 transition-transform",
              detailsOpen && "rotate-180",
            )}
          />
        </button>
      </div>

      {detailsOpen && (
        <div className="space-y-3 border-t border-subtle pt-3">
          {alternatives.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              disabled={disabled}
              onClick={() => setPickerOpen(true)}
              leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              {t("books.changeEdition", { count: alternatives.length })}
            </Button>
          )}

          {draft.status === "read" && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-meta text-muted">
                  {t("books.ratingLabel")}
                </span>
                <Stepper
                  value={draft.rating}
                  onChange={(rating) => onDraftChange({ rating })}
                  min={1}
                  max={10}
                  initialUpValue={7}
                  initialDownValue={5}
                  allowClear
                  disabled={disabled}
                  suffix={t("books.ratingOutOfTen")}
                  ariaLabel={t("books.ratingLabel")}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-meta">
                <label htmlFor={dateInputId} className="text-muted">
                  {t("books.readDateLabel")}
                </label>
                <FieldInput
                  id={dateInputId}
                  type="date"
                  density="compact"
                  disabled={disabled}
                  value={draft.readAt ?? todayIso()}
                  onChange={(e) =>
                    onDraftChange({ readAt: e.target.value || null })
                  }
                />
              </div>
            </>
          )}

          <FieldTextarea
            rows={2}
            disabled={disabled}
            value={draft.notes ?? ""}
            onChange={(e) => onDraftChange({ notes: e.target.value || null })}
            placeholder={t("books.personalNotePlaceholder")}
          />
        </div>
      )}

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

  const handleEdit =
    onQuickEdit ??
    (bookId && detailOpener
      ? () => detailOpener.openBookById(bookId)
      : undefined);

  const summary = (
    <>
      {status === "read" ? t("books.statusRead") : t("books.statusToRead")}
      {status === "read" && rating !== null
        ? ` · ${rating}${t("books.ratingOutOfTen")}`
        : ""}
    </>
  );

  return (
    <HitlReceiptRow
      status={action.status}
      title={title}
      summary={summary}
      action={
        handleEdit
          ? { label: t("books.editAction"), onClick: handleEdit }
          : undefined
      }
    />
  );
}

function BookDeleteBody({ draft }: HitlCardBodyProps<BookDeletePayload>) {
  return (
    <div className="space-y-3">
      <div className="flex gap-3">
        <BookCoverThumb
          src={draft.coverUrl}
          title={draft.title}
          sizeClass="h-16 w-11"
          iconClass="h-4 w-4"
        />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-body font-semibold text-primary">
            {draft.title}
          </div>
          <div className="mt-0.5 truncate text-meta text-secondary">
            {draft.authors.join(", ") || t("books.unknownAuthor")}
          </div>
        </div>
      </div>
      {draft.reason && (
        <p className="rounded-control bg-canvas px-3 py-2 text-meta text-muted">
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
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={t("books.removedReceipt", { title: action.payload.title })}
      rejectedTitle={t("books.keptReceipt", { title: action.payload.title })}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

const bookUpsertRenderer: HitlRendererEntry<BookUpsertPayload> = {
  getHeader: (draft) => ({
    label:
      draft.mode === "update"
        ? t("books.headerUpdate")
        : t("books.headerProposal"),
    tone: "neutral",
  }),
  CardBody: BookUpsertBody,
  ReceiptRow: BookUpsertReceipt,
};

const bookDeleteRenderer: HitlRendererEntry<BookDeletePayload> = {
  getHeader: () => ({ label: t("books.headerDelete"), tone: "danger" }),
  CardBody: BookDeleteBody,
  ReceiptRow: BookDeleteReceipt,
};

export const bookHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "book.upsert": bookUpsertRenderer,
  "book.delete": bookDeleteRenderer,
};
