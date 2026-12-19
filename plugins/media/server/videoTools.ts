import { Type, type Static } from "typebox";
import { proposePendingAction, type HitlDatabase } from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import {
  MEDIA_LIKE_ACTION_TYPE,
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  MAX_PROPOSAL_TRACKS,
  mediaLikeProposalDedupeKey,
  mediaMusicProposalDedupeKey,
  type MediaLikeProposalPayload,
  type MediaMusicProposalPayload,
  type MediaMusicTrack,
} from "./hitlHandlers";
import {
  MediaConflictError,
  MediaValidationError,
  mediaService as defaultMediaService,
  type MediaChannel,
  type MediaService,
} from "./mediaService";
import { transcribeVideoToWorkspace } from "./transcribe";
import {
  YtDlpError,
  YtDlpNoSubtitlesError,
  YtDlpRateLimitError,
  YtDlpSessionDeadError,
  createYtDlp,
  type YtDlpTranscriptService,
} from "./ytdlp";
import { createYtm, type YtmService } from "./ytm";
import {
  AccountEmptyParamsSchema,
  AccountLimitParamsSchema,
  AccountPlaylistItemsParamsSchema,
  ProposeAccountPlaylistParamsSchema,
  clampAccountLimit,
  executeProposeAccountPlaylist,
  readAccountPlaylists,
  readPlaylistItems,
  resolveAccountProposalTracks,
} from "./accountTools";

export { TRANSCRIPTS_DIR } from "./transcribe";

/**
 * I tool dell'agente `video` (ticket 199): canali seguiti, catalogo leggero dei video,
 * trascrizioni dai soli sottotitoli (`yt-dlp`), e la proposta al `musica`.
 *
 * Tutto è dell'**istanza** (`ctx.instanceId`): canali e catalogo vivono nelle tabelle
 * `media_*`; il transcript è un file nel workspace dell'istanza (`out/transcripts/`),
 * non testo nel contesto del turno. Le proposte HITL nascono dell'istanza della chat
 * (`ctx.chatInstanceId`) e con l'autore del turno (`ctx.authorId`), come le altre.
 */

export const VIDEO_TOOL_LABELS: Record<string, string> = {
  media_list_channels: "Elencando i canali seguiti...",
  media_add_channel: "Risolvo il canale...",
  media_remove_channel: "Rimuovo il canale...",
  media_channel_videos: "Leggo i video del canale...",
  media_transcribe: "Scarico i sottotitoli...",
  media_propose_music: "Preparo la proposta al musica...",
  media_account_playlists: "Leggo le playlist dell'account...",
  media_playlist_items: "Leggo i brani della playlist...",
  media_video_liked: "Leggo i video piaciuti...",
  media_video_watch_later: "Leggo Guarda dopo...",
  media_propose_account_playlist: "Preparo la proposta per la playlist...",
  media_propose_like: "Preparo la proposta di like...",
};


const ListChannelsParamsSchema = Type.Object({
  activeOnly: Type.Optional(Type.Boolean()),
});

const AddChannelParamsSchema = Type.Object({
  url: Type.String({
    minLength: 1,
    description:
      "URL del canale YouTube, handle (@nome o nome) oppure channel_id (UC…)",
  }),
  name: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Nome da dare al canale; se assente si usa quello proposto da YouTube",
    }),
  ),
});

const RemoveChannelParamsSchema = Type.Object({
  channelId: Type.String({
    minLength: 1,
    description: "channel_id YouTube (UC…) oppure id interno del canale in Media",
  }),
});

const ChannelVideosParamsSchema = Type.Object({
  channelId: Type.String({
    minLength: 1,
    description: "channel_id YouTube (UC…) oppure id interno del canale in Media",
  }),
  query: Type.Optional(
    Type.String({
      description:
        "Filtro opzionale sul titolo (case-insensitive) applicato prima di inserire nel catalogo: passalo quando cerchi un video preciso per non importare tutto il canale.",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 100,
      description: "Numero massimo di video da leggere dal canale (default 10, max 100)",
    }),
  ),
});

