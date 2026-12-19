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
