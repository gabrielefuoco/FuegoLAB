import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Film } from "lucide-react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Chip, cn } from "@/core/ui";
import { identitaSeme } from "../../shared/cureEditing";

export type FilmVoteChoice = "loved" | "liked" | "negative" | "salta";

export type FilmMediumHitl = "movie" | "series";

/**
 * Etichetta leggibile del titolo con il medium («Serie · New Girl», «Film · Matrix»).
 * Le card vecchie senza `medium` restano valide e mostrano il solo titolo: meglio nessuna
 * etichetta che un'etichetta indovinata.
 */
function formattedMediumTitle(
  medium: FilmMediumHitl | undefined,
  titolo: string,
): string {
  if (medium !== "movie" && medium !== "series") return titolo;
  return t("film.mediumTitleLabel", {
    tipo: medium === "series" ? t("film.mediumSeries") : t("film.mediumMovie"),
    titolo,
  });
}

export interface FilmVoteItemHitl {
  tmdbId: number;
  titolo: string;
  anno: string | null;
  poster: string | null;
  choice: FilmVoteChoice;
  /** Medium del titolo: opzionale per retrocompatibilità con le card già in chat. */
  medium?: FilmMediumHitl;
}

export interface FilmVotesHitlPayload {
  title: string;
  profileId?: string;
  items: FilmVoteItemHitl[];
}

export interface FilmVoteOutcomeHitl {
  tmdbId: number;
  titolo: string;
  choice: FilmVoteChoice;
  status: "scritto" | "saltato" | "errore";
  code?: string;
  message: string;
}

export interface FilmVotesHitlResult {
  status?: "ok" | "partial";
  outcomes: FilmVoteOutcomeHitl[];
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
  segnaliScritti?: number;
  segnaliDopo?: number;
  segnaliDopoAumentato: boolean;
  compilazione?: {
    esito: "ok" | "errore" | "saltata";
    durataMs?: number | null;
    tentativi?: number;
    errore?: string;
  };
  message: string;
}

const VOTE_OPTIONS: ReadonlyArray<{ value: FilmVoteChoice; label: string }> = [
  { value: "loved", label: t("film.hitlVoteChoiceLoved") },
  { value: "liked", label: t("film.hitlVoteChoiceLiked") },
  { value: "negative", label: t("film.hitlVoteChoiceNegative") },
  { value: "salta", label: t("film.hitlVoteChoiceSkip") },
];

function voteChoiceLabel(choice: FilmVoteChoice): string {
  return (
    VOTE_OPTIONS.find((opt) => opt.value === choice)?.label ??
    t("film.hitlVoteChoiceSkip")
  );
}

function VotePosterThumb({
  src,
  title,
}: {
  src: string | null;
  title: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-control border border-subtle bg-elevated">
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center text-muted"
          aria-hidden="true"
        >
          <Film className="h-4 w-4" strokeWidth={1.5} />
        </div>
      )}
    </div>
  );
}

