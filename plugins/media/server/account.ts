/**
 * Normalizzazione delle risposte account YouTube / YouTube Music.
 *
 * Le rotte (`/api/media/account/*`) e i tool degli agenti usano gli stessi tipi:
 * `ytm` torna le forme di ytmusicapi (campi eterogenei), qui diventano contratti
 * stabili e leggibili — niente id nudi nelle card, thumbnail come URL.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function thumbnailList(raw: Record<string, unknown>): string[] {
  const thumbnails = raw.thumbnails;
  if (!Array.isArray(thumbnails)) return [];
  const urls: string[] = [];
  for (const entry of thumbnails) {
    const record = asRecord(entry);
    const url = text(record?.url);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

function firstThumb(raw: Record<string, unknown>): string | null {
  return thumbnailList(raw)[0] ?? null;
}

function artistNames(raw: Record<string, unknown>): string[] {
  const names: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string") {
      const name = text(value);
      if (name) names.push(name);
      return;
    }
    const record = asRecord(value);
    const name = text(record?.name) ?? text(record?.artist);
    if (name) names.push(name);
  };
  if (Array.isArray(raw.artists)) raw.artists.forEach(push);
  else push(raw.artists);
  if (names.length === 0) {
    push(raw.artist);
    push(raw.author);
    push(raw.channel);
  }
  return [...new Set(names)];
}

function countFrom(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.trunc(raw));
  }
  if (typeof raw === "string") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return 0;
}

function extractList(payload: unknown, keys: readonly string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/** Playlist dell'account YouTube Music (stessa libreria delle playlist YouTube). */
export interface AccountPlaylist {
  id: string;
  title: string;
  description: string | null;
  privacy: string | null;
  itemCount: number;
  thumbnails: string[];
  editable: boolean;
}

const SYSTEM_PLAYLISTS = new Set(["WL", "LL", "LM"]);

/** La playlist «Liked Music»: nel feed `playlist list` non porta il conteggio (QA2 B3). */
export const LIKED_MUSIC_PLAYLIST_ID = "LM";

/**
 * Il conteggio vero di una playlist letto dal dettaglio (`get_playlist`/`get_liked_songs`):
 * `trackCount` (o `count`/`itemCount`) — `null` se il dettaglio non lo espone.
 */
export function playlistTrackCount(raw: unknown): number | null {
  const record = asRecord(raw);
  if (!record) return null;
  for (const key of ["trackCount", "count", "itemCount"]) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    const count = countFrom(value);
    if (count > 0) return count;
  }
  return null;
}

/**
 * Innesta il conteggio letto dal dettaglio su una playlist che nel feed non lo espone
 * (es. «Liked Music»): la card mostrava «0 brani» invece del numero dei piaciuti.
 */
export function withPlaylistTrackCount(
  playlists: AccountPlaylist[],
  playlistId: string,
  count: number | null,
): AccountPlaylist[] {
  if (count === null || count <= 0) return playlists;
  return playlists.map((playlist) =>
    playlist.id === playlistId && playlist.itemCount === 0
      ? { ...playlist, itemCount: count }
      : playlist,
  );
}

