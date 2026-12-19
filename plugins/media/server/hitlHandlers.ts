import { Type, type Static } from "typebox";
import { buildDedupeKey } from "@core/hitl/dedupeKey";
import { HitlValidationError } from "@core/hitl/errors";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import type { HitlHandler } from "@core/registry/types";
import {
  mediaService as defaultMediaService,
  type MediaCollection,
  type MediaService,
} from "./mediaService";
import { normalizePlaylistDetails } from "./account";
import {
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmUnavailableError,
  YtmUsageError,
  createYtm,
  type YtmService,
} from "./ytm";

/**
 * Proposte HITL del plugin Media (ticket 199 e 198).
 *
 * Nessun agente scrive sull'account: ogni modifica passa da una card in attesa di conferma
 * (`pending_actions` dell'istanza).
 *
 * - `media.music_proposal` (199): l'agente `video` lascia un promemoria per il `musica`
 *   quando una trascrizione nomina un artista o un brano. Alla conferma è solo una ricevuta.
 * - `media.collection` (198): creare / modificare / aggiungere / togliere / cancellare una
 *   raccolta — anche collegando una playlist già esistente su YouTube Music. Alla conferma
 *   l'handler chiama `ytm` (197) e aggiorna raccolta e catalogo locali; all'annulla niente.
 * - `media.like` (198): like / unlike. Alla conferma chiama `ytm` e mette i brani nel catalogo.
 *
 * I distruttivi non chiedono due volte: sono già confermati dalla card, e la ricevuta dice
 * cosa è stato distrutto (titoli, non id).
 */
export const MEDIA_MUSIC_PROPOSAL_ACTION_TYPE = "media.music_proposal";
/** «1 brano» / «3 brani»: il conteggio si legge, non si storce (QA UI 2026-12-18). */
function braniLabel(count: number): string {
  return count === 1 ? "1 brano" : `${count} brani`;
}

export const MEDIA_COLLECTION_ACTION_TYPE = "media.collection";
export const MEDIA_LIKE_ACTION_TYPE = "media.like";
/** CRUD su una playlist dell'account YouTube / YouTube Music (non solo raccolte locali). */
export const MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE = "media.account_playlist";
/** Salva/togli brani dalla libreria e iscrive/disiscrive artisti dell'account. */
export const MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE = "media.account_library";

/** Tetto del payload di una proposta: la card resta leggibile e il payload leggero. */
export const MAX_PROPOSAL_TRACKS = 100;
/** Titoli elencati nella ricevuta (il conteggio resta pieno). */
export const RECEIPT_TITLE_LIMIT = 20;

export const MediaMusicTrackSchema = Type.Object({
  artist: Type.String({ minLength: 1, maxLength: 200 }),
  title: Type.String({ minLength: 1, maxLength: 300 }),
  note: Type.Optional(Type.Union([Type.String({ maxLength: 500 }), Type.Null()])),
});

export const MediaMusicProposalPayloadSchema = Type.Object({
  origin: Type.Literal("video"),
  videoId: Type.String({ minLength: 1, maxLength: 64 }),
  videoTitle: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  artists: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
    minItems: 1,
  }),
  tracks: Type.Optional(Type.Array(MediaMusicTrackSchema)),
  note: Type.Optional(Type.Union([Type.String({ maxLength: 2000 }), Type.Null()])),
});

export type MediaMusicTrack = Static<typeof MediaMusicTrackSchema>;
export type MediaMusicProposalPayload = Static<
  typeof MediaMusicProposalPayloadSchema
>;

export interface MediaMusicProposalResult {
  acknowledged: true;
  origin: "video";
  videoId: string;
  artists: string[];
  trackCount: number;
}

// ---------------------------------------------------------------------------
// media.collection / media.like (ticket 198)
// ---------------------------------------------------------------------------

/** Una traccia come la mostra la card: il titolo (e gli artisti), non l'id nudo. */
export const MediaProposalTrackSchema = Type.Object({
  videoId: Type.String({ minLength: 1, maxLength: 64 }),
  title: Type.String({ minLength: 1, maxLength: 300 }),
  artists: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
});

export type MediaProposalTrack = Static<typeof MediaProposalTrackSchema>;

export const MediaCollectionOperationSchema = Type.Union([
  Type.Literal("create"),
  Type.Literal("update"),
  Type.Literal("delete"),
  Type.Literal("add_items"),
  Type.Literal("remove_items"),
]);

export type MediaCollectionOperation = Static<typeof MediaCollectionOperationSchema>;

export const MediaPrivacySchema = Type.Union([
  Type.Literal("PRIVATE"),
  Type.Literal("PUBLIC"),
  Type.Literal("UNLISTED"),
]);

export type MediaPrivacy = Static<typeof MediaPrivacySchema>;

export const MediaCollectionProposalPayloadSchema = Type.Object({
  operation: MediaCollectionOperationSchema,
  /** Raccolta locale (update / delete / add_items / remove_items). */
  collectionId: Type.Optional(
    Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
  ),
  name: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()]),
  ),
  description: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
  privacy: Type.Optional(Type.Union([MediaPrivacySchema, Type.Null()])),
  /** Playlist già esistente su YouTube Music da collegare (create / update). */
  remotePlaylistId: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()]),
  ),
  tracks: Type.Optional(
    Type.Array(MediaProposalTrackSchema, { maxItems: MAX_PROPOSAL_TRACKS }),
  ),
  note: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
});

