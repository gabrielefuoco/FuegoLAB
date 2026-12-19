import { sql } from "drizzle-orm";
import { Type, type Static } from "typebox";
import { db as defaultDb } from "@core/db/client";
import { proposePendingAction, type HitlDatabase } from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import {
  MAX_PROPOSAL_TRACKS,
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  mediaCollectionProposalDedupeKey,
  mediaLikeProposalDedupeKey,
  normalizeProposalTracks,
  type MediaCollectionOperation,
  type MediaCollectionProposalPayload,
  type MediaLikeProposalPayload,
  type MediaPrivacy,
  type MediaProposalTrack,
} from "./hitlHandlers";
import {
  normalizeAccountTracks,
  normalizeLibraryAlbums,
  normalizeLibraryArtists,
  normalizeSubscriptions,
} from "./account";
import {
  AccountEmptyParamsSchema,
  AccountLimitParamsSchema,
  AccountPlaylistItemsParamsSchema,
  ProposeAccountLibraryParamsSchema,
  ProposeAccountPlaylistParamsSchema,
  accountYtmFailure,
  clampAccountLimit,
  executeProposeAccountLibrary,
  executeProposeAccountPlaylist,
  readAccountPlaylists,
  readPlaylistItems,
} from "./accountTools";
import {
  mediaService as defaultMediaService,
  type MediaCollection,
  type MediaService,
} from "./mediaService";
import {
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmUsageError,
  type YtmService,
} from "./ytm";

/**
 * I tool dell'agente `musica` (ticket 198): leggono dal catalogo e da YouTube Music
 * (tramite il wrapper `ytm`, 197) e **propongono** — non scrivono mai sull'account.
 *
 * - Lettura (eseguono): `media_search` (cerca nel catalogo YTM e salva gli item in
 *   `media_items` con `kind: music`), `media_get_library`, `media_get_history`,
 *   `media_list_collections`, `media_get_collection`,
 *   `media_list_music_proposals` (gli spunti che il `video` ha lasciato in attesa).
 * - Proposta (HITL, handler `media.collection` / `media.like` in `hitlHandlers.ts`):
 *   `media_propose_collection`, `media_propose_like`. La card mostra cosa cambia (titoli,
 *   non id); alla conferma l'handler chiama `ytm` e aggiorna raccolta e catalogo locali.
 *
 * Tutto è dell'**istanza** (`ctx.instanceId`): catalogo e raccolte vivono nelle tabelle
 * `media_*`, la sessione è il segreto `session` dell'istanza.
 */

export const MUSIC_TOOL_LABELS: Record<string, string> = {
  media_search: "Cerco nel catalogo YouTube Music...",
  media_get_library: "Leggo la tua libreria...",
  media_get_history: "Leggo i tuoi ascolti...",
  media_list_collections: "Elencando le raccolte...",
  media_get_collection: "Apro la raccolta...",
  media_list_music_proposals: "Leggo gli spunti del video...",
  media_propose_collection: "Preparo la proposta di raccolta...",
  media_propose_like: "Preparo la proposta di like...",
  media_account_playlists: "Leggo le playlist dell'account...",
  media_account_liked_songs: "Leggo i brani piaciuti...",
  media_account_history: "Leggo la cronologia dell'account...",
  media_account_library: "Leggo la libreria dell'account...",
  media_playlist_items: "Leggo i brani della playlist...",
  media_propose_account_playlist: "Preparo la proposta per la playlist...",
  media_propose_library: "Preparo la proposta per la libreria...",
};

/** Filtri di `ytm search --filter` (insieme chiuso del CLI). */
export const MUSIC_SEARCH_FILTERS = [
  "songs",
  "videos",
  "albums",
  "artists",
  "playlists",
  "community_playlists",
  "featured_playlists",
  "profiles",
  "podcasts",
  "episodes",
] as const;

/** Tetto dei risultati di una ricerca (la coda e il ritmo sono del wrapper). */
export const MAX_SEARCH_LIMIT = 25;

const SearchParamsSchema = Type.Object({
  query: Type.String({
    minLength: 1,
    maxLength: 200,
    description: "Titolo, artista o parole chiave da cercare su YouTube Music",
  }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_SEARCH_LIMIT,
      description: "Numero massimo di risultati (default 10)",
    }),
  ),
  filter: Type.Optional(
    Type.Union(
      MUSIC_SEARCH_FILTERS.map((value) => Type.Literal(value)),
      {
        description:
          "Tipo di risultato (default songs: brani). Usa playlists per cercare una playlist già esistente.",
      },
    ),
  ),
});

const LimitParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 100,
      description: "Numero massimo di elementi (default 25)",
    }),
  ),
});

const AccountLibraryParamsSchema = Type.Object({
  kind: Type.Optional(
    Type.Union(
      [
        Type.Literal("all"),
        Type.Literal("albums"),
        Type.Literal("artists"),
        Type.Literal("subscriptions"),
      ],
      { description: "Sezione della libreria account (default all)" },
    ),
  ),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 100,
      description: "Numero massimo di elementi per sezione (default 25)",
    }),
  ),
});

const EmptyParamsSchema = Type.Object({});

