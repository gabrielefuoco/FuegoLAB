import { readErrorMessage } from "@/core/http/errorMessage";
import type { CuraOperazione } from "./cureEditing";

/**
 * Client web del plugin YACA (`film`): parla con `/api/film/*` scoped all'istanza
 * (`?instance=`).
 *
 * La scrittura e la cancellazione del segreto `token` passano dal Core
 * (`putInstanceSecret` / `deleteInstanceSecret` in `@/core/instances/api`): il plugin
 * lato server espone solo la lettura tramite `getSecret`.
 */

export type YacaProfileTipo = "generale" | "anime" | "bambini";

export interface FilmProfileDto {
  id: string;
  name: string;
  tipo: YacaProfileTipo;
  emoji?: string;
  attivo: boolean;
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
  token: string;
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
  istantanea?: string | null;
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

export interface FilmSnapshotRowSummaryDto {
  rowId: string;
  nome: string;
  ordine: number;
  origine: "motore" | "agente";
  stato: "accesa" | "spenta";
  medium: "movie" | "series";
  semi: number;
  titoli: number;
}

export interface FilmSnapshotDto {
  id: string;
  creataIl: string | null;
  durataMs: number;
  esito: "ok" | "errore";
  viva: boolean;
  errore?: { code?: string; message?: string };
  righe: FilmSnapshotRowSummaryDto[];
}

export interface FilmSnapshotsDto {
  versioni: FilmVersioniDto;
  profileId: string;
  istantanee: FilmSnapshotDto[];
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

export interface FilmExploreDto {
  profiloId: string;
  tipo: YacaProfileTipo;
  gruppi: Partial<Record<FilmExploreGroupKey, FilmExploreEntryDto[]>>;
  configVersion: string | null;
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

export async function fetchFilmStatus(instanceId: string): Promise<FilmStatusDto> {
  const res = await fetch(`/api/film/status?${instanceQuery(instanceId)}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere lo stato di YACA.");
  }
  return (await res.json()) as FilmStatusDto;
}

export async function postFilmOnboarding(
  instanceId: string,
  credentials: { email: string; password: string },
): Promise<FilmOnboardingResponse> {
  const res = await fetch(`/api/film/onboarding?${instanceQuery(instanceId)}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile collegare l'account YACA.");
  }
  return (await res.json()) as FilmOnboardingResponse;
}

export async function postFilmDisconnect(
  instanceId: string,
): Promise<FilmDisconnectResponse> {
  const res = await fetch(`/api/film/disconnect?${instanceQuery(instanceId)}`, {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile revocare il collegamento YACA.");
  }
  return (await res.json()) as FilmDisconnectResponse;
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
  const res = await fetch(
    `/api/film/state?${instanceAndProfileQuery(instanceId, profileId)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere lo stato del profilo YACA.");
  }
  return (await res.json()) as FilmStateDto;
}

export async function fetchFilmRows(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmRowsDto> {
  const res = await fetch(
    `/api/film/rows?${instanceAndProfileQuery(instanceId, profileId)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere le righe della home.");
  }
  return (await res.json()) as FilmRowsDto;
}

export async function fetchFilmProfiles(
  instanceId: string,
): Promise<FilmProfilesDto> {
  const res = await fetch(`/api/film/profili?${instanceQuery(instanceId)}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere i profili YACA.");
  }
  return (await res.json()) as FilmProfilesDto;
}

export async function postActivateFilmProfile(
  instanceId: string,
  profileId: string,
): Promise<FilmActivateProfileResponse> {
  const res = await fetch(`/api/film/profili/attiva?${instanceQuery(instanceId)}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profileId }),
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile attivare il profilo selezionato.");
  }
  return (await res.json()) as FilmActivateProfileResponse;
}

export async function postCreateFilmProfile(
  instanceId: string,
  body: { nome: string; emoji?: string },
): Promise<FilmProfileMutationResponse> {
  const payload: { nome: string; emoji?: string } = { nome: body.nome };
  const trimmedEmoji = body.emoji?.trim();
  if (trimmedEmoji) payload.emoji = trimmedEmoji;

  const res = await fetch(`/api/film/profili?${instanceQuery(instanceId)}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile creare il profilo.");
  }
  return (await res.json()) as FilmProfileMutationResponse;
}

export async function patchRenameFilmProfile(
  instanceId: string,
  profileId: string,
  body: { nome: string },
): Promise<FilmProfileMutationResponse> {
  const res = await fetch(
    `/api/film/profili/${encodeURIComponent(profileId)}?${instanceQuery(instanceId)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: body.nome }),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile rinominare il profilo.");
  }
  return (await res.json()) as FilmProfileMutationResponse;
}

export async function deleteFilmProfile(
  instanceId: string,
  profileId: string,
): Promise<FilmDeleteProfileResponse> {
  const res = await fetch(
    `/api/film/profili/${encodeURIComponent(profileId)}?${instanceQuery(instanceId)}`,
    {
      method: "DELETE",
      credentials: "include",
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile eliminare il profilo.");
  }
  return (await res.json()) as FilmDeleteProfileResponse;
}

export async function fetchFilmInstall(
  instanceId: string,
): Promise<FilmInstallDto> {
  const res = await fetch(`/api/film/install?${instanceQuery(instanceId)}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile recuperare l'URL del manifest Stremio.");
  }
  return (await res.json()) as FilmInstallDto;
}

export async function fetchFilmCure(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmCureDto> {
  const res = await fetch(
    `/api/film/cure?${instanceAndProfileQuery(instanceId, profileId)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere la cura del profilo.");
  }
  return (await res.json()) as FilmCureDto;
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
  const res = await fetch(
    `/api/film/cure?${instanceAndProfileQuery(instanceId, body.profileId)}`,
    {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile salvare la cura su YACA.");
  }
  return (await res.json()) as FilmCureDto;
}

export async function postFilmCompile(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmCompileResponseDto> {
  const trimmedProfile = profileId?.trim();
  const res = await fetch(
    `/api/film/compile?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(trimmedProfile ? { profileId: trimmedProfile } : {}),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile compilare la home su YACA.");
  }
  return (await res.json()) as FilmCompileResponseDto;
}

export async function fetchFilmSnapshots(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmSnapshotsDto> {
  const res = await fetch(
    `/api/film/istantanee?${instanceAndProfileQuery(instanceId, profileId)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile leggere le istantanee salvate.");
  }
  return (await res.json()) as FilmSnapshotsDto;
}

export async function postActivateFilmSnapshot(
  instanceId: string,
  snapshotId: string,
  profileId?: string | null,
): Promise<FilmCompileResponseDto> {
  const trimmedProfile = profileId?.trim();
  const res = await fetch(
    `/api/film/istantanee/${encodeURIComponent(snapshotId)}/attiva?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(trimmedProfile ? { profileId: trimmedProfile } : {}),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile ripristinare l'istantanea selezionata.");
  }
  return (await res.json()) as FilmCompileResponseDto;
}

export async function fetchFilmExplore(
  instanceId: string,
  profileId?: string | null,
): Promise<FilmExploreDto> {
  const res = await fetch(
    `/api/film/esplora?${instanceAndProfileQuery(instanceId, profileId)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile caricare i cataloghi del profilo.");
  }
  return (await res.json()) as FilmExploreDto;
}

export async function postFilmExploreToggle(
  instanceId: string,
  body: { id: string; attivo: boolean; profileId?: string | null },
): Promise<FilmExploreToggleResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  const res = await fetch(
    `/api/film/esplora/attiva?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: body.id,
        attivo: body.attivo,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      }),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile aggiornare lo stato del catalogo.");
  }
  return (await res.json()) as FilmExploreToggleResponseDto;
}

export async function postFilmExploreOrder(
  instanceId: string,
  body: { ids: string[]; profileId?: string | null },
): Promise<FilmExploreOrderResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  const res = await fetch(
    `/api/film/esplora/ordine?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ids: body.ids,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      }),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile riordinare i cataloghi.");
  }
  return (await res.json()) as FilmExploreOrderResponseDto;
}

export async function postFilmPreview(
  instanceId: string,
  body: { id: string; type: "movie" | "series"; profileId?: string | null },
): Promise<FilmPreviewResponseDto> {
  const trimmedProfile = body.profileId?.trim();
  const res = await fetch(
    `/api/film/anteprima?${instanceAndProfileQuery(instanceId, trimmedProfile)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: body.id,
        type: body.type,
        ...(trimmedProfile ? { profileId: trimmedProfile } : {}),
      }),
    },
  );
  if (!res.ok) {
    throw await readApiError(res, "Impossibile caricare l'anteprima del catalogo.");
  }
  return (await res.json()) as FilmPreviewResponseDto;
}

export interface FilmTitleSearchItemDto {
  tmdbId: number;
  titolo: string;
  anno: string | null;
  poster: string | null;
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
  const res = await fetch(`/api/film/ricerca?${params.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw await readApiError(res, "Impossibile cercare titoli su YACA.");
  }
  const data = (await res.json()) as { results?: FilmTitleSearchItemDto[] };
  return Array.isArray(data.results) ? data.results : [];
}

export function filmKeys(userId: string, instanceId: string) {
  return {
    all: ["film", userId, instanceId] as const,
    status: ["film", userId, "status", instanceId] as const,
    profiles: ["film", userId, "profili", instanceId] as const,
    state: ["film", userId, "state", instanceId] as const,
    rows: ["film", userId, "rows", instanceId] as const,
    cure: ["film", userId, "cure", instanceId] as const,
    snapshots: ["film", userId, "istantanee", instanceId] as const,
    explore: ["film", userId, "esplora", instanceId] as const,
    install: ["film", userId, "install", instanceId] as const,
  };
}