export type MediaCollectionProposalPayload = Static<
  typeof MediaCollectionProposalPayloadSchema
>;

export const MediaLikeProposalPayloadSchema = Type.Object({
  operation: Type.Union([Type.Literal("like"), Type.Literal("unlike")]),
  tracks: Type.Array(MediaProposalTrackSchema, {
    minItems: 1,
    maxItems: MAX_PROPOSAL_TRACKS,
  }),
  note: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
});

export type MediaLikeProposalPayload = Static<
  typeof MediaLikeProposalPayloadSchema
>;

export const MediaAccountArtistSchema = Type.Object({
  channelId: Type.String({ minLength: 1, maxLength: 128 }),
  name: Type.Optional(
    Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
  ),
});

export type MediaAccountArtist = Static<typeof MediaAccountArtistSchema>;

export const MediaAccountPlaylistProposalPayloadSchema = Type.Object({
  operation: MediaCollectionOperationSchema,
  /** Playlist dell'account (obbligatoria per update/delete/add_items/remove_items). */
  playlistId: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()]),
  ),
  name: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()]),
  ),
  description: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
  privacy: Type.Optional(Type.Union([MediaPrivacySchema, Type.Null()])),
  /** `false` = `name` è solo l'etichetta della card, non un rename. */
  rename: Type.Optional(Type.Boolean()),
  tracks: Type.Optional(
    Type.Array(MediaProposalTrackSchema, { maxItems: MAX_PROPOSAL_TRACKS }),
  ),
  note: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
});

export type MediaAccountPlaylistProposalPayload = Static<
  typeof MediaAccountPlaylistProposalPayloadSchema
>;

export const MediaAccountLibraryProposalPayloadSchema = Type.Object({
  operation: Type.Union([
    Type.Literal("add"),
    Type.Literal("remove"),
    Type.Literal("subscribe"),
    Type.Literal("unsubscribe"),
  ]),
  tracks: Type.Optional(
    Type.Array(MediaProposalTrackSchema, { maxItems: MAX_PROPOSAL_TRACKS }),
  ),
  artists: Type.Optional(
    Type.Array(MediaAccountArtistSchema, { maxItems: MAX_PROPOSAL_TRACKS }),
  ),
  note: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
  ),
});

export type MediaAccountLibraryProposalPayload = Static<
  typeof MediaAccountLibraryProposalPayloadSchema
>;

/** Ricevuta di una proposta su playlist dell'account. */
export interface MediaAccountPlaylistProposalResult {
  acknowledged: true;
  operation: MediaCollectionOperation;
  playlistId: string | null;
  name: string | null;
  remoteApplied: true;
  tracks: { count: number; titles: string[] };
  message: string;
}

/** Ricevuta di una proposta sulla libreria/iscrizioni dell'account. */
export interface MediaAccountLibraryProposalResult {
  acknowledged: true;
  operation: "add" | "remove" | "subscribe" | "unsubscribe";
  remoteApplied: true;
  tracks: { count: number; titles: string[] };
  artists: { count: number; names: string[] };
  message: string;
}

/** Ricevuta di una proposta di raccolta, dopo il commit (cosa è stato fatto). */
export interface MediaCollectionProposalResult {
  acknowledged: true;
  operation: MediaCollectionOperation;
  collectionId: string | null;
  name: string | null;
  remotePlaylistId: string | null;
  /** `true` se la conferma ha scritto su YouTube Music (playlist creata/modificata). */
  remoteApplied: boolean;
  tracks: { count: number; titles: string[] };
  message: string;
}

/** Ricevuta di una proposta di like, dopo il commit. */
export interface MediaLikeProposalResult {
  acknowledged: true;
  operation: "like" | "unlike";
  remoteApplied: true;
  count: number;
  titles: string[];
  message: string;
}

/**
 * Identità della proposta: il video di origine + gli artisti nominati (ordinati).
 * Stesso video e stessi artisti nello stesso turno = una sola card. Senza artisti
 * l'identità è troppo debole: nessuna deduplica (`null`).
 */
export function mediaMusicProposalDedupeKey(
  payload: {
    videoId?: string | null;
    artists?: readonly string[] | null;
  },
): string | null {
  const videoId = payload.videoId?.trim();
  const artists = (payload.artists ?? [])
    .map((artist) => artist.trim())
    .filter((artist) => artist.length > 0);
  if (!videoId || artists.length === 0) return null;
  return buildDedupeKey([
    "media-music-video",
    videoId,
    [...artists].sort().join(" / "),
  ]);
}

/** Identità di una proposta di raccolta: operazione + bersaglio + brani coinvolti. */
export function mediaCollectionProposalDedupeKey(payload: {
  operation?: string | null;
  collectionId?: string | null;
  name?: string | null;
  remotePlaylistId?: string | null;
  tracks?: readonly { videoId?: string | null }[] | null;
}): string | null {
  const operation = payload.operation?.trim();
  if (!operation) return null;
  const target =
    payload.collectionId?.trim() ||
    payload.remotePlaylistId?.trim() ||
    payload.name?.trim() ||
    null;
  if (!target) return null;
  const trackIds = (payload.tracks ?? [])
    .map((track) => track.videoId?.trim() ?? "")
    .filter((id) => id.length > 0)
    .join(",");
  const parts = ["media-collection", operation, target];
  if (trackIds) parts.push(trackIds);
  return buildDedupeKey(parts);
}