const GetCollectionParamsSchema = Type.Object({
  collectionId: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Id della raccolta (da media_list_collections)",
    }),
  ),
  name: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description: "Nome esatto della raccolta, in alternativa all'id",
    }),
  ),
});

const ProposalTrackInputSchema = Type.Object({
  videoId: Type.String({
    minLength: 1,
    maxLength: 64,
    description: "Id YouTube del brano (da media_search / media_get_library)",
  }),
  title: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 300,
      description: "Titolo del brano: se assente si legge dal catalogo",
    }),
  ),
  artists: Type.Optional(
    Type.Array(Type.String({ maxLength: 200 }), {
      description: "Artisti del brano (se assenti si leggono dal catalogo)",
    }),
  ),
});

const ProposeCollectionParamsSchema = Type.Object({
  operation: Type.Union(
    [
      Type.Literal("create"),
      Type.Literal("update"),
      Type.Literal("delete"),
      Type.Literal("add_items"),
      Type.Literal("remove_items"),
    ],
    {
      description:
        "create (nuova raccolta o collegamento di una playlist esistente), update (nome/descrizione/privacy), delete, add_items, remove_items",
    },
  ),
  collectionId: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "Id della raccolta locale (obbligatorio per update, delete, add_items, remove_items)",
    }),
  ),
  name: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description: "Nome della raccolta (obbligatorio per create)",
    }),
  ),
  description: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Descrizione della raccolta (obbligatoria per create)",
    }),
  ),
  privacy: Type.Optional(
    Type.Union(
      [Type.Literal("PRIVATE"), Type.Literal("PUBLIC"), Type.Literal("UNLISTED")],
      { description: "Privacy della playlist su YouTube Music (default PRIVATE)" },
    ),
  ),
  remotePlaylistId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 128,
      description:
        "Playlist già esistente su YouTube Music da collegare come raccolta (create/update): il nome e le tracce si leggono da lì",
    }),
  ),
  tracks: Type.Optional(
    Type.Array(ProposalTrackInputSchema, {
      maxItems: MAX_PROPOSAL_TRACKS,
      description:
        "Brani coinvolti (add_items / remove_items / create): videoId dal catalogo, il titolo si risolve lì",
    }),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Perché questa modifica: una riga di contesto per la card",
    }),
  ),
});

const ProposeLikeParamsSchema = Type.Object({
  operation: Type.Union([Type.Literal("like"), Type.Literal("unlike")], {
    description: "like (mette il like) oppure unlike (lo toglie)",
  }),
  tracks: Type.Array(ProposalTrackInputSchema, {
    minItems: 1,
    maxItems: MAX_PROPOSAL_TRACKS,
    description: "Brani da mettere/togliere dai preferiti (videoId dal catalogo)",
  }),
  note: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Perché questi like: una riga di contesto per la card",
    }),
  ),
});

export interface MusicToolsDeps {
  service?: MediaService;
  ytm?: YtmService;
  /** Database del motore HITL (lo scoped db del plugin). Assente = quello di default. */
  database?: HitlDatabase;
}

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

/** L'istanza del turno (ticket 171): senza, i tool non hanno un perimetro di dati. */
function requireInstanceId(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error(
      "ToolContext senza instanceId: catalogo e raccolte sono di un'istanza, non di un utente.",
    );
  }
  return ctx.instanceId;
}

/**
 * Traduce gli errori del wrapper `ytm` in esiti leggibili per l'agente: la sessione morta
 * e il 429 si **dicono e si lasciano** (nessun tentativo di riparazione, nessun retry).
 */
function ytmFailure(err: unknown): Record<string, unknown> | null {
  if (err instanceof YtmSessionDeadError) {
    return {
      status: "session_dead",
      message: err.message,
      hint: "Dillo all'utente e fermati: la sessione YouTube Music si rinnova dalle impostazioni, non da qui. Non tentare di ripararla.",
    };
  }
  if (err instanceof YtmRateLimitError) {
    return {
      status: "rate_limited",
      message: err.message,
      hint: "YouTube Music ha limitato o bloccato le richieste: dillo all'utente e fermati. Non ritentare e non lanciare altre ricerche.",
    };
  }
  if (err instanceof YtmUsageError) {
    return { status: "usage_error", message: err.message };
  }
  if (err instanceof YtmError) {
    return { status: "error", message: err.message };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Normalizzazione dei risultati di `ytm --json` (forma di ytmusicapi)
// ---------------------------------------------------------------------------

/** Una traccia come arriva da `ytm` (search / library / history / playlist show). */
export interface YtmTrack {
  videoId: string;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number | null;
  thumbnailUrl: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function artistNames(raw: Record<string, unknown>): string[] {
  const names: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) names.push(trimmed);
      return;
    }
    const record = asRecord(value);
    if (record && typeof record.name === "string" && record.name.trim()) {
      names.push(record.name.trim());
    }
  };
  if (Array.isArray(raw.artists)) raw.artists.forEach(push);
  else push(raw.artists);
  if (names.length === 0) {
    // Un risultato di ricerca può arrivare senza artisti (o con `author`/`artist`).
    push(raw.artist);
    push(raw.author);
  }
  return [...new Set(names)];
}

