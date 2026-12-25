import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Film, Plus, Search, X } from "lucide-react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, FieldInput, cn } from "@/core/ui";
import { searchFilmTitles, type FilmTitleSearchItemDto } from "../api";
import { optionalYacaProfileTypeLabel } from "../format";
import {
  CURA_MAX_ROWS,
  CURA_ROW_NAME_MAX,
  anteprimaSemiRiga,
  identitaSeme,
  parseChiaveSeme,
  type SemeCura,
} from "../../shared/cureEditing";

export interface FilmDeleteProfileHitlPayload {
  profileId: string;
  name: string;
  tipo?: "generale" | "anime" | "bambini";
  emoji?: string;
  attivo?: boolean;
  losses: string[];
}

function defaultProfileDeleteLosses(): string[] {
  return [
    t("film.profileDeleteLossHistory"),
    t("film.profileDeleteLossTaste"),
    t("film.profileDeleteLossCure"),
    t("film.profileDeleteLossSnapshots"),
  ];
}

function DeleteProfileBody({
  draft,
}: HitlCardBodyProps<FilmDeleteProfileHitlPayload>) {
  const tipo = optionalYacaProfileTypeLabel(draft.tipo);
  const losses =
    Array.isArray(draft.losses) && draft.losses.length > 0
      ? draft.losses
      : defaultProfileDeleteLosses();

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
            {t("film.profileActive")}
          </Chip>
        ) : null}
      </div>

      <div className="border-t border-subtle pt-2.5 text-meta">
        <div className="mb-1.5 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{t("film.hitlDeleteProfileIntro")}</span>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-secondary">
          {losses.map((loss) => (
            <li key={loss}>{loss}</li>
          ))}
        </ul>
      </div>

      {draft.attivo ? (
        <p className="text-micro text-secondary">
          {t("film.hitlDeleteProfileActiveNote")}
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
      title={t("film.hitlDeleteProfileReceiptRemoved", {
        nome: action.payload.name,
      })}
      rejectedTitle={t("film.hitlDeleteProfileReceiptKept", {
        nome: action.payload.name,
      })}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

export interface FilmChangeProfileTypeHitlPayload {
  profileId: string;
  name: string;
  emoji?: string;
  tipoAttuale?: "generale" | "anime" | "bambini";
  tipoNuovo: "generale" | "anime" | "bambini";
}

function ChangeProfileTypeBody({
  draft,
}: HitlCardBodyProps<FilmChangeProfileTypeHitlPayload>) {
  const fromLabel = optionalYacaProfileTypeLabel(draft.tipoAttuale);
  const toLabel = optionalYacaProfileTypeLabel(draft.tipoNuovo) ?? draft.tipoNuovo;

  return (
    <div className="space-y-3" data-testid="hitl-film-cambia-tipo-profilo">
      <div className="flex flex-wrap items-center gap-2">
        {draft.emoji ? (
          <span aria-hidden="true" className="text-body">
            {draft.emoji}
          </span>
        ) : null}
        <span className="text-body font-semibold text-primary">
          {draft.name}
        </span>
        <Chip size="sm" tone={draft.tipoNuovo === "anime" ? "accent" : "neutral"}>
          {fromLabel
            ? t("film.hitlChangeProfileTypeTransition", {
                da: fromLabel,
                a: toLabel,
              })
            : toLabel}
        </Chip>
      </div>

      <div className="border-t border-subtle pt-2.5 text-meta">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{t("film.hitlChangeProfileTypeIntro")}</span>
        </div>
        <p className="text-secondary">
          {t("film.hitlChangeProfileTypeCureKept")}
        </p>
      </div>
    </div>
  );
}

function ChangeProfileTypeReceipt({
  action,
}: {
  action: PendingAction<FilmChangeProfileTypeHitlPayload>;
}) {
  const tipo =
    optionalYacaProfileTypeLabel(action.payload.tipoNuovo) ??
    action.payload.tipoNuovo;
  return (
    <HitlReceiptRow
      status={action.status}
      tone="accent"
      title={t("film.hitlChangeProfileTypeReceiptDone", {
        nome: action.payload.name,
        tipo,
      })}
      rejectedTitle={t("film.hitlChangeProfileTypeReceiptKept", {
        nome: action.payload.name,
      })}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

export interface FilmEmptyCureHitlPayload {
  title?: string;
  profileId?: string;
}

export type FilmStremioAddonActionHitl =
  | "abilita"
  | "disabilita"
  | "riordina"
  | "rimuovi"
  | "aggiorna"
  | "installa"
  | "collezione-ripara"
  | "ripristina";

export interface FilmStremioAddonHitlPayload {
  title: string;
  azione: FilmStremioAddonActionHitl;
  addonId?: string;
  nome?: string;
  host?: string | null;
  versione?: string | null;
  versioneNuova?: string | null;
  haConfig?: boolean;
  abilitatoPrima?: boolean;
  abilitatoDopo?: boolean;
  ordinePrima?: number;
  ordineNuovo?: number;
  totaleAddon?: number;
  totaleDopo?: number;
  force?: boolean;
  shrinkGuardRichiesto?: boolean;
  giaInstallato?: boolean;
  azioneInstallazione?: "installa" | "aggiorna";
  snapshotId?: string;
  snapshotCausa?: string | null;
  snapshotCreatoIl?: string | null;
  snapshotTotale?: number | null;
  richiestaId?: string;
  collezioneCorrotta?: boolean;
  motivo?: string;
}

export interface FilmStremioAddonHitlResult {
  status: "ok";
  azione: FilmStremioAddonActionHitl;
  addonId?: string | null;
  nome?: string | null;
  versionePrecedente?: string | null;
  versioneNuova?: string | null;
  abilitato?: boolean;
  ordine?: number;
  rimosso?: string | null;
  totalePrima?: number;
  totaleDopo?: number;
  snapshotId?: string | null;
  snapshotCausa?: string | null;
  snapshotTotale?: number | null;
  ripristinato?: string | null;
  message?: string;
}

function addonHeader(payload: FilmStremioAddonHitlPayload): {
  label: string;
  tone: "accent" | "danger";
} {
  const isDanger =
    payload.azione === "rimuovi" ||
    payload.azione === "collezione-ripara" ||
    payload.azione === "ripristina" ||
    payload.shrinkGuardRichiesto === true;
  switch (payload.azione) {
    case "abilita":
      return { label: t("film.hitlAddonHeaderEnable"), tone: "accent" };
    case "disabilita":
      return { label: t("film.hitlAddonHeaderDisable"), tone: "accent" };
    case "riordina":
      return { label: t("film.hitlAddonHeaderReorder"), tone: "accent" };
    case "rimuovi":
      return { label: t("film.hitlAddonHeaderRemove"), tone: "danger" };
    case "aggiorna":
      return { label: t("film.hitlAddonHeaderUpdate"), tone: "accent" };
    case "installa":
      return {
        label: payload.giaInstallato
          ? t("film.hitlAddonHeaderUpdate")
          : t("film.hitlAddonHeaderInstall"),
        tone: "accent",
      };
    case "collezione-ripara":
      return { label: t("film.hitlAddonHeaderRepair"), tone: "danger" };
    case "ripristina":
      return { label: t("film.hitlAddonHeaderRestore"), tone: "danger" };
    default:
      return {
        label: t("film.hitlAddonHeaderDefault"),
        tone: isDanger ? "danger" : "accent",
      };
  }
}

/**
 * Rimuove qualsiasi URL accidentale dal testo mostrato in card (difesa in profondità:
 * i payload server non contengono comunque mai URL o token).
 */
function safeCardText(raw: string): string {
  return raw.replace(/https?:\/\/\S+/gi, "[url-nascosto]");
}

function safeCardHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname || null;
    } catch {
      return null;
    }
  }
  return trimmed.split(/[/?#]/)[0]?.trim() || null;
}

/** Card di conferma per gestione/ripristino addon Stremio (`film.addon_stremio`, confirm). */
function StremioAddonBody({
  draft,
}: HitlCardBodyProps<FilmStremioAddonHitlPayload>) {
  const host = safeCardHost(draft.host);
  const displayName = safeCardText(
    draft.nome?.trim() || draft.addonId?.trim() || draft.snapshotId?.trim() || "",
  );
  const isDanger =
    draft.azione === "rimuovi" ||
    draft.azione === "collezione-ripara" ||
    draft.shrinkGuardRichiesto === true;

  let previewLine: string | null = null;
  if (draft.azione === "abilita" || draft.azione === "disabilita") {
    const da =
      draft.abilitatoPrima === false
        ? t("film.hitlAddonStateDisabled")
        : t("film.hitlAddonStateEnabled");
    const a =
      draft.azione === "abilita"
        ? t("film.hitlAddonStateEnabled")
        : t("film.hitlAddonStateDisabled");
    previewLine = t("film.hitlAddonTransition", { da, a });
  } else if (
    draft.azione === "riordina" &&
    draft.ordinePrima !== undefined &&
    draft.ordineNuovo !== undefined
  ) {
    previewLine = t("film.hitlAddonOrderTransition", {
      da: draft.ordinePrima + 1,
      a: draft.ordineNuovo + 1,
    });
  } else if (draft.azione === "aggiorna" || draft.azione === "installa") {
    if (draft.versione && draft.versioneNuova) {
      previewLine = t("film.hitlAddonVersionTransition", {
        da: draft.versione,
        a: draft.versioneNuova,
      });
    } else if (draft.versioneNuova) {
      previewLine = t("film.hitlAddonVersionSingle", {
        versione: draft.versioneNuova,
      });
    } else if (draft.versione) {
      previewLine = t("film.hitlAddonVersionSingle", {
        versione: draft.versione,
      });
    }
  } else if (
    draft.azione === "rimuovi" &&
    draft.totaleAddon !== undefined &&
    draft.totaleDopo !== undefined
  ) {
    previewLine = t("film.hitlAddonTotalTransition", {
      da: draft.totaleAddon,
      a: draft.totaleDopo,
    });
  } else if (draft.azione === "collezione-ripara") {
    previewLine = t("film.hitlAddonTotalTransition", {
      da: draft.totaleAddon ?? 0,
      a: 0,
    });
  } else if (draft.azione === "ripristina") {
    if (
      draft.totaleAddon !== undefined &&
      draft.snapshotTotale !== undefined &&
      draft.snapshotTotale !== null
    ) {
      previewLine = t("film.hitlAddonTotalTransition", {
        da: draft.totaleAddon,
        a: draft.snapshotTotale,
      });
    } else if (draft.snapshotTotale !== undefined && draft.snapshotTotale !== null) {
      previewLine = t("film.hitlAddonSnapshotCount", {
        totale: draft.snapshotTotale,
      });
    }
  }

  return (
    <div className="space-y-3" data-testid="hitl-film-addon-stremio">
      {/* Identità sanificata dell'addon o dello snapshot (nessun URL/token) */}
      <div className="flex flex-wrap items-center gap-2">
        {displayName ? (
          <span className="text-body font-semibold text-primary">
            {displayName}
          </span>
        ) : null}
        {draft.addonId ? (
          <Chip size="sm" tone={isDanger ? "danger" : "neutral"}>
            {safeCardText(draft.addonId)}
          </Chip>
        ) : null}
        {host ? (
          <Chip size="sm" tone="neutral">
            {host}
          </Chip>
        ) : null}
        {draft.haConfig ? (
          <Chip size="sm" tone="accent">
            {t("film.hitlAddonHasConfig")}
          </Chip>
        ) : null}
      </div>

      {/* Anteprima prima → dopo (sezione piatta con bordo superiore, niente card annidate D5) */}
      {previewLine ? (
        <div className="border-t border-subtle pt-2.5 text-meta">
          <span className="font-medium text-primary">{previewLine}</span>
        </div>
      ) : null}

      {/* Dettagli snapshot per ripristino */}
      {draft.azione === "ripristina" && draft.snapshotId ? (
        <div className="space-y-1 border-t border-subtle pt-2.5 text-meta text-secondary">
          <p>
            {t("film.hitlAddonSnapshotId", {
              id: safeCardText(draft.snapshotId),
            })}
          </p>
          {draft.snapshotCausa ? (
            <p>
              {t("film.hitlAddonSnapshotCause", {
                causa: safeCardText(draft.snapshotCausa),
              })}
            </p>
          ) : null}
          {draft.snapshotCreatoIl ? (
            <p className="tabular-nums">
              {t("film.hitlAddonSnapshotDate", {
                data: safeCardText(draft.snapshotCreatoIl),
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Avviso shrink guard sulla rimozione */}
      {draft.azione === "rimuovi" &&
      (draft.shrinkGuardRichiesto || draft.force) ? (
        <div
          className="flex items-start gap-1.5 border-t border-subtle pt-2.5 text-meta text-danger"
          data-testid="hitl-film-addon-shrink-warning"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>
            {draft.force
              ? t("film.hitlAddonShrinkGuardForced")
              : t("film.hitlAddonShrinkGuardWarning")}
          </span>
        </div>
      ) : null}

      {/* Avviso riparazione collezione corrotta */}
      {draft.azione === "collezione-ripara" ? (
        <div className="flex items-start gap-1.5 border-t border-subtle pt-2.5 text-meta text-danger">
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{t("film.hitlAddonRepairWarning")}</span>
        </div>
      ) : null}

      {draft.motivo ? (
        <p className="border-t border-subtle pt-2.5 text-meta text-secondary">
          {safeCardText(draft.motivo)}
        </p>
      ) : null}

      <p className="text-micro text-secondary">
        {draft.azione === "ripristina"
          ? t("film.hitlAddonRestoreSnapshotNote")
          : t("film.hitlAddonSnapshotAutoNote")}
      </p>
    </div>
  );
}

function StremioAddonReceipt({
  action,
}: {
  action: PendingAction<FilmStremioAddonHitlPayload>;
}) {
  const result = action.result as FilmStremioAddonHitlResult | null | undefined;
  const isDanger =
    action.payload.azione === "rimuovi" ||
    action.payload.azione === "collezione-ripara";
  const fallbackTitle =
    action.payload.azione === "ripristina"
      ? t("film.hitlAddonReceiptRestored", {
          id: action.payload.snapshotId ?? "",
        })
      : t("film.hitlAddonReceiptDone", {
          nome:
            action.payload.nome ??
            action.payload.addonId ??
            action.payload.title,
        });
  const rejectedTitle =
    action.payload.azione === "ripristina"
      ? t("film.hitlAddonReceiptRestoreRejected")
      : t("film.hitlAddonReceiptRejected");

  return (
    <div data-testid="hitl-film-addon-stremio-receipt">
      <HitlReceiptRow
        status={action.status}
        tone={isDanger ? "danger" : "accent"}
        title={result?.message ? safeCardText(result.message) : fallbackTitle}
        rejectedTitle={rejectedTitle}
        strikeRejected={false}
        rejectedLabel={null}
      />
    </div>
  );
}

/** Card di conferma dello svuotamento della cura (`film.svuota_cura`, confirm). */
function EmptyCureBody(_props: HitlCardBodyProps<FilmEmptyCureHitlPayload>) {
  return (
    <div className="space-y-2" data-testid="hitl-film-svuota-cura">
      <span className="text-body text-secondary">
        {t("film.hitlEmptyCureIntro")}
      </span>
    </div>
  );
}

function EmptyCureReceipt({
  action,
}: {
  action: PendingAction<FilmEmptyCureHitlPayload>;
}) {
  return (
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={t("film.hitlEmptyCureReceiptDone")}
      rejectedTitle={t("film.hitlEmptyCureReceiptKept")}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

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
    istantaneaId?: string | null;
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

export type FilmProposalType =
  | "crea"
  | "rinomina"
  | "stato"
  | "ordina"
  | "separa"
  | "unisci"
  | "semi";

export interface FilmProposalSeedHitl {
  tmdbId: number;
  titolo: string;
  anno: string | null;
  poster: string | null;
  /** Medium del seme: opzionale per retrocompatibilità con le card già in chat. */
  medium?: FilmMediumHitl;
}

export interface FilmProposalHitlPayload {
  title: string;
  tipo: FilmProposalType;
  rowId?: string;
  righe?: string[];
  nomiRighe?: string[];
  nomeAttuale?: string;
  nome: string;
  motivo?: string;
  acceso?: boolean;
  posizione?: number;
  totaleRighe?: number;
  origine?: "agente" | "motore";
  ordineCorrente?: string[];
  semi: FilmProposalSeedHitl[];
  semiRiga?: FilmProposalSeedHitl[];
  aggiungi?: FilmProposalSeedHitl[];
  togli?: FilmProposalSeedHitl[];
  profileId?: string;
}

export interface FilmProposalHitlResult {
  status: "ok" | "partial";
  esito?: "ok" | "errore";
  tipo: FilmProposalType;
  rowId: string | null;
  nome: string;
  semi: SemeCura[];
  aggiungi?: SemeCura[];
  togli?: SemeCura[];
  posizione: number | null;
  curaVersione: number | null;
  istantaneaId: string | null;
  righeCambiate?: unknown[];
  compilazione: {
    esito: "ok" | "errore";
    id?: string | null;
    creataIl?: string | null;
    durataMs?: number | null;
    totaleRighe?: number;
    code?: string;
    httpStatus?: number;
    message?: string;
  };
  message: string;
}

const PROPOSAL_MAX_SEEDS = 20;

function proposalHeader(draft: FilmProposalHitlPayload): {
  label: string;
  tone: "accent" | "neutral" | "danger";
} {
  if (draft.tipo === "crea") {
    const nome = (draft.nome ?? "").trim();
    return {
      label: nome
        ? t("film.hitlProposalHeaderCreateNamed", { nome })
        : t("film.hitlProposalHeaderCreate"),
      tone: "accent",
    };
  }
  if (draft.tipo === "rinomina") {
    const nome = (draft.nomeAttuale || draft.rowId || "").trim();
    return {
      label: nome
        ? t("film.hitlProposalHeaderRenameNamed", { nome })
        : t("film.hitlProposalHeaderRename"),
      tone: "accent",
    };
  }
  if (draft.tipo === "separa") {
    const nome = (draft.nomeAttuale || draft.rowId || "").trim();
    return {
      label: nome
        ? t("film.hitlProposalHeaderSeparateNamed", { nome })
        : t("film.hitlProposalHeaderSeparate"),
      tone: "accent",
    };
  }
  if (draft.tipo === "unisci") {
    const nome = (draft.nome ?? "").trim();
    return {
      label: nome
        ? t("film.hitlProposalHeaderMergeNamed", { nome })
        : t("film.hitlProposalHeaderMerge"),
      tone: "accent",
    };
  }
  if (draft.tipo === "semi") {
    const nome = (draft.nomeAttuale || draft.nome || draft.rowId || "").trim();
    return {
      label: nome
        ? t("film.hitlProposalHeaderSeedsNamed", { nome })
        : t("film.hitlProposalHeaderSeeds"),
      tone: "accent",
    };
  }
  if (draft.tipo === "stato") {
    const acceso = draft.acceso !== false;
    const nome = (draft.nomeAttuale || draft.nome || "").trim();
    return {
      label: nome
        ? t(
            acceso
              ? "film.hitlProposalHeaderStateOnNamed"
              : "film.hitlProposalHeaderStateOffNamed",
            { nome },
          )
        : t(
            acceso
              ? "film.hitlProposalHeaderStateOn"
              : "film.hitlProposalHeaderStateOff",
          ),
      tone: acceso ? "accent" : "neutral",
    };
  }
  const nome = (draft.nomeAttuale || draft.nome || "").trim();
  return {
    label: nome
      ? t("film.hitlProposalHeaderOrderNamed", { nome })
      : t("film.hitlProposalHeaderOrder"),
    tone: "accent",
  };
}

function FilmProposalBody({
  draft,
  onDraftChange,
  disabled,
}: HitlCardBodyProps<FilmProposalHitlPayload>) {
  const [seedInput, setSeedInput] = useState("");
  const [seedError, setSeedError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<FilmTitleSearchItemDto[]>(
    [],
  );

  const semi = Array.isArray(draft.semi) ? draft.semi : [];
  const semiRiga = Array.isArray(draft.semiRiga) ? draft.semiRiga : [];
  const aggiungi = Array.isArray(draft.aggiungi) ? draft.aggiungi : [];
  const togli = Array.isArray(draft.togli) ? draft.togli : [];
  const isSepara = draft.tipo === "separa";
  const isUnisci = draft.tipo === "unisci";
  const isSemi = draft.tipo === "semi";
  const isMotorRow = draft.origine === "motore";
  const nomiRighe = Array.isArray(draft.nomiRighe) ? draft.nomiRighe : [];
  const sameSeed = (a: FilmProposalSeedHitl, b: FilmProposalSeedHitl) =>
    a.medium && b.medium
      ? a.medium === b.medium && a.tmdbId === b.tmdbId
      : a.tmdbId === b.tmdbId;
  const resultingSemi = isSemi ? anteprimaSemiRiga(semi, aggiungi, togli) : semi;
  const selectedKeys = new Set(semi.map((s) => identitaSeme(s)));
  const availableFromRow = isSepara
    ? semiRiga.filter((s) => !selectedKeys.has(identitaSeme(s)))
    : [];
  const separaAllSelected =
    isSepara && semiRiga.length > 0 && semi.length >= semiRiga.length;
  const nameValue = draft.nome ?? "";
  const trimmedName = nameValue.trim();
  const nameTooLong = trimmedName.length > CURA_ROW_NAME_MAX;
  const nameEmpty =
    (draft.tipo === "crea" ||
      draft.tipo === "rinomina" ||
      isSepara ||
      isUnisci) &&
    trimmedName.length === 0;
  const showNameField =
    draft.tipo === "crea" || draft.tipo === "rinomina" || isSepara || isUnisci;
  const showPositionField = draft.tipo === "crea" || draft.tipo === "ordina";
  const canEditSeeds =
    draft.tipo === "crea" ||
    isSepara ||
    isSemi ||
    (!isUnisci && draft.origine === "agente");
  const showSeedSearch =
    draft.tipo === "crea" ||
    isSemi ||
    (!isSepara && !isUnisci && draft.origine === "agente");
  const maxPos = Math.min(
    CURA_MAX_ROWS,
    Math.max(draft.totaleRighe ?? CURA_MAX_ROWS, draft.posizione ?? 1, 1),
  );
  const trimmedSeedInput = seedInput.trim();
  const isNumericQuery =
    /^\d+$/.test(trimmedSeedInput) || parseChiaveSeme(trimmedSeedInput) !== null;

  const addSeed = (candidate: FilmProposalSeedHitl) => {
    setSeedError(null);
    if (isSemi) {
      if (isMotorRow && candidate.medium !== "movie" && candidate.medium !== "series") {
        setSeedError(t("film.hitlProposalSeedsMediumMissingError"));
        return;
      }
      // Se il seme era segnato "da togliere", riaggiungerlo lo ripristina nella riga.
      if (togli.some((s) => sameSeed(s, candidate))) {
        if (resultingSemi.length >= PROPOSAL_MAX_SEEDS) {
          setSeedError(
            t("film.hitlProposalSeedLimitError", { max: PROPOSAL_MAX_SEEDS }),
          );
          return;
        }
        onDraftChange({ togli: togli.filter((s) => !sameSeed(s, candidate)) });
        setSeedInput("");
        setSearchResults([]);
        return;
      }
      if (
        aggiungi.some((s) => sameSeed(s, candidate)) ||
        semi.some((s) => sameSeed(s, candidate))
      ) {
        setSeedError(
          t("film.hitlProposalSeedDuplicateError", { id: candidate.tmdbId }),
        );
        return;
      }
      if (resultingSemi.length >= PROPOSAL_MAX_SEEDS) {
        setSeedError(
          t("film.hitlProposalSeedLimitError", { max: PROPOSAL_MAX_SEEDS }),
        );
        return;
      }
      onDraftChange({ aggiungi: [...aggiungi, candidate] });
      setSeedInput("");
      setSearchResults([]);
      return;
    }

    if (semi.length >= PROPOSAL_MAX_SEEDS) {
      setSeedError(t("film.hitlProposalSeedLimitError", { max: PROPOSAL_MAX_SEEDS }));
      return;
    }
    const candidateKey = identitaSeme(candidate);
    if (semi.some((s) => identitaSeme(s) === candidateKey)) {
      setSeedError(
        t("film.hitlProposalSeedDuplicateError", { id: candidate.tmdbId }),
      );
      return;
    }
    onDraftChange({ semi: [...semi, candidate] });
    setSeedInput("");
    setSearchResults([]);
  };

  const removeSeed = (target: FilmProposalSeedHitl) => {
    setSeedError(null);
    const targetKey = identitaSeme(target);
    onDraftChange({ semi: semi.filter((s) => identitaSeme(s) !== targetKey) });
  };

  const toggleRemoveCurrentSeed = (target: FilmProposalSeedHitl) => {
    setSeedError(null);
    if (togli.some((s) => sameSeed(s, target))) {
      onDraftChange({ togli: togli.filter((s) => !sameSeed(s, target)) });
      return;
    }
    if (isMotorRow && target.medium !== "movie" && target.medium !== "series") {
      setSeedError(t("film.hitlProposalSeedsMediumMissingError"));
      return;
    }
    onDraftChange({
      togli: [...togli, target],
      aggiungi: aggiungi.filter((s) => !sameSeed(s, target)),
    });
  };

  const removePendingAdd = (target: FilmProposalSeedHitl) => {
    setSeedError(null);
    onDraftChange({ aggiungi: aggiungi.filter((s) => !sameSeed(s, target)) });
  };

  const removePendingRemove = (target: FilmProposalSeedHitl) => {
    setSeedError(null);
    onDraftChange({ togli: togli.filter((s) => !sameSeed(s, target)) });
  };

  const handleSeedSubmit = async () => {
    if (disabled || !canEditSeeds) return;
    const raw = seedInput.trim();
    if (!raw) {
      setSeedError(t("film.hitlProposalSeedEmptyError"));
      return;
    }
    const parsedKey = parseChiaveSeme(raw);
    if (parsedKey) {
      addSeed({
        tmdbId: parsedKey.tmdbId,
        medium: parsedKey.medium,
        titolo: `TMDB ${parsedKey.tmdbId}`,
        anno: null,
        poster: null,
      });
      return;
    }
    if (/^\d+$/.test(raw)) {
      if (isSemi && isMotorRow) {
        setSeedError(t("film.hitlProposalSeedsMotorBareIdError"));
        return;
      }
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        setSeedError(t("film.hitlProposalSeedEmptyError"));
        return;
      }
      addSeed({
        tmdbId: parsed,
        titolo: `TMDB ${parsed}`,
        anno: null,
        poster: null,
      });
      return;
    }

    setSeedError(null);
    setSearching(true);
    try {
      const found = await searchFilmTitles(raw, { limit: 6 });
      setSearchResults(found);
      if (found.length === 0) {
        setSeedError(t("film.hitlProposalSeedNoResults"));
      }
    } catch {
      setSearchResults([]);
      setSeedError(t("film.hitlProposalSeedSearchError"));
    } finally {
      setSearching(false);
    }
  };

  const handleSeedKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void handleSeedSubmit();
    }
  };

  const handlePositionChange = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onDraftChange({ posizione: undefined });
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) return;
    onDraftChange({
      posizione: Math.min(Math.max(parsed, 1), CURA_MAX_ROWS),
    });
  };

  return (
    <div className="space-y-3" data-testid="hitl-film-proposta">
      {draft.motivo ? (
        <p className="text-meta text-secondary">{draft.motivo}</p>
      ) : null}

      {draft.tipo === "rinomina" && draft.nomeAttuale ? (
        <p className="text-micro text-muted">
          {t("film.hitlProposalRenameFrom", { nome: draft.nomeAttuale })}
        </p>
      ) : null}

      {isSepara && draft.nomeAttuale ? (
        <p className="text-micro text-muted">
          {t("film.hitlProposalSeparateFrom", { nome: draft.nomeAttuale })}
        </p>
      ) : null}

      {isUnisci && (nomiRighe.length === 2 || draft.nomeAttuale) ? (
        <p className="text-micro text-muted">
          {nomiRighe.length === 2
            ? t("film.hitlProposalMergeFrom", {
                prima: nomiRighe[0]!,
                seconda: nomiRighe[1]!,
              })
            : t("film.hitlProposalMergeFromSingle", {
                righe: draft.nomeAttuale!,
              })}
        </p>
      ) : null}

      {draft.tipo === "stato" ? (
        <div>
          <Chip size="sm" tone={draft.acceso === false ? "neutral" : "accent"}>
            {draft.acceso === false
              ? t("film.hitlProposalStateOff")
              : t("film.hitlProposalStateOn")}
          </Chip>
        </div>
      ) : null}

      {isSemi && isMotorRow ? (
        <p className="text-micro text-muted">
          {t("film.hitlProposalSeedsEngineNote")}
        </p>
      ) : null}

      {/* Anteprima poster dei semi */}
      <div
        aria-label={t("film.hitlProposalPreviewAria")}
        data-testid="hitl-film-proposta-posters"
        className="scroll-slim flex gap-2.5 overflow-x-auto pb-1"
      >
        {resultingSemi.length > 0 ? (
          resultingSemi.map((seed) => (
            <div
              key={identitaSeme(seed)}
              className="flex w-16 shrink-0 flex-col items-center gap-1"
              title={
                seed.anno
                  ? `${formattedMediumTitle(seed.medium, seed.titolo)} (${seed.anno})`
                  : formattedMediumTitle(seed.medium, seed.titolo)
              }
            >
              <VotePosterThumb src={seed.poster} title={seed.titolo} />
              <span className="line-clamp-2 w-full text-center text-micro leading-tight text-muted">
                {formattedMediumTitle(seed.medium, seed.titolo)}
              </span>
            </div>
          ))
        ) : (
          <p className="text-micro text-muted">
            {t("film.hitlProposalNoSeedsPreview")}
          </p>
        )}
      </div>

      {/* Campo nome modificabile con contatore live */}
      {showNameField ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="hitl-proposal-name"
              className="text-micro font-medium text-primary"
            >
              {t("film.hitlProposalNameLabel")}
            </label>
            <span
              data-testid="hitl-film-proposta-name-counter"
              className={cn(
                "text-data tabular-nums",
                nameTooLong ? "font-medium text-danger" : "text-muted",
              )}
            >
              {t("film.hitlProposalNameCounter", {
                len: trimmedName.length,
                max: CURA_ROW_NAME_MAX,
              })}
            </span>
          </div>
          <FieldInput
            id="hitl-proposal-name"
            density="compact"
            value={nameValue}
            disabled={disabled}
            placeholder={t("film.hitlProposalNamePlaceholder")}
            aria-invalid={nameTooLong || nameEmpty}
            onChange={(event) => onDraftChange({ nome: event.target.value })}
          />
          {nameTooLong ? (
            <p className="text-micro text-danger">
              {t("film.hitlProposalNameTooLong", { max: CURA_ROW_NAME_MAX })}
            </p>
          ) : nameEmpty ? (
            <p className="text-micro text-danger">
              {t("film.hitlProposalNameRequired")}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Semi come chip removibili (+ campo aggiunta per righe dell'agente/nuove e `semi`) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-micro font-medium text-primary">
            {isSemi
              ? t("film.hitlProposalSeedsCurrentLabel")
              : t("film.hitlProposalSeedsLabel")}
          </span>
          <span
            data-testid="hitl-film-proposta-seeds-counter"
            className={cn(
              "text-data tabular-nums",
              isSemi &&
                (resultingSemi.length === 0 ||
                  resultingSemi.length > PROPOSAL_MAX_SEEDS)
                ? "font-medium text-danger"
                : "text-muted",
            )}
          >
            {isSemi
              ? t("film.hitlProposalSeedsResultCounter", {
                  count: resultingSemi.length,
                  max: PROPOSAL_MAX_SEEDS,
                })
              : t("film.hitlProposalSeedsCounter", {
                  count: semi.length,
                  max: PROPOSAL_MAX_SEEDS,
                })}
          </span>
        </div>

        <div
          className="flex flex-wrap gap-1.5"
          data-testid="hitl-film-proposta-chips"
        >
          {semi.map((seed) => {
            const markedForRemoval =
              isSemi && togli.some((item) => sameSeed(item, seed));
            return (
              <Chip
                key={identitaSeme(seed)}
                size="sm"
                tone={markedForRemoval ? "danger" : "neutral"}
                className={cn(
                  "gap-1 pr-1",
                  markedForRemoval && "opacity-70 line-through",
                )}
              >
                <span className="max-w-[160px] truncate">
                  {formattedMediumTitle(seed.medium, seed.titolo)}
                </span>
                {canEditSeeds ? (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={
                      isSemi
                        ? markedForRemoval
                          ? t("film.hitlProposalSeedsRestoreAria", {
                              titolo: seed.titolo,
                            })
                          : t("film.hitlProposalSeedsRemoveFromRowAria", {
                              titolo: seed.titolo,
                            })
                        : t("film.hitlProposalSeedRemoveAria", {
                            titolo: seed.titolo,
                          })
                    }
                    onClick={() =>
                      isSemi ? toggleRemoveCurrentSeed(seed) : removeSeed(seed)
                    }
                    className="tap-target-square inline-flex h-4 w-4 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed"
                  >
                    {markedForRemoval ? (
                      <Plus className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <X className="h-3 w-3" aria-hidden="true" />
                    )}
                  </button>
                ) : null}
              </Chip>
            );
          })}
        </div>

        {isSemi && aggiungi.length > 0 ? (
          <div className="space-y-1 pt-1" data-testid="hitl-film-proposta-add-chips">
            <span className="text-micro font-medium text-accent">
              {t("film.hitlProposalSeedsAddLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {aggiungi.map((seed) => (
                <Chip
                  key={identitaSeme(seed)}
                  size="sm"
                  tone="accent"
                  className="gap-1 pr-1"
                >
                  <span className="max-w-[160px] truncate">
                    {formattedMediumTitle(seed.medium, seed.titolo)}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={t("film.hitlProposalSeedsUndoAddAria", {
                      titolo: seed.titolo,
                    })}
                    onClick={() => removePendingAdd(seed)}
                    className="tap-target-square inline-flex h-4 w-4 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        {isSemi && togli.length > 0 ? (
          <div className="space-y-1 pt-1" data-testid="hitl-film-proposta-remove-chips">
            <span className="text-micro font-medium text-danger">
              {t("film.hitlProposalSeedsRemoveLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {togli.map((seed) => (
                <Chip
                  key={identitaSeme(seed)}
                  size="sm"
                  tone="danger"
                  className="gap-1 pr-1"
                >
                  <span className="max-w-[160px] truncate">
                    {formattedMediumTitle(seed.medium, seed.titolo)}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={t("film.hitlProposalSeedsUndoRemoveAria", {
                      titolo: seed.titolo,
                    })}
                    onClick={() => removePendingRemove(seed)}
                    className="tap-target-square inline-flex h-4 w-4 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        {isSemi && aggiungi.length === 0 && togli.length === 0 ? (
          <p className="text-micro text-danger">
            {t("film.hitlProposalSeedsNoChangeError")}
          </p>
        ) : null}

        {isSemi && resultingSemi.length === 0 ? (
          <p className="text-micro text-danger">
            {t("film.hitlProposalSeedMinError")}
          </p>
        ) : isSemi && resultingSemi.length > PROPOSAL_MAX_SEEDS ? (
          <p className="text-micro text-danger">
            {t("film.hitlProposalSeedLimitError", { max: PROPOSAL_MAX_SEEDS })}
          </p>
        ) : null}

        {!isSemi && canEditSeeds && semi.length === 0 ? (
          <p className="text-micro text-danger">
            {isSepara
              ? t("film.hitlProposalSeparateMinError")
              : t("film.hitlProposalSeedMinError")}
          </p>
        ) : null}

        {separaAllSelected ? (
          <p className="text-micro text-danger">
            {t("film.hitlProposalSeparateAllSelectedError")}
          </p>
        ) : null}

        {isSepara && availableFromRow.length > 0 ? (
          <div className="space-y-1 pt-1" data-testid="hitl-film-proposta-available-seeds">
            <span className="text-micro text-muted">
              {t("film.hitlProposalSeparateAvailableLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {availableFromRow.map((seed) => (
                <button
                  key={identitaSeme(seed)}
                  type="button"
                  disabled={disabled}
                  onClick={() => addSeed(seed)}
                  className="tap-target inline-flex min-h-[44px] items-center gap-1 rounded-control border border-subtle bg-canvas px-2 py-0.5 text-micro text-secondary transition-colors hover:bg-elevated hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed sm:min-h-0"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span className="max-w-[160px] truncate">
                    {formattedMediumTitle(seed.medium, seed.titolo)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {showSeedSearch ? (
          <div className="space-y-1.5 pt-1">
            <label
              htmlFor="hitl-proposal-seed-input"
              className="sr-only"
            >
              {t("film.hitlProposalSeedInputLabel")}
            </label>
            <div className="flex items-center gap-1.5">
              <FieldInput
                id="hitl-proposal-seed-input"
                density="compact"
                className="flex-1"
                value={seedInput}
                disabled={disabled || searching}
                placeholder={t("film.hitlProposalSeedInputPlaceholder")}
                onKeyDown={handleSeedKeyDown}
                onChange={(event) => {
                  setSeedInput(event.target.value);
                  setSeedError(null);
                  if (!event.target.value.trim()) setSearchResults([]);
                }}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled || searching || !seedInput.trim()}
                onClick={() => void handleSeedSubmit()}
              >
                {searching ? (
                  t("film.hitlProposalSeedSearching")
                ) : isNumericQuery ? (
                  <>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("film.hitlProposalSeedAddButton")}
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("film.hitlProposalSeedSearchButton")}
                  </>
                )}
              </Button>
            </div>

            {seedError ? (
              <p className="text-micro text-danger" role="alert">
                {seedError}
              </p>
            ) : null}

            {searchResults.length > 0 ? (
              <ul
                data-testid="hitl-film-proposta-search-results"
                className="max-h-40 divide-y divide-subtle overflow-y-auto rounded-control border border-subtle bg-canvas"
              >
                {searchResults.map((item) => (
                  <li key={identitaSeme(item)}>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => addSeed(item)}
                      className="tap-target flex min-h-[44px] w-full items-center gap-2 px-2.5 py-1.5 text-left text-meta transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-accent sm:min-h-0"
                    >
                      <span className="truncate font-medium text-primary">
                        {formattedMediumTitle(item.medium, item.titolo)}
                      </span>
                      {item.anno ? (
                        <span className="shrink-0 text-data text-muted tabular-nums">
                          {item.anno}
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0 text-micro text-accent">
                        {t("film.hitlProposalSeedAddButton")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : isSepara ? null : isUnisci ? (
          <p className="text-micro text-muted">
            {t("film.hitlProposalMergeReadOnlyNote")}
          </p>
        ) : (
          <p className="text-micro text-muted">
            {t("film.hitlProposalSeedReadOnlyNote")}
          </p>
        )}
      </div>

      {/* Posizione nella home */}
      {showPositionField ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="hitl-proposal-position"
              className="text-micro font-medium text-primary"
            >
              {t("film.hitlProposalPositionLabel")}
            </label>
            <span className="text-micro text-muted">
              {t("film.hitlProposalPositionHint", { max: maxPos })}
            </span>
          </div>
          <FieldInput
            id="hitl-proposal-position"
            type="number"
            density="compact"
            min={1}
            max={maxPos}
            disabled={disabled}
            value={draft.posizione ?? ""}
            placeholder={t("film.hitlProposalPositionPlaceholder")}
            onChange={(event) => handlePositionChange(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  );
}

function FilmProposalReceipt({
  action,
}: {
  action: PendingAction<FilmProposalHitlPayload>;
}) {
  const result = action.result as FilmProposalHitlResult | null | undefined;
  const isPartial = result?.status === "partial";
  const confirmedTitle =
    result?.message ||
    (isPartial
      ? t("film.hitlProposalReceiptDefaultPartial")
      : t("film.hitlProposalReceiptDefaultOk"));

  return (
    <div className="space-y-1.5" data-testid="hitl-film-proposta-receipt">
      <HitlReceiptRow
        status={action.status}
        tone={isPartial ? "danger" : "accent"}
        title={confirmedTitle}
        rejectedTitle={t("film.hitlProposalReceiptRejected")}
        strikeRejected={false}
        rejectedLabel={null}
      />
      {action.status === "confirmed" &&
      isPartial &&
      result?.compilazione?.message ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-1 text-micro">
          <Chip size="sm" tone="danger">
            {t("film.hitlProposalPartialBadge")}
          </Chip>
          <span className="text-danger">
            {result.compilazione.code ? `${result.compilazione.code}: ` : ""}
            {result.compilazione.message}
          </span>
        </div>
      ) : null}
    </div>
  );
}

const deleteProfileRenderer: HitlRendererEntry<FilmDeleteProfileHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlDeleteProfileHeader"),
    tone: "danger",
  }),
  CardBody: DeleteProfileBody,
  ReceiptRow: DeleteProfileReceipt,
};

const changeProfileTypeRenderer: HitlRendererEntry<FilmChangeProfileTypeHitlPayload> =
  {
    getHeader: () => ({
      label: t("film.hitlChangeProfileTypeHeader"),
      tone: "danger",
    }),
    CardBody: ChangeProfileTypeBody,
    ReceiptRow: ChangeProfileTypeReceipt,
  };

const votesRenderer: HitlRendererEntry<FilmVotesHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlVotesHeader"),
    tone: "accent",
  }),
  CardBody: FilmVotesBody,
  ReceiptRow: FilmVotesReceipt,
};

const proposalRenderer: HitlRendererEntry<FilmProposalHitlPayload> = {
  getHeader: proposalHeader,
  CardBody: FilmProposalBody,
  ReceiptRow: FilmProposalReceipt,
};

export interface FilmRemoveStremioItemHitlPayload {
  title?: string;
  chiave: string;
  name?: string;
  type?: string;
  motivo?: string;
  profileId?: string;
  azione?: string;
}

function RemoveStremioItemBody({
  draft,
}: HitlCardBodyProps<FilmRemoveStremioItemHitlPayload>) {
  const label = draft.name?.trim() || draft.chiave;
  return (
    <div className="space-y-2.5" data-testid="hitl-film-rimuovi-item-stremio">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-primary">{label}</span>
        <Chip size="sm" tone="neutral">
          {draft.chiave}
        </Chip>
        {draft.type ? (
          <Chip size="sm" tone="neutral">
            {draft.type}
          </Chip>
        ) : null}
      </div>
      {draft.motivo ? (
        <p className="text-meta text-secondary">
          {t("film.hitlStremioReason", { motivo: draft.motivo })}
        </p>
      ) : null}
      <div className="border-t border-subtle pt-2 text-meta text-secondary">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{t("film.hitlRemoveStremioItemIntro")}</span>
        </div>
        <p>{draft.azione || t("film.hitlRemoveStremioItemAction")}</p>
      </div>
    </div>
  );
}

function RemoveStremioItemReceipt({
  action,
}: {
  action: PendingAction<FilmRemoveStremioItemHitlPayload>;
}) {
  const label = action.payload.name?.trim() || action.payload.chiave;
  return (
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={t("film.hitlRemoveStremioItemReceiptDone", { item: label })}
      rejectedTitle={t("film.hitlRemoveStremioItemReceiptKept", { item: label })}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

export interface FilmRepairStremioLibraryHitlPayload {
  title?: string;
  riparabili: number;
  nonRiparabili?: number;
  modifiche?: Array<{ id: string; campi: string[] }>;
  troncato?: boolean;
  motivo?: string;
}

function RepairStremioLibraryBody({
  draft,
}: HitlCardBodyProps<FilmRepairStremioLibraryHitlPayload>) {
  const modifiche = Array.isArray(draft.modifiche) ? draft.modifiche : [];
  return (
    <div className="space-y-2.5" data-testid="hitl-film-ripara-libreria-stremio">
      <div className="flex flex-wrap items-center gap-2">
        <Chip size="sm" tone="accent">
          {t("film.hitlRepairStremioCount", { count: String(draft.riparabili) })}
        </Chip>
        {draft.nonRiparabili ? (
          <Chip size="sm" tone="neutral">
            {draft.nonRiparabili === 1
              ? t("film.hitlRepairStremioUnfixableSingular")
              : t("film.hitlRepairStremioUnfixable", {
                  count: String(draft.nonRiparabili),
                })}
          </Chip>
        ) : null}
      </div>
      {draft.motivo ? (
        <p className="text-meta text-secondary">
          {t("film.hitlStremioReason", { motivo: draft.motivo })}
        </p>
      ) : null}
      <p className="text-meta text-secondary">
        {t("film.hitlRepairStremioIntro")}
      </p>
      {modifiche.length > 0 ? (
        <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-subtle pt-2 text-micro text-secondary">
          {modifiche.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-primary">{entry.id}</span>
              <span>— {entry.campi.join(", ")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {draft.troncato ? (
        <p className="text-micro text-secondary">
          {t("film.hitlRepairStremioTruncated")}
        </p>
      ) : null}
    </div>
  );
}

function RepairStremioLibraryReceipt({
  action,
}: {
  action: PendingAction<FilmRepairStremioLibraryHitlPayload>;
}) {
  return (
    <HitlReceiptRow
      status={action.status}
      tone="accent"
      title={t("film.hitlRepairStremioReceiptDone", {
        count: String(action.payload.riparabili),
      })}
      rejectedTitle={t("film.hitlRepairStremioReceiptKept")}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

export interface FilmRestoreStremioLibraryHitlPayload {
  title?: string;
  snapshotId: string;
  causa?: string;
  creatoIl?: string;
  totaleItems?: number;
  motivo?: string;
}

function RestoreStremioLibraryBody({
  draft,
}: HitlCardBodyProps<FilmRestoreStremioLibraryHitlPayload>) {
  return (
    <div className="space-y-2.5" data-testid="hitl-film-ripristina-libreria-stremio">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-body font-semibold text-primary">
          {draft.snapshotId}
        </span>
        {draft.totaleItems !== undefined ? (
          <Chip size="sm" tone="neutral">
            {t("film.hitlRestoreStremioItems", {
              count: String(draft.totaleItems),
            })}
          </Chip>
        ) : null}
      </div>
      {draft.causa ? (
        <p className="text-meta text-secondary">
          {t("film.hitlRestoreStremioCause", { causa: draft.causa })}
        </p>
      ) : null}
      {draft.creatoIl ? (
        <p className="text-micro text-secondary">
          {t("film.hitlRestoreStremioCreatedAt", { data: draft.creatoIl })}
        </p>
      ) : null}
      {draft.motivo ? (
        <p className="text-meta text-secondary">
          {t("film.hitlStremioReason", { motivo: draft.motivo })}
        </p>
      ) : null}
      <div className="border-t border-subtle pt-2 text-meta text-secondary">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{t("film.hitlRestoreStremioIntro")}</span>
        </div>
      </div>
    </div>
  );
}

function RestoreStremioLibraryReceipt({
  action,
}: {
  action: PendingAction<FilmRestoreStremioLibraryHitlPayload>;
}) {
  return (
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={t("film.hitlRestoreStremioReceiptDone", {
        id: action.payload.snapshotId,
      })}
      rejectedTitle={t("film.hitlRestoreStremioReceiptKept", {
        id: action.payload.snapshotId,
      })}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

const emptyCureRenderer: HitlRendererEntry<FilmEmptyCureHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlEmptyCureHeader"),
    tone: "danger",
  }),
  CardBody: EmptyCureBody,
  ReceiptRow: EmptyCureReceipt,
};

const removeStremioItemRenderer: HitlRendererEntry<FilmRemoveStremioItemHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlRemoveStremioItemHeader"),
    tone: "danger",
  }),
  CardBody: RemoveStremioItemBody,
  ReceiptRow: RemoveStremioItemReceipt,
};

const repairStremioLibraryRenderer: HitlRendererEntry<FilmRepairStremioLibraryHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlRepairStremioHeader"),
    tone: "accent",
  }),
  CardBody: RepairStremioLibraryBody,
  ReceiptRow: RepairStremioLibraryReceipt,
};

const restoreStremioLibraryRenderer: HitlRendererEntry<FilmRestoreStremioLibraryHitlPayload> = {
  getHeader: () => ({
    label: t("film.hitlRestoreStremioHeader"),
    tone: "danger",
  }),
  CardBody: RestoreStremioLibraryBody,
  ReceiptRow: RestoreStremioLibraryReceipt,
};

const stremioAddonRenderer: HitlRendererEntry<FilmStremioAddonHitlPayload> = {
  getHeader: addonHeader,
  CardBody: StremioAddonBody,
  ReceiptRow: StremioAddonReceipt,
};

interface FilmStremioProfileAddonHitlPayload {
  title: string;
  stremioProfiloId: string;
  profiloNome?: string;
  azione: "installa" | "aggiorna" | "modifica" | "rimuovi";
  id?: string;
  host?: string;
  abilitato?: boolean;
  ordine?: number;
  force?: boolean;
  motivo?: string;
}

function StremioProfileAddonBody({
  draft,
}: HitlCardBodyProps<FilmStremioProfileAddonHitlPayload>) {
  // Mai mostrare `url`: solo `host` sanificato per evitare leak di token/config.
  const targetLabel = safeCardText(
    draft.profiloNome?.trim() || draft.stremioProfiloId,
  );
  const host = safeCardHost(draft.host);
  return (
    <div
      className="space-y-2.5 text-meta text-secondary"
      data-testid="hitl-film-addon-profilo-stremio"
    >
      <p>
        {t("film.hitlProfileAddonSummary", {
          azione: draft.azione,
          profilo: targetLabel,
        })}
      </p>
      {draft.id || host ? (
        <div className="flex flex-wrap items-center gap-2">
          {draft.id ? (
            <Chip size="sm" tone="neutral">
              {safeCardText(draft.id)}
            </Chip>
          ) : null}
          {host ? (
            <Chip size="sm" tone="neutral">
              {host}
            </Chip>
          ) : null}
        </div>
      ) : null}
      {draft.motivo ? (
        <p className="border-t border-subtle pt-2 text-micro">
          {safeCardText(draft.motivo)}
        </p>
      ) : null}
    </div>
  );
}

function StremioProfileAddonReceipt({
  action,
}: {
  action: PendingAction<FilmStremioProfileAddonHitlPayload>;
}) {
  const payload = action.payload;
  const label = safeCardText(
    payload.profiloNome?.trim() || payload.stremioProfiloId,
  );
  const rejectedTitle = t("film.hitlProfileAddonReceiptRejected", {
    profilo: label,
  });
  return (
    <div data-testid="hitl-film-addon-profilo-stremio-receipt">
      <HitlReceiptRow
        status={action.status}
        tone="accent"
        title={t("film.hitlProfileAddonReceiptDone", {
          azione: payload.azione,
          profilo: label,
        })}
        rejectedTitle={rejectedTitle}
        strikeRejected={false}
        rejectedLabel={null}
      />
    </div>
  );
}

const stremioProfileAddonRenderer: HitlRendererEntry<FilmStremioProfileAddonHitlPayload> =
  {
    getHeader: (payload) => ({
      label: payload.title || t("film.hitlProfileAddonHeaderDefault"),
      tone: "accent",
    }),
    CardBody: StremioProfileAddonBody,
    ReceiptRow: StremioProfileAddonReceipt,
  };

export const filmHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "film.elimina_profilo": deleteProfileRenderer,
  "film.cambia_tipo_profilo": changeProfileTypeRenderer,
  "film.voti": votesRenderer,
  "film.proposta": proposalRenderer,
  "film.svuota_cura": emptyCureRenderer,
  "film.rimuovi_item_stremio": removeStremioItemRenderer,
  "film.ripara_libreria_stremio": repairStremioLibraryRenderer,
  "film.ripristina_libreria_stremio": restoreStremioLibraryRenderer,
  "film.addon_stremio": stremioAddonRenderer,
  "film.addon_profilo_stremio": stremioProfileAddonRenderer,
};