const TranscribeParamsSchema = Type.Object({
  videoId: Type.String({
    minLength: 1,
    description: "Id YouTube del video (es. dQw4w9WgXcQ)",
  }),
  langs: Type.Optional(
    Type.Array(Type.String({ minLength: 2, maxLength: 8 }), {
      description: "Lingue dei sottotitoli in ordine di preferenza (default it, en)",
    }),
  ),
});

const ProposeMusicParamsSchema = Type.Object({
  videoId: Type.String({
    minLength: 1,
    description: "Il video la cui trascrizione ha nominato l'artista o il brano",
  }),
  artists: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
    minItems: 1,
    description: "Artisti nominati nella trascrizione",
  }),
  tracks: Type.Optional(
    Type.Array(
      Type.Object({
        artist: Type.String({ minLength: 1, maxLength: 200 }),
        title: Type.String({ minLength: 1, maxLength: 300 }),
        note: Type.Optional(Type.Union([Type.String({ maxLength: 500 }), Type.Null()])),
      }),
    ),
  ),
  note: Type.Optional(
    Type.String({
      maxLength: 2000,
      description: "Perché vale la pena: contesto breve per il musica",
    }),
  ),
});

type ProposeMusicParams = Static<typeof ProposeMusicParamsSchema>;

export interface VideoToolsDeps {
  service?: MediaService;
  ytdlp?: YtDlpTranscriptService;
  ytm?: YtmService;
  /** Database del motore HITL (lo scoped db del plugin). Assente = quello di default. */
  database?: HitlDatabase;
  /** Cartella dati: i workspace stanno in `<dataDir>/workspaces/<instanceId>`. */
  dataDir?: string;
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
      "ToolContext senza instanceId: canali e trascrizioni sono di un'istanza, non di un utente.",
    );
  }
  return ctx.instanceId;
}

/** Traduce gli errori di `yt-dlp` in esiti leggibili per l'agente (mai stack trace). */
function ytdlpFailure(err: unknown): Record<string, unknown> | null {
  if (err instanceof YtDlpSessionDeadError) {
    return {
      status: "session_dead",
      message: err.message,
      hint: "Dillo all'utente e fermati: la sessione YouTube si rinnova dalle impostazioni con `bun run ytm-login`.",
    };
  }
  if (err instanceof YtDlpRateLimitError) {
    return {
      status: "rate_limited",
      message: err.message,
      hint: "Non ritentare: dillo all'utente e fermati.",
    };
  }
  if (err instanceof YtDlpNoSubtitlesError) {
    return { status: "no_subtitles", message: err.message };
  }
  if (err instanceof YtDlpError) {
    return { status: "error", message: err.message };
  }
  return null;
}

function channelSummary(channel: MediaChannel) {
  return {
    id: channel.id,
    name: channel.name,
    channelId: channel.channelId,
    url: channel.url,
    active: channel.active,
    addedAt: channel.addedAt,
  };
}

function findChannel(
  channels: readonly MediaChannel[],
  ref: string,
): MediaChannel | null {
  const wanted = ref.trim();
  if (!wanted) return null;
  return (
    channels.find((channel) => channel.channelId === wanted) ??
    channels.find((channel) => channel.id === wanted) ??
    null
  );
}

