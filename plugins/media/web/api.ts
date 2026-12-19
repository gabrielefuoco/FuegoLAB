import { readErrorMessage } from "@/core/http/errorMessage";

/**
 * Client del plugin Media (ticket 197, poi 200): parla con le rotte `/api/media/*`
 * scoped all'istanza (`?instance=`).
 *
 * La sessione YouTube Music non contiene mai il valore del segreto né il file
 * materializzato: solo stato, data e comando da copiare.
 */

export type YtmSessionState = "viva" | "morta" | "assente" | "sconosciuta";

export interface YtmSessionStatus {
  state: YtmSessionState;
  live: boolean;
  updatedAt: string | null;
  checkedAt: string;
  command: string;
  message?: string;
}

export type MediaKind = "music" | "video";

export interface MediaItemDto {
  id: string;
  instanceId: string;
  videoId: string;
  kind: MediaKind;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number | null;
  channelTitle: string | null;
  thumbnailUrl: string | null;
  firstSeenAt: string;
}

export interface MediaVideoDto extends MediaItemDto {
  /** `true` se il transcript del video esiste nel workspace dell'istanza. */
  transcribed: boolean;
}

export interface MediaCollectionDto {
  id: string;
  instanceId: string;
  name: string;
  description: string | null;
  remotePlaylistId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MediaCollectionItemDto {
  id: string;
  instanceId: string;
  collectionId: string;
  videoId: string;
  position: number;
  addedAt: string;
}

export interface MediaChannelDto {
  id: string;
  instanceId: string;
  name: string;
  channelId: string;
  url: string | null;
  active: boolean;
  addedAt: string;
}

export type AccountServiceState = "viva" | "morta" | "assente";

export interface MediaAccountStatus {
  music: {
    connected: boolean;
    state: AccountServiceState;
    accountName?: string | null;
  };
  video: {
    connected: boolean;
    state: AccountServiceState;
  };
}

export interface MediaAccountPlaylist {
  id: string;
  title: string;
  description: string | null;
  privacy: string | null;
  itemCount: number;
  thumbnails: string[];
  editable: boolean;
}

export interface MediaAccountTrack {
  videoId: string;
  title: string;
  artists: string[];
  album: string | null;
  thumbUrl: string | null;
}

export interface MediaAccountSubscription {
  channelId: string;
  name: string;
  thumbUrl: string | null;
}

export interface MediaAccountVideo {
  videoId: string;
  title: string;
  thumbUrl: string | null;
  channelTitle: string | null;
}

export class MediaApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "MediaApiError";
    this.status = status;
  }
}

export function isSessionAuthError(error: unknown): boolean {
  return (
    error instanceof MediaApiError &&
    (error.status === 409 || error.status === 503)
  );
}

/** Non ritenta su errori di sessione assente/scaduta (409/503): vanno mostrati subito. */
export function retryUnlessSessionError(
  failureCount: number,
  error: unknown,
): boolean {
  return !isSessionAuthError(error) && failureCount < 1;
}

/** Una proposta Media in attesa (la stessa riga `pending_actions` della card HITL in chat). */
export interface MediaProposalDto {
  id: string;
  chatId: string;
  actionType: string;
  payload: unknown;
  createdAt: string;
  /** Da quale agente arriva (l'`origin` del payload: `video` per gli spunti). */
  originAgent?: string | null;
}

function instanceQuery(instanceId: string, extra?: Record<string, string>): string {
  const query = new URLSearchParams({ instance: instanceId, ...extra });
  return query.toString();
}

async function request<T>(
  url: string,
  init: RequestInit | undefined,
  fallback: string,
): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    const msg = await readErrorMessage(res, fallback || `HTTP ${res.status}`);
    throw new MediaApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

export function fetchYtmStatus(instanceId: string): Promise<YtmSessionStatus> {
  return request<YtmSessionStatus>(
    `/api/media/ytm/status?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere lo stato della sessione",
  );
}

export function fetchCollections(instanceId: string): Promise<MediaCollectionDto[]> {
  return request<MediaCollectionDto[]>(
    `/api/media/collections?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere le raccolte",
  );
}

