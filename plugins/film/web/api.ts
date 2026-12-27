import type { QueryClient } from "@tanstack/react-query";
import { readErrorMessage } from "@/core/http/errorMessage";
import { t } from "@/core/i18n/strings.it";
import type { CuraOperazione } from "../shared/cureEditing";

/**
 * Client web del plugin YACA (`film`): parla con `/api/film/*` scoped all'istanza
 * (`?instance=`).
 *
 * Il token YACA resta sempre lato server: onboarding e disconnessione scrivono e rimuovono
 * il segreto direttamente nel Core tramite `setSecret` / `deleteSecret`.
 */

export type YacaProfileTipo = "generale" | "anime" | "bambini";

export interface FilmProfileDto {
  id: string;
  name: string;
  tipo: YacaProfileTipo;
  emoji?: string;
  attivo: boolean;
  stremioProfiloId?: string | null;
}

export interface FilmStremioSubProfileDto {
  id: string;
  nome: string;
  avatar: string | null;
  pin: boolean;
  èMaster: boolean;
}

export interface FilmStremioProfileLinkDto {
  profileId: string;
  stremioProfiloId: string | null;
}

export interface FilmStremioProfilesDto {
  supportati: boolean;
  premium: boolean;
  profiloCorrente: string | null;
  profili: FilmStremioSubProfileDto[];
  collegamenti: FilmStremioProfileLinkDto[];
}

export interface FilmLinkStremioProfileResponse {
  profileId: string;
  stremioProfiloId: string | null;
  collegamenti?: FilmStremioProfileLinkDto[];
}

export interface FilmStremioAddonCloneDto {
  supportati: boolean;
  copiati?: number;
  totale?: number;
  modalita?: "append" | "overwrite";
  destinazione?: string | null;
  sorgente?: string | null;
  motivo?: string;
}

export interface FilmDuplicateProfileResponse extends FilmProfileMutationResponse {
  stremioAddon: FilmStremioAddonCloneDto;
}

export type FilmConnectionState = "ok" | "disconnected" | "error";

export interface FilmStatusDto {
  connected: boolean;
  status: FilmConnectionState;
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
  baseUrl: string;
  errorCode?: string;
  error?: string;
}

export interface FilmOnboardingResponse {
  connected: true;
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
}

export interface FilmDisconnectResponse {
  revoked: boolean;
  warning?: string;
}

export interface FilmVersioniDto {
  artefatto: string | null;
  ricetta: string | null;
}

export interface FilmStateDto {
  versioni: FilmVersioniDto;
  profilo: {
    id: string;
    nome: string;
    tipo: YacaProfileTipo;
    attivo: boolean;
  } | null;
  semi: {
    totale: number;
    loved: number;
    liked: number;
    watched: number;
    libreria: number;
  };
  righe: Array<{
    rowId: string;
    nome: string;
    ordine: number;
    origine: "motore" | "agente";
    semi: number;
    stato: "accesa" | "spenta";
  }>;
  cura: {
    versione: number;
    operazioni: number;
    aggiornataIl: string | null;
  };
  compilata: {
    il: string | null;
    durataMs: number | null;
    esito: "ok" | "errore";
    errore?: { code?: string; message?: string };
  } | null;
  segnaliDopo: number;
}

export interface FilmPreviewCardDto {
  id: string;
  titolo: string | null;
  anno: string;
  poster: string | null;
  type: "movie" | "series";
  badgeIta?: boolean;
  durata?: number | null;
  voto?: number;
  tmdbId?: number;
}

export interface FilmHydratedRowDto {
  rowId: string;
  catalog_id: string | null;
  nome: string;
  ordine: number;
  origine: "motore" | "agente";
  stato: "accesa" | "spenta";
  medium: "movie" | "series";
  semi: number[];
  /** Chiavi canoniche `movie:<id>` | `tv:<id>` allineate a `semi` (contratto medium-esplicito). */
  semiChiavi?: string[];
  /** Flag esposto da YACA v8: `true` se la riga è nascosta con `riga.nascondi`. */
  nascosta?: boolean;
  card: FilmPreviewCardDto[];
  cardSorgente: "anteprima" | "titoli" | "vuota";
  cardNota?: string;
  cardErrore?: string;
}

