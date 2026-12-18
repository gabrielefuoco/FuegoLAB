import type { WorkspaceEntryDto, WorkspaceListingDto } from "@fuegolab/shared/workspace";
import { readErrorMessage } from "@/core/http/errorMessage";
import { t } from "@/core/i18n/strings.it";
import type {
  CreateTripDayInput,
  CreateTripDocumentInput,
  CreateTripStageInput,
  TripDay,
  TripDocument,
  TripStage,
  UpdateTripDayInput,
  UpdateTripStageInput,
} from "../types";

/**
 * Le rotte del plugin Viaggi viste dal browser (ticket 179).
 *
 * La regola che vale per tutte: **`?instance=<id>`**. Il viaggio è l'istanza, e Viaggi non
 * ha un'istanza di default — senza il parametro il servizio risponde 400/404. L'id lo
 * risolve `useActiveTripsInstance` (dalla route, come fa il guscio).
 *
 * Qui stanno anche le chiavi di React Query: per utente **e per viaggio**, così due viaggi
 * non si scambiano i giorni in cache (e cambiare account cambia chiave).
 */

/** L'agente del plugin che possiede il workspace dell'istanza (`manifest.ts`). */
export const TRIPS_AGENT_ID = "planner";

export class TripsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "TripsApiError";
    this.status = status;
  }
}

/** La famiglia intera del plugin per un utente: è ciò che invalida una conferma HITL. */
export function tripsRootKey(userId: string): readonly unknown[] {
  return ["trips", userId];
}

export function tripsKeys(userId: string, instanceId: string) {
  const root = ["trips", userId, instanceId] as const;
  return {
    root,
    days: [...root, "days"] as const,
    stages: [...root, "stages"] as const,
    documents: [...root, "documents"] as const,
    workspace: (path: string) => [...root, "workspace", path] as const,
  };
}

function instanceQuery(instanceId: string): string {
  return `instance=${encodeURIComponent(instanceId)}`;
}

async function request<T>(
  url: string,
  init: RequestInit | undefined,
  fallback: string,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "include", ...init });
  } catch {
    throw new TripsApiError(0, t("trips.networkError"));
  }
  if (!res.ok) {
    throw new TripsApiError(res.status, await readErrorMessage(res, fallback));
  }
  return (await res.json()) as T;
}

function jsonInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// ── giorni ─────────────────────────────────────────────────────────────────────

export function fetchDays(instanceId: string): Promise<TripDay[]> {
  return request(`/api/trips/days?${instanceQuery(instanceId)}`, undefined, t("trips.loadError"));
}

export function createDay(instanceId: string, input: CreateTripDayInput): Promise<TripDay> {
  return request(
    `/api/trips/days?${instanceQuery(instanceId)}`,
    jsonInit("POST", input),
    t("trips.saveDayError"),
  );
}

export function updateDay(
  instanceId: string,
  dayId: string,
  patch: UpdateTripDayInput,
): Promise<TripDay> {
  return request(
    `/api/trips/days/${encodeURIComponent(dayId)}?${instanceQuery(instanceId)}`,
    jsonInit("PATCH", patch),
    t("trips.saveDayError"),
  );
}

export function deleteDay(instanceId: string, dayId: string): Promise<{ ok: true }> {
  return request(
    `/api/trips/days/${encodeURIComponent(dayId)}?${instanceQuery(instanceId)}`,
    { method: "DELETE" },
    t("trips.deleteDayError"),
  );
}

// ── tappe ──────────────────────────────────────────────────────────────────────

/** Un suggerimento per il campo Luogo: il minimo che serve a riempire il campo e la mappa. */
export interface PlaceSuggestion {
  name: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string;
}

/** `GET /api/trips/places/search`: i suggerimenti di luogo per il campo Luogo (max 5). */
export async function searchPlaces(
  instanceId: string,
  query: string,
): Promise<PlaceSuggestion[]> {
  const params = new URLSearchParams({ instance: instanceId, q: query });
  const payload = await request<{ results: PlaceSuggestion[] }>(
    `/api/trips/places/search?${params.toString()}`,
    undefined,
    t("trips.placeSearchError"),
  );
  return payload.results ?? [];
}