/** Identità di una proposta di like: operazione + brani (ordinati). */
export function mediaLikeProposalDedupeKey(payload: {
  operation?: string | null;
  tracks?: readonly { videoId?: string | null }[] | null;
}): string | null {
  const operation = payload.operation?.trim();
  if (!operation) return null;
  const trackIds = (payload.tracks ?? [])
    .map((track) => track.videoId?.trim() ?? "")
    .filter((id) => id.length > 0);
  if (trackIds.length === 0) return null;
  return buildDedupeKey(["media-like", operation, [...trackIds].sort().join(",")]);
}

/** Identità di una proposta su playlist dell'account: operazione + playlist + brani. */
export function mediaAccountPlaylistProposalDedupeKey(payload: {
  operation?: string | null;
  playlistId?: string | null;
  name?: string | null;
  tracks?: readonly { videoId?: string | null }[] | null;
}): string | null {
  const operation = payload.operation?.trim();
  if (!operation) return null;
  const target = payload.playlistId?.trim() || payload.name?.trim() || null;
  if (!target) return null;
  const trackIds = (payload.tracks ?? [])
    .map((track) => track.videoId?.trim() ?? "")
    .filter((id) => id.length > 0)
    .sort()
    .join(",");
  const parts = ["media-account-playlist", operation, target];
  if (trackIds) parts.push(trackIds);
  return buildDedupeKey(parts);
}

/** Identità di una proposta sulla libreria/iscrizioni dell'account. */
export function mediaAccountLibraryProposalDedupeKey(payload: {
  operation?: string | null;
  tracks?: readonly { videoId?: string | null }[] | null;
  artists?: readonly { channelId?: string | null }[] | null;
}): string | null {
  const operation = payload.operation?.trim();
  if (!operation) return null;
  const trackIds = (payload.tracks ?? [])
    .map((track) => track.videoId?.trim() ?? "")
    .filter((id) => id.length > 0)
    .sort()
    .join(",");
  const artistIds = (payload.artists ?? [])
    .map((artist) => artist.channelId?.trim() ?? "")
    .filter((id) => id.length > 0)
    .sort()
    .join(",");
  const target = trackIds || artistIds;
  if (!target) return null;
  return buildDedupeKey(["media-account-library", operation, target]);
}

/**
 * Normalizza le tracce di una proposta: niente titoli vuoti, niente doppioni per
 * `videoId`, un tetto al payload (`MAX_PROPOSAL_TRACKS`).
 */