/** Durata in millisecondi: `duration_seconds` se c'è, altrimenti `duration` ("3:45"). */
export function parseYtmDurationMs(
  duration: unknown,
  seconds?: unknown,
): number | null {
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  if (typeof duration !== "string") return null;
  const parts = duration
    .trim()
    .split(":")
    .map((part) => Number(part));
  if (parts.length === 0 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  const totalSeconds = parts.reduce((acc, part) => acc * 60 + part, 0);
  return Math.round(totalSeconds * 1000);
}

function thumbnailUrl(raw: Record<string, unknown>): string | null {
  const thumbnails = raw.thumbnails;
  if (!Array.isArray(thumbnails)) return null;
  const first = asRecord(thumbnails[0]);
  return first && typeof first.url === "string" && first.url.trim()
    ? first.url.trim()
    : null;
}

/** Normalizza una traccia di `ytm`; `null` se manca l'id o il titolo. */
export function normalizeYtmTrack(raw: unknown): YtmTrack | null {
  const record = asRecord(raw);
  if (!record) return null;
  const videoId =
    typeof record.videoId === "string" ? record.videoId.trim() : "";
  const title = typeof record.title === "string" ? record.title.trim() : "";
  if (!videoId || !title) return null;
  const albumRecord = asRecord(record.album);
  const album =
    albumRecord && typeof albumRecord.name === "string" && albumRecord.name.trim()
      ? albumRecord.name.trim()
      : typeof record.album === "string" && record.album.trim()
        ? record.album.trim()
        : null;
  return {
    videoId,
    title,
    artists: artistNames(record),
    album,
    durationMs: parseYtmDurationMs(record.duration, record.duration_seconds),
    thumbnailUrl: thumbnailUrl(record),
  };
}

/** Normalizza una lista di tracce, senza doppioni per `videoId`. */
export function normalizeYtmTracks(raw: unknown): YtmTrack[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: YtmTrack[] = [];
  for (const entry of raw) {
    const track = normalizeYtmTrack(entry);
    if (!track || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    out.push(track);
  }
  return out;
}

/** La lista dentro la risposta di `ytm --json` (`results`, `songs`, `history`, `tracks`). */
function extractYtmList(payload: unknown, key: string): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  const list = record?.[key];
  return Array.isArray(list) ? list : [];
}

/** Traccia normalizzata → traccia della proposta (titolo + artisti, mai l'id nudo). */
function toProposalTrack(track: YtmTrack): MediaProposalTrack {
  return {
    videoId: track.videoId,
    title: track.title,
    ...(track.artists.length > 0 ? { artists: track.artists } : {}),
  };
}

/** Una playlist trovata dalla ricerca (per collegarla come raccolta con `remotePlaylistId`). */
export interface YtmPlaylistHit {
  playlistId: string;
  title: string;
  description: string | null;
  trackCount: number | null;
}

function normalizeYtmPlaylist(raw: unknown): YtmPlaylistHit | null {
  const record = asRecord(raw);
  if (!record) return null;
  const playlistId =
    typeof record.playlistId === "string" ? record.playlistId.trim() : "";
  const title = typeof record.title === "string" ? record.title.trim() : "";
  if (!playlistId || !title) return null;
  return {
    playlistId,
    title,
    description:
      typeof record.description === "string" && record.description.trim()
        ? record.description.trim()
        : null,
    trackCount: typeof record.count === "number" ? record.count : null,
  };
}

const PLAYLIST_FILTERS = new Set<string>([
  "playlists",
  "community_playlists",
  "featured_playlists",
]);

/** Un risultato che non è un brano (album, artista): id + titolo, per non perderlo. */
function normalizeYtmOther(raw: unknown): { id: string; title: string } | null {
  const record = asRecord(raw);
  if (!record) return null;
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const id = [record.playlistId, record.browseId, record.channelId].find(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  );
  if (!title || !id) return null;
  return { id, title };
}

function describeCollectionChange(
  payload: MediaCollectionProposalPayload,
  collectionName: string | null,
): string {
  const count = payload.tracks?.length ?? 0;
  const name = payload.name ?? collectionName ?? "raccolta";
  switch (payload.operation) {
    case "create":
      return payload.remotePlaylistId
        ? `Collegare la playlist YouTube Music ${payload.remotePlaylistId} come raccolta «${name}» (${count} brani).`
        : `Creare la raccolta «${name}» su YouTube Music (${count} brani).`;
    case "update":
      return `Aggiornare la raccolta «${name}».`;
    case "delete":
      return `Cancellare la raccolta «${name}» (${count} brani persi).`;
    case "add_items":
      return `Aggiungere ${count} brani alla raccolta «${name}».`;
    case "remove_items":
      return `Togliere ${count} brani dalla raccolta «${name}».`;
  }
}

// ---------------------------------------------------------------------------
// Gli spunti del `video` (ticket 199): `media.music_proposal` in attesa
// ---------------------------------------------------------------------------

/** Uno spunto del `video` come lo legge il `musica`: i campi del payload, senza id nudi. */
export interface MusicProposalSummary {
  id: string;
  createdAt: string;
  origin: string | null;
  videoId: string | null;
  videoTitle: string | null;
  artists: string[];
  tracks: Array<{ title: string; artist: string | null; note?: string | null }>;
  note: string | null;
  chatId: string;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Gli spunti che il `video` lascia al `musica`: righe **pending** di `pending_actions`
 * dell'istanza con `action_type = media.music_proposal`. Sola lettura: la proposta resta
 * dov'è, legata alla chat del video che l'ha scritta.
 *
 * SQL grezzo come la coda del pannello (`GET /api/media/proposals`): `pending_actions` è
 * del Core e lo scoped db del plugin la espone, ma il suo schema non si importa da qui
 * (confine delle tabelle, ticket 134).
 */
function listPendingMusicProposals(
  database: HitlDatabase | undefined,
  instanceId: string,
  limit: number,
): MusicProposalSummary[] {
  const queryDb = database ?? (defaultDb as unknown as HitlDatabase);
  const rows = queryDb.all(sql`
    select id, chat_id, payload_json, created_at
    from pending_actions
    where instance_id = ${instanceId}
      and status = 'pending'
      and action_type = ${MEDIA_MUSIC_PROPOSAL_ACTION_TYPE}
    order by created_at desc, id desc
    limit ${limit}
  `) as unknown as Array<Record<string, unknown>>;

  const proposals: MusicProposalSummary[] = [];
  for (const row of rows) {
    const payload = asRecord(
      typeof row.payload_json === "string" ? safeJsonParse(row.payload_json) : null,
    );
    if (!payload) continue;
    const createdRaw = row.created_at;
    const createdMs = typeof createdRaw === "number" ? createdRaw : Number(createdRaw);
    const artists = Array.isArray(payload.artists)
      ? payload.artists
          .map((artist) => stringOrNull(artist))
          .filter((artist): artist is string => artist !== null)
      : [];
    const tracks = Array.isArray(payload.tracks)
      ? payload.tracks
          .map((entry) => {
            const track = asRecord(entry);
            const title = stringOrNull(track?.title);
            if (!track || !title) return null;
            const note = stringOrNull(track.note);
            return {
              title,
              artist: stringOrNull(track.artist),
              ...(note ? { note } : {}),
            };
          })
          .filter(
            (
              track,
            ): track is { title: string; artist: string | null; note?: string } =>
              track !== null,
          )
      : [];
    proposals.push({
      id: String(row.id),
      createdAt: Number.isFinite(createdMs)
        ? new Date(createdMs).toISOString()
        : new Date(0).toISOString(),
      origin: stringOrNull(payload.origin),
      videoId: stringOrNull(payload.videoId),
      videoTitle: stringOrNull(payload.videoTitle),
      artists,
      tracks,
      note: stringOrNull(payload.note),
      chatId: String(row.chat_id),
    });
  }
  return proposals;
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function createMusicTools(
  ctx: ToolContext,
  deps: MusicToolsDeps = {},
): CustomToolDefinition[] {
  const service = deps.service ?? defaultMediaService;
  const ytm = deps.ytm;
  const database = deps.database;

  if (!ytm) {
    throw new Error(
      "createMusicTools richiede il wrapper ytm (197): i tool del musica non hanno una sessione propria.",
    );
  }
  const ytmService: YtmService = ytm;

  /** Salva nel catalogo una traccia musicale (senza cambiare il kind di un video noto). */
  function saveToCatalog(
    instanceId: string,
    track: YtmTrack,
  ): { isNew: boolean } {
    const existing = service.getItemByVideoId(instanceId, track.videoId);
    service.upsertItem(instanceId, {
      videoId: track.videoId,
      kind: existing?.kind ?? "music",
      title: track.title,
      artists: track.artists,
      album: track.album,
      durationMs: track.durationMs,
      thumbnailUrl: track.thumbnailUrl,
    });
    return { isNew: !existing };
  }

  /**
   * Risolve le tracce di una proposta: il titolo (e gli artisti) vengono da quelli
   * espliciti o dal catalogo. Senza titolo il brano non entra in una card: la card mostra
   * titoli, non id.
   */
  function resolveProposalTracks(
    instanceId: string,
    inputs: readonly { videoId: string; title?: string; artists?: string[] }[],
  ): { tracks: MediaProposalTrack[] } | { error: string } {
    if (inputs.length > MAX_PROPOSAL_TRACKS) {
      return {
        error: `Troppi brani per una sola proposta (massimo ${MAX_PROPOSAL_TRACKS}, ne hai indicati ${inputs.length}): dividile in più proposte.`,
      };
    }
    const resolved: MediaProposalTrack[] = [];
    for (const input of inputs) {
      const videoId = input.videoId.trim();
      if (!videoId) return { error: "videoId vuoto in tracks." };
      const catalogItem = service.getItemByVideoId(instanceId, videoId);
      const title = input.title?.trim() || catalogItem?.title || "";
      if (!title) {
        return {
          error: `Il brano "${videoId}" non è nel catalogo e non ha un titolo: cercalo prima con media_search (o passa tracks[].title).`,
        };
      }
      const artists = (
        input.artists && input.artists.length > 0
          ? input.artists
          : (catalogItem?.artists ?? [])
      )
        .map((artist) => artist.trim())
        .filter((artist) => artist.length > 0);
      resolved.push({
        videoId,
        title,
        ...(artists.length > 0 ? { artists } : {}),
      });
    }
    const tracks = normalizeProposalTracks(resolved);
    if (tracks.length > MAX_PROPOSAL_TRACKS) {
      return {
        error: `Troppi brani per una sola proposta (massimo ${MAX_PROPOSAL_TRACKS}): dividile in più proposte.`,
      };
    }
    return { tracks };
  }

  function resolveCollection(
    instanceId: string,
    ref: { collectionId?: string; name?: string } | string | undefined,
  ): MediaCollection | null {
    if (typeof ref === "object" && ref !== null) {
      const id = ref.collectionId?.trim();
      if (id) return service.getCollection(instanceId, id);
      const name = ref.name?.trim().toLowerCase();
      if (name) {
        return (
          service
            .listCollections(instanceId)
            .find((collection) => collection.name.toLowerCase() === name) ??
          null
        );
      }
      return null;
    }
    const id = typeof ref === "string" ? ref.trim() : "";
    return id ? service.getCollection(instanceId, id) : null;
  }

  function collectionTracks(
    instanceId: string,
    collectionId: string,
  ): MediaProposalTrack[] {
    return service
      .listCollectionItems(instanceId, collectionId)
      .slice(0, MAX_PROPOSAL_TRACKS)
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

  return [
    {
      name: "media_search",
      label: MUSIC_TOOL_LABELS.media_search!,
      description:
        "Cerca nel catalogo YouTube Music (ytm search --json): salva i brani trovati nel catalogo dell'istanza (kind music) e li ritorna con isNew. Usa filter playlists per trovare una playlist già esistente. Se la sessione è morta (session_dead) o YouTube limita (rate_limited) fermati e dillo.",
      parameters: SearchParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof SearchParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const query = params.query.trim();
        if (!query) {
          return textResult({ status: "error", message: "Serve una query." });
        }
        const limit = Math.min(
          Math.max(Math.trunc(params.limit ?? 10), 1),
          MAX_SEARCH_LIMIT,
        );
        try {
          const raw = await ytmService.search(instanceId, query, {
            limit,
            ...(params.filter ? { filter: params.filter } : {}),
            ...(signal ? { signal } : {}),
          });
          const rawList = extractYtmList(raw, "results").slice(0, limit);
          if (params.filter && PLAYLIST_FILTERS.has(params.filter)) {
            // Le playlist non sono brani: si ritornano con il loro id, pronti per
            // `media_propose_collection` con `remotePlaylistId`.
            const playlists = rawList
              .map(normalizeYtmPlaylist)
              .filter((entry): entry is YtmPlaylistHit => entry !== null);
            return textResult({
              status: "ok",
              query,
              filter: params.filter,
              count: playlists.length,
              playlists,
              hint: "Per collegarne una: media_propose_collection con operation create e remotePlaylistId.",
            });
          }
          const tracks = normalizeYtmTracks(rawList).slice(0, limit);
          const results = tracks.map((track) => {
            const { isNew } = saveToCatalog(instanceId, track);
            return { ...track, isNew };
          });
          // Album e artisti non sono brani: si ritornano come id + titolo, senza catalogarli.
          const others = rawList
            .filter((entry) => normalizeYtmTrack(entry) === null)
            .map(normalizeYtmOther)
            .filter((entry): entry is { id: string; title: string } => entry !== null);
          return textResult({
            status: "ok",
            query,
            filter: params.filter ?? "songs",
            count: results.length,
            newCount: results.filter((entry) => entry.isNew).length,
            results,
            ...(others.length > 0 ? { others } : {}),
          });
        } catch (err) {
          const mapped = ytmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_get_library",
      label: MUSIC_TOOL_LABELS.media_get_library!,
      description:
        "Legge i brani già nella libreria di YouTube Music dell'istanza (ytm library songs --json) e li salva nel catalogo (kind music).",
      parameters: LimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof LimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = Math.min(Math.max(Math.trunc(params.limit ?? 25), 1), 100);
        try {
          const raw = await ytmService.library(instanceId, {
            limit,
            ...(signal ? { signal } : {}),
          });
          const tracks = normalizeYtmTracks(extractYtmList(raw, "songs")).slice(
            0,
            limit,
          );
          const songs = tracks.map((track) => {
            const { isNew } = saveToCatalog(instanceId, track);
            return { ...track, isNew };
          });
          return textResult({
            status: "ok",
            count: songs.length,
            newCount: songs.filter((entry) => entry.isNew).length,
            songs,
          });
        } catch (err) {
          const mapped = ytmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_get_history",
      label: MUSIC_TOOL_LABELS.media_get_history!,
      description:
        "Legge gli ascolti recenti di YouTube Music dell'istanza (ytm history --json), dal più recente. Non scrive nel catalogo.",
      parameters: LimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof LimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = Math.min(Math.max(Math.trunc(params.limit ?? 25), 1), 100);
        try {
          const raw = await ytmService.history(instanceId, {
            limit,
            ...(signal ? { signal } : {}),
          });
          const history = normalizeYtmTracks(
            extractYtmList(raw, "history"),
          ).slice(0, limit);
          return textResult({
            status: "ok",
            count: history.length,
            history,
          });
        } catch (err) {
          const mapped = ytmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_list_collections",
      label: MUSIC_TOOL_LABELS.media_list_collections!,
      description:
        "Elenca le raccolte dell'istanza (id, nome, descrizione, playlist remota collegata, numero di brani).",
      parameters: EmptyParamsSchema,
      async execute() {
        const instanceId = requireInstanceId(ctx);
        const collections = service.listCollections(instanceId).map((collection) => ({
          id: collection.id,
          name: collection.name,
          description: collection.description,
          remotePlaylistId: collection.remotePlaylistId,
          itemCount: service.listCollectionItems(instanceId, collection.id).length,
          updatedAt: collection.updatedAt,
        }));
        return textResult({
          status: "ok",
          count: collections.length,
          collections,
        });
      },
    },

    {
      name: "media_get_collection",
      label: MUSIC_TOOL_LABELS.media_get_collection!,
      description:
        "Legge una raccolta dell'istanza con i suoi brani (titoli dal catalogo). Accetta l'id (da media_list_collections) o il nome esatto.",
      parameters: GetCollectionParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GetCollectionParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const collection = resolveCollection(instanceId, params);
        if (!collection) {
          return textResult({
            status: "not_found",
            message:
              "Raccolta non trovata: usa media_list_collections per vedere id e nomi.",
          });
        }
        const items = service
          .listCollectionItems(instanceId, collection.id)
          .map((item) => {
            const entry = service.getItemByVideoId(instanceId, item.videoId);
            return {
              position: item.position,
              videoId: item.videoId,
              title: entry?.title ?? null,
              artists: entry?.artists ?? [],
              addedAt: item.addedAt,
            };
          });
        return textResult({
          status: "ok",
          collection: {
            id: collection.id,
            name: collection.name,
            description: collection.description,
            remotePlaylistId: collection.remotePlaylistId,
            createdAt: collection.createdAt,
            updatedAt: collection.updatedAt,
          },
          count: items.length,
          items,
        });
      },
    },

    {
      name: "media_list_music_proposals",
      label: MUSIC_TOOL_LABELS.media_list_music_proposals!,
      description:
        "Elenca gli spunti che il video ha lasciato per te (proposte media.music_proposal ancora in attesa): id, data, origine, video, artisti, brani e nota, con la chat del video. Sola lettura: non scrive e non conferma niente. Riprendili con media_search e le tue proposte di raccolta o like.",
      parameters: LimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof LimitParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = Math.min(Math.max(Math.trunc(params.limit ?? 25), 1), 100);
        const proposals = listPendingMusicProposals(database, instanceId, limit);
        return textResult({
          status: "ok",
          count: proposals.length,
          proposals,
        });
      },
    },

    {
      name: "media_propose_collection",
      label: MUSIC_TOOL_LABELS.media_propose_collection!,
      description:
        "Propone una modifica a una raccolta (creare, aggiornare, aggiungere, togliere, cancellare — anche collegando una playlist già esistente su YouTube Music con remotePlaylistId). È una card HITL in attesa di conferma: non scrive nulla senza conferma. La card mostra cosa cambia (titoli); una raccolta si propone con nome e descrizione.",
      parameters: ProposeCollectionParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ProposeCollectionParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const operation = params.operation as MediaCollectionOperation;
        const note = params.note?.trim() || null;

        try {
          // La raccolta locale serve a tutto tranne `create`.
          let collection: MediaCollection | null = null;
          if (operation !== "create") {
            collection = resolveCollection(instanceId, {
              ...(params.collectionId ? { collectionId: params.collectionId } : {}),
            });
            if (!collection) {
              return textResult({
                status: "not_found",
                message: params.collectionId
                  ? `Nessuna raccolta con id "${params.collectionId}": usa media_list_collections.`
                  : "Indica collectionId (da media_list_collections).",
              });
            }
          }

          // Le tracce: per delete/cancellazione la card mostra cosa si perde.
          let tracks: MediaProposalTrack[] = [];
          if (
            operation === "delete" &&
            (!params.tracks || params.tracks.length === 0)
          ) {
            tracks = collectionTracks(instanceId, collection!.id);
          } else {
            const resolvedTracks = resolveProposalTracks(
              instanceId,
              params.tracks ?? [],
            );
            if ("error" in resolvedTracks) {
              return textResult({
                status: "error",
                message: resolvedTracks.error,
              });
            }
            tracks = resolvedTracks.tracks;
          }
          if (tracks.length > MAX_PROPOSAL_TRACKS) {
            return textResult({
              status: "too_many_tracks",
              message: `Troppi brani per una proposta (massimo ${MAX_PROPOSAL_TRACKS}): dividile in più proposte.`,
            });
          }

          let name = params.name?.trim() || null;
          let description = params.description?.trim() || null;
          let remotePlaylistId = params.remotePlaylistId?.trim() || null;

          // Per update/delete il modello spesso non ripete il nome: la card mostra
          // quello vero della raccolta (QA giro 3, D3).
          if (!name && collection) name = collection.name;

          if (operation === "create") {
            if (remotePlaylistId) {
              // Playlist già esistente su YouTube Music: si legge per nome, descrizione
              // e tracce da rispecchiare nella raccolta locale.
              const shown = await ytmService.playlistShow(
                instanceId,
                remotePlaylistId,
                { limit: MAX_PROPOSAL_TRACKS, ...(signal ? { signal } : {}) },
              );
              const info = asRecord(shown) ?? {};
              if (
                !name &&
                typeof info.title === "string" &&
                info.title.trim()
              ) {
                name = info.title.trim();
              }
              if (
                !description &&
                typeof info.description === "string" &&
                info.description.trim()
              ) {
                description = info.description.trim();
              }
              if (tracks.length === 0) {
                tracks = normalizeYtmTracks(info.tracks)
                  .slice(0, MAX_PROPOSAL_TRACKS)
                  .map(toProposalTrack);
              }
            }
            if (!name) {
              return textResult({
                status: "error",
                message:
                  "Una raccolta si propone con un nome: indica name.",
              });
            }
            if (name.includes("<") || name.includes(">")) {
              return textResult({
                status: "error",
                message: "Il nome della raccolta non può contenere < o >.",
              });
            }
            if (!description) {
              return textResult({
                status: "error",
                message:
                  "Una raccolta si propone con un nome e una descrizione: indica description (a cosa serve, cosa ci mette dentro).",
              });
            }
          } else if (operation === "update") {
            if (
              !name &&
              params.description === undefined &&
              !params.privacy &&
              !remotePlaylistId
            ) {
              return textResult({
                status: "error",
                message:
                  "Cosa cambia? Indica almeno uno tra name, description, privacy, remotePlaylistId.",
              });
            }
          } else if (
            (operation === "add_items" || operation === "remove_items") &&
            tracks.length === 0
          ) {
            return textResult({
              status: "error",
              message:
                operation === "add_items"
                  ? "Nessun brano da aggiungere: indica i videoId in tracks (prima media_search)."
                  : "Nessun brano da togliere: indica i videoId in tracks.",
            });
          }

          const payload: MediaCollectionProposalPayload = {
            operation,
            ...(collection ? { collectionId: collection.id } : {}),
            ...(name ? { name } : {}),
            ...(description !== null ? { description } : {}),
            ...(params.privacy ? { privacy: params.privacy as MediaPrivacy } : {}),
            ...(remotePlaylistId ? { remotePlaylistId } : {}),
            ...(tracks.length > 0 ? { tracks } : {}),
            ...(note ? { note } : {}),
          };

          const { action, deduplicated } = proposePendingAction(
            {
              userId: ctx.userId,
              instanceId: ctx.chatInstanceId ?? null,
              proposedBy: ctx.authorId ?? ctx.userId,
              appId: ctx.appId,
              chatId: ctx.chatId,
              turnId: ctx.turnId,
              actionType: MEDIA_COLLECTION_ACTION_TYPE,
              payload,
              dedupeKey: mediaCollectionProposalDedupeKey(payload),
            },
            { database },
          );

          if (!deduplicated) ctx.emitHitlProposed(action);

          return textResult({
            status: "pending_user_confirmation",
            operation,
            actionId: action.id,
            deduplicated,
            collection: collection
              ? { id: collection.id, name: collection.name }
              : { id: null, name },
            trackCount: tracks.length,
            summary: describeCollectionChange(
              payload,
              collection?.name ?? null,
            ),
          });
        } catch (err) {
          const mapped = ytmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_propose_like",
      label: MUSIC_TOOL_LABELS.media_propose_like!,
      description:
        "Propone like o unlike su uno o più brani (card HITL in attesa di conferma): alla conferma l'handler chiama ytm e mette i brani nel catalogo. Non scrive nulla senza conferma.",
      parameters: ProposeLikeParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ProposeLikeParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const resolvedTracks = resolveProposalTracks(instanceId, params.tracks);
        if ("error" in resolvedTracks) {
          return textResult({ status: "error", message: resolvedTracks.error });
        }
        const tracks = resolvedTracks.tracks;
        if (tracks.length === 0) {
          return textResult({
            status: "error",
            message: "Nessun brano valido in tracks.",
          });
        }
        const note = params.note?.trim() || null;
        const payload: MediaLikeProposalPayload = {
          operation: params.operation,
          tracks,
          ...(note ? { note } : {}),
        };

        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,
            instanceId: ctx.chatInstanceId ?? null,
            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: MEDIA_LIKE_ACTION_TYPE,
            payload,
            dedupeKey: mediaLikeProposalDedupeKey(payload),
          },
          { database },
        );

        if (!deduplicated) ctx.emitHitlProposed(action);

        return textResult({
          status: "pending_user_confirmation",
          operation: params.operation,
          actionId: action.id,
          deduplicated,
          trackCount: tracks.length,
          summary:
            params.operation === "like"
              ? `Mettere like su ${tracks.length} brani.`
              : `Togliere il like da ${tracks.length} brani.`,
        });
      },
    },

    {
      name: "media_account_playlists",
      label: MUSIC_TOOL_LABELS.media_account_playlists!,
      description:
        "Elenca le playlist dell'account YouTube Music/YouTube (id, titolo, descrizione, privacy, numero brani, copertina, editable). Usa media_playlist_items per il contenuto.",
      parameters: AccountEmptyParamsSchema,
      async execute(_toolCallId: string, _params: unknown, signal?: AbortSignal) {
        const instanceId = requireInstanceId(ctx);
        return textResult(
          await readAccountPlaylists(ytmService, instanceId, signal),
        );
      },
    },

    {
      name: "media_account_liked_songs",
      label: MUSIC_TOOL_LABELS.media_account_liked_songs!,
      description:
        "Legge i brani piaciuti (Liked Songs) dell'account YouTube Music, senza scrivere nel catalogo locale.",
      parameters: AccountLimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountLimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = clampAccountLimit(params.limit, 50);
        try {
          const raw = await ytmService.likedSongs(instanceId, {
            limit,
            ...(signal ? { signal } : {}),
          });
          const items = normalizeAccountTracks(raw, ["tracks", "songs", "items"]).slice(0, limit);
          return textResult({ status: "ok", count: items.length, items });
        } catch (err) {
          const mapped = accountYtmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_account_history",
      label: MUSIC_TOOL_LABELS.media_account_history!,
      description:
        "Legge la cronologia ascolti di YouTube Music dell'account, dal più recente, senza scrivere nel catalogo locale.",
      parameters: AccountLimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountLimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = clampAccountLimit(params.limit, 50);
        try {
          const raw = await ytmService.history(instanceId, {
            limit,
            ...(signal ? { signal } : {}),
          });
          const items = normalizeAccountTracks(raw, ["history", "tracks", "items"]).slice(0, limit);
          return textResult({ status: "ok", count: items.length, items });
        } catch (err) {
          const mapped = accountYtmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_account_library",
      label: MUSIC_TOOL_LABELS.media_account_library!,
      description:
        "Legge la libreria dell'account YouTube Music: album, artisti e iscrizioni artisti (con eventuale filtro kind).",
      parameters: AccountLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountLibraryParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = clampAccountLimit(params.limit, 25);
        const kind = params.kind ?? "all";
        try {
          if (kind === "albums") {
            const raw = await ytmService.libraryAlbums(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            });
            const items = normalizeLibraryAlbums(raw).slice(0, limit);
            return textResult({ status: "ok", kind, count: items.length, items });
          }
          if (kind === "artists") {
            const raw = await ytmService.libraryArtists(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            });
            const items = normalizeLibraryArtists(raw).slice(0, limit);
            return textResult({ status: "ok", kind, count: items.length, items });
          }
          if (kind === "subscriptions") {
            const raw = await ytmService.subscriptions(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            });
            const items = normalizeSubscriptions(raw).slice(0, limit);
            return textResult({ status: "ok", kind, count: items.length, items });
          }
          const [albumsRaw, artistsRaw, subscriptionsRaw] = await Promise.all([
            ytmService.libraryAlbums(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            }),
            ytmService.libraryArtists(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            }),
            ytmService.subscriptions(instanceId, {
              limit,
              ...(signal ? { signal } : {}),
            }),
          ]);
          const albums = normalizeLibraryAlbums(albumsRaw).slice(0, limit);
          const artists = normalizeLibraryArtists(artistsRaw).slice(0, limit);
          const subscriptions = normalizeSubscriptions(subscriptionsRaw).slice(0, limit);
          return textResult({
            status: "ok",
            kind,
            albums,
            artists,
            subscriptions,
          });
        } catch (err) {
          const mapped = accountYtmFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_playlist_items",
      label: MUSIC_TOOL_LABELS.media_playlist_items!,
      description:
        "Legge il contenuto di una playlist dell'account YouTube Music (titolo, descrizione, privacy, brani con id, titolo, artisti, album, miniatura).",
      parameters: AccountPlaylistItemsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountPlaylistItemsParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        return textResult(
          await readPlaylistItems(
            ytmService,
            instanceId,
            params.playlistId,
            params.limit ?? 100,
            signal,
          ),
        );
      },
    },

    {
      name: "media_propose_account_playlist",
      label: MUSIC_TOOL_LABELS.media_propose_account_playlist!,
      description:
        "Propone una modifica a una playlist dell'account YouTube Music/YouTube (create, update nome/descrizione/privacy, delete, add_items, remove_items). È una card HITL: non scrive nulla senza conferma.",
      parameters: ProposeAccountPlaylistParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ProposeAccountPlaylistParamsSchema>,
        signal?: AbortSignal,
      ) {
        return textResult(
          await executeProposeAccountPlaylist(
            ctx,
            params,
            { ytm: ytmService, service, database },
            signal,
          ),
        );
      },
    },

    {
      name: "media_propose_library",
      label: MUSIC_TOOL_LABELS.media_propose_library!,
      description:
        "Propone di salvare o togliere brani dalla libreria YouTube Music, oppure di iscrivere/disiscrivere artisti. È una card HITL: non scrive nulla senza conferma.",
      parameters: ProposeAccountLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ProposeAccountLibraryParamsSchema>,
      ) {
        return textResult(
          await executeProposeAccountLibrary(ctx, params, {
            ytm: ytmService,
            service,
            database,
          }),
        );
      },
    },
  ];
}
