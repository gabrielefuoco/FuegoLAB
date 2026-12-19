import { t } from "@/core/i18n/strings.it";

/**
 * Come si leggono le proposte Media (ticket 200): le stesse parole nella card HITL e nella
 * coda del pannello Musica. Regole pure, senza React, così i test le prendono da sole.
 *
 * Il payload è quello che scrivono i tool del `musica` (198): la forma è ridichiarata qui
 * (solo i campi che la card mostra) per non far dipendere il web dal server del plugin.
 */

export interface MediaProposalTrackView {
  videoId: string;
  title: string;
  artists?: string[];
}

export type MediaCollectionOperationView =
  | "create"
  | "update"
  | "delete"
  | "add_items"
  | "remove_items";

export interface MediaCollectionProposalPayloadView {
  operation?: MediaCollectionOperationView | string;
  collectionId?: string | null;
  name?: string | null;
  description?: string | null;
  privacy?: "PRIVATE" | "PUBLIC" | "UNLISTED" | string | null;
  remotePlaylistId?: string | null;
  tracks?: MediaProposalTrackView[] | null;
  note?: string | null;
}

export interface MediaLikeProposalPayloadView {
  operation?: "like" | "unlike" | string;
  tracks?: MediaProposalTrackView[] | null;
  note?: string | null;
}

/**
 * Lo spunto che il `video` lascia al `musica` (ticket 199): i brani sono `{ artist, title }`,
 * non tracce di catalogo (nessun `videoId`).
 */
export interface MediaMusicProposalPayloadView {
  origin?: string | null;
  videoId?: string | null;
  videoTitle?: string | null;
  artists?: string[] | null;
  tracks?: Array<{ artist?: string | null; title?: string | null; note?: string | null }> | null;
  note?: string | null;
}

export interface MediaAccountArtistView {
  channelId?: string | null;
  name?: string | null;
}

export interface MediaAccountPlaylistProposalPayloadView {
  operation?: MediaCollectionOperationView | string;
  playlistId?: string | null;
  name?: string | null;
  description?: string | null;
  privacy?: "PRIVATE" | "PUBLIC" | "UNLISTED" | string | null;
  rename?: boolean | null;
  tracks?: MediaProposalTrackView[] | null;
  note?: string | null;
}

export interface MediaAccountLibraryProposalPayloadView {
  operation?: "add" | "remove" | "subscribe" | "unsubscribe" | string;
  tracks?: MediaProposalTrackView[] | null;
  artists?: MediaAccountArtistView[] | null;
  note?: string | null;
}

export interface MediaProposalResultView {
  operation?: string;
  name?: string | null;
  playlistId?: string | null;
  remotePlaylistId?: string | null;
  remoteApplied?: boolean;
  collectionId?: string | null;
  tracks?: { count?: number; titles?: string[] } | null;
  artists?: { count?: number; names?: string[] } | null;
  count?: number;
  titles?: string[];
  message?: string;
}

export type ProposalTone = "accent" | "neutral" | "danger";

export const MEDIA_COLLECTION_ACTION_TYPE = "media.collection";
export const MEDIA_LIKE_ACTION_TYPE = "media.like";
export const MEDIA_MUSIC_PROPOSAL_ACTION_TYPE = "media.music_proposal";
export const MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE = "media.account_playlist";
export const MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE = "media.account_library";

/** Quanti titoli si elencano prima di «+N altri». */
export const PROPOSAL_TITLE_LIMIT = 8;

export function collectionOperationHeader(
  operation: string | null | undefined,
): { label: string; tone: ProposalTone } {
  switch (operation) {
    case "create":
      return { label: t("media.operationCreate"), tone: "accent" };
    case "update":
      return { label: t("media.operationUpdate"), tone: "neutral" };
    case "delete":
      return { label: t("media.operationDelete"), tone: "danger" };
    case "add_items":
      return { label: t("media.operationAddItems"), tone: "accent" };
    case "remove_items":
      return { label: t("media.operationRemoveItems"), tone: "danger" };
    default:
      return { label: t("media.operationUnknown"), tone: "neutral" };
  }
}

export function likeOperationHeader(
  operation: string | null | undefined,
): { label: string; tone: ProposalTone } {
  if (operation === "unlike") {
    return { label: t("media.operationUnlike"), tone: "danger" };
  }
  return { label: t("media.operationLike"), tone: "accent" };
}

/** L'etichetta dello spunto del video: sempre letta come un consiglio, mai come una modifica. */
export function musicProposalHeader(): { label: string; tone: ProposalTone } {
  return { label: t("media.operationMusicProposal"), tone: "accent" };
}

export function accountPlaylistOperationHeader(
  operation: string | null | undefined,
): { label: string; tone: ProposalTone } {
  switch (operation) {
    case "create":
      return { label: t("media.accountPlaylistOpCreate"), tone: "accent" };
    case "update":
      return { label: t("media.accountPlaylistOpUpdate"), tone: "neutral" };
    case "delete":
      return { label: t("media.accountPlaylistOpDelete"), tone: "danger" };
    case "add_items":
      return { label: t("media.accountPlaylistOpAddItems"), tone: "accent" };
    case "remove_items":
      return { label: t("media.accountPlaylistOpRemoveItems"), tone: "danger" };
    default:
      return { label: t("media.operationUnknown"), tone: "neutral" };
  }
}

export function accountLibraryOperationHeader(
  operation: string | null | undefined,
): { label: string; tone: ProposalTone } {
  switch (operation) {
    case "add":
      return { label: t("media.accountLibraryOpAdd"), tone: "accent" };
    case "remove":
      return { label: t("media.accountLibraryOpRemove"), tone: "danger" };
    case "subscribe":
      return { label: t("media.accountLibraryOpSubscribe"), tone: "accent" };
    case "unsubscribe":
      return { label: t("media.accountLibraryOpUnsubscribe"), tone: "danger" };
    default:
      return { label: t("media.operationUnknown"), tone: "neutral" };
  }
}