export function normalizeProposalTracks(
  tracks: readonly MediaProposalTrack[] | null | undefined,
): MediaProposalTrack[] {
  const seen = new Set<string>();
  const out: MediaProposalTrack[] = [];
  for (const track of tracks ?? []) {
    const videoId = track.videoId?.trim();
    const title = track.title?.trim();
    if (!videoId || !title || seen.has(videoId)) continue;
    seen.add(videoId);
    const artists = (track.artists ?? [])
      .map((artist) => artist.trim())
      .filter((artist) => artist.length > 0);
    out.push({
      videoId,
      title,
      ...(artists.length > 0 ? { artists } : {}),
    });
    if (out.length >= MAX_PROPOSAL_TRACKS) break;
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Traduce gli errori del wrapper `ytm` in errori HTTP leggibili per la conferma: la card
 * resta `pending` (nessuna scrittura locale, il rollback è del motore) e l'utente legge
 * cosa è successo.
 */
function ytmHttpError(err: unknown): Error | null {
  if (err instanceof YtmSessionDeadError) {
    return new AppError(
      "AGENT_ERROR",
      `${err.message} Dillo all'utente e fermati: la sessione si rinnova dal pannello.`,
      502,
    );
  }
  if (err instanceof YtmRateLimitError) {
    return new AppError("RATE_LIMITED", err.message);
  }
  if (err instanceof YtmUnavailableError) {
    return new AppError("VALIDATION", err.message, 422);
  }
  if (err instanceof YtmUsageError) {
    return new AppError("VALIDATION", err.message);
  }
  if (err instanceof YtmError) {
    return new AppError("AGENT_ERROR", err.message, 502);
  }
  return null;
}

interface CollectionPlan {
  operation: MediaCollectionOperation;
  collectionId: string | null;
  name: string | null;
  description: string | null;
  remotePlaylistId: string | null;
  tracks: MediaProposalTrack[];
  /** `true` se in `plan` si è scritto su YouTube Music. */
  remoteCalled: boolean;
}

interface LikePlan {
  operation: "like" | "unlike";
  tracks: MediaProposalTrack[];
}

interface AccountPlaylistPlan {
  operation: MediaCollectionOperation;
  playlistId: string | null;
  name: string | null;
  tracks: MediaProposalTrack[];
}

interface AccountLibraryPlan {
  operation: "add" | "remove" | "subscribe" | "unsubscribe";
  tracks: MediaProposalTrack[];
  artists: Array<{ channelId: string; name: string }>;
}

function titlesReceipt(tracks: readonly MediaProposalTrack[]): {
  count: number;
  titles: string[];
} {
  return {
    count: tracks.length,
    titles: tracks.slice(0, RECEIPT_TITLE_LIMIT).map((track) => track.title),
  };
}

function joinTitles(titles: readonly string[]): string {
  return titles.join(", ");
}

export interface MediaHitlHandlersOptions {
  service?: MediaService;
  ytm?: YtmService;
}

export function createMediaHitlHandlers(
  options: MediaHitlHandlersOptions = {},
): Record<string, HitlHandler> {
  const service = options.service ?? defaultMediaService;
  const ytm = options.ytm ?? createYtm();

  /** La raccolta locale dell'istanza, o un 400 leggibile. */
  function collectionOrThrow(
    instanceId: string,
    collectionId: string | null | undefined,
  ): MediaCollection {
    const id = collectionId?.trim();
    if (!id) {
      throw new HitlValidationError(
        "collectionId obbligatorio per questa operazione.",
      );
    }
    const collection = service.getCollection(instanceId, id);
    if (!collection) {
      throw new HitlValidationError(`Raccolta "${id}" non trovata nell'istanza.`);
    }
    return collection;
  }

  /** Le tracce già nella raccolta locale (per la ricevuta dei distruttivi). */
  function localCollectionTracks(
    instanceId: string,
    collectionId: string,
  ): MediaProposalTrack[] {
    return service
      .listCollectionItems(instanceId, collectionId)
      .map((item) => {
        const entry = service.getItemByVideoId(instanceId, item.videoId);
        return {
          videoId: item.videoId,
          title: entry?.title ?? item.videoId,
          ...(entry && entry.artists.length > 0
            ? { artists: entry.artists }
            : {}),
        };
      });
  }

  /** Mette nel catalogo un brano che non c'è (senza sovrascrivere un kind esistente). */
  function ensureCatalogItem(
    instanceId: string,
    track: MediaProposalTrack,
  ): void {
    if (service.getItemByVideoId(instanceId, track.videoId)) return;
    service.upsertItem(instanceId, {
      videoId: track.videoId,
      kind: "music",
      title: track.title,
      ...(track.artists ? { artists: track.artists } : {}),
    });
  }

  return {
    [MEDIA_MUSIC_PROPOSAL_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaMusicProposalPayloadSchema,
      computeDedupeKey: mediaMusicProposalDedupeKey,

      // Nessuna scrittura di dominio: la proposta del `video` è un promemoria per il
      // `musica`. Alla conferma si restituisce solo la ricevuta di cosa è stato preso in
      // carico (e il `musica` la riprende dalle sue proposte).
      commit(_tx, _plan, { editedPayload }): MediaMusicProposalResult {
        const payload = editedPayload as MediaMusicProposalPayload;
        return {
          acknowledged: true,
          origin: payload.origin,
          videoId: payload.videoId,
          artists: [...payload.artists],
          trackCount: (payload.tracks ?? []).length,
        };
      },
    }),

    [MEDIA_COLLECTION_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaCollectionProposalPayloadSchema,
      computeDedupeKey: mediaCollectionProposalDedupeKey,

      /**
       * Fase 1 (fuori transazione): TUTTO l'I/O — le chiamate a `ytm` e la lettura dello
       * stato locale. Se `ytm` fallisce (sessione morta, 429, uso) la conferma si ferma
       * qui: nessuna scrittura locale e la card resta in attesa.
       */
      async plan(payload, ctx): Promise<CollectionPlan> {
        const instanceId = ctx.instanceId;
        const operation = payload.operation;
        const tracks = normalizeProposalTracks(payload.tracks);
        const name = payload.name?.trim() || null;
        const description =
          payload.description === undefined || payload.description === null
            ? null
            : payload.description.trim();
        const privacy = payload.privacy ?? null;
        const remoteIn = payload.remotePlaylistId?.trim() || null;

        try {
          switch (operation) {
            case "create": {
              if (!name) {
                throw new HitlValidationError(
                  "Una raccolta si propone con un nome.",
                );
              }
              if (remoteIn) {
                // Playlist già esistente su YouTube Music: si collega, non si crea nulla.
                return {
                  operation,
                  collectionId: null,
                  name,
                  description,
                  remotePlaylistId: remoteIn,
                  tracks,
                  remoteCalled: false,
                };
              }
              // `create_playlist` va chiamata VUOTA e poi popolata (issue #19): passare i
              // videoId in creazione non propaga la playlist al client web.
              const created = asRecord(
                await ytm.playlistCreate(instanceId, {
                  title: name,
                  ...(description ? { description } : {}),
                  ...(privacy === "PUBLIC" ? { public: true } : {}),
                }),
              );
              const createdId =
                typeof created?.playlistId === "string" &&
                created.playlistId.trim()
                  ? created.playlistId.trim()
                  : null;
              if (!createdId) {
                throw new AppError(
                  "AGENT_ERROR",
                  "ytm non ha restituito l'id della playlist creata.",
                  502,
                );
              }
              if (privacy === "UNLISTED") {
                await ytm.playlistEdit(instanceId, createdId, {
                  privacy: "UNLISTED",
                });
              }
              if (tracks.length > 0) {
                await ytm.playlistAdd(
                  instanceId,
                  createdId,
                  tracks.map((track) => track.videoId),
                  { duplicates: false },
                );
              }
              return {
                operation,
                collectionId: null,
                name,
                description,
                remotePlaylistId: createdId,
                tracks,
                remoteCalled: true,
              };
            }

            case "update": {
              const collection = collectionOrThrow(
                instanceId,
                payload.collectionId,
              );
              const nextName = name ?? collection.name;
              const nextDescription =
                payload.description !== undefined
                  ? description
                  : collection.description;
              if (
                remoteIn &&
                collection.remotePlaylistId &&
                remoteIn !== collection.remotePlaylistId
              ) {
                throw new HitlValidationError(
                  `La raccolta è già collegata alla playlist ${collection.remotePlaylistId}: non si può collegarne un'altra.`,
                );
              }
              const remotePlaylistId =
                collection.remotePlaylistId ?? remoteIn;
              const patch: {
                title?: string;
                description?: string;
                privacy?: MediaPrivacy;
              } = {};
              if (nextName !== collection.name) patch.title = nextName;
              if (nextDescription !== collection.description) {
                patch.description = nextDescription ?? "";
              }
              if (privacy) patch.privacy = privacy;
              const hasPatch =
                patch.title !== undefined ||
                patch.description !== undefined ||
                patch.privacy !== undefined;
              if (hasPatch && !collection.remotePlaylistId) {
                // Una raccolta locale non ha nulla da modificare sul remoto.
                if (privacy) {
                  throw new HitlValidationError(
                    "La privacy si applica solo a una playlist collegata a YouTube Music.",
                  );
                }
              }
              if (hasPatch && collection.remotePlaylistId) {
                await ytm.playlistEdit(
                  instanceId,
                  collection.remotePlaylistId,
                  patch,
                );
              }
              return {
                operation,
                collectionId: collection.id,
                name: nextName,
                description: nextDescription,
                remotePlaylistId,
                // La ricevuta dice quanti brani ha davvero la raccolta, non quelli
                // elencati nel payload (un rename non ne elenca): prima usciva
                // «0 brani» su una playlist da 10 (QA giro 3, D3).
                tracks: localCollectionTracks(instanceId, collection.id),
                remoteCalled: hasPatch && Boolean(collection.remotePlaylistId),
              };
            }

            case "delete": {
              const collection = collectionOrThrow(
                instanceId,
                payload.collectionId,
              );
              // La ricevuta dice cosa sparisce: i titoli si leggono dalla raccolta locale
              // (la stessa cosa che la card mostrava); il payload resta il ripiego.
              const local = localCollectionTracks(instanceId, collection.id);
              const destroyed = local.length > 0 ? local : tracks;
              if (collection.remotePlaylistId) {
                await ytm.playlistDelete(
                  instanceId,
                  collection.remotePlaylistId,
                );
              }
              return {
                operation,
                collectionId: collection.id,
                name: collection.name,
                description: collection.description,
                remotePlaylistId: collection.remotePlaylistId,
                tracks: destroyed,
                remoteCalled: Boolean(collection.remotePlaylistId),
              };
            }

            case "add_items": {
              const collection = collectionOrThrow(
                instanceId,
                payload.collectionId,
              );
              if (tracks.length === 0) {
                throw new HitlValidationError(
                  "Nessun brano da aggiungere: indica i videoId in tracks.",
                );
              }
              if (collection.remotePlaylistId) {
                // `duplicates: true`: ytm salta i brani già presenti invece di far
                // fallire tutto il blocco (regola del CLI).
                await ytm.playlistAdd(
                  instanceId,
                  collection.remotePlaylistId,
                  tracks.map((track) => track.videoId),
                  { duplicates: true },
                );
              }
              return {
                operation,
                collectionId: collection.id,
                name: collection.name,
                description: collection.description,
                remotePlaylistId: collection.remotePlaylistId,
                tracks,
                remoteCalled: Boolean(collection.remotePlaylistId),
              };
            }

            case "remove_items": {
              const collection = collectionOrThrow(
                instanceId,
                payload.collectionId,
              );
              if (tracks.length === 0) {
                throw new HitlValidationError(
                  "Nessun brano da togliere: indica i videoId in tracks.",
                );
              }
              if (collection.remotePlaylistId) {
                await ytm.playlistRemoveItems(
                  instanceId,
                  collection.remotePlaylistId,
                  tracks.map((track) => track.videoId),
                );
              }
              return {
                operation,
                collectionId: collection.id,
                name: collection.name,
                description: collection.description,
                remotePlaylistId: collection.remotePlaylistId,
                tracks,
                remoteCalled: Boolean(collection.remotePlaylistId),
              };
            }
          }
        } catch (err) {
          const mapped = ytmHttpError(err);
          if (mapped) throw mapped;
          throw err;
        }
      },

      /**
       * Fase 2 (sincrona, dentro la transazione): solo scritture locali — raccolta,
       * elementi, catalogo — e la ricevuta. Il remoto è già stato fatto in `plan`.
       */
      commit(tx, rawPlan, ctx): MediaCollectionProposalResult {
        const plan = rawPlan as CollectionPlan;
        const instanceId = ctx.instanceId;
        return service.withTx(tx, () => {
          const remoteSuffix = plan.remotePlaylistId
            ? ` (playlist YouTube Music ${plan.remotePlaylistId})`
            : "";

          switch (plan.operation) {
            case "create": {
              const created = service.createCollection(instanceId, {
                name: plan.name ?? "Raccolta",
                description: plan.description,
                remotePlaylistId: plan.remotePlaylistId,
              });
              for (const track of plan.tracks) {
                service.addCollectionItem(instanceId, created.id, {
                  videoId: track.videoId,
                });
                ensureCatalogItem(instanceId, track);
              }
              const receipt = titlesReceipt(plan.tracks);
              const message = plan.remoteCalled
                ? `Raccolta «${created.name}» creata con ${braniLabel(receipt.count)}${remoteSuffix}.`
                : `Raccolta «${created.name}» collegata alla playlist YouTube Music ${plan.remotePlaylistId} con ${braniLabel(receipt.count)}.`;
              return {
                acknowledged: true,
                operation: plan.operation,
                collectionId: created.id,
                name: created.name,
                remotePlaylistId: plan.remotePlaylistId,
                remoteApplied: plan.remoteCalled,
                tracks: receipt,
                message,
              };
            }

            case "update": {
              const updated = service.updateCollection(
                instanceId,
                plan.collectionId!,
                {
                  ...(plan.name !== null ? { name: plan.name } : {}),
                  description: plan.description,
                  ...(plan.remotePlaylistId !== null
                    ? { remotePlaylistId: plan.remotePlaylistId }
                    : {}),
                },
              );
              if (!updated) {
                throw new HitlValidationError(
                  `Raccolta "${plan.collectionId}" non trovata nell'istanza.`,
                );
              }
              const message = plan.remoteCalled
                ? `Raccolta «${updated.name}» aggiornata${remoteSuffix}.`
                : `Raccolta «${updated.name}» aggiornata in locale.`;
              return {
                acknowledged: true,
                operation: plan.operation,
                collectionId: updated.id,
                name: updated.name,
                remotePlaylistId: updated.remotePlaylistId,
                remoteApplied: plan.remoteCalled,
                tracks: titlesReceipt(plan.tracks),
                message,
              };
            }

            case "delete": {
              const collection = service.getCollection(
                instanceId,
                plan.collectionId!,
              );
              const name = collection?.name ?? plan.name;
              const receipt = titlesReceipt(plan.tracks);
              service.deleteCollection(instanceId, plan.collectionId!);
              const message = plan.remoteCalled
                ? `Raccolta «${name}» cancellata${remoteSuffix}: ${braniLabel(receipt.count)} persi.`
                : `Raccolta «${name}» cancellata in locale: ${braniLabel(receipt.count)} persi.`;
              return {
                acknowledged: true,
                operation: plan.operation,
                collectionId: plan.collectionId,
                name,
                remotePlaylistId: plan.remotePlaylistId,
                remoteApplied: plan.remoteCalled,
                tracks: receipt,
                message,
              };
            }

            case "add_items": {
              const collection = service.getCollection(
                instanceId,
                plan.collectionId!,
              );
              if (!collection) {
                throw new HitlValidationError(
                  `Raccolta "${plan.collectionId}" non trovata nell'istanza.`,
                );
              }
              for (const track of plan.tracks) {
                service.addCollectionItem(instanceId, collection.id, {
                  videoId: track.videoId,
                });
                ensureCatalogItem(instanceId, track);
              }
              const receipt = titlesReceipt(plan.tracks);
              const message = plan.remoteCalled
                ? `Aggiunti ${braniLabel(receipt.count)} a «${collection.name}»${remoteSuffix}.`
                : `Aggiunti ${braniLabel(receipt.count)} a «${collection.name}» (raccolta locale).`;
              return {
                acknowledged: true,
                operation: plan.operation,
                collectionId: collection.id,
                name: collection.name,
                remotePlaylistId: collection.remotePlaylistId,
                remoteApplied: plan.remoteCalled,
                tracks: receipt,
                message,
              };
            }

            case "remove_items": {
              const collection = service.getCollection(
                instanceId,
                plan.collectionId!,
              );
              if (!collection) {
                throw new HitlValidationError(
                  `Raccolta "${plan.collectionId}" non trovata nell'istanza.`,
                );
              }
              const removed: MediaProposalTrack[] = [];
              for (const track of plan.tracks) {
                if (
                  service.removeCollectionItem(
                    instanceId,
                    collection.id,
                    track.videoId,
                  )
                ) {
                  removed.push(track);
                }
              }
              const receipt = titlesReceipt(removed);
              const message = plan.remoteCalled
                ? `Tolti ${braniLabel(receipt.count)} da «${collection.name}»${remoteSuffix}.`
                : `Tolti ${braniLabel(receipt.count)} da «${collection.name}» (raccolta locale).`;
              return {
                acknowledged: true,
                operation: plan.operation,
                collectionId: collection.id,
                name: collection.name,
                remotePlaylistId: collection.remotePlaylistId,
                remoteApplied: plan.remoteCalled,
                tracks: receipt,
                message,
              };
            }
          }
        });
      },
    }),

    [MEDIA_LIKE_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaLikeProposalPayloadSchema,
      computeDedupeKey: mediaLikeProposalDedupeKey,

      /** Fase 1: la scrittura vera su YouTube Music (like/unlike), fuori transazione. */
      async plan(payload, ctx): Promise<LikePlan> {
        const tracks = normalizeProposalTracks(payload.tracks);
        if (tracks.length === 0) {
          throw new HitlValidationError(
            "Nessun brano: indica i videoId in tracks.",
          );
        }
        const ids = tracks.map((track) => track.videoId);
        try {
          if (payload.operation === "like") {
            await ytm.like(ctx.instanceId, ids);
          } else {
            await ytm.unlike(ctx.instanceId, ids);
          }
        } catch (err) {
          const mapped = ytmHttpError(err);
          if (mapped) throw mapped;
          throw err;
        }
        return { operation: payload.operation, tracks };
      },

      /** Fase 2: i brani entrano nel catalogo (kind music) e la ricevuta dice cosa è fatto. */
      commit(tx, rawPlan, ctx): MediaLikeProposalResult {
        const plan = rawPlan as LikePlan;
        const instanceId = ctx.instanceId;
        return service.withTx(tx, () => {
          for (const track of plan.tracks) {
            ensureCatalogItem(instanceId, track);
          }
          const receipt = titlesReceipt(plan.tracks);
          return {
            acknowledged: true,
            operation: plan.operation,
            remoteApplied: true,
            count: receipt.count,
            titles: receipt.titles,
            message:
              plan.operation === "like"
                ? `Like messi su ${braniLabel(receipt.count)}: ${joinTitles(receipt.titles)}.`
                : `Like tolti da ${braniLabel(receipt.count)}: ${joinTitles(receipt.titles)}.`,
          };
        });
      },
    }),

    [MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaAccountPlaylistProposalPayloadSchema,
      computeDedupeKey: mediaAccountPlaylistProposalDedupeKey,

      async plan(payload, ctx): Promise<AccountPlaylistPlan> {
        const instanceId = ctx.instanceId;
        const operation = payload.operation;
        const tracks = normalizeProposalTracks(payload.tracks);
        const playlistIdIn = payload.playlistId?.trim() || null;
        const nameIn = payload.name?.trim() || null;
        const descriptionProvided = payload.description !== undefined;
        const description =
          payload.description === undefined
            ? null
            : payload.description === null
              ? ""
              : payload.description.trim();
        const privacy = payload.privacy ?? null;

        try {
          switch (operation) {
            case "create": {
              if (!nameIn) {
                throw new HitlValidationError(
                  "Una playlist si crea con un nome.",
                );
              }
              if (nameIn.includes("<") || nameIn.includes(">")) {
                throw new HitlValidationError(
                  "Il nome della playlist non può contenere < o >.",
                );
              }
              const created = asRecord(
                await ytm.playlistCreate(instanceId, {
                  title: nameIn,
                  ...(descriptionProvided ? { description: description ?? "" } : {}),
                  ...(privacy === "PUBLIC" ? { public: true } : {}),
                }),
              );
              const createdId =
                typeof created?.playlistId === "string" &&
                created.playlistId.trim()
                  ? created.playlistId.trim()
                  : null;
              if (!createdId) {
                throw new AppError(
                  "AGENT_ERROR",
                  "ytm non ha restituito l'id della playlist creata.",
                  502,
                );
              }
              if (privacy === "UNLISTED") {
                await ytm.playlistEdit(instanceId, createdId, {
                  privacy: "UNLISTED",
                });
              }
              if (tracks.length > 0) {
                await ytm.playlistAdd(
                  instanceId,
                  createdId,
                  tracks.map((track) => track.videoId),
                  { duplicates: false },
                );
              }
              return {
                operation,
                playlistId: createdId,
                name: nameIn,
                tracks,
              };
            }

            case "update": {
              if (!playlistIdIn) {
                throw new HitlValidationError(
                  "playlistId obbligatorio per aggiornare una playlist.",
                );
              }
              const patch: {
                title?: string;
                description?: string;
                privacy?: MediaPrivacy;
              } = {};
              if (nameIn && payload.rename !== false) patch.title = nameIn;
              if (descriptionProvided) patch.description = description ?? "";
              if (privacy) patch.privacy = privacy;
              if (
                patch.title === undefined &&
                patch.description === undefined &&
                patch.privacy === undefined
              ) {
                throw new HitlValidationError(
                  "Cosa cambia? Indica almeno uno tra name, description, privacy.",
                );
              }
              await ytm.playlistEdit(instanceId, playlistIdIn, patch);
              return {
                operation,
                playlistId: playlistIdIn,
                name: nameIn,
                tracks,
              };
            }

            case "delete": {
              if (!playlistIdIn) {
                throw new HitlValidationError(
                  "playlistId obbligatorio per cancellare una playlist.",
                );
              }
              let remoteTracks: MediaProposalTrack[] = [];
              let remoteName: string | null = null;
              try {
                const remote = normalizePlaylistDetails(
                  await ytm.playlistShow(instanceId, playlistIdIn, {
                    limit: MAX_PROPOSAL_TRACKS,
                  }),
                );
                if (remote) {
                  remoteName = remote.title;
                  remoteTracks = remote.items.map((item) => ({
                    videoId: item.videoId,
                    title: item.title,
                    ...(item.artists.length > 0
                      ? { artists: item.artists }
                      : {}),
                  }));
                }
              } catch (err) {
                const mapped = ytmHttpError(err);
                if (mapped) throw mapped;
                throw err;
              }
              await ytm.playlistDelete(instanceId, playlistIdIn);
              return {
                operation,
                playlistId: playlistIdIn,
                name: nameIn ?? remoteName,
                tracks: tracks.length > 0 ? tracks : remoteTracks,
              };
            }

            case "add_items": {
              if (!playlistIdIn) {
                throw new HitlValidationError(
                  "playlistId obbligatorio per aggiungere brani.",
                );
              }
              if (tracks.length === 0) {
                throw new HitlValidationError(
                  "Nessun brano da aggiungere: indica i videoId in tracks.",
                );
              }
              await ytm.playlistAdd(
                instanceId,
                playlistIdIn,
                tracks.map((track) => track.videoId),
                { duplicates: true },
              );
              return {
                operation,
                playlistId: playlistIdIn,
                name: nameIn,
                tracks,
              };
            }

            case "remove_items": {
              if (!playlistIdIn) {
                throw new HitlValidationError(
                  "playlistId obbligatorio per togliere brani.",
                );
              }
              if (tracks.length === 0) {
                throw new HitlValidationError(
                  "Nessun brano da togliere: indica i videoId in tracks.",
                );
              }
              await ytm.playlistRemoveItems(
                instanceId,
                playlistIdIn,
                tracks.map((track) => track.videoId),
              );
              return {
                operation,
                playlistId: playlistIdIn,
                name: nameIn,
                tracks,
              };
            }
          }
        } catch (err) {
          const mapped = ytmHttpError(err);
          if (mapped) throw mapped;
          throw err;
        }
      },

      commit(_tx, rawPlan): MediaAccountPlaylistProposalResult {
        const plan = rawPlan as AccountPlaylistPlan;
        const receipt = titlesReceipt(plan.tracks);
        const playlistId = plan.playlistId;
        const label = plan.name ?? playlistId ?? "playlist";
        const idSuffix = playlistId ? ` (${playlistId})` : "";
        let message: string;
        switch (plan.operation) {
          case "create":
            message = `Playlist YouTube Music «${label}» creata${idSuffix} con ${braniLabel(receipt.count)}.`;
            break;
          case "update":
            message = `Playlist YouTube Music «${label}» aggiornata${idSuffix}.`;
            break;
          case "delete":
            message = `Playlist YouTube Music «${label}» cancellata${idSuffix}: ${braniLabel(receipt.count)} persi.`;
            break;
          case "add_items":
            message = `Aggiunti ${braniLabel(receipt.count)} alla playlist «${label}»${idSuffix}.`;
            break;
          case "remove_items":
            message = `Tolti ${braniLabel(receipt.count)} dalla playlist «${label}»${idSuffix}.`;
            break;
        }
        return {
          acknowledged: true,
          operation: plan.operation,
          playlistId,
          name: plan.name,
          remoteApplied: true,
          tracks: receipt,
          message,
        };
      },
    }),

    [MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaAccountLibraryProposalPayloadSchema,
      computeDedupeKey: mediaAccountLibraryProposalDedupeKey,

      async plan(payload, ctx): Promise<AccountLibraryPlan> {
        const instanceId = ctx.instanceId;
        const operation = payload.operation;
        const tracks = normalizeProposalTracks(payload.tracks);
        const artists = (payload.artists ?? [])
          .map((artist) => ({
            channelId: artist.channelId.trim(),
            name: artist.name?.trim() || artist.channelId.trim(),
          }))
          .filter((artist) => artist.channelId.length > 0);
        try {
          if (operation === "add" || operation === "remove") {
            if (tracks.length === 0) {
              throw new HitlValidationError(
                "Nessun brano: indica i videoId in tracks.",
              );
            }
            const ids = tracks.map((track) => track.videoId);
            if (operation === "add") {
              await ytm.libraryAdd(instanceId, ids);
            } else {
              await ytm.libraryRemove(instanceId, ids);
            }
            return { operation, tracks, artists: [] };
          }
          if (artists.length === 0) {
            throw new HitlValidationError(
              "Nessun artista: indica gli channelId in artists.",
            );
          }
          const channelIds = artists.map((artist) => artist.channelId);
          if (operation === "subscribe") {
            await ytm.subscribeArtists(instanceId, channelIds);
          } else {
            await ytm.unsubscribeArtists(instanceId, channelIds);
          }
          return { operation, tracks: [], artists };
        } catch (err) {
          const mapped = ytmHttpError(err);
          if (mapped) throw mapped;
          throw err;
        }
      },

      commit(_tx, rawPlan): MediaAccountLibraryProposalResult {
        const plan = rawPlan as AccountLibraryPlan;
        const trackReceipt = titlesReceipt(plan.tracks);
        const artistNames = plan.artists
          .slice(0, RECEIPT_TITLE_LIMIT)
          .map((artist) => artist.name);
        const artistReceipt = {
          count: plan.artists.length,
          names: artistNames,
        };
        let message: string;
        switch (plan.operation) {
          case "add":
            message = `Salvati in libreria ${braniLabel(trackReceipt.count)}: ${joinTitles(trackReceipt.titles)}.`;
            break;
          case "remove":
            message = `Tolti dalla libreria ${braniLabel(trackReceipt.count)}: ${joinTitles(trackReceipt.titles)}.`;
            break;
          case "subscribe":
            message = `Iscritto agli artisti: ${joinTitles(artistReceipt.names)}.`;
            break;
          case "unsubscribe":
            message = `Disiscritto dagli artisti: ${joinTitles(artistReceipt.names)}.`;
            break;
        }
        return {
          acknowledged: true,
          operation: plan.operation,
          remoteApplied: true,
          tracks: trackReceipt,
          artists: artistReceipt,
          message,
        };
      },
    }),
  };
}

export const mediaHitlHandlers = createMediaHitlHandlers();
