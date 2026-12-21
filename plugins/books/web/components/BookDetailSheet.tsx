import { useCallback, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ExternalLink, Plus, Trash2, X } from "lucide-react";
import type { BookStatus } from "@fuegolab/shared/books";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  SegmentedControl,
  Stepper,
  cn,
  useAutosave,
  useToast,
} from "@/core/ui";
import { FieldInput, FieldTextarea } from "@/core/ui/Field";
import {
  formatRating,
  getBookFlair,
  normalizeGenre,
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
  onUpdated: (patch?: { id: string } & BookViewPatchRequest) => void;
}

const STATUS_OPTIONS = [
  { value: "read", label: t("books.statusRead") },
  { value: "to_read", label: t("books.statusToRead") },
] as const;

interface BookDetailContentProps {
  book: BookViewItem;
  onClose: () => void;
  onUpdated: (patch?: { id: string } & BookViewPatchRequest) => void;
}

function BookDetailContent({
  book,
  onClose,
  onUpdated,
}: BookDetailContentProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const dateInputId = useId();
  const notesInputId = useId();
  const flairInputId = useId();

  const [status, setStatus] = useState<BookStatus>(book.status);
  const [rating, setRating] = useState<number | null>(book.rating);
  const [readAt, setReadAt] = useState<string>(book.readAt ?? todayIso());
  const [notes, setNotes] = useState<string>(book.notes ?? "");
  const [flair, setFlair] = useState<string[]>(() => getBookFlair(book));
  const [newFlair, setNewFlair] = useState("");
  const [activeImageUrl, setActiveImageUrl] = useState<string | null>(() => {
    const slots = resolveBookGallerySlots(book);
    return slots.find((s) => s.url)?.url ?? book.coverUrl ?? null;
  });
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const payload = useMemo<BookViewPatchRequest>(
    () => ({
      status,
      rating: status === "read" ? rating : null,
      readAt: status === "read" ? readAt || todayIso() : null,
      notes: notes.trim() || null,
      flair,
    }),
    [status, rating, readAt, notes, flair],
  );

  const serializedPayload = useMemo(() => JSON.stringify(payload), [payload]);

  const saveDraft = useCallback(
    async (raw: string) => {
      const nextPayload = JSON.parse(raw) as BookViewPatchRequest;
      const res = await fetch(`/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(nextPayload),
      });
      if (res.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      if (!res.ok) {
        throw new Error(t("books.saveError"));
      }
      onUpdated({ id: book.id, ...nextPayload });
    },
    [book.id, navigate, onUpdated],
  );

  const autosave = useAutosave({
    value: serializedPayload,
    onSave: saveDraft,
    delay: 400,
    enabled: !deleting,
  });

  const handleStatusChange = (next: BookStatus) => {
    setStatus(next);
    if (next === "to_read") {
      setRating(null);
    } else if (!readAt) {
      setReadAt(todayIso());
    }
  };

  const handleAddFlair = () => {
    const normalized = normalizeGenre(newFlair);
    if (!normalized) return;
    if (!flair.includes(normalized)) {
      setFlair((prev) => [...prev, normalized]);
    }
    setNewFlair("");
  };

  const handleRemoveFlair = (target: string) => {
    setFlair((prev) => prev.filter((item) => item !== target));
  };

  const handleDelete = useCallback(async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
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
      setDeleting(false);
    }
  }, [book.id, confirmDelete, navigate, onClose, onUpdated, showToast]);

  const galleryImages = resolveBookGallerySlots(book).filter((slot) => slot.url);
  const synopsisText =
    book.longDescription?.trim() || book.description?.trim() || "";

  // «Apri in Google Books»: per ISBN si va alla scheda esatta, altrimenti si cerca titolo+autori.
  const googleBooksUrl = book.isbn13?.trim()
    ? `https://books.google.com/books?vid=ISBN${encodeURIComponent(book.isbn13.trim())}`
    : `https://www.google.com/search?tbm=bks&q=${encodeURIComponent(
        [book.title, ...book.authors].join(" "),
      )}`;

  const metaParts = [
    status === "read" ? t("books.statusRead").toUpperCase() : t("books.statusToRead").toUpperCase(),
    book.publishedYear ? String(book.publishedYear) : null,
    book.publisher?.trim() || null,
    typeof book.pages === "number" && book.pages > 0
      ? t("books.pagesShort", { count: book.pages })
      : null,
    book.isbn13 ? t("books.isbnLabel", { isbn: book.isbn13 }) : null,
  ].filter((part): part is string => Boolean(part));

  return (
    <div className="space-y-4">
      {/* Testata: indietro alla libreria a sinistra, stato autosave a destra */}
      <div className="flex min-h-9 items-center justify-between gap-3">
        <button
          type="button"
          onClick={onClose}
          className="tap-target -ml-1 inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-meta font-medium text-secondary transition-colors hover:bg-elevated hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          {t("books.tabLibrary")}
        </button>
        <div className="text-data" aria-live="polite">
          {autosave.state === "saving" && (
            <span className="text-muted">{t("books.autosaveSaving")}</span>
          )}
          {(autosave.state === "saved" || autosave.state === "idle") && (
            <span className="text-success">{t("books.autosaveSaved")}</span>
          )}
          {autosave.state === "error" && (
            <span className="inline-flex items-center gap-1.5 text-danger">
              <span>{t("books.autosaveError")}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => autosave.retry()}
                className="cursor-pointer font-medium text-accent-ink underline-offset-2 hover:underline"
              >
                {t("common.retry")}
              </button>
            </span>
          )}
        </div>
      </div>

      {/* Testata editoriale con copertina e metadati mono */}
      <div className="flex items-start gap-4">
        <div className="shrink-0">
          <BookCoverThumb
            src={activeImageUrl}
            title={book.title}
            sizeClass="h-[186px] w-[118px] shadow-lift"
            iconClass="h-8 w-8"
          />
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="text-subtitle text-primary">{book.title}</h3>
          <p className="text-body text-secondary">
            {book.authors.join(", ") || t("books.unknownAuthor")}
          </p>
          <p className="break-words text-data text-muted">
            {metaParts.join(" · ")}
          </p>

          {galleryImages.length > 1 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {galleryImages.map((slot) => (
                <button
                  key={slot.key}
                  type="button"
                  aria-label={slot.label}
                  aria-pressed={activeImageUrl === slot.url}
                  onClick={() => setActiveImageUrl(slot.url)}
                  className={cn(
                    "h-11 w-11 cursor-pointer overflow-hidden rounded-control bg-elevated ring-2 transition-shadow",
                    activeImageUrl === slot.url
                      ? "ring-accent"
                      : "ring-transparent hover:ring-strong",
                  )}
                >
                  <img
                    src={slot.url!}
                    alt={slot.label}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Voto (passi 0,5 + mezze stelle) */}
      {status === "read" && (
        <div className="space-y-2 border-t border-subtle pt-3">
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
              disabled={deleting}
              suffix={t("books.ratingOutOfTen")}
              formatValue={formatRating}
              ariaLabel={t("books.ratingLabel")}
            />
            <StarRating rating={rating} size="lg" />
          </div>
          <p className="text-micro text-muted">{t("books.ratingStepHint")}</p>
        </div>
      )}

      {/* Stato e Data lettura */}
      <div className="space-y-3 border-t border-subtle pt-3">
        <SegmentedControl
          fullWidth
          size="sm"
          ariaLabel={t("books.readingStatusAria")}
          value={status}
          onChange={handleStatusChange}
          disabled={deleting}
          options={STATUS_OPTIONS}
        />

        {status === "read" && (
          <div className="max-w-xs space-y-1">
            <label
              htmlFor={dateInputId}
              className="block text-micro font-medium uppercase tracking-wider text-muted"
            >
              {t("books.readDateLabel")}
            </label>
            <FieldInput
              id={dateInputId}
              type="date"
              disabled={deleting}
              value={readAt}
              onChange={(e) => setReadAt(e.target.value)}
            />
          </div>
        )}
      </div>

      {/* Trama */}
      {synopsisText.length > 0 && (
        <div className="space-y-1.5 border-t border-subtle pt-3">
          <p className="text-micro font-medium uppercase tracking-wider text-muted">
            {t("books.synopsisLabel")}
          </p>
          <p className="text-reading text-secondary">{synopsisText}</p>
        </div>
      )}

      {/* Generi / Flair editabili */}
      <div className="space-y-2 border-t border-subtle pt-3">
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
                className="inline-flex items-center gap-1 rounded-control bg-elevated py-0.5 pl-2.5 pr-1 text-data text-secondary"
              >
                <span>{tag}</span>
                <button
                  type="button"
                  disabled={deleting}
                  aria-label={t("books.removeFlairAria", { flair: tag })}
                  onClick={() => handleRemoveFlair(tag)}
                  className="tap-target tap-target-square inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-control text-muted transition-colors hover:bg-surface hover:text-primary disabled:opacity-40"
                >
                  <X className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <FieldInput
            id={flairInputId}
            type="text"
            disabled={deleting}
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
            className="min-h-11"
            disabled={deleting || newFlair.trim().length === 0}
            leadingIcon={<Plus className="h-3.5 w-3.5" strokeWidth={1.5} />}
            onClick={handleAddFlair}
          >
            {t("books.addFlair")}
          </Button>
        </div>
      </div>

      {/* Note personali */}
      <div className="space-y-1.5 border-t border-subtle pt-3">
        <label
          htmlFor={notesInputId}
          className="block text-micro font-medium uppercase tracking-wider text-muted"
        >
          {t("books.notesLabel")}
        </label>
        <FieldTextarea
          id={notesInputId}
          rows={3}
          disabled={deleting}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("books.notesPlaceholder")}
        />
      </div>

      {/* Azioni in fondo: scheda su Google Books e rimozione (con conferma) */}
      <div className="flex flex-col gap-2 border-t border-subtle pt-3 sm:flex-row">
        <a
          href={googleBooksUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tap-target inline-flex h-9 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-elevated px-4 text-body font-medium text-primary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-accent-soft hover:text-accent-ink"
        >
          <ExternalLink className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          {t("books.openInGoogleBooks")}
        </a>
        <Button
          variant="danger"
          size="md"
          className="flex-1"
          disabled={deleting}
          leadingIcon={<Trash2 className="h-4 w-4" strokeWidth={1.5} />}
          onClick={() => void handleDelete()}
        >
          {confirmDelete ? t("books.confirmDelete") : t("books.removeFromLibrary")}
        </Button>
      </div>
    </div>
  );
}

export function BookDetailSheet({
  book,
  onClose,
  onUpdated,
}: BookDetailSheetProps) {
  if (!book) return null;
  // Non è più un foglio sopra il pannello: è la vista del pannello, con «indietro» in testa.
  return (
    <div
      className="scroll-slim flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
      data-book-detail="true"
    >
      <BookDetailContent
        key={book.id}
        book={book}
        onClose={onClose}
        onUpdated={onUpdated}
      />
    </div>
  );
}
