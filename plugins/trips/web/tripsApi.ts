import { readErrorMessage } from "@/core/http/errorMessage";
import { t } from "@/core/i18n/strings.it";
import type { TripDay, TripDocument, TripStage } from "../types";

/**
 * Le rotte di lettura del plugin Viaggi viste dal browser (pannello solo lettura).
 *
 * Ogni chiamata porta **`?instance=<id>`**: il viaggio è l'istanza, e Viaggi non ha
 * un'istanza di default.
 */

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
  };
}

function instanceQuery(instanceId: string): string {
  return `instance=${encodeURIComponent(instanceId)}`;
}

async function request<T>(url: string, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "include" });
  } catch {
    throw new TripsApiError(0, t("trips.networkError"));
  }
  if (!res.ok) {
    throw new TripsApiError(res.status, await readErrorMessage(res, fallback));
  }
  return (await res.json()) as T;
}

export function fetchDays(instanceId: string): Promise<TripDay[]> {
  return request(`/api/trips/days?${instanceQuery(instanceId)}`, t("trips.loadError"));
}

export function fetchStages(instanceId: string): Promise<TripStage[]> {
  return request(`/api/trips/stages?${instanceQuery(instanceId)}`, t("trips.loadError"));
}

export function fetchDocuments(instanceId: string): Promise<TripDocument[]> {
  return request(
    `/api/trips/documents?${instanceQuery(instanceId)}`,
    t("trips.loadError"),
  );
}

/** L'URL del file di un documento: lo consuma l'anteprima del core (ticket 169). */
export function documentFileUrl(instanceId: string, documentId: string): string {
  return `/api/trips/documents/${encodeURIComponent(documentId)}/file?${instanceQuery(instanceId)}`;
}