export interface FilmRowsDto {
  versioni: FilmVersioniDto;
  righe: FilmHydratedRowDto[];
  totaleRighe: number;
  troncato: boolean;
}

export interface FilmProfilesDto {
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
}

export interface FilmActivateProfileResponse extends FilmProfilesDto {
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface FilmProfileMutationResponse extends FilmProfilesDto {
  profilo: FilmProfileDto | null;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface FilmDeleteProfileResponse extends FilmProfilesDto {
  profiloEliminato: string;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface FilmInstallDto {
  ready: boolean;
  manifestUrl: string | null;
  userId: string | null;
  addonUuid: string | null;
  configVersion: string | null;
  activeProfileId: string | null;
  hostUrl: string;
  hostUrlSource: "yaca" | "configured";
  missing: Array<"userId" | "configVersion">;
  message?: string;
}

export interface FilmStremioAddonItemDto {
  id: string;
  nome: string;
  versione: string | null;
  host: string | null;
  haConfig: boolean;
  abilitato: boolean;
  ordine: number;
  flags: Record<string, boolean | string | number>;
}

export interface FilmStremioYacaStatusDto {
  installato: boolean;
  versioneInstallata: string | null;
  versioneUltima: string | null;
  aggiornabile: boolean;
}

export interface FilmStremioAddonsDto {
  addon: FilmStremioAddonItemDto[];
  yaca: FilmStremioYacaStatusDto;
  collezioneCorrotta?: boolean;
  avviso?: string;
}

export interface FilmStremioYacaActionResponseDto {
  success: boolean;
  azione: "installato" | "aggiornato";
  id: string | null;
  nome: string | null;
  versionePrecedente: string | null;
  versione: string | null;
  snapshot: unknown;
}

export interface FilmCureDto {
  versioni: FilmVersioniDto;
  profileId: string;
  versione: number;
  operazioni: CuraOperazione[];
  aggiornataIl: string | null;
}

export interface FilmCompileResponseDto {
  versioni: FilmVersioniDto;
  id: string;
  creataIl: string;
  durataMs: number;
  righe: unknown[];
}

export type FilmExploreGroupKey =
  | "suggerimenti"
  | "watchlist"
  | "creazioni"
  | "tutti";
export type FilmExploreTipo = "film" | "serie" | "anime" | "bambini";
export type FilmExploreFonte = "grafo" | "watchlist" | "creazione" | "preset";

export interface FilmExploreEntryDto {
  id: string;
  nome: string;
  descrizione?: string;
  categoria?: string;
  tipo: FilmExploreTipo;
  media: "movie" | "series" | null;
  stremioType: "movie" | "series" | "anime";
  fonte: FilmExploreFonte;
  attivo: boolean;
  ordine: number | null;
  nomeFonte?: string | null;
  confidenza?: number | null;
  semiRappresentativi?: unknown[];
  semiMembri?: unknown[];
}

export interface FilmExploreFixedCatalogDto {
  id: string;
  type: "movie" | "series";
  nome: string;
}

export interface FilmExploreOrphanCatalogDto {
  id: string;
  motivo: string;
}

export interface FilmExploreDto {
  profiloId: string;
  tipo: YacaProfileTipo;
  gruppi: Partial<Record<FilmExploreGroupKey, FilmExploreEntryDto[]>>;
  configVersion: string | null;
  /** Elenco autorevole degli id attivi servibili nell'ordine del manifest (YACA v8). */
  attivi?: string[];
  /** Cataloghi sempre presenti nel manifest (es. Ricerca), esclusi da Home ed Esplora. */
  fissi?: FilmExploreFixedCatalogDto[];
  orfani?: FilmExploreOrphanCatalogDto[];
  cataloghi?: Array<{ id: string; ordine: number }>;
}

export interface FilmExploreToggleResponseDto {
  profiloId: string;
  tipo: YacaProfileTipo;
  id: string;
  attivo: boolean;
  attivi: string[];
  cataloghi?: Array<{ id: string; ordine: number }>;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface FilmExploreOrderResponseDto {
  profiloId: string;
  tipo: YacaProfileTipo;
  attivi: string[];
  cataloghi?: Array<{ id: string; ordine: number }>;
  configVersion: string | null;
  manifestChanged: boolean;
}

export interface FilmPreviewDiagnosisDto {
  candidati: number;
  entrati: number;
  tagliati: Record<string, number>;
}

export interface FilmPreviewResponseDto {
  id: string;
  name: string | null;
  type: "movie" | "series";
  cards: FilmPreviewCardDto[];
  diagnosi: FilmPreviewDiagnosisDto;
  total: number;
}

export class FilmApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "FilmApiError";
    this.status = status;
    this.code = code;
  }
}

function instanceQuery(instanceId: string): string {
  return new URLSearchParams({ instance: instanceId }).toString();
}

async function readApiError(res: Response, fallback: string): Promise<FilmApiError> {
  const cloned = res.clone();
  const body = (await cloned.json().catch(() => null)) as {
    code?: unknown;
    message?: unknown;
  } | null;
  const code = typeof body?.code === "string" ? body.code : undefined;
  const message = await readErrorMessage(res, fallback || `HTTP ${res.status}`);
  return new FilmApiError(message, res.status, code);
}

async function richiesta<T>(
  url: string,
  fallbackError: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const hasBody = init.body !== undefined;
  const res = await fetch(url, {
    ...(init.method ? { method: init.method } : {}),
    credentials: "include",
    ...(hasBody
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }
      : {}),
  });
  if (!res.ok) {
    throw await readApiError(res, fallbackError);
  }
  return (await res.json()) as T;
}

export async function fetchFilmStatus(instanceId: string): Promise<FilmStatusDto> {
  return richiesta<FilmStatusDto>(
    `/api/film/status?${instanceQuery(instanceId)}`,
    t("film.apiStatusError"),
  );
}

export async function postFilmOnboarding(
  instanceId: string,
  credentials: { email: string; password: string },
): Promise<FilmOnboardingResponse> {
  return richiesta<FilmOnboardingResponse>(
    `/api/film/onboarding?${instanceQuery(instanceId)}`,
    t("film.apiConnectError"),
    { method: "POST", body: credentials },
  );
}

export async function postFilmDisconnect(
  instanceId: string,
): Promise<FilmDisconnectResponse> {
  return richiesta<FilmDisconnectResponse>(
    `/api/film/disconnect?${instanceQuery(instanceId)}`,
    t("film.apiDisconnectError"),
    { method: "POST" },
  );
}

function instanceAndProfileQuery(instanceId: string, profileId?: string | null): string {
  const params = new URLSearchParams({ instance: instanceId });
  if (profileId?.trim()) params.set("profileId", profileId.trim());
  return params.toString();
}

export async function fetchFilmState(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmStateDto> {
  return richiesta<FilmStateDto>(
    `/api/film/state?${instanceAndProfileQuery(instanceId, profileId)}`,
    t("film.apiStateError"),
  );
}

export async function fetchFilmRows(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmRowsDto> {
  return richiesta<FilmRowsDto>(
    `/api/film/rows?${instanceAndProfileQuery(instanceId, profileId)}`,
    t("film.apiRowsError"),
  );
}

export async function fetchFilmProfiles(
  instanceId: string,
): Promise<FilmProfilesDto> {
  return richiesta<FilmProfilesDto>(
    `/api/film/profili?${instanceQuery(instanceId)}`,
    t("film.apiProfilesError"),
  );
}

export async function postActivateFilmProfile(
  instanceId: string,
  profileId: string,
): Promise<FilmActivateProfileResponse> {
  return richiesta<FilmActivateProfileResponse>(
    `/api/film/profili/attiva?${instanceQuery(instanceId)}`,
    t("film.apiActivateProfileError"),
    { method: "POST", body: { profileId } },
  );
}

export async function postCreateFilmProfile(
  instanceId: string,
  body: { nome: string; emoji?: string },
): Promise<FilmProfileMutationResponse> {
  const payload: { nome: string; emoji?: string } = { nome: body.nome };
  const trimmedEmoji = body.emoji?.trim();
  if (trimmedEmoji) payload.emoji = trimmedEmoji;

  return richiesta<FilmProfileMutationResponse>(
    `/api/film/profili?${instanceQuery(instanceId)}`,
    t("film.profileCreateError"),
    { method: "POST", body: payload },
  );
}

export async function patchFilmProfile(
  instanceId: string,
  profileId: string,
  body: { nome?: string; emoji?: string },
): Promise<FilmProfileMutationResponse> {
  const payload: { nome?: string; emoji?: string } = {};
  if (body.nome !== undefined) payload.nome = body.nome;
  const trimmedEmoji = body.emoji?.trim();
  if (trimmedEmoji) payload.emoji = trimmedEmoji;

  const fallbackError =
    payload.nome === undefined && payload.emoji !== undefined
      ? t("film.profileIconError")
      : t("film.profileRenameError");

  return richiesta<FilmProfileMutationResponse>(
    `/api/film/profili/${encodeURIComponent(profileId)}?${instanceQuery(instanceId)}`,
    fallbackError,
    { method: "PATCH", body: payload },
  );
}

export async function patchRenameFilmProfile(
  instanceId: string,
  profileId: string,
  body: { nome: string },
): Promise<FilmProfileMutationResponse> {
  return patchFilmProfile(instanceId, profileId, { nome: body.nome });
}

export async function deleteFilmProfile(
  instanceId: string,
  profileId: string,
): Promise<FilmDeleteProfileResponse> {
  return richiesta<FilmDeleteProfileResponse>(
    `/api/film/profili/${encodeURIComponent(profileId)}?${instanceQuery(instanceId)}`,
    t("film.profileDeleteError"),
    { method: "DELETE" },
  );
}

export async function fetchFilmStremioProfiles(
  instanceId: string,
): Promise<FilmStremioProfilesDto> {
  return richiesta<FilmStremioProfilesDto>(
    `/api/film/stremio/profili?${instanceQuery(instanceId)}`,
    t("film.apiProfilesError"),
  );
}

export async function putLinkFilmProfileStremio(
  instanceId: string,
  profileId: string,
  stremioProfiloId: string | null,
): Promise<FilmLinkStremioProfileResponse> {
  return richiesta<FilmLinkStremioProfileResponse>(
    `/api/film/profili/${encodeURIComponent(profileId)}/stremio?${instanceQuery(instanceId)}`,
    t("film.profileStremioLinkError"),
    { method: "PUT", body: { stremioProfiloId } },
  );
}

export async function postDuplicateFilmProfile(
  instanceId: string,
  profileId: string,
  body: {
    nome: string;
    ereditaSemiDa?: string;
    tipo?: YacaProfileTipo;
    emoji?: string;
    stremioProfiloDestinazione?: string;
    stremioModalita?: "append" | "overwrite";
  },
): Promise<FilmDuplicateProfileResponse> {
  return richiesta<FilmDuplicateProfileResponse>(
    `/api/film/profili/${encodeURIComponent(profileId)}/duplica?${instanceQuery(instanceId)}`,
    t("film.profileDuplicateError"),
    { method: "POST", body },
  );
}

export async function fetchFilmInstall(
  instanceId: string,
): Promise<FilmInstallDto> {
  return richiesta<FilmInstallDto>(
    `/api/film/install?${instanceQuery(instanceId)}`,
    t("film.installError"),
  );
}

export async function fetchFilmStremioAddons(
  instanceId: string,
): Promise<FilmStremioAddonsDto> {
  return richiesta<FilmStremioAddonsDto>(
    `/api/film/stremio/addon?${instanceQuery(instanceId)}`,
    t("film.yacaStatusError"),
  );
}

export async function postFilmInstallYaca(
  instanceId: string,
): Promise<FilmStremioYacaActionResponseDto> {
  return richiesta<FilmStremioYacaActionResponseDto>(
    `/api/film/stremio/yaca/installa?${instanceQuery(instanceId)}`,
    t("film.yacaActionError"),
    { method: "POST" },
  );
}

export async function postFilmUpdateYaca(
  instanceId: string,
): Promise<FilmStremioYacaActionResponseDto> {
  return richiesta<FilmStremioYacaActionResponseDto>(
    `/api/film/stremio/yaca/aggiorna?${instanceQuery(instanceId)}`,
    t("film.yacaActionError"),
    { method: "POST" },
  );
}

export async function fetchFilmCure(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmCureDto> {
  return richiesta<FilmCureDto>(
    `/api/film/cure?${instanceAndProfileQuery(instanceId, profileId)}`,
    t("film.apiCureLoadError"),
  );
}

export async function putFilmCure(
  instanceId: string,
  body: {
    operazioni: CuraOperazione[];
    expectedVersion?: number;
    profileId?: string | null;
  },
): Promise<FilmCureDto> {
  const payload: Record<string, unknown> = {
    operazioni: body.operazioni,
  };
  if (body.expectedVersion !== undefined) {
    payload.expectedVersion = body.expectedVersion;
  }
  return richiesta<FilmCureDto>(
    `/api/film/cure?${instanceAndProfileQuery(instanceId, body.profileId)}`,
    t("film.apiCureSaveError"),
    { method: "PUT", body: payload },
  );
}

export async function postFilmCompile(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmCompileResponseDto> {
  const trimmedProfile = profileId?.trim();
  return richiesta<FilmCompileResponseDto>(
    `/api/film/compile?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    t("film.apiCompileError"),
    { method: "POST", body: trimmedProfile ? { profileId: trimmedProfile } : {} },
  );
}

export async function fetchFilmExplore(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmExploreDto> {
  return richiesta<FilmExploreDto>(
    `/api/film/esplora?${instanceAndProfileQuery(instanceId, profileId)}`,
    t("film.exploreError"),
  );
}

export async function postFilmExploreToggle(
  instanceId: string,
  body: { id: string; attivo: boolean; profileId?: string | null },
): Promise<FilmExploreToggleResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  return richiesta<FilmExploreToggleResponseDto>(
    `/api/film/esplora/attiva?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    t("film.apiExploreToggleError"),
    {
      method: "POST",
      body: {
        id: body.id,
        attivo: body.attivo,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      },
    },
  );
}

export async function postFilmExploreOrder(
  instanceId: string,
  body: { ids: string[]; profileId?: string | null },
): Promise<FilmExploreOrderResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  return richiesta<FilmExploreOrderResponseDto>(
    `/api/film/esplora/ordine?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    t("film.apiExploreOrderError"),
    {
      method: "POST",
      body: {
        ids: body.ids,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      },
    },
  );
}

export async function postFilmPreview(
  instanceId: string,
  body: { id: string; type: "movie" | "series"; profileId?: string | null },
): Promise<FilmPreviewResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  return richiesta<FilmPreviewResponseDto>(
    `/api/film/anteprima?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    t("film.explorePreviewError"),
    {
      method: "POST",
      body: {
        id: body.id,
        type: body.type,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      },
    },
  );
}

export interface FilmTitleSearchItemDto {
  tmdbId: number;
  titolo: string;
  anno: string | null;
  poster: string | null;
  /** Medium del risultato, quando YACA lo dichiara: serve alla chip «Serie · Titolo». */
  medium?: "movie" | "series";
}

export async function searchFilmTitles(
  query: string,
  options?: { instanceId?: string; limit?: number },
): Promise<FilmTitleSearchItemDto[]> {
  const params = new URLSearchParams({ q: query.trim() });
  if (options?.instanceId?.trim()) {
    params.set("instance", options.instanceId.trim());
  }
  if (options?.limit !== undefined) {
    params.set("limit", String(options.limit));
  }
  const data = await richiesta<{ results?: FilmTitleSearchItemDto[] }>(
    `/api/film/ricerca?${params.toString()}`,
    t("film.apiSearchError"),
  );
  return Array.isArray(data.results) ? data.results : [];
}

export interface FilmDetailDto {
  tmdbId: number | null;
  medium: "movie" | "series";
  titolo: string;
  anno: string | null;
  poster: string | null;
  trama: string | null;
  voto: number | null;
  generi: string[];
  durata: string | null;
  trailer: { ytId: string; url: string } | null;
  anime?: boolean;
}

export async function fetchFilmDetail(
  instanceId: string,
  params: { id?: string; tmdbId?: number; medium: "movie" | "series" },
): Promise<FilmDetailDto> {
  const query = new URLSearchParams({
    instance: instanceId,
    medium: params.medium,
  });
  const trimmedId = params.id?.trim();
  if (trimmedId) {
    query.set("id", trimmedId);
  } else if (
    typeof params.tmdbId === "number" &&
    Number.isSafeInteger(params.tmdbId) &&
    params.tmdbId > 0
  ) {
    query.set("tmdbId", String(params.tmdbId));
  } else {
    throw new FilmApiError(t("film.apiDetailError"), 400);
  }
  return richiesta<FilmDetailDto>(
    `/api/film/scheda?${query.toString()}`,
    t("film.apiDetailError"),
  );
}

export function filmKeys(userId: string, instanceId: string) {
  return {
    all: ["film", userId, instanceId] as const,
    status: ["film", userId, "status", instanceId] as const,
    profiles: ["film", userId, "profili", instanceId] as const,
    stremioProfiles: ["film", userId, "stremio-profili", instanceId] as const,
    state: ["film", userId, "state", instanceId] as const,
    rows: ["film", userId, "rows", instanceId] as const,
    cure: ["film", userId, "cure", instanceId] as const,
    explore: ["film", userId, "esplora", instanceId] as const,
    install: ["film", userId, "install", instanceId] as const,
    stremioAddons: ["film", userId, "stremioAddon", instanceId] as const,
  };
}

export type FilmKeys = ReturnType<typeof filmKeys>;

/** Chiave della scheda media: sotto `keys.all` così l'invalidazione del plugin la copre. */
export function filmDetailKey(
  keys: FilmKeys,
  id: string,
  medium: "movie" | "series",
) {
  return [...keys.all, "detail", id, medium] as const;
}

/**
 * Invalida tutte le query del plugin `film` per l'utente e l'istanza correnti.
 * Usare `Object.values(keys)` evita di dimenticare nuove chiavi aggiunte a `filmKeys`:
 * `keys.all` non è prefisso delle altre chiavi (es. `status` sta dopo `userId`).
 */
export function invalidateFilmQueries(
  queryClient: QueryClient,
  keys: FilmKeys,
  options?: { skipFetching?: boolean },
): Promise<void[]> {
  const skipFetching = options?.skipFetching ?? false;
  return Promise.all(
    Object.values(keys).map((queryKey) =>
      queryClient.invalidateQueries({
        queryKey,
        ...(skipFetching
          ? { predicate: (query) => query.state.fetchStatus !== "fetching" }
          : {}),
      }),
    ),
  );
}
