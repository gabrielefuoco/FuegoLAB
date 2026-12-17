import { appError } from "./errors";
import { clientVersionHeaders } from "@fuegolab/shared/version";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: FetchLike;
  /** Id dell'istanza risolta (ticket 210): finisce in `?instance=<id>` a ogni richiesta. */
  instanceId?: string;
}

export interface ApiClient {
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

function buildUrl(
  baseUrl: string,
  routePath: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  const url = new URL(`${baseUrl}${routePath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function parseServerErrorMessage(rawText: string): { code?: string; message?: string } {
  if (!rawText) return {};
  try {
    const parsed = JSON.parse(rawText) as { code?: unknown; message?: unknown };
    return {
      code: typeof parsed.code === "string" ? parsed.code : undefined,
      message: typeof parsed.message === "string" ? parsed.message : undefined,
    };
  } catch {
    return {};
  }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  async function request<T>(
    method: "GET" | "POST",
    routePath: string,
    opts?: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
    },
  ): Promise<T> {
    const targetUrl = buildUrl(options.baseUrl, routePath, {
      ...opts?.query,
      ...(options.instanceId ? { instance: options.instanceId } : {}),
    });
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/json",
      // Ticket 157: ogni richiesta della CLI dichiara la versione del protocollo. Il server
      // la conta e logga un client vecchio (una CLI distribuita non si aggiorna da sola):
      // il conteggio è ciò che permette di sapere quando alzare `MIN_SUPPORTED_CLIENT`.
      ...clientVersionHeaders(),
    };

    const init: RequestInit = { method, headers };
    if (opts?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }

    let res: Response;
    try {
      res = await fetchImpl(targetUrl, init);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw appError(`Errore di rete verso ${options.baseUrl}: ${msg}`);
    }

    const rawText = await res.text();

    if (!res.ok) {
      if (res.status === 401) {
        throw appError("token non valido o scaduto, esegui `fuego auth login`");
      }
      if (res.status === 403) {
        throw appError("il token non ha lo scope `write`");
      }
      if (res.status === 429) {
        throw appError("troppe richieste");
      }

      const parsed = parseServerErrorMessage(rawText);
      const detail = parsed.message || res.statusText || `HTTP ${res.status}`;
      throw appError(`Errore API (${res.status}): ${detail}`);
    }

    if (!rawText) {
      return undefined as T;
    }
    try {
      return JSON.parse(rawText) as T;
    } catch {
      throw appError(`Risposta non JSON dal server (${res.status}).`);
    }
  }

  return {
    get: (routePath, query) => request("GET", routePath, { query }),
    post: (routePath, body) => request("POST", routePath, { body }),
  };
}
