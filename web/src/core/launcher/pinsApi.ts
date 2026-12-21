import { readErrorMessage } from "@/core/http/errorMessage";

/**
 * Le chiamate alle rotte delle **app fissate** (D11 / T09), sotto `/api/me/pins`:
 *
 * | metodo   | percorso              | risposta                       |
 * | -------- | --------------------- | ------------------------------ |
 * | `GET`    | `/api/me/pins`        | `string[]` ordinato            |
 * | `PUT`    | `/api/me/pins/:appId` | `string[]` ordinato (idempot.) |
 * | `DELETE` | `/api/me/pins/:appId` | `string[]` ordinato (idempot.) |
 *
 * Tutte e tre rispondono la **lista aggiornata**: il client non rifà la GET dopo il pin.
 */
export class PinsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PinsApiError";
    this.status = status;
  }
}

async function jsonRequest(url: string, init: RequestInit, fallback: string): Promise<string[]> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    throw new PinsApiError(res.status, await readErrorMessage(res, `${fallback} (${res.status})`));
  }
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as string[]) : [];
}

/** `GET /api/me/pins`: le app fissate dell'utente, nell'ordine in cui le ha fissate. */
export function fetchPinnedApps(): Promise<string[]> {
  return jsonRequest("/api/me/pins", { method: "GET" }, "Impossibile leggere le app fissate");
}

/** `PUT /api/me/pins/:appId`: fissa l'app (idempotente). */
export function pinApp(appId: string): Promise<string[]> {
  return jsonRequest(
    `/api/me/pins/${encodeURIComponent(appId)}`,
    { method: "PUT" },
    "Impossibile fissare l'app",
  );
}

/** `DELETE /api/me/pins/:appId`: toglie il pin (idempotente). */
export function unpinApp(appId: string): Promise<string[]> {
  return jsonRequest(
    `/api/me/pins/${encodeURIComponent(appId)}`,
    { method: "DELETE" },
    "Impossibile togliere l'app fissata",
  );
}
