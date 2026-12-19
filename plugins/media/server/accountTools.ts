import { Type, type Static } from "typebox";
import { proposePendingAction, type HitlDatabase } from "@core/hitl/propose";
import type { ToolContext } from "@core/registry/types";
import {
  MAX_PROPOSAL_TRACKS,
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
  mediaAccountLibraryProposalDedupeKey,
  mediaAccountPlaylistProposalDedupeKey,
  normalizeProposalTracks,
  type MediaAccountLibraryProposalPayload,
  type MediaAccountPlaylistProposalPayload,
  type MediaCollectionOperation,
  type MediaPrivacy,
  type MediaProposalTrack,
} from "./hitlHandlers";
import {
  loadAccountPlaylists,
  normalizePlaylistDetails,
  type AccountPlaylist,
  type AccountPlaylistDetails,
} from "./account";
import type { MediaItem, MediaService } from "./mediaService";
import {
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmUnavailableError,
  YtmUsageError,
  type YtmService,
} from "./ytm";

export const ACCOUNT_LIMIT_DEFAULT = 50;
export const ACCOUNT_LIMIT_MAX = 100;

export const AccountLimitParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: ACCOUNT_LIMIT_MAX,
      description: `Numero massimo di elementi (default ${ACCOUNT_LIMIT_DEFAULT})`,
    }),
  ),
});

export const AccountEmptyParamsSchema = Type.Object({});

export const AccountPlaylistItemsParamsSchema = Type.Object({
  playlistId: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id della playlist dell'account (da media_account_playlists)",
  }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: ACCOUNT_LIMIT_MAX,
      description: "Numero massimo di brani (default 100)",
    }),
  ),
});

export const ProposeAccountPlaylistParamsSchema = Type.Object({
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
        "create (nuova playlist vuota o con tracks), update (nome/descrizione/privacy), delete, add_items, remove_items",
    },
  ),
  playlistId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 128,
      description:
        "Id della playlist dell'account (obbligatorio per update, delete, add_items, remove_items)",
    }),
  ),
  name: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description: "Nome della playlist (obbligatorio per create)",
    }),
  ),
  description: Type.Optional(
    Type.Union([Type.String({ maxLength: 2000 }), Type.Null()], {
      description: "Descrizione della playlist (null per svuotarla)",
    }),
  ),
  privacy: Type.Optional(
    Type.Union(
      [Type.Literal("PRIVATE"), Type.Literal("PUBLIC"), Type.Literal("UNLISTED")],
      { description: "Privacy della playlist YouTube (default PRIVATE)" },
    ),
  ),
  tracks: Type.Optional(
    Type.Array(
      Type.Object({
        videoId: Type.String({ minLength: 1, maxLength: 64 }),
        title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
        artists: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
      }),
      {
        maxItems: MAX_PROPOSAL_TRACKS,
        description: "Brani coinvolti (videoId dal catalogo o dalle letture account)",
      },
    ),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Perché questa modifica: una riga di contesto per la card",
    }),
  ),
});

export type ProposeAccountPlaylistParams = Static<
  typeof ProposeAccountPlaylistParamsSchema
>;

export const ProposeAccountLibraryParamsSchema = Type.Object({
  operation: Type.Union(
    [
      Type.Literal("add"),
      Type.Literal("remove"),
      Type.Literal("subscribe"),
      Type.Literal("unsubscribe"),
    ],
    {
      description:
        "add/remove (salva o toglie brani dalla libreria), subscribe/unsubscribe (iscrizione artisti)",
    },
  ),
  tracks: Type.Optional(
    Type.Array(
      Type.Object({
        videoId: Type.String({ minLength: 1, maxLength: 64 }),
        title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
        artists: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
      }),
      {
        maxItems: MAX_PROPOSAL_TRACKS,
        description: "Brani per add/remove (videoId dal catalogo o dalle letture account)",
      },
    ),
  ),
  artists: Type.Optional(
    Type.Array(
      Type.Object({
        channelId: Type.String({ minLength: 1, maxLength: 128 }),
        name: Type.Optional(Type.String({ maxLength: 200 })),
      }),
      {
        maxItems: MAX_PROPOSAL_TRACKS,
        description: "Artisti per subscribe/unsubscribe (channelId da media_account_library)",
      },
    ),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Perché questa modifica: una riga di contesto per la card",
    }),
  ),
});

