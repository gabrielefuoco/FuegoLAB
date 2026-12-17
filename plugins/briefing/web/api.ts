import { t } from "@/core/i18n/strings.it";

/**
 * Il client del pannello Fonti (ticket 187): parla solo con le rotte del plugin
 * (`/api/briefing/*`, vedi `plugins/briefing/server/index.ts`).
 *
 * Ogni chiamata che tocca le fonti porta `?instance=<id>`: le fonti sono **dell'istanza**,
 * non dell'utente (ticket 184). La discovery invece non ha istanza: è una funzione pura
 * (URL → feed) ed è la stessa del tool `briefing_add_source`.
 */

export type BriefingSourceKind = "rss" | "youtube";
export type BriefingSourceTier = "important" | "normal";

export interface BriefingSource {
  id: string;
  instanceId: string;
  name: string;
  url: string;
  kind: BriefingSourceKind;
  tier: BriefingSourceTier;
  category: string | null;
  active: boolean;
  addedAt: string;
  lastFetchAt: string | null;
  etag: string | null;
  lastModified: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface CreateBriefingSourceInput {
  name: string;
  url: string;
  kind: BriefingSourceKind;
  tier?: BriefingSourceTier;
  active?: boolean;
  category?: string | null;
}

export interface UpdateBriefingSourcePatch {
  name?: string;
  tier?: BriefingSourceTier;
  active?: boolean;
}

export interface DiscoveredFeed {
  url: string;
  kind: BriefingSourceKind;
  title: string;
  items: number;
  latestPublishedAt: string | null;
}

export type FeedDiscoveryResult =
  | { ok: true; feed: DiscoveredFeed }
  | { ok: false; reason: string; message: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? t("common.unknownError", { status: res.status }));
  }
  return (await res.json()) as T;
}

function instanceQuery(instanceId: string): string {
  return `?instance=${encodeURIComponent(instanceId)}`;
}

/** Le chiavi React Query: per utente e per istanza, come il resto del core. */
export function briefingKeys(userId: string, instanceId: string) {
  const root = ["briefing", userId, instanceId] as const;
  return { root, sources: [...root, "sources"] as const };
}

/** `GET /api/briefing/sources?instance=` — le fonti dell'istanza, in ordine di aggiunta. */
export function fetchSources(instanceId: string): Promise<BriefingSource[]> {
  return request<BriefingSource[]>(`/api/briefing/sources${instanceQuery(instanceId)}`);
}

/** L'esito di `POST /api/briefing/fetch?instance=` (un giro di fetch su tutte le fonti). */
export interface BriefingFetchResult {
  fetchedAt: string;
  sources: Array<{
    name: string;
    status: "ok" | "not_modified" | "error";
    inserted: number;
    error?: string;
  }>;
  totalParsed: number;
  totalInserted: number;
  errors: number;
}

/** `POST /api/briefing/fetch?instance=` — «Aggiorna adesso»: scarica gli item nuovi. */
export function fetchBriefingNow(
  instanceId: string,
): Promise<BriefingFetchResult> {
  return request<BriefingFetchResult>(
    `/api/briefing/fetch${instanceQuery(instanceId)}`,
    { method: "POST" },
  );
}

/** `POST /api/briefing/sources?instance=` — il passo di conferma dopo la discovery. */
export function createSource(
  instanceId: string,
  input: CreateBriefingSourceInput,
): Promise<BriefingSource> {
  return request<BriefingSource>(`/api/briefing/sources${instanceQuery(instanceId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** `PATCH /api/briefing/sources/:id?instance=` — tier e attiva/spegni, un click. */
export function updateSource(
  instanceId: string,
  sourceId: string,
  patch: UpdateBriefingSourcePatch,
): Promise<BriefingSource> {
  return request<BriefingSource>(
    `/api/briefing/sources/${encodeURIComponent(sourceId)}${instanceQuery(instanceId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
}

/** `DELETE /api/briefing/sources/:id?instance=`. */
export function deleteSource(instanceId: string, sourceId: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/briefing/sources/${encodeURIComponent(sourceId)}${instanceQuery(instanceId)}`,
    { method: "DELETE" },
  );
}

/**
 * `POST /api/briefing/discover` — l'URL incollato → il feed (canale YouTube, `<link
 * rel="alternate">`, probing `/feed`/`/rss`, o un feed già pronto). Non è un errore HTTP
 * quando il feed non c'è: il risultato è `{ ok: false, reason, message }`.
 */
export function discoverFeed(url: string): Promise<FeedDiscoveryResult> {
  return request<FeedDiscoveryResult>("/api/briefing/discover", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}
