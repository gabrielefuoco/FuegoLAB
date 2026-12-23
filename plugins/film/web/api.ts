import { readErrorMessage } from "@/core/http/errorMessage";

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

export function filmKeys(userId: string, instanceId: string) {
  return {
    status: ["film", userId, "status", instanceId] as const,
  };
}