/** Quello che serve al caricatore delle playlist: il wrapper `ytm` (o un finto nei test). */
export interface AccountPlaylistsSource {
  accountPlaylists(instanceId: string, signal?: AbortSignal): Promise<unknown>;
  playlistShow(
    instanceId: string,
    playlistId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
}

/** Cache breve (60 s) del conteggio dei piaciuti, per istanza. */
const LIKED_MUSIC_COUNT_TTL_MS = 60_000;

/**
 * Legge le playlist dell'account normalizzate, con il conteggio di «Liked Music» (`LM`)
 * innestato dal dettaglio (`playlist show LM`, cache breve) quando il feed non lo espone.
 * Un errore sul solo dettaglio non fa cadere la lettura: `LM` resta senza conteggio.
 */
export function accountPlaylistsLoader(
  source: AccountPlaylistsSource,
  options: { cacheTtlMs?: number; now?: () => number } = {},
): (instanceId: string, signal?: AbortSignal) => Promise<AccountPlaylist[]> {
  const ttlMs = options.cacheTtlMs ?? LIKED_MUSIC_COUNT_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const counts = new Map<string, { at: number; count: number }>();

  return async (instanceId, signal) => {
    const playlists = normalizeAccountPlaylists(
      await source.accountPlaylists(instanceId, signal),
    );
    const needsCount = playlists.some(
      (playlist) =>
        playlist.id === LIKED_MUSIC_PLAYLIST_ID && playlist.itemCount === 0,
    );
    if (!needsCount) return playlists;
    const hit = counts.get(instanceId);
    let count: number | null =
      hit && now() - hit.at < ttlMs ? hit.count : null;
    if (count === null) {
      try {
        count = playlistTrackCount(
          await source.playlistShow(instanceId, LIKED_MUSIC_PLAYLIST_ID, {
            limit: 1,
            ...(signal ? { signal } : {}),
          }),
        );
      } catch {
        count = null;
      }
      if (count !== null) counts.set(instanceId, { at: now(), count });
    }
    return withPlaylistTrackCount(playlists, LIKED_MUSIC_PLAYLIST_ID, count);
  };
}

const loadersBySource = new WeakMap<
  AccountPlaylistsSource,
  ReturnType<typeof accountPlaylistsLoader>
>();

/** Come `accountPlaylistsLoader`, con un caricatore solo per sorgente (la cache vive lì). */
export function loadAccountPlaylists(
  source: AccountPlaylistsSource,
  instanceId: string,
  signal?: AbortSignal,
): Promise<AccountPlaylist[]> {
  let loader = loadersBySource.get(source);
  if (!loader) {
    loader = accountPlaylistsLoader(source);
    loadersBySource.set(source, loader);
  }
  return loader(instanceId, signal);
}

function privacyLabel(raw: unknown): string | null {
  const value = text(raw)?.toUpperCase();
  if (!value) return null;
  switch (value) {
    case "PUBLIC":
      return "Pubblica";
    case "PRIVATE":
      return "Privata";
    case "UNLISTED":
      return "Non elencata";
    default:
      return value;
  }
}

export function normalizeAccountPlaylist(raw: unknown): AccountPlaylist | null {
  const record = asRecord(raw);
  if (!record) return null;
  const id = text(record.playlistId) ?? text(record.id);
  const title = text(record.title);
  if (!id || !title) return null;
  const owned = record.owned === true;
  const description =
    text(record.description) ?? (typeof record.description === "string" ? record.description : null);
  return {
    id,
    title,
    description,
    privacy: privacyLabel(record.privacy),
    itemCount: countFrom(record.count ?? record.trackCount ?? record.itemCount),
    thumbnails: thumbnailList(record),
    editable: owned && !SYSTEM_PLAYLISTS.has(id),
  };
}

export function normalizeAccountPlaylists(payload: unknown): AccountPlaylist[] {
  const seen = new Set<string>();
  const out: AccountPlaylist[] = [];
  for (const entry of extractList(payload, ["playlists", "items", "results"])) {
    const playlist = normalizeAccountPlaylist(entry);
    if (!playlist || seen.has(playlist.id)) continue;
    seen.add(playlist.id);
    out.push(playlist);
  }
  return out;
}

export interface AccountTrackItem {
  videoId: string;
  title: string;
  artists: string[];
  album: string | null;
  thumbUrl: string | null;
}

export function normalizeAccountTrack(raw: unknown): AccountTrackItem | null {
  const record = asRecord(raw);
  if (!record) return null;
  const videoId = text(record.videoId);
  const title = text(record.title);
  if (!videoId || !title) return null;
  const albumRecord = asRecord(record.album);
  const album =
    text(albumRecord?.name) ??
    (typeof record.album === "string" ? text(record.album) : null);
  return {
    videoId,
    title,
    artists: artistNames(record),
    album,
    thumbUrl: firstThumb(record),
  };
}

export function normalizeAccountTracks(
  payload: unknown,
  keys: readonly string[] = ["tracks", "songs", "history", "results"],
): AccountTrackItem[] {
  const seen = new Set<string>();
  const out: AccountTrackItem[] = [];
  for (const entry of extractList(payload, keys)) {
    const track = normalizeAccountTrack(entry);
    if (!track || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    out.push(track);
  }
  return out;
}

export interface AccountSubscription {
  channelId: string;
  name: string;
  thumbUrl: string | null;
}

export function normalizeSubscription(raw: unknown): AccountSubscription | null {
  const record = asRecord(raw);
  if (!record) return null;
  const channelId =
    text(record.browseId) ?? text(record.channelId) ?? text(record.id);
  const name =
    text(record.artist) ?? text(record.name) ?? text(record.title);
  if (!channelId || !name) return null;
  return {
    channelId,
    name,
    thumbUrl: firstThumb(record),
  };
}

export function normalizeSubscriptions(payload: unknown): AccountSubscription[] {
  const seen = new Set<string>();
  const out: AccountSubscription[] = [];
  for (const entry of extractList(payload, ["subscriptions", "artists", "items", "results"])) {
    const sub = normalizeSubscription(entry);
    if (!sub || seen.has(sub.channelId)) continue;
    seen.add(sub.channelId);
    out.push(sub);
  }
  return out;
}

export interface AccountLibraryAlbum {
  browseId: string | null;
  playlistId: string | null;
  title: string;
  artists: string[];
  year: string | null;
  thumbUrl: string | null;
}

export function normalizeLibraryAlbums(payload: unknown): AccountLibraryAlbum[] {
  const out: AccountLibraryAlbum[] = [];
  for (const entry of extractList(payload, ["albums", "items", "results"])) {
    const record = asRecord(entry);
    if (!record) continue;
    const title = text(record.title);
    if (!title) continue;
    out.push({
      browseId: text(record.browseId),
      playlistId: text(record.playlistId),
      title,
      artists: artistNames(record),
      year: text(record.year),
      thumbUrl: firstThumb(record),
    });
  }
  return out;
}

export interface AccountLibraryArtist {
  channelId: string;
  name: string;
  subscribers: string | null;
  thumbUrl: string | null;
}

export function normalizeLibraryArtists(payload: unknown): AccountLibraryArtist[] {
  const out: AccountLibraryArtist[] = [];
  const seen = new Set<string>();
  for (const entry of extractList(payload, ["artists", "items", "results"])) {
    const record = asRecord(entry);
    if (!record) continue;
    const channelId =
      text(record.browseId) ?? text(record.channelId) ?? text(record.id);
    const name =
      text(record.artist) ?? text(record.name) ?? text(record.title);
    if (!channelId || !name || seen.has(channelId)) continue;
    seen.add(channelId);
    out.push({
      channelId,
      name,
      subscribers: text(record.subscribers),
      thumbUrl: firstThumb(record),
    });
  }
  return out;
}

/** Contenuto di una playlist remota (usato da `media_playlist_items`). */
export interface AccountPlaylistDetails {
  id: string;
  title: string;
  description: string | null;
  privacy: string | null;
  trackCount: number;
  thumbnails: string[];
  items: AccountTrackItem[];
}

export function normalizePlaylistDetails(payload: unknown): AccountPlaylistDetails | null {
  const record = asRecord(payload);
  if (!record) return null;
  const id = text(record.id) ?? text(record.playlistId);
  const title = text(record.title);
  if (!id || !title) return null;
  const items = normalizeAccountTracks(record.tracks, ["tracks", "items", "results", "songs"]);
  return {
    id,
    title,
    description: typeof record.description === "string" ? text(record.description) : null,
    privacy: privacyLabel(record.privacy),
    trackCount: countFrom(record.trackCount ?? record.count ?? items.length),
    thumbnails: thumbnailList(record),
    items,
  };
}
