import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Sparkles, Trash2 } from "lucide-react";
import type {
  BookItem,
  BookPatchRequest,
  BookStatus,
} from "@fuegolab/shared/books";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  ResponsiveSheet,
  SegmentedControl,
  Stepper,
  useToast,
} from "@/core/ui";
import { todayIso } from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";

export interface BookDetailSheetProps {
  book: BookItem | null;
  onClose: () => void;
  onUpdated: () => void;
  onAskSimilar: (book: BookItem) => void;
}

const STATUS_OPTIONS = [
  { value: "read", label: t("books.statusRead") },
  { value: "to_read", label: t("books.statusToRead") },
] as const;

export function BookDetailSheet({
  book,
  onClose,
  onUpdated,
  onAskSimilar,
}: BookDetailSheetProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const dateInputId = useId();
  const notesInputId = useId();

  const [status, setStatus] = useState<BookStatus>("read");
  const [rating, setRating] = useState<number | null>(null);
  const [readAt, setReadAt] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!book) return;
    setStatus(book.status);
    setRating(book.rating);
    setReadAt(book.readAt ?? todayIso());
    setNotes(book.notes ?? "");
    setConfirmDelete(false);
  }, [book]);

  const normalizedNotes = notes.trim() || null;
  const isDirty = book
    ? status !== book.status ||
      (status === "read" ? rating !== book.rating : false) ||
      (status === "read" && readAt !== (book.readAt ?? "")) ||
      normalizedNotes !== (book.notes ?? null)
    : false;

  const handleStatusChange = (next: BookStatus) => {
    setStatus(next);
    if (next === "to_read") {
      setRating(null);
    } else if (!readAt) {
      setReadAt(todayIso());
    }
  };

  const handleSave = async () => {
    if (!book) return;
    setSaving(true);
    try {
      const payload: BookPatchRequest = {
        status,
        rating: status === "read" ? rating : null,
        readAt: status === "read" ? readAt || todayIso() : null,
        notes: normalizedNotes,
      };
      const res = await fetch(`/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      if (!res.ok) {
        showToast(t("books.saveError"), "error");
        return;
      }
      showToast(t("books.updatedToast"), "success");
      onUpdated();
      onClose();
    } catch {
      showToast(t("books.saveNetworkError"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!book) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/books/${book.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      if (!res.ok) {
        showToast(t("books.deleteError"), "error");
        return;
      }
      showToast(t("books.deletedToast"), "info");
      onUpdated();
      onClose();
    } catch {
      showToast(t("books.deleteNetworkError"), "error");
    } finally {
      setSaving(false);
    }
  };

  const footer = book ? (
    <div className="flex items-center justify-between gap-3">
      <Button
        variant="danger"
        size="md"
        disabled={saving}
        leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
        onClick={() => void handleDelete()}
      >
        {confirmDelete ? t("books.confirmDelete") : t("common.delete")}
      </Button>

      <Button
        variant="primary"
        size="md"
        loading={saving}
        disabled={!isDirty || saving}
        onClick={() => void handleSave()}
      >
        {saving ? t("common.saving") : t("books.saveChanges")}
      </Button>
    </div>
  ) : undefined;

  return (
    <ResponsiveSheet
      open={book !== null}
      onClose={onClose}
      title={t("books.detailTitle")}
      subtitle={book?.title}
      footer={footer}
    >
      {book && (
        <div className="space-y-5">
          {/* Scheda testata */}
          <div className="flex gap-3.5">
            <BookCoverThumb
              src={book.coverUrl}
              title={book.title}
              sizeClass="h-28 w-20"
              iconClass="h-6 w-6"
            />
            <div className="min-w-0 flex-1">
              <h3 className="text-title font-semibold leading-snug text-primary">
                {book.title}
              </h3>
              <p className="mt-1 text-meta text-secondary">
                {book.authors.join(", ") || t("books.unknownAuthor")}
                {book.publishedYear ? ` · ${book.publishedYear}` : ""}
              </p>
              {book.categories.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {book.categories.slice(0, 3).map((cat) => (
                    <Chip key={cat} size="sm">
                      {cat}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Azioni rapide */}
          <div className="flex flex-wrap gap-2">
            {status === "to_read" && (
              <Button
                variant="primary"
                size="md"
                className="flex-1"
                disabled={saving}
                leadingIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                onClick={() => handleStatusChange("read")}
              >
                {t("books.markAsRead")}
              </Button>
            )}
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              disabled={saving}
              leadingIcon={<Sparkles className="h-3.5 w-3.5 text-accent" />}
              onClick={() => {
                onClose();
                onAskSimilar(book);
              }}
            >
              {t("books.askSimilar")}
            </Button>
          </div>

          {/* Controlli stato, voto, data e nota */}
          <div className="space-y-3.5 border-t border-subtle pt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-meta text-secondary">
                {t("books.statusLabel")}
              </span>
              <SegmentedControl
                size="sm"
                className="bg-canvas"
                ariaLabel={t("books.readingStatusAria")}
                value={status}
                onChange={handleStatusChange}
                disabled={saving}
                options={STATUS_OPTIONS}
              />
            </div>

            {status === "read" && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-meta text-secondary">
                    {t("books.ratingLabel")}
                  </span>
                  <Stepper
                    value={rating}
                    onChange={setRating}
                    min={1}
                    max={10}
                    initialUpValue={7}
                    initialDownValue={5}
                    allowClear
                    disabled={saving}
                    suffix={t("books.ratingOutOfTen")}
                    ariaLabel={t("books.ratingLabel")}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={dateInputId}
                    className="text-meta text-secondary"
                  >
                    {t("books.readDateLabel")}
                  </label>
                  <input
                    id={dateInputId}
                    type="date"
                    disabled={saving}
                    value={readAt}
                    onChange={(e) => setReadAt(e.target.value)}
                    className="rounded-control border border-subtle bg-canvas px-2.5 py-1.5 text-meta text-primary focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none disabled:opacity-50"
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor={notesInputId} className="text-meta text-secondary">
                {t("books.notesLabel")}
              </label>
              <textarea
                id={notesInputId}
                rows={3}
                disabled={saving}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("books.notesPlaceholder")}
                className="w-full resize-none rounded-control border border-subtle bg-canvas px-3 py-2 text-meta text-primary placeholder:text-muted focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>

          {/* Sinossi */}
          {book.description && (
            <div className="space-y-1.5 border-t border-subtle pt-4">
              <p className="text-meta font-medium text-muted">
                {t("books.synopsisLabel")}
              </p>
              <p className="text-meta leading-relaxed text-secondary">
                {book.description}
              </p>
            </div>
          )}
        </div>
      )}
    </ResponsiveSheet>
  );
}
