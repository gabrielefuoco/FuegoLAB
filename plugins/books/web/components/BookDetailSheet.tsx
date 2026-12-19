import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeftRight, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { BookExtraImageKind, BookStatus } from "@fuegolab/shared/books";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  ResponsiveSheet,
  SegmentedControl,
  Stepper,
  cn,
  useToast,
} from "@/core/ui";
import { FieldInput, FieldTextarea } from "@/core/ui/Field";
import {
  formatRating,
  getBookFlair,
  resolveBookGallerySlots,
  todayIso,
  type BookViewItem,
  type BookViewPatchRequest,
} from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";
import { StarRating } from "./StarRating";

export interface BookDetailSheetProps {
  book: BookViewItem | null;
  onClose: () => void;
  onUpdated: () => void;
  onAskSimilar: (book: BookViewItem) => void;
}

const STATUS_OPTIONS = [
  { value: "read", label: t("books.statusRead") },
  { value: "to_read", label: t("books.statusToRead") },
] as const;

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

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
  const flairInputId = useId();

  const [status, setStatus] = useState<BookStatus>("read");
  const [rating, setRating] = useState<number | null>(null);
  const [readAt, setReadAt] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [flair, setFlair] = useState<string[]>([]);
  const [newFlair, setNewFlair] = useState("");
  const [activeImageUrl, setActiveImageUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<BookExtraImageKind | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<BookExtraImageKind | null>(null);

  useEffect(() => {
    if (!book) return;
    setStatus(book.status);
    setRating(book.rating);
    setReadAt(book.readAt ?? todayIso());
    setNotes(book.notes ?? "");
    setFlair(getBookFlair(book));
    setNewFlair("");
    const slots = resolveBookGallerySlots(book);
    setActiveImageUrl(slots.find((s) => s.url)?.url ?? book.coverUrl ?? null);
    setConfirmDelete(false);
  }, [book]);

  const initialFlair = book ? getBookFlair(book) : [];
  const flairDirty = book ? !arraysEqual(flair, initialFlair) : false;
  const normalizedNotes = notes.trim() || null;
  const isDirty = book
    ? status !== book.status ||
      (status === "read" ? rating !== book.rating : false) ||
      (status === "read" && readAt !== (book.readAt ?? "")) ||
      normalizedNotes !== (book.notes ?? null) ||
      flairDirty
    : false;

  const handleStatusChange = (next: BookStatus) => {
    setStatus(next);
    if (next === "to_read") {
      setRating(null);
    } else if (!readAt) {
      setReadAt(todayIso());
    }
  };

  const handleAddFlair = () => {
    const trimmed = newFlair.trim();
    if (!trimmed) return;
    const exists = flair.some(
      (item) => item.toLowerCase() === trimmed.toLowerCase(),
    );
    if (!exists) {
      setFlair((prev) => [...prev, trimmed]);
    }
    setNewFlair("");
  };

  const handleRemoveFlair = (target: string) => {
    setFlair((prev) => prev.filter((item) => item !== target));
  };

  const handleSave = async () => {
    if (!book) return;
    setSaving(true);
    try {
      const payload: BookViewPatchRequest = {
        status,
        rating: status === "read" ? rating : null,
        readAt: status === "read" ? readAt || todayIso() : null,
        notes: normalizedNotes,
        ...(flairDirty ? { flair } : {}),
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

  const handleUploadClick = (kind: BookExtraImageKind) => {
    uploadTargetRef.current = kind;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const kind = uploadTargetRef.current;
    event.target.value = "";
    if (!book || !file || !kind) return;
    setUploadingKind(kind);
    try {
      const form = new FormData();
      form.append("kind", kind);
      form.append("file", file);
      const res = await fetch(`/api/books/${book.id}/images`, {
        method: "POST",
        credentials: "include",
        body: form,
      });
      if (res.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      if (!res.ok) {
        showToast(t("books.galleryUploadError"), "error");
        return;
      }
      const updated = (await res.json()) as BookViewItem;
      const uploaded = updated.gallery?.find((img) => img.kind === kind);
      if (uploaded?.url) setActiveImageUrl(uploaded.url);
      showToast(t("books.galleryUploadedToast"), "success");
      onUpdated();
    } catch {
      showToast(t("books.galleryUploadError"), "error");
    } finally {
      setUploadingKind(null);
      uploadTargetRef.current = null;
    }
  };

  const gallerySlots = book ? resolveBookGallerySlots(book) : [];
  const synopsisText = book
    ? book.longDescription?.trim() || book.description?.trim() || ""
    : "";

  const metaParts = book
    ? [
        book.publisher?.trim() || null,
        typeof book.pages === "number" && book.pages > 0
          ? t("books.pagesShort", { count: book.pages })
          : null,
        book.isbn13 ? t("books.isbnLabel", { isbn: book.isbn13 }) : null,
      ].filter((part): part is string => Boolean(part))
    : [];

  const footer = book ? (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="danger"
        size="md"
        disabled={saving}
        leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
        onClick={() => void handleDelete()}
      >
        {confirmDelete ? t("books.confirmDelete") : t("common.delete")}
      </Button>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button
          variant="soft"
          size="md"
          disabled={saving}
          leadingIcon={<Sparkles className="h-3.5 w-3.5" />}
          onClick={() => {
            onClose();
            onAskSimilar(book);
          }}
        >
          {t("books.askSimilar")}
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
    </div>
  ) : undefined;

  return (
    <ResponsiveSheet
      open={book !== null}
      onClose={onClose}
      title={book?.title ?? t("books.detailTitle")}
      subtitle={book ? book.authors.join(", ") || t("books.unknownAuthor") : undefined}
      footer={footer}
    >
      {book && (
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />
          {/* Testata con copertina grande, galleria laterale e metadati */}
          <div className="flex items-start gap-3">
            <BookCoverThumb
              src={activeImageUrl}
              title={book.title}
              sizeClass="h-[186px] w-[118px] shadow-lift"
              iconClass="h-8 w-8"
            />

            <div className="flex shrink-0 flex-col gap-2">
              {gallerySlots.map((slot) =>
                slot.url ? (
                  <button
                    key={slot.key}
                    type="button"
                    aria-label={slot.label}
                    aria-pressed={activeImageUrl === slot.url}
                    onClick={() => setActiveImageUrl(slot.url)}
                    className={cn(
                      "h-[54px] w-[54px] overflow-hidden rounded-control bg-elevated shadow-soft ring-2 transition-shadow",
                      activeImageUrl === slot.url
                        ? "ring-accent"
                        : "ring-transparent hover:ring-strong",
                    )}
                  >
                    <img
                      src={slot.url}
                      alt={slot.label}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ) : slot.kind !== "cover" ? (
                  <button
                    key={slot.key}
                    type="button"
                    disabled={uploadingKind !== null}
                    title={slot.label}
                    aria-label={t("books.galleryUploadAria", { label: slot.label })}
                    onClick={() => handleUploadClick(slot.kind as BookExtraImageKind)}
                    className="flex h-[54px] w-[54px] items-center justify-center rounded-control bg-elevated text-muted shadow-soft transition-colors hover:text-primary disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <div
                    key={slot.key}
                    title={slot.label}
                    aria-label={slot.label}
                    className="flex h-[54px] w-[54px] items-center justify-center rounded-control bg-elevated text-muted shadow-soft"
                  >
                    <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  </div>
                ),
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-micro font-medium uppercase tracking-wider text-muted">
                {status === "read" ? t("books.statusRead") : t("books.statusToRead")}
                {status === "read" && rating !== null ? ` · ${formatRating(rating)}/10` : ""}
              </p>
              <h3 className="mt-1 break-words text-title font-medium leading-snug text-primary">
                {book.title}
              </h3>
              <p className="mt-1 text-meta text-secondary">
                {book.authors.join(", ") || t("books.unknownAuthor")}
                {book.publishedYear ? ` · ${book.publishedYear}` : ""}
              </p>
              {metaParts.length > 0 && (
                <p className="mt-1 break-words text-meta text-muted">
                  {metaParts.join(" · ")}
                </p>
              )}
            </div>
          </div>

          {/* Box Voto (passi 0,5 + mezze stelle) */}
          {status === "read" && (
            <div className="space-y-2 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
              <p className="text-micro font-medium uppercase tracking-wider text-muted">
                {t("books.ratingLabel")}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Stepper
                  value={rating}
                  onChange={setRating}
                  min={0}
                  max={10}
                  step={0.5}
                  initialUpValue={7}
                  initialDownValue={5}
                  allowClear
                  disabled={saving}
                  suffix={t("books.ratingOutOfTen")}
                  formatValue={formatRating}
                  ariaLabel={t("books.ratingLabel")}
                />
                <StarRating rating={rating} size="lg" />
                <span className="text-title font-medium tabular-nums text-accent">
                  {formatRating(rating)}
                </span>
              </div>
              <p className="text-micro text-muted">{t("books.ratingStepHint")}</p>
            </div>
          )}

          {/* Box Stato, Data lettura e Lingua */}
          <div className="space-y-3 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
            <SegmentedControl
              fullWidth
              size="sm"
              ariaLabel={t("books.readingStatusAria")}
              value={status}
              onChange={handleStatusChange}
              disabled={saving}
              options={STATUS_OPTIONS}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {status === "read" && (
                <div className="space-y-1">
                  <label
                    htmlFor={dateInputId}
                    className="block text-micro font-medium uppercase tracking-wider text-muted"
                  >
                    {t("books.readDateLabel")}
                  </label>
                  <FieldInput
                    id={dateInputId}
                    type="date"
                    disabled={saving}
                    value={readAt}
                    onChange={(e) => setReadAt(e.target.value)}
                  />
                </div>
              )}

              <div className="space-y-1">
                <p className="text-micro font-medium uppercase tracking-wider text-muted">
                  {t("books.languageLabel")}
                </p>
                <p className="py-1.5 text-body text-primary">
                  {book.language?.trim() || "—"}
                </p>
              </div>
            </div>
          </div>

          {/* Box Flair editabili */}
          <div className="space-y-2 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
            <label
              htmlFor={flairInputId}
              className="block text-micro font-medium uppercase tracking-wider text-muted"
            >
              {t("books.flairLabel")}
            </label>
            {flair.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {flair.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-pill bg-elevated py-0.5 pl-3 pr-1.5 text-micro font-medium text-secondary"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      disabled={saving}
                      aria-label={t("books.removeFlairAria", { flair: tag })}
                      onClick={() => handleRemoveFlair(tag)}
                      className="inline-flex h-5 w-5 items-center justify-center rounded-pill text-muted transition-colors hover:bg-surface hover:text-primary disabled:opacity-40"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <FieldInput
                id={flairInputId}
                type="text"
                disabled={saving}
                value={newFlair}
                onChange={(e) => setNewFlair(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddFlair();
                  }
                }}
                placeholder={t("books.flairPlaceholder")}
                className="flex-1"
              />
              <Button
                variant="soft"
                size="sm"
                disabled={saving || newFlair.trim().length === 0}
                leadingIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={handleAddFlair}
              >
                {t("books.addFlair")}
              </Button>
            </div>
          </div>

          {/* Box Trama */}
          {synopsisText.length > 0 && (
            <div className="space-y-1.5 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
              <p className="text-micro font-medium uppercase tracking-wider text-muted">
                {t("books.synopsisLabel")}
              </p>
              <p className="text-meta leading-relaxed text-secondary">
                {synopsisText}
              </p>
            </div>
          )}

          {/* Box Note personali */}
          <div className="space-y-1.5 rounded-card bg-surface p-3 shadow-soft ring-1 ring-subtle">
            <label
              htmlFor={notesInputId}
              className="block text-micro font-medium uppercase tracking-wider text-muted"
            >
              {t("books.notesLabel")}
            </label>
            <FieldTextarea
              id={notesInputId}
              rows={3}
              disabled={saving}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("books.notesPlaceholder")}
            />
          </div>
        </div>
      )}
    </ResponsiveSheet>
  );
}