export function createVideoTools(
  ctx: ToolContext,
  deps: VideoToolsDeps = {},
): CustomToolDefinition[] {
  const service = deps.service ?? defaultMediaService;
  const ytdlp = deps.ytdlp ?? createYtDlp();
  const ytm = deps.ytm ?? createYtm();
  const database = deps.database;
  const dataDir = deps.dataDir;

  return [
    {
      name: "media_list_channels",
      label: VIDEO_TOOL_LABELS.media_list_channels!,
      description:
        "Elenca i canali YouTube seguiti dell'istanza Media (nome, channel_id, URL, attivo).",
      parameters: ListChannelsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ListChannelsParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const channels = service
          .listChannels(instanceId)
          .filter((channel) => (params.activeOnly ? channel.active : true));
        return textResult({
          count: channels.length,
          channels: channels.map(channelSummary),
        });
      },
    },

    {
      name: "media_add_channel",
      label: VIDEO_TOOL_LABELS.media_add_channel!,
      description:
        "Aggiunge un canale YouTube ai canali seguiti dell'istanza. Accetta URL, handle (@nome o nome) o channel_id (UC…): yt-dlp valida il canale e propone il nome. Rifiuta i doppioni.",
      parameters: AddChannelParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AddChannelParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        try {
          const resolved = await ytdlp.resolveChannel(params.url, signal);
          const proposedName = params.name?.trim() || resolved.name;
          const channel = service.createChannel(instanceId, {
            name: proposedName,
            channelId: resolved.channelId,
            url: resolved.url,
          });
          return textResult({
            status: "ok",
            channel: channelSummary(channel),
            message: `Canale aggiunto: ${channel.name} (${channel.channelId}).`,
          });
        } catch (err) {
          const mapped = ytdlpFailure(err);
          if (mapped) return textResult(mapped);
          if (err instanceof MediaConflictError) {
            return textResult({ status: "exists", message: err.message });
          }
          if (err instanceof MediaValidationError) {
            return textResult({ status: "error", message: err.message });
          }
          throw err;
        }
      },
    },

    {
      name: "media_remove_channel",
      label: VIDEO_TOOL_LABELS.media_remove_channel!,
      description:
        "Toglie un canale dai canali seguiti dell'istanza (channel_id YouTube o id interno). Restituisce la ricevuta del canale rimosso.",
      parameters: RemoveChannelParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RemoveChannelParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const channel = findChannel(
          service.listChannels(instanceId),
          params.channelId,
        );
        if (!channel) {
          return textResult({
            status: "not_found",
            message: `Nessun canale seguito con id "${params.channelId}".`,
          });
        }
        const removed = service.deleteChannel(instanceId, channel.id);
        return textResult({
          status: removed ? "ok" : "error",
          removed: channelSummary(channel),
          message: removed
            ? `Canale rimosso: ${channel.name} (${channel.channelId}).`
            : "Rimozione non riuscita.",
        });
      },
    },

    {
      name: "media_channel_videos",
      label: VIDEO_TOOL_LABELS.media_channel_videos!,
      description:
        "Legge il catalogo leggero (id + titolo) dei video di un canale seguito e li registra in media_items con kind video. Ritorna i video con isNew (non erano ancora nel catalogo). Se cerchi un video preciso passa `query` per non importare tutto il canale. Default limit: 10.",
      parameters: ChannelVideosParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ChannelVideosParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const channel = findChannel(
          service.listChannels(instanceId),
          params.channelId,
        );
        if (!channel) {
          return textResult({
            status: "not_found",
            message: `Nessun canale seguito con id "${params.channelId}". Aggiungilo prima con media_add_channel.`,
          });
        }
        const channelUrl =
          channel.url ?? `https://www.youtube.com/channel/${channel.channelId}`;
        try {
          const entries = await ytdlp.listChannelVideos(
            channelUrl,
            params.limit ?? 10,
            signal,
          );
          const needle = params.query?.trim().toLowerCase() ?? "";
          const filtered = needle
            ? entries.filter((entry) => entry.title.toLowerCase().includes(needle))
            : entries;
          const videos = filtered.map((entry) => {
            const existing = service.getItemByVideoId(
              instanceId,
              entry.videoId,
            );
            service.upsertItem(instanceId, {
              videoId: entry.videoId,
              kind: "video",
              title: entry.title,
              channelTitle: channel.name,
            });
            return {
              videoId: entry.videoId,
              title: entry.title,
              isNew: !existing,
            };
          });
          const newCount = videos.filter((video) => video.isNew).length;
          return textResult({
            status: "ok",
            channel: { id: channel.id, channelId: channel.channelId, name: channel.name },
            count: videos.length,
            newCount,
            videos,
          });
        } catch (err) {
          const mapped = ytdlpFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_transcribe",
      label: VIDEO_TOOL_LABELS.media_transcribe!,
      description:
        "Scarica i SOLI sottotitoli (it/en, mai audio o video) di un video con yt-dlp, li pulisce in markdown e li salva in out/transcripts/<videoId>.md nel workspace dell'istanza. Ritorna il path e i metadati, non il testo: leggere il file e riassumere in chat. Se YouTube blocca (429/gating) ritorna rate_limited: fermarsi.",
      parameters: TranscribeParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof TranscribeParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        try {
          // Stessa funzione della rotta del pannello Video: niente logica duplicata.
          const transcript = await transcribeVideoToWorkspace({
            ytdlp,
            service,
            instanceId,
            videoId: params.videoId,
            ...(params.langs ? { langs: params.langs } : {}),
            ...(signal ? { signal } : {}),
            ...(dataDir !== undefined ? { dataDir } : {}),
          });

          return textResult({
            status: "ok",
            videoId: transcript.videoId,
            title: transcript.title,
            channelTitle: transcript.channelTitle,
            language: transcript.language,
            path: transcript.path,
            lines: transcript.lines,
            chars: transcript.chars,
            message: `Trascrizione salvata in ${transcript.path} (${transcript.chars} caratteri). Leggi il file e riassumi in chat: non incollarlo.`,
          });
        } catch (err) {
          const mapped = ytdlpFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_propose_music",
      label: VIDEO_TOOL_LABELS.media_propose_music!,
      description:
        "Scrive una proposta HITL per l'agente musica (origin: video): artisti e brani nominati in una trascrizione. Non scrive nulla in raccolte o like: la proposta resta in attesa di conferma e il musica la riprende.",
      parameters: ProposeMusicParamsSchema,
      async execute(_toolCallId: string, params: ProposeMusicParams) {
        const instanceId = requireInstanceId(ctx);
        const artists = params.artists
          .map((artist) => artist.trim())
          .filter((artist) => artist.length > 0);
        if (artists.length === 0) {
          return textResult({
            status: "error",
            message: "Serve almeno un artista nominato nella trascrizione.",
          });
        }
        const tracks: MediaMusicTrack[] = (params.tracks ?? [])
          .map((track) => ({
            artist: track.artist.trim(),
            title: track.title.trim(),
            ...(track.note !== undefined ? { note: track.note } : {}),
          }))
          .filter((track) => track.artist.length > 0 && track.title.length > 0);

        const item = service.getItemByVideoId(instanceId, params.videoId);
        const payload: MediaMusicProposalPayload = {
          origin: "video",
          videoId: params.videoId.trim(),
          videoTitle: item?.title ?? null,
          artists,
          ...(tracks.length > 0 ? { tracks } : {}),
          note: params.note?.trim() || null,
        };

        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,
            instanceId: ctx.chatInstanceId ?? null,
            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
            payload,
            dedupeKey: mediaMusicProposalDedupeKey(payload),
          },
          { database },
        );

        if (!deduplicated) ctx.emitHitlProposed(action);

        return textResult({
          status: "pending_user_confirmation",
          origin: "video",
          actionId: action.id,
          deduplicated,
          summary: `Proposta al musica in attesa di conferma: ${artists.join(", ")}${tracks.length > 0 ? ` (${tracks.length} brani)` : ""}.`,
        });
      },
    },

    {
      name: "media_account_playlists",
      label: VIDEO_TOOL_LABELS.media_account_playlists!,
      description:
        "Elenca le playlist dell'account YouTube/YouTube Music (id, titolo, descrizione, privacy, numero brani, copertina, editable).",
      parameters: AccountEmptyParamsSchema,
      async execute(_toolCallId: string, _params: unknown, signal?: AbortSignal) {
        const instanceId = requireInstanceId(ctx);
        return textResult(await readAccountPlaylists(ytm, instanceId, signal));
      },
    },

    {
      name: "media_playlist_items",
      label: VIDEO_TOOL_LABELS.media_playlist_items!,
      description:
        "Legge il contenuto di una playlist dell'account YouTube (video con id, titolo, artisti, miniatura).",
      parameters: AccountPlaylistItemsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountPlaylistItemsParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        return textResult(
          await readPlaylistItems(
            ytm,
            instanceId,
            params.playlistId,
            params.limit ?? 100,
            signal,
          ),
        );
      },
    },

    {
      name: "media_video_liked",
      label: VIDEO_TOOL_LABELS.media_video_liked!,
      description:
        "Legge i video piaciuti (playlist LL) dell'account YouTube, con i cookie della sessione.",
      parameters: AccountLimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountLimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = clampAccountLimit(params.limit, 50);
        try {
          const items = await ytdlp.accountPlaylist(instanceId, "LL", {
            limit,
            ...(signal ? { signal } : {}),
          });
          return textResult({ status: "ok", count: items.length, items });
        } catch (err) {
          const mapped = ytdlpFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_video_watch_later",
      label: VIDEO_TOOL_LABELS.media_video_watch_later!,
      description:
        "Legge Guarda dopo (playlist WL) dell'account YouTube, con i cookie della sessione.",
      parameters: AccountLimitParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AccountLimitParamsSchema>,
        signal?: AbortSignal,
      ) {
        const instanceId = requireInstanceId(ctx);
        const limit = clampAccountLimit(params.limit, 50);
        try {
          const items = await ytdlp.accountPlaylist(instanceId, "WL", {
            limit,
            ...(signal ? { signal } : {}),
          });
          return textResult({ status: "ok", count: items.length, items });
        } catch (err) {
          const mapped = ytdlpFailure(err);
          if (mapped) return textResult(mapped);
          throw err;
        }
      },
    },

    {
      name: "media_propose_account_playlist",
      label: VIDEO_TOOL_LABELS.media_propose_account_playlist!,
      description:
        "Propone una modifica a una playlist dell'account YouTube (create, update nome/descrizione/privacy, delete, add_items, remove_items). È una card HITL: non scrive nulla senza conferma.",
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
            { ytm, service, database },
            signal,
          ),
        );
      },
    },

    {
      name: "media_propose_like",
      label: VIDEO_TOOL_LABELS.media_propose_like!,
      description:
        "Propone like o unlike su uno o più video YouTube (card HITL in attesa di conferma). Alla conferma l'handler chiama ytm rate_song. Non scrive nulla senza conferma.",
      parameters: Type.Object({
        operation: Type.Union([Type.Literal("like"), Type.Literal("unlike")], {
          description: "like oppure unlike",
        }),
        tracks: Type.Array(
          Type.Object({
            videoId: Type.String({ minLength: 1, maxLength: 64 }),
            title: Type.Optional(
              Type.String({ minLength: 1, maxLength: 300 }),
            ),
            artists: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
          }),
          { minItems: 1, maxItems: MAX_PROPOSAL_TRACKS },
        ),
        note: Type.Optional(
          Type.String({
            maxLength: 2000,
            description: "Perché questi like: una riga di contesto per la card",
          }),
        ),
      }),
      async execute(
        _toolCallId: string,
        params: {
          operation: "like" | "unlike";
          tracks: Array<{ videoId: string; title?: string; artists?: string[] }>;
          note?: string;
        },
      ) {
        const instanceId = requireInstanceId(ctx);
        const resolved = resolveAccountProposalTracks(
          instanceId,
          service,
          params.tracks,
        );
        if ("error" in resolved) {
          return textResult({ status: "error", message: resolved.error });
        }
        const tracks = resolved.tracks;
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
              ? `Mettere like su ${tracks.length} video.`
              : `Togliere il like da ${tracks.length} video.`,
        });
      },
    },
  ];
}