export function fetchStages(instanceId: string): Promise<TripStage[]> {
  return request(`/api/trips/stages?${instanceQuery(instanceId)}`, undefined, t("trips.loadError"));
}

export function createStage(
  instanceId: string,
  input: CreateTripStageInput,
): Promise<TripStage> {
  return request(
    `/api/trips/stages?${instanceQuery(instanceId)}`,
    jsonInit("POST", input),
    t("trips.saveStageError"),
  );
}

export function updateStage(
  instanceId: string,
  stageId: string,
  patch: UpdateTripStageInput,
): Promise<TripStage> {
  return request(
    `/api/trips/stages/${encodeURIComponent(stageId)}?${instanceQuery(instanceId)}`,
    jsonInit("PATCH", patch),
    t("trips.saveStageError"),
  );
}

export function deleteStage(instanceId: string, stageId: string): Promise<{ ok: true }> {
  return request(
    `/api/trips/stages/${encodeURIComponent(stageId)}?${instanceQuery(instanceId)}`,
    { method: "DELETE" },
    t("trips.deleteStageError"),
  );
}

// ── documenti ──────────────────────────────────────────────────────────────────

export function fetchDocuments(instanceId: string): Promise<TripDocument[]> {
  return request(
    `/api/trips/documents?${instanceQuery(instanceId)}`,
    undefined,
    t("trips.loadError"),
  );
}

export function createDocument(
  instanceId: string,
  input: CreateTripDocumentInput,
): Promise<TripDocument> {
  return request(
    `/api/trips/documents?${instanceQuery(instanceId)}`,
    jsonInit("POST", input),
    t("trips.saveDocumentError"),
  );
}

export function deleteDocument(
  instanceId: string,
  documentId: string,
): Promise<{ ok: true }> {
  return request(
    `/api/trips/documents/${encodeURIComponent(documentId)}?${instanceQuery(instanceId)}`,
    { method: "DELETE" },
    t("trips.deleteDocumentError"),
  );
}

/** L'URL del file di un documento: lo consuma l'anteprima del core (ticket 169). */
export function documentFileUrl(instanceId: string, documentId: string): string {
  return `/api/trips/documents/${encodeURIComponent(documentId)}/file?${instanceQuery(instanceId)}`;
}

// ── workspace dell'istanza (per allegare un file già presente) ──────────────────

function workspaceQuery(instanceId: string, path: string): string {
  const params = new URLSearchParams({
    appId: "trips",
    agentId: TRIPS_AGENT_ID,
    instanceId,
    path,
  });
  return params.toString();
}

/** I file di una cartella del workspace del viaggio (`inbox`, `out`, o una loro sottocartella). */
export async function listWorkspace(
  instanceId: string,
  path: string,
): Promise<WorkspaceListingDto> {
  const res = await fetch(`/api/workspace?${workspaceQuery(instanceId, path)}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw new TripsApiError(res.status, await readErrorMessage(res, t("trips.loadWorkspaceError")));
  }
  return (await res.json()) as WorkspaceListingDto;
}

/** Carica un file nell'`inbox` del viaggio e restituisce la voce creata. */
export async function uploadToWorkspace(
  instanceId: string,
  file: File,
): Promise<WorkspaceEntryDto> {
  const body = new FormData();
  body.append("file", file);
  let res: Response;
  try {
    res = await fetch(`/api/workspace/upload?${workspaceQuery(instanceId, "")}`, {
      method: "POST",
      credentials: "include",
      body,
    });
  } catch {
    throw new TripsApiError(0, t("trips.networkError"));
  }
  if (!res.ok) {
    throw new TripsApiError(res.status, await readErrorMessage(res, t("trips.uploadDocumentError")));
  }
  const payload = (await res.json()) as { entry: WorkspaceEntryDto };
  return payload.entry;
}