function VoteChoiceRadioGroup({
  title,
  value,
  disabled,
  onChange,
}: {
  title: string;
  value: FilmVoteChoice;
  disabled: boolean;
  onChange: (choice: FilmVoteChoice) => void;
}) {
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    VOTE_OPTIONS.findIndex((opt) => opt.value === value),
  );

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (disabled) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % VOTE_OPTIONS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + VOTE_OPTIONS.length) % VOTE_OPTIONS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = VOTE_OPTIONS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextOption = VOTE_OPTIONS[nextIndex];
    if (!nextOption) return;
    optionRefs.current[nextIndex]?.focus();
    if (nextOption.value !== value) {
      onChange(nextOption.value);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={t("film.hitlVotesGroupAria", { titolo: title })}
      className="mt-2 grid w-full grid-cols-2 gap-1 rounded-control bg-elevated p-1 sm:inline-flex sm:w-auto sm:max-w-full sm:flex-wrap sm:items-center"
    >
      {VOTE_OPTIONS.map((opt, idx) => {
        const checked = opt.value === value;
        const tabIndex = disabled ? -1 : idx === activeIndex ? 0 : -1;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={tabIndex}
            disabled={disabled}
            onKeyDown={(event) => handleKeyDown(event, idx)}
            onClick={() => {
              if (!disabled && opt.value !== value) {
                onChange(opt.value);
              }
            }}
            className={cn(
              "inline-flex min-h-[44px] items-center justify-center rounded-control px-2.5 text-micro font-medium whitespace-nowrap transition-[color,background-color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed sm:h-7 sm:min-h-0",
              checked
                ? "bg-surface text-primary shadow-soft"
                : "text-secondary hover:text-primary",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function FilmVotesBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<FilmVotesHitlPayload>) {
  const items = Array.isArray(draft.items) ? draft.items.slice(0, 5) : [];

  const handleChoiceChange = (index: number, choice: FilmVoteChoice) => {
    const nextItems = (Array.isArray(draft.items) ? draft.items : []).map(
      (item, idx) => (idx === index ? { ...item, choice } : item),
    );
    onDraftChange({ items: nextItems });
  };

  return (
    <div className="space-y-3" data-testid="hitl-film-voti">
      <p className="text-meta text-secondary">{t("film.hitlVotesIntro")}</p>
      <ul className="divide-y divide-subtle">
        {items.map((item, idx) => (
          <li
            key={identitaSeme(item)}
            data-testid={`hitl-film-voti-item-${item.tmdbId}`}
            className="flex gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <VotePosterThumb src={item.poster} title={item.titolo} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-1.5">
                <span
                  className="truncate text-body font-medium text-primary"
                  data-testid={`hitl-film-voti-titolo-${item.tmdbId}`}
                >
                  {formattedMediumTitle(item.medium, item.titolo)}
                </span>
                {item.anno ? (
                  <span className="text-data text-muted tabular-nums">{item.anno}</span>
                ) : null}
              </div>
              <VoteChoiceRadioGroup
                title={item.titolo}
                value={item.choice ?? "salta"}
                disabled={disabled}
                onChange={(choice) => handleChoiceChange(idx, choice)}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FilmVotesReceipt({
  action,
}: {
  action: PendingAction<FilmVotesHitlPayload>;
}) {
  const result = action.result as FilmVotesHitlResult | null | undefined;
  const outcomes = Array.isArray(result?.outcomes) ? result.outcomes : [];
  const compilazione = result?.compilazione;
  const hasError = Boolean(
    result &&
      (result.errorCount > 0 ||
        result.status === "partial" ||
        compilazione?.esito === "errore"),
  );
  const confirmedTitle = result?.message || t("film.hitlVotesReceiptDefault");

  return (
    <div className="space-y-2" data-testid="hitl-film-voti-receipt">
      <HitlReceiptRow
        status={action.status}
        tone={hasError ? "danger" : "accent"}
        title={confirmedTitle}
        rejectedTitle={t("film.hitlVotesReceiptRejected")}
        strikeRejected={false}
        rejectedLabel={null}
      />
      {action.status === "confirmed" && compilazione?.esito === "ok" ? (
        <div
          className="flex flex-wrap items-center gap-1.5 pl-1 text-micro text-secondary"
          data-testid="hitl-film-voti-compile-status"
        >
          <Chip size="sm" tone="accent">
            {t("film.hitlVotesCompileOkBadge")}
          </Chip>
          {typeof result?.segnaliDopo === "number" ? (
            <span>
              {t("film.hitlVotesSignalsAfterCount", {
                count: result.segnaliDopo,
              })}
            </span>
          ) : null}
        </div>
      ) : null}
      {action.status === "confirmed" && compilazione?.esito === "errore" ? (
        <div
          className="flex flex-wrap items-center gap-1.5 pl-1 text-micro"
          data-testid="hitl-film-voti-compile-status"
        >
          <Chip size="sm" tone="danger">
            {t("film.hitlVotesCompileErrorBadge")}
          </Chip>
          <span className="text-danger">
            {compilazione.errore || t("film.hitlVotesCompileErrorFallback")}
          </span>
        </div>
      ) : null}
      {action.status === "confirmed" && outcomes.length > 0 ? (
        <ul className="space-y-1 pl-1 text-micro text-secondary">
          {outcomes.map((outcome, idx) => (
            <li
              key={`${outcome.tmdbId}-${outcome.status}-${idx}`}
              className="flex flex-wrap items-center gap-1.5"
            >
              <Chip
                size="sm"
                tone={
                  outcome.status === "errore"
                    ? "danger"
                    : outcome.status === "scritto"
                      ? "accent"
                      : "neutral"
                }
              >
                {outcome.status === "scritto"
                  ? t("film.hitlVotesOutcomeWritten", {
                      label: voteChoiceLabel(outcome.choice),
                    })
                  : outcome.status === "errore"
                    ? t("film.hitlVotesOutcomeError")
                    : t("film.hitlVotesOutcomeSkipped")}
              </Chip>
              <span className="font-medium text-primary">{outcome.titolo}</span>
              {outcome.status === "errore" ? (
                <span className="text-danger">{outcome.message}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const votesRenderer: HitlRendererEntry<FilmVotesHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlVotesHeader"),
    tone: "accent",
  }),
  CardBody: FilmVotesBody,
  ReceiptRow: FilmVotesReceipt,
};

/**
 * Unica card HITL del plugin YACA: `film.voti` (natura `post`).
 * Tutte le altre operazioni sono azioni dirette senza card.
 */
export const filmHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "film.voti": votesRenderer,
};
