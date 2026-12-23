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

export function filmKeys(userId: string, instanceId: string) {
  return {
    all: ["film", userId, instanceId] as const,
    status: ["film", userId, "status", instanceId] as const,
    profiles: ["film", userId, "profili", instanceId] as const,
    state: ["film", userId, "state", instanceId] as const,
    rows: ["film", userId, "rows", instanceId] as const,
    cure: ["film", userId, "cure", instanceId] as const,
    snapshots: ["film", userId, "istantanee", instanceId] as const,
    install: ["film", userId, "install", instanceId] as const,
  };
}
