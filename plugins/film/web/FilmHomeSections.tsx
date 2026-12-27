import { useCallback, useEffect, useMemo, useState } from "react";
import type { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Compass,
  Copy,
  ExternalLink,
  Film,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  UserRound,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  CopyButton,
  ErrorBanner,
  IconButton,
  ListRow,
  QueryRetryState,
  ResponsiveSheet,
} from "@/core/ui";
import type {
  FilmExploreDto,
  FilmExploreEntryDto,
  FilmHydratedRowDto,
  FilmInstallDto,
  FilmPreviewCardDto,
  FilmProfileDto,
  FilmRowsDto,
  FilmStateDto,
  FilmStatusDto,
  FilmStremioAddonsDto,
  FilmStremioProfilesDto,
} from "./api";
import { ActiveCatalogItem } from "./ActiveCatalogItem";
import { useCatalogPreviewQueue } from "./CatalogPreview";
import {
  formatItalianDateTime,
  yacaProfileTypeLabel,
} from "./format";
import { buildHomeCatalogList } from "./homeCatalogs";
import { RowCard } from "./RowCard";

export type CompileBannerState =
  | { phase: "idle" }
  | { phase: "pending" }
  | { phase: "compiling" }
  | { phase: "ok"; durataMs?: number }
  | { phase: "conflict"; message: string }
  | { phase: "error"; message: string };

export interface CompactProfileSelectorProps {
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
  switchingId: string | null;
  error: string | null;
  notice: string | null;
  onSelect: (profileId: string) => void;
  onManageProfiles: () => void;
}

/**
 * Selettore profilo compatto per la Home minimale (ticket 08).
 * Mostra solo il profilo attivo (emoji opzionale + nome + tipo in `text-data`);
 * il tap apre un foglio responsivo per cambiare profilo o andare a Impostazioni.
 */