export function proposalHeader(
  actionType: string,
  payload: unknown,
): { label: string; tone: ProposalTone } {
  const record = asRecord(payload);
  if (actionType === MEDIA_LIKE_ACTION_TYPE) {
    return likeOperationHeader(stringOrNull(record?.operation));
  }
  if (actionType === MEDIA_COLLECTION_ACTION_TYPE) {
    return collectionOperationHeader(stringOrNull(record?.operation));
  }
  if (actionType === MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE) {
    return accountPlaylistOperationHeader(stringOrNull(record?.operation));
  }
  if (actionType === MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE) {
    return accountLibraryOperationHeader(stringOrNull(record?.operation));
  }
  if (actionType === MEDIA_MUSIC_PROPOSAL_ACTION_TYPE) {
    return musicProposalHeader();
  }
  return { label: t("media.operationUnknown"), tone: "neutral" };
}

export function tracksOf(payload: unknown): MediaProposalTrackView[] {
  const record = asRecord(payload);
  const raw = record?.tracks;
  if (!Array.isArray(raw)) return [];
  const tracks: MediaProposalTrackView[] = [];
  for (const entry of raw) {
    const row = asRecord(entry);
    if (!row) continue;
    const title = stringOrNull(row.title);
    const videoId = stringOrNull(row.videoId);
    if (!title || !videoId) continue;
    const artists = Array.isArray(row.artists)
      ? row.artists.filter(
          (name): name is string => typeof name === "string" && name.trim() !== "",
        )
      : undefined;
    tracks.push({ videoId, title, ...(artists ? { artists } : {}) });
  }
  return tracks;
}

export function trackArtistLine(track: MediaProposalTrackView): string {
  return (track.artists ?? []).join(", ");
}

export function artistsOf(payload: unknown): Array<{ key: string; name: string }> {
  const record = asRecord(payload);
  const raw = record?.artists;
  if (!Array.isArray(raw)) return [];
  const out: Array<{ key: string; name: string }> = [];
  raw.forEach((entry, index) => {
    const row = asRecord(entry);
    if (!row) return;
    const channelId = stringOrNull(row.channelId);
    const name = stringOrNull(row.name) ?? channelId;
    if (!name) return;
    out.push({ key: channelId ?? `${name}-${index}`, name });
  });
  return out;
}

/** La riga che riassume la proposta nella coda del pannello: nome, o i titoli dei brani. */
/**
 * La riga che riassume lo spunto del video: il titolo del video, poi gli artisti nominati
 * (o, se il titolo manca, i brani).
 */
export function musicProposalSummary(payload: unknown): string {
  const record = asRecord(payload);
  if (!record) return "";
  const artists = Array.isArray(record.artists)
    ? record.artists.filter(
        (name): name is string => typeof name === "string" && name.trim() !== "",
      )
    : [];
  const title = stringOrNull(record.videoTitle);
  if (title) {
    return artists.length > 0 ? `${title} · ${artists.join(", ")}` : title;
  }
  const rawTracks = record.tracks;
  const trackTitles = Array.isArray(rawTracks)
    ? rawTracks
        .map((entry) => stringOrNull(asRecord(entry)?.title))
        .filter((value): value is string => value !== null)
    : [];
  if (trackTitles.length > 0) {
    const shown = trackTitles.slice(0, 3);
    const rest = trackTitles.length - shown.length;
    const head = shown.join(", ");
    return rest > 0 ? `${head} · ${t("media.tracksMore", { count: rest })}` : head;
  }
  return artists.join(", ");
}

/** La riga che riassume la proposta nella coda del pannello: nome, o i titoli dei brani. */
export function proposalSummary(payload: unknown): string {
  const record = asRecord(payload);
  const name = stringOrNull(record?.name);
  if (name) return name;
  const tracks = tracksOf(payload);
  if (tracks.length === 0) {
    const artists = artistsOf(payload);
    if (artists.length > 0 && record?.videoId === undefined && record?.videoTitle === undefined) {
      const shown = artists.slice(0, 3).map((artist) => artist.name);
      const rest = artists.length - shown.length;
      const head = shown.join(", ");
      return rest > 0 ? `${head} · ${t("media.tracksMore", { count: rest })}` : head;
    }
    // Uno spunto del video non ha `videoId` nei brani: si legge con le sue parole.
    return record?.videoId !== undefined || record?.videoTitle !== undefined
      ? musicProposalSummary(payload)
      : "";
  }
  const shown = tracks.slice(0, 3).map((track) => track.title);
  const rest = tracks.length - shown.length;
  const head = shown.join(", ");
  return rest > 0
    ? `${head} · ${t("media.tracksMore", { count: rest })}`
    : head;
}

export function privacyLabel(privacy: string | null | undefined): string | null {
  if (privacy === "PRIVATE") return t("media.privacyPrivate");
  if (privacy === "PUBLIC") return t("media.privacyPublic");
  if (privacy === "UNLISTED") return t("media.privacyUnlisted");
  return null;
}

/** Le prime `limit` tracce da elencare nella card, con quante ne restano fuori. */
export function limitTitles<T>(
  items: readonly T[],
  limit = PROPOSAL_TITLE_LIMIT,
): { visible: T[]; hiddenCount: number } {
  if (items.length <= limit) return { visible: [...items], hiddenCount: 0 };
  return { visible: items.slice(0, limit), hiddenCount: items.length - limit };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