export type ProposeAccountLibraryParams = Static<
  typeof ProposeAccountLibraryParamsSchema
>;

export interface AccountToolDeps {
  ytm: YtmService;
  service: MediaService;
  database?: HitlDatabase;
}

export function accountTextResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

export function requireToolInstanceId(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error(
      "ToolContext senza instanceId: l'account è di un'istanza, non di un utente.",
    );
  }
  return ctx.instanceId;
}

export function accountYtmFailure(err: unknown): Record<string, unknown> | null {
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
      hint: "YouTube Music ha limitato o bloccato le richieste: dillo all'utente e fermati. Non ritentare.",
    };
  }
  if (err instanceof YtmUnavailableError) {
    return {
      status: "unavailable",
      message: err.message,
      hint: "Questa azione su YouTube Music non e disponibile per il brano richiesto: dillo all'utente senza ritentare.",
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function clampAccountLimit(limit: number | undefined, fallback = ACCOUNT_LIMIT_DEFAULT): number {
  const value = limit ?? fallback;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), ACCOUNT_LIMIT_MAX);
}

export async function readAccountPlaylists(
  ytm: YtmService,
  instanceId: string,
  signal?: AbortSignal,
): Promise<{ status: "ok"; count: number; playlists: AccountPlaylist[] } | Record<string, unknown>> {
  try {
    // Con il conteggio di «Liked Music» (`LM`) innestato dal dettaglio (QA2 B3).
    const playlists = await loadAccountPlaylists(ytm, instanceId, signal);
    return { status: "ok", count: playlists.length, playlists };
  } catch (err) {
    const mapped = accountYtmFailure(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function readPlaylistItems(
  ytm: YtmService,
  instanceId: string,
  playlistId: string,
  limit = 100,
  signal?: AbortSignal,
): Promise<
  | {
      status: "ok";
      playlist: {
        id: string;
        title: string;
        description: string | null;
        privacy: string | null;
        trackCount: number;
      };
      count: number;
      items: AccountPlaylistDetails["items"];
    }
  | Record<string, unknown>
> {
  const trimmed = playlistId.trim();
  if (!trimmed) {
    return { status: "error", message: "Serve playlistId." };
  }
  try {
    const raw = await ytm.playlistShow(instanceId, trimmed, {
      limit: clampAccountLimit(limit, 100),
      ...(signal ? { signal } : {}),
    });
    const details = normalizePlaylistDetails(raw);
    if (!details) {
      return {
        status: "not_found",
        message: `Playlist "${trimmed}" non trovata o senza titolo.`,
      };
    }
    return {
      status: "ok",
      playlist: {
        id: details.id,
        title: details.title,
        description: details.description,
        privacy: details.privacy,
        trackCount: details.trackCount,
      },
      count: details.items.length,
      items: details.items,
    };
  } catch (err) {
    const mapped = accountYtmFailure(err);
    if (mapped) return mapped;
    throw err;
  }
}

interface ResolveTrackInput {
  videoId: string;
  title?: string;
  artists?: string[];
}

export function resolveAccountProposalTracks(
  instanceId: string,
  service: MediaService,
  inputs: readonly ResolveTrackInput[],
  fallbackByVideoId: ReadonlyMap<string, { title: string; artists: string[] }> = new Map(),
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
    const fallback = fallbackByVideoId.get(videoId);
    const title = input.title?.trim() || catalogItem?.title || fallback?.title || "";
    if (!title) {
      return {
        error: `Il brano "${videoId}" non è nel catalogo e non ha un titolo: cercalo prima con media_search (o passa tracks[].title).`,
      };
    }
    const artists = (
      input.artists && input.artists.length > 0
        ? input.artists
        : catalogItem?.artists && catalogItem.artists.length > 0
          ? catalogItem.artists
          : (fallback?.artists ?? [])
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
  if (tracks.length === 0) {
    return { error: "Nessun brano valido in tracks." };
  }
  return { tracks };
}

function describeAccountPlaylistProposal(
  payload: MediaAccountPlaylistProposalPayload,
): string {
  const count = payload.tracks?.length ?? 0;
  const label = payload.name ?? payload.playlistId ?? "playlist";
  switch (payload.operation) {
    case "create":
      return `Creare la playlist YouTube Music «${label}» (${count} brani).`;
    case "update":
      return `Aggiornare la playlist YouTube Music «${label}».`;
    case "delete":
      return `Cancellare la playlist YouTube Music «${label}» (${count} brani persi).`;
    case "add_items":
      return `Aggiungere ${count} brani alla playlist «${label}».`;
    case "remove_items":
      return `Togliere ${count} brani dalla playlist «${label}».`;
  }
}

export async function executeProposeAccountPlaylist(
  ctx: ToolContext,
  params: ProposeAccountPlaylistParams,
  deps: AccountToolDeps,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const instanceId = requireToolInstanceId(ctx);
  const operation = params.operation as MediaCollectionOperation;
  const playlistId = params.playlistId?.trim() || null;
  const note = params.note?.trim() || null;

  let remote: AccountPlaylistDetails | null = null;
  const fallback = new Map<string, { title: string; artists: string[] }>();
  if (playlistId) {
    try {
      const shown = await deps.ytm.playlistShow(instanceId, playlistId, {
        limit: MAX_PROPOSAL_TRACKS,
        ...(signal ? { signal } : {}),
      });
      remote = normalizePlaylistDetails(shown);
      for (const item of remote?.items ?? []) {
        fallback.set(item.videoId, { title: item.title, artists: item.artists });
      }
    } catch (err) {
      const mapped = accountYtmFailure(err);
      if (mapped) return mapped;
      throw err;
    }
  }

  if (operation !== "create" && !playlistId) {
    return {
      status: "error",
      message: "Indica playlistId (da media_account_playlists).",
    };
  }

  const resolvedTracks = resolveAccountProposalTracks(
    instanceId,
    deps.service,
    params.tracks ?? [],
    fallback,
  );
  if ("error" in resolvedTracks) {
    if ((params.tracks?.length ?? 0) > 0 || operation === "remove_items") {
      return { status: "error", message: resolvedTracks.error };
    }
  }
  const tracks = "error" in resolvedTracks ? [] : resolvedTracks.tracks;
  let effectiveTracks = tracks;
  if (operation === "delete" && effectiveTracks.length === 0 && remote) {
    const remoteTracks: MediaProposalTrack[] = [];
    for (const item of remote.items.slice(0, MAX_PROPOSAL_TRACKS)) {
      remoteTracks.push({
        videoId: item.videoId,
        title: item.title,
        ...(item.artists.length > 0 ? { artists: item.artists } : {}),
      });
    }
    effectiveTracks = normalizeProposalTracks(remoteTracks);
  }

  const requestedName = params.name?.trim() || null;
  const remoteName = remote?.title ?? null;
  const displayName = requestedName ?? remoteName;

  if (operation === "create") {
    if (!requestedName) {
      return { status: "error", message: "Una playlist si crea con un nome: indica name." };
    }
    if (requestedName.includes("<") || requestedName.includes(">")) {
      return { status: "error", message: "Il nome della playlist non può contenere < o >." };
    }
  } else if (operation === "update") {
    if (
      !requestedName &&
      params.description === undefined &&
      !params.privacy
    ) {
      return {
        status: "error",
        message:
          "Cosa cambia? Indica almeno uno tra name, description, privacy.",
      };
    }
  } else if (
    (operation === "add_items" || operation === "remove_items") &&
    tracks.length === 0
  ) {
    return {
      status: "error",
      message:
        operation === "add_items"
          ? "Nessun brano da aggiungere: indica i videoId in tracks."
          : "Nessun brano da togliere: indica i videoId in tracks.",
    };
  }

  const payload: MediaAccountPlaylistProposalPayload = {
    operation,
    ...(playlistId ? { playlistId } : {}),
    ...(operation === "create" ? { name: requestedName! } : {}),
    ...(operation !== "create" && displayName ? { name: displayName } : {}),
    ...(operation === "update" ? { rename: Boolean(requestedName) } : {}),
    ...(params.description !== undefined
      ? {
          description:
            params.description === null ? null : params.description,
        }
      : {}),
    ...(params.privacy ? { privacy: params.privacy as MediaPrivacy } : {}),
    ...(effectiveTracks.length > 0 ? { tracks: effectiveTracks } : {}),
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
      actionType: MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
      payload,
      dedupeKey: mediaAccountPlaylistProposalDedupeKey(payload),
    },
    { database: deps.database },
  );
  if (!deduplicated) ctx.emitHitlProposed(action);

  return {
    status: "pending_user_confirmation",
    operation,
    actionId: action.id,
    deduplicated,
    playlist: { id: playlistId, name: displayName },
    trackCount: effectiveTracks.length,
    summary: describeAccountPlaylistProposal(payload),
  };
}

export async function executeProposeAccountLibrary(
  ctx: ToolContext,
  params: ProposeAccountLibraryParams,
  deps: AccountToolDeps,
): Promise<Record<string, unknown>> {
  const instanceId = requireToolInstanceId(ctx);
  const operation = params.operation;
  const note = params.note?.trim() || null;

  const resolvedTracks = resolveAccountProposalTracks(
    instanceId,
    deps.service,
    params.tracks ?? [],
  );
  if ("error" in resolvedTracks && (params.tracks?.length ?? 0) > 0) {
    return { status: "error", message: resolvedTracks.error };
  }
  const tracks = "error" in resolvedTracks ? [] : resolvedTracks.tracks;

  const artists = (params.artists ?? [])
    .map((artist) => {
      const channelId = artist.channelId.trim();
      return {
        channelId,
        ...(artist.name?.trim() ? { name: artist.name.trim() } : {}),
      };
    })
    .filter((artist) => artist.channelId.length > 0);

  if (operation === "add" || operation === "remove") {
    if (tracks.length === 0) {
      return {
        status: "error",
        message:
          operation === "add"
            ? "Nessun brano da salvare: indica i videoId in tracks."
            : "Nessun brano da togliere: indica i videoId in tracks.",
      };
    }
  } else if (artists.length === 0) {
    return {
      status: "error",
      message: "Nessun artista: indica gli channelId in artists.",
    };
  }

  const payload: MediaAccountLibraryProposalPayload = {
    operation,
    ...(tracks.length > 0 ? { tracks } : {}),
    ...(artists.length > 0 ? { artists } : {}),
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
      actionType: MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
      payload,
      dedupeKey: mediaAccountLibraryProposalDedupeKey(payload),
    },
    { database: deps.database },
  );
  if (!deduplicated) ctx.emitHitlProposed(action);

  const summary =
    operation === "add"
      ? `Salvare ${tracks.length} brani in libreria.`
      : operation === "remove"
        ? `Togliere ${tracks.length} brani dalla libreria.`
        : operation === "subscribe"
          ? `Iscriversi a ${artists.length} artisti.`
          : `Disiscriversi da ${artists.length} artisti.`;

  return {
    status: "pending_user_confirmation",
    operation,
    actionId: action.id,
    deduplicated,
    trackCount: tracks.length,
    artistCount: artists.length,
    summary,
  };
}

/** Helper per i test: un brano del catalogo come traccia di proposta. */
export function proposalTrackFromItem(item: MediaItem): MediaProposalTrack {
  return {
    videoId: item.videoId,
    title: item.title,
    ...(item.artists.length > 0 ? { artists: item.artists } : {}),
  };
}

/** Helper per leggere facilmente un payload JSON (evita `any` sparsi nei tool). */
export function recordOf(value: unknown): Record<string, unknown> | null {
  return asRecord(value);
}