export function fetchCollectionItems(
  instanceId: string,
  collectionId: string,
): Promise<MediaCollectionItemDto[]> {
  return request<MediaCollectionItemDto[]>(
    `/api/media/collections/${encodeURIComponent(collectionId)}/items?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere i brani della raccolta",
  );
}

export interface CatalogQuery {
  kind?: MediaKind;
  /** Filtro testo (titolo, artisti, album, canale), case-insensitive lato server. */
  q?: string;
  limit?: number;
}

/**
 * Il catalogo dell'istanza (`GET /api/media/items`). Senza filtri sono i primi 500 brani:
 * è la mappa che la tab Raccolte usa per risolvere i titoli dei brani.
 */
export function fetchCatalogItems(
  instanceId: string,
  filters: CatalogQuery = {},
): Promise<MediaItemDto[]> {
  const extra: Record<string, string> = {
    limit: String(filters.limit ?? 500),
  };
  if (filters.kind) extra.kind = filters.kind;
  const q = filters.q?.trim();
  if (q) extra.q = q;
  return request<MediaItemDto[]>(
    `/api/media/items?${instanceQuery(instanceId, extra)}`,
    undefined,
    "Impossibile leggere il catalogo",
  );
}

export function fetchProposals(instanceId: string): Promise<MediaProposalDto[]> {
  return request<{ proposals?: MediaProposalDto[] }>(
    `/api/media/proposals?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere le proposte in attesa",
  ).then((body) => (Array.isArray(body.proposals) ? body.proposals : []));
}

export function fetchChannels(instanceId: string): Promise<MediaChannelDto[]> {
  return request<MediaChannelDto[]>(
    `/api/media/channels?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere i canali seguiti",
  );
}

function jsonInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** Aggiunge un canale da URL o handle: `yt-dlp` risolve id e nome sul server. */
export function addChannelFromUrl(
  instanceId: string,
  url: string,
): Promise<MediaChannelDto> {
  return request<MediaChannelDto>(
    `/api/media/channels?${instanceQuery(instanceId)}`,
    jsonInit("POST", { url }),
    "Canale non aggiunto",
  );
}

export function patchChannel(
  instanceId: string,
  channelId: string,
  patch: { active?: boolean; name?: string },
): Promise<MediaChannelDto> {
  return request<MediaChannelDto>(
    `/api/media/channels/${encodeURIComponent(channelId)}?${instanceQuery(instanceId)}`,
    jsonInit("PATCH", patch),
    "Canale non aggiornato",
  );
}

export function deleteChannel(instanceId: string, channelId: string): Promise<void> {
  return request<{ ok: true }>(
    `/api/media/channels/${encodeURIComponent(channelId)}?${instanceQuery(instanceId)}`,
    { method: "DELETE" },
    "Canale non rimosso",
  ).then(() => undefined);
}

export function fetchVideos(instanceId: string): Promise<MediaVideoDto[]> {
  return request<{ videos?: MediaVideoDto[] }>(
    `/api/media/videos?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere i video",
  ).then((body) => (Array.isArray(body.videos) ? body.videos : []));
}

/** Il transcript di un video: il markdown sta nel workspace dell'istanza. */
export interface MediaTranscriptInfo {
  path: string;
  language?: string | null;
  lines?: number;
  chars?: number;
  /** `true` se il file c'era già e il server non ha richiamato `yt-dlp`. */
  alreadyExisted?: boolean;
}

/**
 * Legge il markdown della trascrizione dal workspace (`/api/workspace/file`, che risponde
 * come download: qui si legge il corpo come testo).
 */
export async function fetchTranscriptMarkdown(
  instanceId: string,
  videoId: string,
): Promise<string> {
  const query = new URLSearchParams({
    appId: "media",
    agentId: "video",
    instanceId,
    path: `out/transcripts/${videoId}.md`,
  });
  const res = await fetch(`/api/workspace/file?${query.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Impossibile leggere la trascrizione"));
  }
  return res.text();
}

/** Trascrive un video senza agente: `POST /api/media/videos/:id/transcribe`. */
export function transcribeVideo(
  instanceId: string,
  videoId: string,
): Promise<MediaTranscriptInfo> {
  return request<{ transcript?: MediaTranscriptInfo }>(
    `/api/media/videos/${encodeURIComponent(videoId)}/transcribe?${instanceQuery(instanceId)}`,
    { method: "POST" },
    "Trascrizione non riuscita",
  ).then((body) => body.transcript ?? { path: `out/transcripts/${videoId}.md` });
}

export async function fetchAccountStatus(
  instanceId: string,
): Promise<MediaAccountStatus | null> {
  const raw = await request<unknown>(
    `/api/media/account?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere lo stato dell'account",
  );
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Partial<MediaAccountStatus>;
  if (!body.music || typeof body.music !== "object") return null;
  return {
    music: body.music,
    video:
      body.video && typeof body.video === "object"
        ? body.video
        : { connected: false, state: "assente" },
  };
}