export function CompactProfileSelector({
  profiles,
  activeProfileId,
  switchingId,
  error,
  notice,
  onSelect,
  onManageProfiles,
}: CompactProfileSelectorProps) {
  const [open, setOpen] = useState(false);

  const activeProfile =
    profiles.find((p) =>
      activeProfileId !== null ? p.id === activeProfileId : p.attivo,
    ) ??
    profiles[0] ??
    null;

  return (
    <section className="space-y-2">
      <button
        type="button"
        data-testid="film-profile-selector"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("film.profileSelectorAria")}
        disabled={switchingId !== null}
        onClick={() => setOpen(true)}
        className="tap-target flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-subtle bg-surface px-3 py-2 text-left transition-colors hover:bg-elevated disabled:cursor-wait disabled:opacity-60"
      >
        <div className="flex min-w-0 items-center gap-2">
          {activeProfile?.emoji ? (
            <span aria-hidden="true" className="shrink-0 text-body">
              {activeProfile.emoji}
            </span>
          ) : (
            <UserRound
              className="h-4 w-4 shrink-0 text-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
          <span className="truncate text-body font-medium text-primary">
            {activeProfile ? activeProfile.name : t("film.profilesEmpty")}
          </span>
          {activeProfile ? (
            <span className="shrink-0 text-data text-muted">
              {yacaProfileTypeLabel(activeProfile.tipo)}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {switchingId ? (
            <Loader2
              className="h-3.5 w-3.5 animate-spin text-muted"
              aria-hidden="true"
            />
          ) : null}
          <ChevronDown
            className="h-4 w-4 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </div>
      </button>

      {switchingId ? (
        <p role="status" className="text-micro text-muted">
          {t("film.profileSwitching")}
        </p>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="border-l-2 border-accent pl-3 py-0.5 text-micro text-secondary"
        >
          {notice}
        </div>
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      <ResponsiveSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("film.profileSelectorTitle")}
        footer={
          <Button
            variant="ghost"
            size="sm"
            className="min-h-[44px] w-full justify-start"
            leadingIcon={<Settings className="h-4 w-4" strokeWidth={1.5} />}
            onClick={() => {
              setOpen(false);
              onManageProfiles();
            }}
          >
            {t("film.profileManageButton")}
          </Button>
        }
      >
        {profiles.length === 0 ? (
          <p className="py-2 text-meta text-secondary">
            {t("film.profilesEmpty")}
          </p>
        ) : (
          <ul
            className="divide-y divide-subtle"
            aria-label={t("film.profilesTitle")}
          >
            {profiles.map((profile) => {
              const isActive =
                activeProfileId !== null
                  ? profile.id === activeProfileId
                  : profile.attivo;
              return (
                <li
                  key={profile.id}
                  data-profile-id={profile.id}
                  data-active={isActive ? "true" : "false"}
                >
                  <button
                    type="button"
                    aria-pressed={isActive}
                    disabled={switchingId !== null}
                    onClick={() => {
                      setOpen(false);
                      onSelect(profile.id);
                    }}
                    className={
                      isActive
                        ? "tap-target flex min-h-[44px] w-full cursor-default items-center justify-between gap-2 rounded-control bg-accent-soft px-3 py-2 text-left transition-colors"
                        : "tap-target flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-control px-3 py-2 text-left transition-colors hover:bg-elevated disabled:cursor-wait disabled:opacity-60"
                    }
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {profile.emoji ? (
                        <span aria-hidden="true" className="shrink-0 text-body">
                          {profile.emoji}
                        </span>
                      ) : null}
                      <span className="truncate text-body font-medium text-primary">
                        {profile.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-data text-muted">
                        {yacaProfileTypeLabel(profile.tipo)}
                      </span>
                      {isActive ? (
                        <Check
                          className="h-4 w-4 text-accent"
                          strokeWidth={1.75}
                          aria-label={t("film.profileActive")}
                        />
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </ResponsiveSheet>
    </section>
  );
}

/**
 * Solo gli avvisi eccezionali della Home (compilazione in corso/esito/errore,
 * errori cura e segnali nuovi). Quando tutto è normale non rende alcun ingombro.
 */
export function HomeAlertsBanner({
  state,
  compileBanner,
  curaNoticeError,
}: {
  state?: FilmStateDto;
  compileBanner: CompileBannerState;
  curaNoticeError: string | null;
}) {
  const signalsAfter = state?.segnaliDopo ?? 0;
  const lastCompileError =
    compileBanner.phase !== "error" &&
    state?.compilata?.esito === "errore" &&
    state.compilata.errore?.message
      ? state.compilata.errore.message
      : null;

  const hasAlerts =
    Boolean(curaNoticeError) ||
    compileBanner.phase !== "idle" ||
    Boolean(lastCompileError) ||
    signalsAfter > 0;

  if (!hasAlerts) return null;

  return (
    <div data-testid="film-home-alerts" className="space-y-2">
      {curaNoticeError ? <ErrorBanner message={curaNoticeError} /> : null}

      <CompileBannerView compileBanner={compileBanner} />

      {lastCompileError ? <ErrorBanner message={lastCompileError} /> : null}

      {signalsAfter > 0 ? (
        <div
          role="status"
          className="flex items-start gap-2 border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
            aria-hidden="true"
          />
          <span>
            {signalsAfter === 1
              ? t("film.signalsAfterWarningSingular")
              : t("film.signalsAfterWarningPlural", { count: signalsAfter })}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export interface ProfileSwitcherCardProps {
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
  switchingId?: string | null;
  error: string | null;
  notice: string | null;
  stremioProfiles?: FilmStremioProfilesDto | null;
  linkingProfileId?: string | null;
  onSelect?: (profileId: string) => void;
  onOpenCreate: () => void;
  onOpenRename: (profile: FilmProfileDto) => void;
  onOpenDuplicate?: (profile: FilmProfileDto) => void;
  onOpenDelete: (profile: FilmProfileDto) => void;
  onLinkStremio?: (profileId: string, stremioProfiloId: string | null) => void;
}

/**
 * Elenco sobrio dei profili-persona per la tab Impostazioni (ticket 10).
 * Usa `ListRow` come Libri/Viaggi: emoji + nome, tipo in sottotitolo e «Attivo» discreto.
 * L'attivazione resta nel selettore compatto in Home; qui si gestiscono crea/rinomina/duplica/elimina
 * e (se account Stremio Supporters) il collegamento con i sotto-profili Stremio.
 */
export function ProfileSwitcherCard({
  profiles,
  activeProfileId,
  switchingId = null,
  error,
  notice,
  stremioProfiles = null,
  linkingProfileId = null,
  onOpenCreate,
  onOpenRename,
  onOpenDuplicate,
  onOpenDelete,
  onLinkStremio,
}: ProfileSwitcherCardProps) {
  const canLinkStremio = Boolean(
    stremioProfiles?.supportati &&
      stremioProfiles.profili.length > 0 &&
      onLinkStremio,
  );
  const linkByProfileId = new Map<string, string | null>();
  if (stremioProfiles) {
    for (const link of stremioProfiles.collegamenti) {
      linkByProfileId.set(link.profileId, link.stremioProfiloId);
    }
  }
  return (
    <section className="space-y-2.5" aria-label={t("film.profilesTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <UserRound className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <h3>{t("film.profilesTitle")}</h3>
        </div>
        <div className="flex items-center gap-2">
          {switchingId ? (
            <span className="text-micro text-muted">
              {t("film.profileSwitching")}
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="h-3.5 w-3.5" />}
            disabled={switchingId !== null}
            onClick={onOpenCreate}
          >
            {t("film.profileNewButton")}
          </Button>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="border-l-2 border-accent pl-3 py-0.5 text-micro text-secondary"
        >
          {notice}
        </div>
      ) : null}

      {error ? (
        <div>
          <ErrorBanner message={error} />
        </div>
      ) : null}

      {profiles.length === 0 ? (
        <p className="text-meta text-secondary">{t("film.profilesEmpty")}</p>
      ) : (
        <ul
          className="divide-y divide-subtle"
          aria-label={t("film.profilesTitle")}
        >
          {profiles.map((profile) => {
            const isActive =
              activeProfileId !== null
                ? profile.id === activeProfileId
                : profile.attivo;
            const typeLabel = yacaProfileTypeLabel(profile.tipo);
            return (
              <li
                key={profile.id}
                data-profile-id={profile.id}
                data-active={isActive ? "true" : "false"}
              >
                <ListRow
                  className="border-b-0 px-0 py-2.5"
                  leading={
                    profile.emoji ? (
                      <span aria-hidden="true" className="text-body">
                        {profile.emoji}
                      </span>
                    ) : (
                      <UserRound
                        className="h-4 w-4 text-muted"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    )
                  }
                  title={profile.name}
                  subtitle={
                    <span className="inline-flex items-center gap-1.5 text-data text-muted">
                      <span>{typeLabel}</span>
                      {isActive ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-accent">
                            {t("film.profileActive")}
                          </span>
                        </>
                      ) : null}
                    </span>
                  }
                  trailing={
                    <div className="flex items-center gap-1">
                      {onOpenDuplicate ? (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          disabled={switchingId !== null}
                          aria-label={t("film.profileDuplicateButtonLabel", {
                            nome: profile.name,
                          })}
                          onClick={() => onOpenDuplicate(profile)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </IconButton>
                      ) : null}
                      <IconButton
                        size="sm"
                        variant="ghost"
                        disabled={switchingId !== null}
                        aria-label={t("film.profileRenameButtonLabel", {
                          nome: profile.name,
                        })}
                        onClick={() => onOpenRename(profile)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        disabled={switchingId !== null}
                        aria-label={t("film.profileDeleteButtonLabel", {
                          nome: profile.name,
                        })}
                        onClick={() => onOpenDelete(profile)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    </div>
                  }
                />
                {canLinkStremio && stremioProfiles && onLinkStremio ? (
                  <div className="pb-2.5 pl-6">
                    <label className="flex items-center gap-2 text-micro text-secondary">
                      <span className="shrink-0">
                        {t("film.profileStremioShortLabel")}:
                      </span>
                      <select
                        data-testid={`film-stremio-link-${profile.id}`}
                        aria-label={t("film.profileStremioLinkLabel", {
                          nome: profile.name,
                        })}
                        value={
                          linkByProfileId.get(profile.id) ??
                          profile.stremioProfiloId ??
                          ""
                        }
                        disabled={linkingProfileId === profile.id}
                        onChange={(e) => {
                          const next = e.target.value.trim();
                          onLinkStremio(profile.id, next ? next : null);
                        }}
                        className="min-w-0 flex-1 rounded-control border border-subtle bg-surface px-2 py-1 text-micro text-primary disabled:opacity-60"
                      >
                        <option value="">
                          {t("film.profileStremioUnlinked")}
                        </option>
                        {stremioProfiles.profili.map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {sub.nome}
                            {sub.èMaster
                              ? ` (${t("film.profileStremioMasterTag")})`
                              : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {stremioProfiles && !stremioProfiles.supportati ? (
        <p
          data-testid="film-stremio-unsupported-note"
          className="text-micro text-muted"
        >
          {t("film.profileStremioUnsupportedNote")}
        </p>
      ) : null}
    </section>
  );
}

export interface ConnectionStatusCardProps {
  status: FilmStatusDto;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
}

/**
 * Stato del collegamento YACA nella tab Impostazioni (ticket 10).
 * Espone solo stato, indirizzo server in `text-data` e azione «Aggiorna»: mai token o credenziali.
 */
export function ConnectionStatusCard({
  status,
  refreshing,
  error,
  onRefresh,
}: ConnectionStatusCardProps) {
  const displayError = error ?? status.error ?? null;
  return (
    <section
      data-testid="film-connection-status"
      aria-label={t("film.serverLabel")}
      className="space-y-2.5 border-t border-subtle pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Chip size="sm" tone="accent">
          {t("film.connectedBadge")}
        </Chip>
        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
          loading={refreshing}
          onClick={onRefresh}
        >
          {t("film.refreshButton")}
        </Button>
      </div>

      <div className="flex min-w-0 items-center gap-2 text-micro text-secondary">
        <span className="shrink-0">{t("film.serverLabel")}:</span>
        <span className="min-w-0 flex-1 truncate text-data text-primary">
          {status.baseUrl}
        </span>
      </div>

      {displayError ? <ErrorBanner message={displayError} /> : null}
    </section>
  );
}

export function StateBannerCard({
  query,
  compileBanner,
  curaNoticeError,
  onRetry,
}: {
  query: ReturnType<typeof useQuery<FilmStateDto>>;
  compileBanner: CompileBannerState;
  curaNoticeError: string | null;
  onRetry: () => void;
}) {
  if (query.isLoading && !query.data) {
    return (
      <p className="border-t border-subtle pt-3 text-meta text-secondary">
        {t("film.stateLoading")}
      </p>
    );
  }
  if (query.isError && !query.data) {
    return (
      <QueryRetryState
        message={
          query.error instanceof Error
            ? query.error.message
            : t("film.stateError")
        }
        onRetry={onRetry}
      />
    );
  }
  const state = query.data;
  if (!state) return null;

  const opsLabel =
    state.cura.operazioni === 1
      ? t("film.curaOperationsSingular")
      : t("film.curaOperationsPlural");
  const signalsAfter = state.segnaliDopo;

  return (
    <section
      data-testid="film-state-banner"
      className="space-y-2.5 border-t border-subtle pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <Activity className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <h3>{t("film.stateTitle")}</h3>
        </div>
        <Chip size="sm" tone="neutral">
          {t("film.curaVersionLabel")}{" "}
          <span className="text-data tabular-nums">v{state.cura.versione}</span> ·{" "}
          <span className="text-data tabular-nums">{state.cura.operazioni}</span>{" "}
          {opsLabel}
        </Chip>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-micro text-secondary">
        <span>
          {state.compilata?.il ? (
            <>
              {t("film.compiledLabel")}:{" "}
              <span className="text-data text-primary tabular-nums">
                {formatItalianDateTime(state.compilata.il)}
              </span>
            </>
          ) : (
            t("film.notCompiledYet")
          )}
        </span>
        {state.compilata ? (
          <Chip
            size="sm"
            tone={state.compilata.esito === "ok" ? "accent" : "neutral"}
          >
            {state.compilata.esito === "ok"
              ? t("film.compileOk")
              : t("film.compileError")}
          </Chip>
        ) : null}
        <span>
          {t("film.signalsAfterLabel")}:{" "}
          <span className="text-data text-primary tabular-nums">
            {signalsAfter}
          </span>
        </span>
      </div>

      {curaNoticeError ? <ErrorBanner message={curaNoticeError} /> : null}

      <CompileBannerView compileBanner={compileBanner} />

      {compileBanner.phase !== "error" &&
      state.compilata?.esito === "errore" &&
      state.compilata.errore?.message ? (
        <ErrorBanner message={state.compilata.errore.message} />
      ) : null}

      {signalsAfter > 0 ? (
        <div
          role="status"
          className="flex items-start gap-2 border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
            aria-hidden="true"
          />
          <span>
            {signalsAfter === 1
              ? t("film.signalsAfterWarningSingular")
              : t("film.signalsAfterWarningPlural", { count: signalsAfter })}
          </span>
        </div>
      ) : null}
    </section>
  );
}

export function CompileBannerView({
  compileBanner,
}: {
  compileBanner: CompileBannerState;
}) {
  if (compileBanner.phase === "pending") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="border-l-2 border-subtle pl-3 py-0.5 text-micro text-secondary"
      >
        {t("film.compilePendingNotice")}
      </div>
    );
  }
  if (compileBanner.phase === "compiling") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="flex items-center gap-2 border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
      >
        <Loader2
          className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
          aria-hidden="true"
        />
        <span>{t("film.compileInProgressNotice")}</span>
      </div>
    );
  }
  if (compileBanner.phase === "ok") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
      >
        {compileBanner.durataMs !== undefined
          ? t("film.compileSuccessWithDuration", {
              seconds: (compileBanner.durataMs / 1000)
                .toFixed(1)
                .replace(".", ","),
            })
          : t("film.compileSuccessNotice")}
      </div>
    );
  }
  if (compileBanner.phase === "conflict") {
    return (
      <div
        role="status"
        data-testid="film-compile-banner"
        className="flex items-start gap-2 border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
      >
        <AlertTriangle
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
          aria-hidden="true"
        />
        <span>{compileBanner.message}</span>
      </div>
    );
  }
  if (compileBanner.phase === "error") {
    return (
      <div data-testid="film-compile-banner" className="space-y-1">
        <ErrorBanner message={compileBanner.message} />
        <p className="text-micro text-secondary">
          {t("film.compileFailedKeepLive")}
        </p>
      </div>
    );
  }
  return null;
}

export function InstallCard({
  open,
  query,
  addonQuery,
  actionPending = null,
  actionNotice = null,
  actionError = null,
  onToggle,
  onRetry,
  onRetryAddons,
  onInstallYaca,
  onUpdateYaca,
}: {
  open: boolean;
  query: ReturnType<typeof useQuery<FilmInstallDto>>;
  addonQuery?: ReturnType<typeof useQuery<FilmStremioAddonsDto>>;
  actionPending?: "installa" | "aggiorna" | null;
  actionNotice?: string | null;
  actionError?: string | null;
  onToggle: () => void;
  onRetry: () => void;
  onRetryAddons?: () => void;
  onInstallYaca?: () => void;
  onUpdateYaca?: () => void;
}) {
  const yacaStatus = addonQuery?.data?.yaca ?? null;
  const addonData = addonQuery?.data ?? null;

  return (
    <section
      data-testid="film-install-card"
      className="space-y-3 border-t border-subtle pt-4"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-meta font-medium text-primary">
            {t("film.yacaStatusTitle")}
          </h3>
          {yacaStatus ? (
            <Chip
              size="sm"
              tone={yacaStatus.installato ? "accent" : "neutral"}
            >
              {!yacaStatus.installato
                ? t("film.yacaStatusNotInstalled")
                : yacaStatus.aggiornabile
                  ? t("film.yacaStatusUpdateAvailable")
                  : t("film.yacaStatusInstalled")}
            </Chip>
          ) : null}
        </div>

        {addonQuery?.isLoading && !addonData ? (
          <p className="text-micro text-secondary">
            {t("film.yacaStatusLoading")}
          </p>
        ) : null}

        {addonQuery?.isError && !addonData && onRetryAddons ? (
          <QueryRetryState
            message={
              addonQuery.error instanceof Error
                ? addonQuery.error.message
                : t("film.yacaStatusError")
            }
            onRetry={onRetryAddons}
          />
        ) : null}

        {yacaStatus ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-secondary">
            {yacaStatus.installato && yacaStatus.versioneInstallata ? (
              <span>
                {t("film.yacaVersionInstalledLabel")}:{" "}
                <span className="text-data text-primary tabular-nums">
                  {yacaStatus.versioneInstallata}
                </span>
              </span>
            ) : null}
            {yacaStatus.versioneUltima ? (
              <span>
                {t("film.yacaVersionLatestLabel")}:{" "}
                <span className="text-data text-primary tabular-nums">
                  {yacaStatus.versioneUltima}
                </span>
              </span>
            ) : null}
          </div>
        ) : null}

        {addonData?.collezioneCorrotta ? (
          <div
            role="status"
            className="flex items-start gap-2 border-l-2 border-accent pl-3 py-0.5 text-micro text-primary"
          >
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
              aria-hidden="true"
            />
            <span>{t("film.yacaCollectionCorruptWarning")}</span>
          </div>
        ) : null}

        {addonData?.avviso ? (
          <p className="text-micro text-secondary">{addonData.avviso}</p>
        ) : null}

        {actionNotice ? (
          <div
            role="status"
            className="border-l-2 border-accent pl-3 py-0.5 text-micro text-secondary"
          >
            {actionNotice}
          </div>
        ) : null}

        {actionError ? <ErrorBanner message={actionError} /> : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {yacaStatus && !yacaStatus.installato && onInstallYaca ? (
          <Button
            variant="primary"
            size="sm"
            loading={actionPending === "installa"}
            disabled={actionPending !== null}
            onClick={onInstallYaca}
          >
            {t("film.yacaInstallAction")}
          </Button>
        ) : null}

        {yacaStatus && yacaStatus.installato && yacaStatus.aggiornabile && onUpdateYaca ? (
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            loading={actionPending === "aggiorna"}
            disabled={actionPending !== null}
            onClick={onUpdateYaca}
          >
            {t("film.yacaUpdateAction")}
          </Button>
        ) : null}

        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<ExternalLink className="h-3.5 w-3.5" />}
          onClick={onToggle}
        >
          {open ? t("film.installHideButton") : t("film.installButton")}
        </Button>
      </div>

      {open ? (
        <div className="space-y-2 pt-1">
          {query.isLoading && !query.data ? (
            <p className="text-micro text-secondary">
              {t("film.installLoading")}
            </p>
          ) : null}
          {query.isError && !query.data ? (
            <QueryRetryState
              message={
                query.error instanceof Error
                  ? query.error.message
                  : t("film.installError")
              }
              onRetry={onRetry}
            />
          ) : null}
          {query.data && query.data.ready && query.data.manifestUrl ? (
            <>
              <p className="text-micro text-secondary">
                {t("film.installHint")}
              </p>
              <div className="flex items-center gap-2 rounded-control bg-elevated px-2.5 py-1.5">
                <code className="min-w-0 flex-1 truncate text-data text-primary">
                  {query.data.manifestUrl}
                </code>
                <CopyButton
                  text={query.data.manifestUrl}
                  label={t("film.installCopyLabel")}
                />
              </div>
            </>
          ) : null}
          {query.data && !query.data.ready ? (
            <ErrorBanner
              message={
                query.data.message ?? t("film.installError")
              }
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export interface HomeCatalogsSectionProps {
  instanceId: string;
  resetKey: string;
  state?: FilmStateDto;
  exploreQuery: ReturnType<typeof useQuery<FilmExploreDto>>;
  rowsQuery: ReturnType<typeof useQuery<FilmRowsDto>>;
  displayedExplore: FilmExploreDto | null;
  rows: FilmHydratedRowDto[];
  canEditCure: boolean;
  renameErrors: Record<string, string>;
  actionError?: string | null;
  onClearRenameError: (rowId: string) => void;
  onToggleRow: (row: FilmHydratedRowDto, nextOn: boolean) => void;
  onToggleCatalogOff: (entry: FilmExploreEntryDto) => void;
  onRenameRow: (rowId: string, nextName: string) => Promise<boolean>;
  onMoveCatalog: (catalogId: string, direction: "su" | "giu") => void;
  onHideRow: (row: FilmHydratedRowDto) => void;
  onRetryExplore: () => void;
  onRetryRows: () => void;
  onGoToExplore?: () => void;
  onOpenDetail?: (
    card: FilmPreviewCardDto,
    context: { entry?: FilmExploreEntryDto; trigger?: HTMLElement | null },
  ) => void;
}

/**
 * Elenco unico della Home v9: TUTTI i cataloghi attivi del profilo (watchlist, preset,
 * righe/raccomandazioni attive, creazioni) nell'ordine reale del manifest Stremio.
 * Esclude i due cataloghi fissi di ricerca e le righe nascoste.
 */
export function HomeCatalogsSection({
  instanceId,
  resetKey,
  state,
  exploreQuery,
  rowsQuery,
  displayedExplore,
  rows,
  canEditCure,
  renameErrors,
  actionError = null,
  onClearRenameError,
  onToggleRow,
  onToggleCatalogOff,
  onRenameRow,
  onMoveCatalog,
  onHideRow,
  onRetryExplore,
  onRetryRows,
  onGoToExplore,
  onOpenDetail,
}: HomeCatalogsSectionProps) {
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const { previews, requestPreview, getCachedPreview } = useCatalogPreviewQueue(
    instanceId,
    resetKey,
  );

  useEffect(() => {
    setCollapsedIds({});
  }, [resetKey]);

  const handleTogglePreview = useCallback(
    (entry: FilmExploreEntryDto) => {
      setCollapsedIds((prev) => {
        const currentlyCollapsed = Boolean(prev[entry.id]);
        if (currentlyCollapsed) {
          const cached = getCachedPreview(entry.id);
          if (!cached || cached.status === "error") {
            requestPreview(entry, { force: cached?.status === "error" });
          }
          return { ...prev, [entry.id]: false };
        }
        return { ...prev, [entry.id]: true };
      });
    },
    [getCachedPreview, requestPreview],
  );

  const items = useMemo(
    () => (displayedExplore ? buildHomeCatalogList(displayedExplore, rows) : []),
    [displayedExplore, rows],
  );

  if (
    (exploreQuery.isLoading && !displayedExplore) ||
    (rowsQuery.isLoading && !rowsQuery.data)
  ) {
    return (
      <p className="border-t border-subtle pt-4 text-meta text-secondary">
        {t("film.rowsLoading")}
      </p>
    );
  }

  if (exploreQuery.isError && !displayedExplore) {
    return (
      <QueryRetryState
        message={
          exploreQuery.error instanceof Error
            ? exploreQuery.error.message
            : t("film.exploreError")
        }
        onRetry={onRetryExplore}
      />
    );
  }

  if (rowsQuery.isError && !rowsQuery.data) {
    return (
      <QueryRetryState
        message={
          rowsQuery.error instanceof Error
            ? rowsQuery.error.message
            : t("film.rowsError")
        }
        onRetry={onRetryRows}
      />
    );
  }

  if (!displayedExplore) return null;

  const hasCompiled = Boolean(state?.compilata?.il);
  if (items.length === 0) {
    return (
      <div
        data-testid="film-empty-snapshot"
        className="space-y-3 border-t border-subtle pt-4"
      >
        {actionError ? <ErrorBanner message={actionError} /> : null}
        <div className="flex items-start gap-3">
          <Film
            className="mt-0.5 h-5 w-5 shrink-0 text-muted"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="text-body font-medium text-primary">
              {hasCompiled
                ? t("film.homeEmptyTitle")
                : t("film.rowsEmptyTitle")}
            </p>
            <p className="text-meta text-secondary">
              {hasCompiled
                ? t("film.homeEmptyBody")
                : t("film.rowsEmptyBody")}
            </p>
          </div>
        </div>
        {onGoToExplore ? (
          <div>
            <Button
              variant="secondary"
              size="sm"
              className="tap-target min-h-[44px]"
              leadingIcon={<Compass className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={onGoToExplore}
            >
              {t("film.homeEmptyGoExplore")}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <section
      className="space-y-2 border-t border-subtle pt-4"
      aria-label={t("film.rowsTitle")}
    >
      {actionError ? <ErrorBanner message={actionError} /> : null}

      <div className="flex items-center justify-between gap-2">
        <h3 className="text-meta font-medium text-primary">
          {t("film.rowsTitle")}
        </h3>
        {rowsQuery.data?.troncato ? (
          <span className="text-micro text-muted">
            {t("film.rowsTruncatedNotice", {
              shown: rows.length,
              total: rowsQuery.data.totaleRighe,
            })}
          </span>
        ) : null}
      </div>

      <div className="divide-y divide-subtle">
        {items.map((item, index) => {
          const isFirst = index === 0;
          const isLast = index === items.length - 1;

          if (item.kind === "row") {
            const { row, entry } = item;
            return (
              <RowCard
                key={item.id}
                row={row}
                orderIndex={index}
                exploreEntry={entry}
                isFirst={isFirst}
                isLast={isLast}
                canEdit={canEditCure}
                canToggle={Boolean(row.catalog_id)}
                canMove={Boolean(row.catalog_id)}
                renameError={renameErrors[row.rowId] ?? null}
                onClearRenameError={() => onClearRenameError(row.rowId)}
                onToggle={(_rowId, nextOn) => onToggleRow(row, nextOn)}
                onRename={onRenameRow}
                onMove={(_rowId, dir) => onMoveCatalog(item.id, dir)}
                onHide={onHideRow}
                onOpenDetail={
                  onOpenDetail
                    ? (card, trigger) =>
                        onOpenDetail(card, {
                          ...(entry ? { entry } : {}),
                          trigger,
                        })
                    : undefined
                }
              />
            );
          }

          const isExpanded = !collapsedIds[item.id];
          return (
            <ActiveCatalogItem
              key={item.id}
              entry={item.entry}
              orderIndex={index}
              isFirst={isFirst}
              isLast={isLast}
              isExpanded={isExpanded}
              previewState={previews[item.id]}
              onVisible={requestPreview}
              onToggleOff={onToggleCatalogOff}
              onMove={onMoveCatalog}
              onTogglePreview={handleTogglePreview}
              onRetryPreview={(entry) => requestPreview(entry, { force: true })}
              onOpenDetail={
                onOpenDetail
                  ? (card, entry, trigger) =>
                      onOpenDetail(card, { entry, trigger })
                  : undefined
              }
            />
          );
        })}
      </div>
    </section>
  );
}
