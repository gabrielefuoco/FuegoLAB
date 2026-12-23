import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Film } from "lucide-react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { Chip, cn } from "@/core/ui";
import { FILM_STRINGS } from "../strings";

export interface FilmDeleteProfileHitlPayload {
  profileId: string;
  name: string;
  tipo?: "generale" | "anime" | "bambini";
  emoji?: string;
  attivo?: boolean;
  losses: string[];
}

function tipoLabel(tipo?: FilmDeleteProfileHitlPayload["tipo"]): string | null {
  if (tipo === "anime") return FILM_STRINGS.profileTypeAnime;
  if (tipo === "bambini") return FILM_STRINGS.profileTypeBambini;
  if (tipo === "generale") return FILM_STRINGS.profileTypeGenerale;
  return null;
}

function DeleteProfileBody({
  draft,
}: HitlCardBodyProps<FilmDeleteProfileHitlPayload>) {
  const tipo = tipoLabel(draft.tipo);
  const losses =
    Array.isArray(draft.losses) && draft.losses.length > 0
      ? draft.losses
      : FILM_STRINGS.profileDeleteLosses;

  return (
    <div className="space-y-3" data-testid="hitl-film-elimina-profilo">
      <div className="flex flex-wrap items-center gap-2">
        {draft.emoji ? (
          <span aria-hidden="true" className="text-body">
            {draft.emoji}
          </span>
        ) : null}
        <span className="text-body font-semibold text-primary">
          {draft.name}
        </span>
        {tipo ? (
          <Chip size="sm" tone={draft.tipo === "anime" ? "accent" : "neutral"}>
            {tipo}
          </Chip>
        ) : null}
        {draft.attivo ? (
          <Chip size="sm" tone="accent">
            {FILM_STRINGS.profileActive}
          </Chip>
        ) : null}
      </div>

      <div className="rounded-control border border-subtle bg-canvas px-3 py-2.5 text-meta">
        <div className="mb-1.5 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{FILM_STRINGS.hitlDeleteProfileIntro}</span>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-secondary">
          {losses.map((loss) => (
            <li key={loss}>{loss}</li>
          ))}
        </ul>
      </div>

      {draft.attivo ? (
        <p className="text-micro text-secondary">
          {FILM_STRINGS.hitlDeleteProfileActiveNote}
        </p>
      ) : null}
    </div>
  );
}

function DeleteProfileReceipt({
  action,
}: {
  action: PendingAction<FilmDeleteProfileHitlPayload>;
}) {
  return (
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={FILM_STRINGS.hitlDeleteProfileReceiptRemoved(action.payload.name)}
      rejectedTitle={FILM_STRINGS.hitlDeleteProfileReceiptKept(
        action.payload.name,
      )}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

export type FilmVoteChoice = "loved" | "liked" | "negative" | "salta";

export interface FilmVoteItemHitl {
  tmdbId: number;
  titolo: string;
  anno: string | null;
  poster: string | null;
  choice: FilmVoteChoice;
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
  outcomes: FilmVoteOutcomeHitl[];
  writtenCount: number;
  skippedCount: number;
  errorCount: number;
  segnaliDopoAumentato: boolean;
  message: string;
}

const VOTE_OPTIONS: ReadonlyArray<{ value: FilmVoteChoice; label: string }> = [
  { value: "loved", label: FILM_STRINGS.hitlVoteChoiceLoved },
  { value: "liked", label: FILM_STRINGS.hitlVoteChoiceLiked },
  { value: "negative", label: FILM_STRINGS.hitlVoteChoiceNegative },
  { value: "salta", label: FILM_STRINGS.hitlVoteChoiceSkip },
];

function voteChoiceLabel(choice: FilmVoteChoice): string {
  return (
    VOTE_OPTIONS.find((opt) => opt.value === choice)?.label ??
    FILM_STRINGS.hitlVoteChoiceSkip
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
    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-card border border-subtle bg-elevated">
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
      aria-label={FILM_STRINGS.hitlVotesGroupAria(title)}
      className="mt-2 inline-flex max-w-full flex-wrap items-center gap-1 rounded-control bg-elevated p-1"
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
              "inline-flex h-7 items-center justify-center rounded-control px-2.5 text-micro font-medium whitespace-nowrap transition-[color,background-color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed",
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
      <p className="text-meta text-secondary">{FILM_STRINGS.hitlVotesIntro}</p>
      <ul className="divide-y divide-subtle">
        {items.map((item, idx) => (
          <li
            key={item.tmdbId}
            data-testid={`hitl-film-voti-item-${item.tmdbId}`}
            className="flex gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <VotePosterThumb src={item.poster} title={item.titolo} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-1.5">
                <span className="truncate text-body font-medium text-primary">
                  {item.titolo}
                </span>
                {item.anno ? (
                  <span className="text-micro text-muted">{item.anno}</span>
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
  const confirmedTitle = result?.message || FILM_STRINGS.hitlVotesReceiptDefault;

  return (
    <div className="space-y-2" data-testid="hitl-film-voti-receipt">
      <HitlReceiptRow
        status={action.status}
        tone={result && result.errorCount > 0 ? "danger" : "accent"}
        title={confirmedTitle}
        rejectedTitle={FILM_STRINGS.hitlVotesReceiptRejected}
        strikeRejected={false}
        rejectedLabel={null}
      />
      {action.status === "confirmed" && outcomes.length > 0 ? (
        <ul className="space-y-1 pl-1 text-micro text-secondary">
          {outcomes.map((outcome) => (
            <li
              key={`${outcome.tmdbId}-${outcome.status}`}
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
                  ? FILM_STRINGS.hitlVotesOutcomeWritten(
                      voteChoiceLabel(outcome.choice),
                    )
                  : outcome.status === "errore"
                    ? FILM_STRINGS.hitlVotesOutcomeError
                    : FILM_STRINGS.hitlVotesOutcomeSkipped}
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

const deleteProfileRenderer: HitlRendererEntry<FilmDeleteProfileHitlPayload> = {
  getHeader: () => ({
    label: FILM_STRINGS.hitlDeleteProfileHeader,
    tone: "danger",
  }),
  CardBody: DeleteProfileBody,
  ReceiptRow: DeleteProfileReceipt,
};

const votesRenderer: HitlRendererEntry<FilmVotesHitlPayload> = {
  getHeader: () => ({
    label: FILM_STRINGS.hitlVotesHeader,
    tone: "accent",
  }),
  CardBody: FilmVotesBody,
  ReceiptRow: FilmVotesReceipt,
};

export const filmHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "film.elimina_profilo": deleteProfileRenderer,
  "film.voti": votesRenderer,
};