export function fetchAccountPlaylists(
  instanceId: string,
): Promise<MediaAccountPlaylist[]> {
  return request<{ playlists?: MediaAccountPlaylist[] }>(
    `/api/media/account/playlists?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere le playlist dell'account",
  ).then((body) => (Array.isArray(body.playlists) ? body.playlists : []));
}

export function fetchAccountLikedSongs(
  instanceId: string,
  limit = 20,
): Promise<MediaAccountTrack[]> {
  return request<{ items?: MediaAccountTrack[] }>(
    `/api/media/account/liked-songs?${instanceQuery(instanceId, { limit: String(limit) })}`,
    undefined,
    "Impossibile leggere i brani piaciuti",
  ).then((body) => (Array.isArray(body.items) ? body.items : []));
}

export function fetchAccountHistory(
  instanceId: string,
  limit = 20,
): Promise<MediaAccountTrack[]> {
  return request<{ items?: MediaAccountTrack[] }>(
    `/api/media/account/history?${instanceQuery(instanceId, { limit: String(limit) })}`,
    undefined,
    "Impossibile leggere la cronologia musicale",
  ).then((body) => (Array.isArray(body.items) ? body.items : []));
}

export function fetchAccountSubscriptions(
  instanceId: string,
): Promise<MediaAccountSubscription[]> {
  return request<{ items?: MediaAccountSubscription[] }>(
    `/api/media/account/subscriptions?${instanceQuery(instanceId)}`,
    undefined,
    "Impossibile leggere i canali iscritti",
  ).then((body) => (Array.isArray(body.items) ? body.items : []));
}

export function fetchAccountVideoLiked(
  instanceId: string,
  limit = 20,
): Promise<MediaAccountVideo[]> {
  return request<{ items?: MediaAccountVideo[] }>(
    `/api/media/account/video/liked?${instanceQuery(instanceId, { limit: String(limit) })}`,
    undefined,
    "Impossibile leggere i video piaciuti",
  ).then((body) => (Array.isArray(body.items) ? body.items : []));
}

export function fetchAccountWatchLater(
  instanceId: string,
  limit = 20,
): Promise<MediaAccountVideo[]> {
  return request<{ items?: MediaAccountVideo[] }>(
    `/api/media/account/video/watch-later?${instanceQuery(instanceId, { limit: String(limit) })}`,
    undefined,
    "Impossibile leggere Guarda dopo",
  ).then((body) => (Array.isArray(body.items) ? body.items : []));
}

/** Opzionale: se il backend non espone la rotta (404/405/501), restituisce null senza errore. */
export async function fetchAccountVideoHistory(
  instanceId: string,
  limit = 20,
): Promise<MediaAccountVideo[] | null> {
  const url = `/api/media/account/video/history?${instanceQuery(instanceId, { limit: String(limit) })}`;
  const res = await fetch(url, { credentials: "include" });
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return null;
  }
  if (!res.ok) {
    const msg = await readErrorMessage(res, "Impossibile leggere la cronologia video");
    throw new MediaApiError(msg, res.status);
  }
  const body = (await res.json()) as { items?: MediaAccountVideo[] };
  return Array.isArray(body.items) ? body.items : [];
}

export function mediaKeys(userId: string, instanceId: string) {
  const root = ["media", userId, instanceId] as const;
  return {
    root,
    ytmStatus: ["media", userId, "ytm-status", instanceId] as const,
    account: [...root, "account"] as const,
    accountPlaylists: [...root, "account-playlists"] as const,
    accountLikedSongs: [...root, "account-liked-songs"] as const,
    accountHistory: [...root, "account-history"] as const,
    accountSubscriptions: [...root, "account-subscriptions"] as const,
    accountVideoLiked: [...root, "account-video-liked"] as const,
    accountWatchLater: [...root, "account-watch-later"] as const,
    accountVideoHistory: [...root, "account-video-history"] as const,
    collections: [...root, "collections"] as const,
    collectionItems: (collectionId: string) =>
      [...root, "collection-items", collectionId] as const,
    items: [...root, "items"] as const,
    catalog: (q: string) => [...root, "catalog", q] as const,
    proposals: [...root, "proposals"] as const,
    channels: [...root, "channels"] as const,
    videos: [...root, "videos"] as const,
    transcript: (videoId: string) =>
      [...root, "transcript", videoId] as const,
  };
}

const dateFormatter = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const dayFormatter = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatSessionDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return dateFormatter.format(new Date(ms));
}

/** La data di un video o di una proposta (`12 dic 2026`). */
export function formatDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return dayFormatter.format(new Date(ms));
}

/** Durata di un brano in `m:ss` / `h:mm:ss`; `null` se il catalogo non la conosce. */
export function formatDuration(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined) return null;
  if (!Number.isFinite(ms) || ms < 0) return null;
  const total = Math.round(ms / 1000);
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}
