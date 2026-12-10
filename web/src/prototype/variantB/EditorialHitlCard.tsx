import { useId, useState } from "react";
import { Check, Minus, Plus, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { PROTO_CARD } from "../fixtures";
import { EditorialCover } from "./EditorialCover";

type HitlState = "pending" | "confirmed" | "rejected";

/**
 * Scheda HITL editoriale: niente ombre né bordi arrotondati da dialog,
 * ma un inserto tipografico tra due filetti orizzontali marcati.
 */
export function EditorialHitlCard() {
  const [state, setState] = useState<HitlState>("pending");
  const [status, setStatus] = useState<"read" | "to_read">(PROTO_CARD.status);
  const [rating, setRating] = useState<number | null>(PROTO_CARD.rating);
  const [readAt, setReadAt] = useState<string>(PROTO_CARD.readAt);
  const [note, setNote] = useState<string>(PROTO_CARD.note);
  const dateInputId = useId();
  const noteInputId = useId();

  const headerAction =
    status === "read" ? t("books.headerAddRead") : t("books.headerAddToRead");

  const stepDown = () => {
    setRating((prev) => {
      if (prev === null) return 5;
      return Math.max(1, prev - 1);
    });
  };

  const stepUp = () => {
    setRating((prev) => {
      if (prev === null) return 7;
      return Math.min(10, prev + 1);
    });
  };

  if (state === "rejected") {
    return (
      <div className="my-6 border-y border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3.5">
        <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
          <X className="h-3.5 w-3.5 shrink-0" />
          <span className="b-serif text-sm line-through">{PROTO_CARD.title}</span>
          <span className="ml-auto uppercase tracking-[0.12em]">
            {t("hitl.rejected")}
          </span>
          <button
            type="button"
            onClick={() => setState("pending")}
            className="border-b border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (state === "confirmed") {
    return (
      <div className="my-6 border-y border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <Check className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0">
              <div className="b-serif truncate text-base text-[var(--text-primary)]">
                {PROTO_CARD.title}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                {status === "read" ? t("books.statusRead") : t("books.statusToRead")}
                {status === "read" && readAt ? ` · ${readAt}` : ""}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-baseline gap-4">
            {status === "read" && rating !== null && (
              <div className="tabular-nums">
                <span className="b-serif text-2xl leading-none text-[var(--text-primary)]">
                  {rating}
                </span>
                <span className="ml-0.5 text-[10px] text-[var(--text-muted)]">
                  {t("books.ratingOutOfTen")}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setState("pending")}
              className="border-b border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:border-[var(--text-primary)] hover:text-[var(--text-primary)]"
            >
              {t("books.editAction")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label={t("hitl.pendingHeader")}
      className="my-6 border-y-2 border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-4 sm:px-5"
    >
      {/* Intestazione della scheda */}
      <div className="mb-3.5 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
          {headerAction}
        </span>
        <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-muted)]">
          {t("hitl.pendingHeader")}
        </span>
      </div>

      {/* Dati del libro */}
      <div className="flex items-start gap-3.5">
        <EditorialCover
          title={PROTO_CARD.title}
          coverTone={PROTO_CARD.coverTone}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <h3 className="b-serif text-xl leading-snug text-[var(--text-primary)]">
            {PROTO_CARD.title}
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {PROTO_CARD.authors} · {PROTO_CARD.year}
          </p>
        </div>
      </div>

      {/* Controlli: switch stato + cifra di rivista con stepper */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-3.5">
        <div
          role="radiogroup"
          aria-label={t("books.readingStatusAria")}
          className="inline-flex border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
        >
          {(["read", "to_read"] as const).map((opt) => {
            const active = status === opt;
            return (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setStatus(opt)}
                className={[
                  "px-3 py-1.5 text-xs font-medium",
                  active
                    ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                ].join(" ")}
              >
                {opt === "read"
                  ? t("books.statusRead")
                  : t("books.statusToRead")}
              </button>
            );
          })}
        </div>

        {status === "read" && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={stepDown}
              aria-label={t("common.decreaseValue", {
                label: t("books.ratingLabel"),
              })}
              className="flex h-7 w-7 items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <div className="min-w-[3.25rem] text-center tabular-nums">
              {rating !== null ? (
                <>
                  <span className="b-serif text-[26px] leading-none text-[var(--text-primary)]">
                    {rating}
                  </span>
                  <span className="ml-0.5 text-[10px] text-[var(--text-muted)]">
                    {t("books.ratingOutOfTen")}
                  </span>
                </>
              ) : (
                <span className="b-serif text-xl leading-none text-[var(--text-muted)]">
                  —
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={stepUp}
              aria-label={t("common.increaseValue", {
                label: t("books.ratingLabel"),
              })}
              className="flex h-7 w-7 items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>

            {rating !== null && (
              <button
                type="button"
                onClick={() => setRating(null)}
                aria-label={t("common.tapToClear")}
                title={t("common.tapToClear")}
                className="ml-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Data lettura + nota */}
      <div className="mt-3.5 space-y-3 border-t border-[var(--border-subtle)] pt-3">
        {status === "read" && (
          <div className="flex items-center justify-between gap-3 text-xs">
            <label
              htmlFor={dateInputId}
              className="uppercase tracking-[0.1em] text-[var(--text-muted)]"
            >
              {t("books.readDateLabel")}
            </label>
            <input
              id={dateInputId}
              type="date"
              value={readAt}
              onChange={(e) => setReadAt(e.target.value)}
              className="border-b border-[var(--border-strong)] bg-transparent py-0.5 text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor={noteInputId} className="sr-only">
            {t("books.notesLabel")}
          </label>
          <textarea
            id={noteInputId}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("books.personalNotePlaceholder")}
            className="w-full resize-none border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
        </div>
      </div>

      {/* Azioni conferma / scarta */}
      <div className="mt-3.5 flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => setState("rejected")}
          className="border border-[var(--border-strong)] bg-transparent px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {t("hitl.reject")}
        </button>
        <button
          type="button"
          onClick={() => setState("confirmed")}
          className="bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-fg)]"
        >
          {t("hitl.confirm")}
        </button>
      </div>
    </section>
  );
}
