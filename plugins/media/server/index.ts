import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import type { HitlDatabase } from "@core/hitl/propose";
import { jsonError } from "@core/http/errors";
import {
  createInstanceResolver,
  requestInstanceId,
  type InstanceResolver,
} from "@core/instances";
import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import type { PluginSecretReader } from "@core/secrets/service";
import { workspaceDirFor } from "@core/workspace/paths";
import { mediaCapabilities } from "../capabilities";
import {
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  createMediaHitlHandlers,
} from "./hitlHandlers";
import {
  MediaConflictError,
  MediaValidationError,
  createMediaService,
  type MediaDatabase,
  type MediaKind,
} from "./mediaService";
import { mediaSchema } from "./schema";
import { createMusicTools, MUSIC_TOOL_LABELS } from "./musicTools";
import { createVideoTools, VIDEO_TOOL_LABELS } from "./videoTools";
import {
  LIKED_MUSIC_PLAYLIST_ID,
  loadAccountPlaylists,
  normalizeAccountPlaylists,
  normalizeAccountTracks,
  normalizeSubscriptions,
  playlistTrackCount,
  withPlaylistTrackCount,
} from "./account";
import {
  transcribeVideoToWorkspace,
  transcriptFileExists,
  transcriptRelativePath,
} from "./transcribe";
import {
  YtDlpError,
  YtDlpNoSubtitlesError,
  YtDlpRateLimitError,
  YtDlpSessionDeadError,
  YtDlpUnavailableError,
  createYtDlp,
  type YtDlpOptions,
} from "./ytdlp";
import {
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmUsageError,
  createYtm,
  type YtmOptions,
} from "./ytm";

const VIDEO_SYSTEM_PROMPT = `Sei Video, l'agente dei video del plugin Media.

Cosa fai:
- Tieni i canali YouTube seguiti dell'istanza: media_list_channels, media_add_channel (basta l'URL o l'handle (@nome): il channel_id e il nome li valida e propone il tool), media_remove_channel.
- Leggi il catalogo leggero di un canale con media_channel_videos (solo id e titolo, default 10): se cerchi un video preciso passa query per non importare tutto il canale; solo i video corrispondenti entrano nel catalogo Media come kind video.
- Trascrivi un video con media_transcribe: solo sottotitoli (italiano e inglese), mai audio o video. La trascrizione finisce in un file nel workspace (out/transcripts/<videoId>.md): non incollarla in chat, leggila e riassumi in chat i punti principali. Se l'utente vuole conservarla, puoi salvare un .md dedicato nel workspace (out/).
- Hai accesso all'account YouTube dell'istanza (la stessa sessione cookies di YouTube Music): leggi playlist e brani con media_account_playlists e media_playlist_items, i video piaciuti con media_video_liked, Guarda dopo con media_video_watch_later. Usa i tool account per i dati dell'account.
- Per ogni scrittura sull'account (creare/modificare/cancellare playlist, aggiungere/togliere video) proponi una card HITL con media_propose_account_playlist: non scrivere mai direttamente. Alla conferma l'handler esegue e riporta la ricevuta; all'annulla non si scrive nulla.
- I like/unlike NON sono un'azione del video: il like del wrapper scrive sui Liked Songs di YouTube Music (non sui «Piaciuti nei video» di YouTube, che restano di sola lettura con media_video_liked). Se l'utente chiede di mettere mi piace a un video, dilli che da qui non si può e non proporre card: il like dei video si gestisce su YouTube.
- Quando la trascrizione nomina un artista o un brano, scrivi una proposta al musica con media_propose_music (origin: video): la proposta resta in attesa di conferma e il musica la riprende. Non scrivere mai raccolte, like o playlist direttamente.

Limiti:
- La sessione YouTube/YouTube Music è condivisa con il musica: se manca o è morta (session_dead) dillo all'utente e fermati, rinnovala con \`bun run ytm-login\`. Non chiedere né usare cookie o comandi.
- Solo sottotitoli: mai scaricare audio o video, mai ffmpeg.
- Se YouTube blocca o ritarda (429, gating anti-bot) il tool risponde rate_limited: dillo all'utente e fermati, senza ritentare in loop. Lo stesso se un video non ha sottotitoli (no_subtitles): saltalo e dillo.
- Non stampare né dire dati dell'account (nome, email, cookie, header, id di sessione), nemmeno in un errore.
- I video del canale sono solo id e titolo: per sapere cosa dice un video serve la trascrizione.
- Non inventare dati: se un video non è nel catalogo o non ha sottotitoli, dillo.
- Non esegui comandi (niente shell): leggi e scrivi file nel workspace, e basta.

Rispondi in italiano, conciso.`;

const MUSICA_SYSTEM_PROMPT = `Sei Musica, l'agente della musica del plugin Media (YouTube Music).

Cosa fai:
- Cerchi nel catalogo YouTube Music con media_search (i brani trovati entrano nel catalogo dell'istanza come kind music) e leggi quello che l'utente ha già: media_get_library (brani in libreria), media_get_history (ascolti recenti), media_list_collections e media_get_collection (le raccolte dell'istanza).
- Hai accesso all'account YouTube Music: media_account_playlists, media_account_liked_songs, media_account_history, media_account_library (album, artisti, iscrizioni) e media_playlist_items leggono la tua libreria remota anche se il catalogo locale è vuoto. Usa i tool account per i dati dell'account, con cache breve.
- Proponi, non scrivi mai: media_propose_collection (creare, aggiornare, aggiungere, togliere, cancellare una raccolta — anche collegando una playlist già esistente su YouTube Music con remotePlaylistId), media_propose_account_playlist (CRUD su una playlist dell'account YouTube Music/YouTube), media_propose_library (salvare/togliere brani dalla libreria, iscrivere/disiscrivere artisti) e media_propose_like (like / unlike). Ogni modifica è una card in attesa di conferma: non hai nessun tool che scrive sull'account. Per ogni scrittura proponi la card.
- La card mostra cosa cambia, con i titoli: prima di proporre, cerca i brani con media_search (o leggili dalla libreria) così titoli e artisti sono nel catalogo.
- Una raccolta si propone con un nome e una descrizione (a cosa serve, cosa ci mette dentro). I distruttivi — togliere brani, cancellare una raccolta, togliere un like — si propongono una volta sola: sono già confermati dalla card; dopo la conferma riporti la ricevuta di cosa è stato fatto.
- Leggi gli spunti che il video lascia per te con media_list_music_proposals (le proposte media.music_proposal ancora in attesa): sono spunti, riprendili e proponi tu la raccolta o i like.

Limiti (non si negoziano):
- Sessione YouTube Music morta (session_dead): dillo all'utente, fermati e rimanda alle impostazioni, dove si rinnova. Non tentare di ripararla, non chiedere né usare cookie, porte di debug o comandi.
- Rate limit o blocco anti-bot (rate_limited): dillo all'utente e fermati. Non ritentare in loop e non lanciare ricerche in parallelo: la coda è del wrapper.
- In libreria YouTube Music si salvano solo brani audio: non proporre di salvare in libreria un video musicale (per i video proponi playlist o like).
- Non stampare né dire dati dell'account: nome, email, cookie, header, id di sessione. Nemmeno in un errore.
- Non inventare brani, artisti o raccolte: quello che non è nel catalogo o nei tool va detto.
- Rispondi in italiano, conciso, senza emoji.`;

const CollectionCreateSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200 }),
    description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    remotePlaylistId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const CollectionPatchSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    remotePlaylistId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);

const CollectionItemCreateSchema = Type.Object(
  {
    videoId: Type.String({ minLength: 1 }),
    position: Type.Optional(Type.Number({ minimum: 0 })),
  },
  { additionalProperties: false },
);

const ChannelCreateSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200 }),
    channelId: Type.String({ minLength: 1 }),
    url: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    active: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/**
 * Aggiunta di un canale da URL o handle (pannello Video, ticket 200): il `channelId` e il
 * nome li risolve `yt-dlp`, come fa il tool `media_add_channel`. Il corpo con `channelId`
 * resta la via diretta (CLI, test, import).
 */
const ChannelResolveSchema = Type.Object(
  {
    url: Type.String({ minLength: 1, maxLength: 500 }),
    name: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

const ChannelPatchSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    channelId: Type.Optional(Type.String({ minLength: 1 })),
    url: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    active: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const VALID_KINDS = new Set(["music", "video"]);

/** Una proposta Media in attesa, come la legge il pannello (coda delle proposte). */
export interface MediaProposalQueueItem {
  id: string;
  chatId: string;
  actionType: string;
  payload: unknown;
  createdAt: string;
  /**
   * Da quale agente arriva la proposta: l'`origin` del payload quando c'è (le proposte
   * `media.music_proposal` arrivano dal `video`), altrimenti `null`.
   */
  originAgent: string | null;
}

export interface CreateMediaBackendAppOptions {
  db?: MediaDatabase;
  /** Risolve l'istanza di una rotta (`?instance=` o istanza di default dell'utente). */
  resolveInstance?: InstanceResolver;
  /** Cartella dati (dove stanno i workspace delle istanze). Default: `DATA_DIR`. */
  dataDir?: string;
  /** Opzioni del wrapper `yt-dlp` (comando, delay anti-ban, runner finto nei test). */
  ytdlp?: YtDlpOptions;
  /** Lettore dei segreti d'istanza passato dal Core (ticket 208). */
  getSecret?: PluginSecretReader;
  /** Opzioni del wrapper `ytm` (comando, runner finto, timeout). */
  ytm?: YtmOptions;
}

/**
 * Ruolo dell'utente nell'istanza (SQL grezzo: `instance_members` è del Core e lo scoped
 * db del plugin non la espone fra le sue tabelle; qui serve solo il ruolo).
 */
function instanceRole(
  database: MediaDatabase,
  instanceId: string,
  userId: string,
): string | null {
  try {
    const row = database.get(
      sql`select role from instance_members where instance_id = ${instanceId} and user_id = ${userId}`,
    ) as unknown;
    if (typeof row === "string") return row;
    if (Array.isArray(row)) {
      return typeof row[0] === "string" ? row[0] : null;
    }
    if (row && typeof row === "object") {
      const role = (row as { role?: unknown }).role;
      return typeof role === "string" ? role : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function createMediaBackendApp(
  options: CreateMediaBackendAppOptions = {},
): RegisteredBackendApp {
  const database = options.db ?? defaultDb;
  const service = createMediaService({ db: options.db });
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(options.db ?? defaultDb);
  const ytdlp = createYtDlp({
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
    ...(options.getSecret ? { getSecret: options.getSecret } : {}),
    ...(options.ytdlp ?? {}),
  });
  const ytm = createYtm({
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
    ...(options.getSecret ? { getSecret: options.getSecret } : {}),
    ...(options.ytm ?? {}),
  });
  const hitlDatabase = options.db as unknown as HitlDatabase | undefined;

  const videoAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "video",
    name: "Video",
    systemPrompt: VIDEO_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "media_list_channels",
      "media_add_channel",
      "media_remove_channel",
      "media_channel_videos",
      "media_transcribe",
      "media_propose_music",
      "media_account_playlists",
      "media_playlist_items",
      "media_video_liked",
      "media_video_watch_later",
      "media_propose_account_playlist",
    ],
    // File sì (legge la trascrizione, salva note in out/), comandi no: yt-dlp lo chiama
    // il plugin, non il sandbox. Le skill sono in sola lettura.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    toolLabels: VIDEO_TOOL_LABELS,
    createTools: (ctx) =>
      createVideoTools(ctx, {
        service,
        ytdlp,
        ytm,
        database: hitlDatabase,
        dataDir: options.dataDir,
      }),
  };

  const musicAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "musica",
    name: "Musica",
    systemPrompt: MUSICA_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "media_search",
      "media_get_library",
      "media_get_history",
      "media_list_collections",
      "media_get_collection",
      "media_list_music_proposals",
      "media_propose_collection",
      "media_propose_like",
      "media_account_playlists",
      "media_account_liked_songs",
      "media_account_history",
      "media_account_library",
      "media_playlist_items",
      "media_propose_account_playlist",
      "media_propose_library",
    ],
    // Nessun file e nessun comando: tutto quello che sa fare passa dai suoi tool (ytm lo
    // chiama il plugin, alla conferma della card). Le regole della skill sono nel prompt.
    toolbox: { workspace: false, sandbox: false, skills: "off" },
    toolLabels: MUSIC_TOOL_LABELS,
    createTools: (ctx) =>
      createMusicTools(ctx, {
        service,
        ytm,
        database: hitlDatabase,
      }),
  };

  return defineBackendApp({
    id: "media",
    capabilities: mediaCapabilities,
    schema: mediaSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: {
      musica: musicAgent,
      video: videoAgent,
    },
    // Gli handler delle proposte `media.collection` / `media.like` chiamano `ytm` (197) alla
    // conferma: hanno bisogno dello stesso wrapper (e dello stesso service) dell'app.
    hitlHandlers: createMediaHitlHandlers({ service, ytm }),
    secrets: [{ key: "session", label: "Sessione YouTube Music" }],

    mountRoutes(api: Hono<AppEnv>) {
      const readBody = async (c: Parameters<typeof jsonError>[0]) => {
        try {
          return await c.req.json();
        } catch {
          return undefined;
        }
      };

      // ---------------------------------------------------------------------
      // Sessione YouTube Music (solo titolare; il valore del segreto non esce mai)
      // ---------------------------------------------------------------------

      // GET /api/media/ytm/status?instance= — viva/morta + data + comando per rinnovare
      api.get("/media/ytm/status", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "media", resolveInstance);
        if (instanceRole(database, instanceId, user.id) !== "owner") {
          return jsonError(
            c,
            "FORBIDDEN",
            "Solo il titolare può vedere lo stato della sessione YouTube Music",
            403,
          );
        }
        return c.json(await ytm.doctor(instanceId));
      });

      // ---------------------------------------------------------------------
      // Account YouTube / YouTube Music (stessi cookie del segreto `session`)
      // ---------------------------------------------------------------------

      const parseAccountLimit = (
        c: Parameters<typeof jsonError>[0],
        fallback = 50,
      ): number | Response => {
        const raw = c.req.query("limit");
        if (raw === undefined) return fallback;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
          return jsonError(c, "VALIDATION", "Parametro limit non valido", 400);
        }
        return Math.min(parsed, 100);
      };

      const accountSessionFailure = (
        c: Parameters<typeof jsonError>[0],
        err: unknown,
      ): Response | null => {
        if (err instanceof YtmSessionDeadError) {
          const absent = /non impostata/i.test(err.message);
          return c.json(
            {
              code: absent ? "SESSION_ABSENT" : "SESSION_DEAD",
              message: err.message,
            },
            409,
          );
        }
        if (err instanceof YtDlpSessionDeadError) {
          return c.json(
            {
              code: err.state === "assente" ? "SESSION_ABSENT" : "SESSION_DEAD",
              message: err.message,
            },
            409,
          );
        }
        if (err instanceof YtmRateLimitError || err instanceof YtDlpRateLimitError) {
          return jsonError(c, "RATE_LIMITED", err.message, 429);
        }
        if (err instanceof YtmUsageError) {
          return jsonError(c, "VALIDATION", err.message, 400);
        }
        if (err instanceof YtmError || err instanceof YtDlpError) {
          return jsonError(c, "AGENT_ERROR", err.message, 502);
        }
        return null;
      };

      // GET /api/media/account?instance= — stato sessione musica e video
      api.get("/media/account", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const doctor = await ytm.doctor(instanceId);
        const musicState: "viva" | "morta" | "assente" =
          doctor.state === "viva"
            ? "viva"
            : doctor.state === "assente"
              ? "assente"
              : "morta";
        let accountName: string | null = null;
        if (musicState === "viva") {
          try {
            accountName = (
              await ytm.accountInfo(instanceId, c.req.raw.signal)
            ).accountName;
          } catch {
            accountName = null;
          }
        }
        const videoStatus = await ytdlp.videoAccountStatus(instanceId);
        return c.json({
          music: {
            connected: musicState === "viva",
            state: musicState,
            accountName,
          },
          video: {
            connected: videoStatus.state === "viva",
            state: videoStatus.state,
          },
        });
      });

      // GET /api/media/account/playlists?instance= — playlist account (YTM + YouTube)
      api.get("/media/account/playlists", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        try {
          // `loadAccountPlaylists` innesta il conteggio di «Liked Music» (`LM`), che il
          // feed `playlist list` non espone (QA2 B3).
          const playlists = await loadAccountPlaylists(
            ytm,
            instanceId,
            c.req.raw.signal,
          );
          return c.json({ playlists });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // GET /api/media/account/liked-songs?instance=&limit=50
      api.get("/media/account/liked-songs", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const limit = parseAccountLimit(c, 50);
        if (typeof limit !== "number") return limit;
        try {
          const raw = await ytm.likedSongs(instanceId, {
            limit,
            signal: c.req.raw.signal,
          });
          const items = normalizeAccountTracks(raw, ["tracks", "songs", "items"]).slice(
            0,
            limit,
          );
          return c.json({ items });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // GET /api/media/account/history?instance=&limit=50
      api.get("/media/account/history", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const limit = parseAccountLimit(c, 50);
        if (typeof limit !== "number") return limit;
        try {
          const raw = await ytm.history(instanceId, {
            limit,
            signal: c.req.raw.signal,
          });
          const items = normalizeAccountTracks(raw, ["history", "tracks", "items"]).slice(
            0,
            limit,
          );
          return c.json({ items });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // GET /api/media/account/subscriptions?instance=
      api.get("/media/account/subscriptions", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const limit = parseAccountLimit(c, 100);
        if (typeof limit !== "number") return limit;
        try {
          const raw = await ytm.subscriptions(instanceId, {
            limit,
            signal: c.req.raw.signal,
          });
          const items = normalizeSubscriptions(raw).slice(0, limit);
          return c.json({ items });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // GET /api/media/account/video/liked?instance=&limit=50 — playlist LL
      api.get("/media/account/video/liked", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const limit = parseAccountLimit(c, 50);
        if (typeof limit !== "number") return limit;
        try {
          const items = await ytdlp.accountPlaylist(instanceId, "LL", {
            limit,
            signal: c.req.raw.signal,
          });
          return c.json({ items });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // GET /api/media/account/video/watch-later?instance=&limit=50 — playlist WL
      api.get("/media/account/video/watch-later", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const limit = parseAccountLimit(c, 50);
        if (typeof limit !== "number") return limit;
        try {
          const items = await ytdlp.accountPlaylist(instanceId, "WL", {
            limit,
            signal: c.req.raw.signal,
          });
          return c.json({ items });
        } catch (err) {
          const response = accountSessionFailure(c, err);
          if (response) return response;
          throw err;
        }
      });

      // ---------------------------------------------------------------------
      // Catalogo (sola lettura)
      // ---------------------------------------------------------------------

      // GET /api/media/items?kind=music|video&q=&limit=
      api.get("/media/items", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const rawKind = c.req.query("kind");
        if (rawKind !== undefined && !VALID_KINDS.has(rawKind)) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro kind non valido (attesi: music, video)",
            400,
          );
        }
        const rawLimit = c.req.query("limit");
        let limit: number | undefined;
        if (rawLimit !== undefined) {
          const parsed = Number(rawLimit);
          if (!Number.isFinite(parsed) || parsed <= 0) {
            return jsonError(
              c,
              "VALIDATION",
              "Parametro limit non valido",
              400,
            );
          }
          limit = Math.floor(parsed);
        }
        return c.json(
          service.listItems(instanceId, {
            kind: rawKind as MediaKind | undefined,
            q: c.req.query("q"),
            limit,
          }),
        );
      });

      // GET /api/media/items/:videoId
      api.get("/media/items/:videoId", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const item = service.getItemByVideoId(
          instanceId,
          c.req.param("videoId"),
        );
        if (!item) {
          return jsonError(c, "NOT_FOUND", "Elemento non trovato", 404);
        }
        return c.json(item);
      });

      // ---------------------------------------------------------------------
      // Raccolte
      // ---------------------------------------------------------------------

      // GET /api/media/collections
      api.get("/media/collections", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        return c.json(service.listCollections(instanceId));
      });

      // POST /api/media/collections
      api.post("/media/collections", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const body = await readBody(c);
        if (body === undefined || !Value.Check(CollectionCreateSchema, body)) {
          return jsonError(c, "VALIDATION", "Dati raccolta non validi", 400);
        }
        try {
          const created = service.createCollection(instanceId, body);
          return c.json(created, 201);
        } catch (err) {
          if (err instanceof MediaValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // GET /api/media/collections/:id
      api.get("/media/collections/:id", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const collection = service.getCollection(
          instanceId,
          c.req.param("id"),
        );
        if (!collection) {
          return jsonError(c, "NOT_FOUND", "Raccolta non trovata", 404);
        }
        return c.json(collection);
      });

      // PATCH /api/media/collections/:id
      api.patch("/media/collections/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const body = await readBody(c);
        if (body === undefined || !Value.Check(CollectionPatchSchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Dati aggiornamento raccolta non validi",
            400,
          );
        }
        try {
          const updated = service.updateCollection(
            instanceId,
            c.req.param("id"),
            body,
          );
          if (!updated) {
            return jsonError(c, "NOT_FOUND", "Raccolta non trovata", 404);
          }
          return c.json(updated);
        } catch (err) {
          if (err instanceof MediaValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // DELETE /api/media/collections/:id
      api.delete("/media/collections/:id", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const removed = service.deleteCollection(
          instanceId,
          c.req.param("id"),
        );
        if (!removed) {
          return jsonError(c, "NOT_FOUND", "Raccolta non trovata", 404);
        }
        return c.json({ ok: true });
      });

      // GET /api/media/collections/:id/items
      api.get("/media/collections/:id/items", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const collection = service.getCollection(
          instanceId,
          c.req.param("id"),
        );
        if (!collection) {
          return jsonError(c, "NOT_FOUND", "Raccolta non trovata", 404);
        }
        return c.json(
          service.listCollectionItems(instanceId, collection.id),
        );
      });

      // POST /api/media/collections/:id/items
      api.post("/media/collections/:id/items", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const body = await readBody(c);
        if (body === undefined || !Value.Check(CollectionItemCreateSchema, body)) {
          return jsonError(c, "VALIDATION", "Dati elemento non validi", 400);
        }
        try {
          const item = service.addCollectionItem(
            instanceId,
            c.req.param("id"),
            body,
          );
          if (!item) {
            return jsonError(c, "NOT_FOUND", "Raccolta non trovata", 404);
          }
          return c.json(item, 201);
        } catch (err) {
          if (err instanceof MediaValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // DELETE /api/media/collections/:id/items/:videoId
      api.delete("/media/collections/:id/items/:videoId", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const removed = service.removeCollectionItem(
          instanceId,
          c.req.param("id"),
          c.req.param("videoId"),
        );
        if (!removed) {
          return jsonError(c, "NOT_FOUND", "Elemento non trovato", 404);
        }
        return c.json({ ok: true });
      });

      // ---------------------------------------------------------------------
      // Coda delle proposte e video del pannello (ticket 200)
      // ---------------------------------------------------------------------

      // GET /api/media/proposals?instance= — le proposte in attesa dell'istanza
      // (`pending_actions`), stessa fonte della card HITL in chat: create/aggiungi/togli
      // raccolta e like/unlike, più gli spunti che il `video` lascia al `musica`
      // (`media.music_proposal`, legati alla chat del video). Nessuna duplicazione: si legge
      // la tabella del motore.
      api.get("/media/proposals", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const rows = database.all(sql`
          select id, chat_id, action_type, payload_json, created_at
          from pending_actions
          where instance_id = ${instanceId}
            and status = 'pending'
            and action_type in (${MEDIA_COLLECTION_ACTION_TYPE}, ${MEDIA_LIKE_ACTION_TYPE}, ${MEDIA_MUSIC_PROPOSAL_ACTION_TYPE}, ${MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE}, ${MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE})
          order by created_at desc, id desc
        `) as unknown as Array<Record<string, unknown>>;
        const proposals: MediaProposalQueueItem[] = rows.map((row) => {
          let payload: unknown = null;
          const rawPayload = row.payload_json;
          if (typeof rawPayload === "string") {
            try {
              payload = JSON.parse(rawPayload);
            } catch {
              payload = null;
            }
          }
          const createdRaw = row.created_at;
          const createdMs = typeof createdRaw === "number"
            ? createdRaw
            : Number(createdRaw);
          const origin =
            payload && typeof payload === "object" && !Array.isArray(payload)
              ? (payload as { origin?: unknown }).origin
              : undefined;
          return {
            id: String(row.id),
            chatId: String(row.chat_id),
            actionType: String(row.action_type),
            payload,
            createdAt: Number.isFinite(createdMs)
              ? new Date(createdMs).toISOString()
              : new Date(0).toISOString(),
            originAgent:
              typeof origin === "string" && origin.trim().length > 0
                ? origin.trim()
                : null,
          };
        });
        return c.json({ proposals });
      });

      // GET /api/media/videos?instance= — i video del catalogo con «trascritto» sì/no
      // (il transcript vive nel workspace dell'istanza: `out/transcripts/<videoId>.md`).
      api.get("/media/videos", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const workspaceDir = workspaceDirFor(instanceId, options.dataDir);
        const videos = service
          .listItems(instanceId, { kind: "video" })
          .map((item) => ({
            ...item,
            transcribed: transcriptFileExists(workspaceDir, item.videoId),
          }));
        return c.json({ videos });
      });

      // POST /api/media/videos/:id/transcribe?instance= — trascrive un video del
      // catalogo senza agente: stessa funzione del tool `media_transcribe` (soli
      // sottotitoli, markdown in out/transcripts/<videoId>.md).
      api.post("/media/videos/:id/transcribe", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const videoId = c.req.param("id");
        const item = service.getItemByVideoId(instanceId, videoId);
        if (!item) {
          return jsonError(c, "NOT_FOUND", "Video non trovato", 404);
        }
        const workspaceDir = workspaceDirFor(instanceId, options.dataDir);
        const relativePath = transcriptRelativePath(videoId);

        // Idempotente: se il transcript c'è già non si richiama yt-dlp (YouTube
        // ringrazia), si restituisce quello che c'è.
        if (transcriptFileExists(workspaceDir, videoId)) {
          let chars = 0;
          try {
            chars = fs.readFileSync(path.join(workspaceDir, relativePath), "utf8").length;
          } catch {
            chars = 0;
          }
          return c.json({
            transcript: { path: relativePath, chars, alreadyExisted: true },
          });
        }

        try {
          const saved = await transcribeVideoToWorkspace({
            ytdlp,
            service,
            instanceId,
            videoId,
            dataDir: options.dataDir,
            signal: c.req.raw.signal,
          });
          return c.json({
            transcript: {
              path: saved.path,
              language: saved.language,
              lines: saved.lines,
              chars: saved.chars,
            },
          });
        } catch (err) {
          if (err instanceof YtDlpRateLimitError) {
            return jsonError(c, "RATE_LIMITED", err.message, 429);
          }
          if (err instanceof YtDlpNoSubtitlesError) {
            return jsonError(c, "VALIDATION", err.message, 422);
          }
          if (err instanceof YtDlpUnavailableError) {
            return jsonError(c, "INTERNAL", err.message, 503);
          }
          if (err instanceof YtDlpError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          throw err;
        }
      });

      // ---------------------------------------------------------------------
      // Canali seguiti
      // ---------------------------------------------------------------------

      // GET /api/media/channels
      api.get("/media/channels", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        return c.json(service.listChannels(instanceId));
      });

      // POST /api/media/channels
      api.post("/media/channels", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const body = await readBody(c);
        const byUrl =
          body !== undefined &&
          typeof body === "object" &&
          body !== null &&
          !Array.isArray(body) &&
          "url" in body &&
          !("channelId" in body);
        if (byUrl) {
          if (!Value.Check(ChannelResolveSchema, body)) {
            return jsonError(c, "VALIDATION", "Dati canale non validi", 400);
          }
          try {
            const resolved = await ytdlp.resolveChannel(body.url);
            const created = service.createChannel(instanceId, {
              name: body.name?.trim() || resolved.name,
              channelId: resolved.channelId,
              url: resolved.url,
            });
            return c.json(created, 201);
          } catch (err) {
            if (err instanceof YtDlpError) {
              return jsonError(c, "VALIDATION", err.message, 400);
            }
            if (err instanceof MediaValidationError) {
              return jsonError(c, "VALIDATION", err.message, 400);
            }
            if (err instanceof MediaConflictError) {
              return jsonError(c, "VALIDATION", err.message, 409);
            }
            throw err;
          }
        }
        if (body === undefined || !Value.Check(ChannelCreateSchema, body)) {
          return jsonError(c, "VALIDATION", "Dati canale non validi", 400);
        }
        try {
          const created = service.createChannel(instanceId, body);
          return c.json(created, 201);
        } catch (err) {
          if (err instanceof MediaValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          if (err instanceof MediaConflictError) {
            return jsonError(c, "VALIDATION", err.message, 409);
          }
          throw err;
        }
      });

      // PATCH /api/media/channels/:id
      api.patch("/media/channels/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const body = await readBody(c);
        if (body === undefined || !Value.Check(ChannelPatchSchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Dati aggiornamento canale non validi",
            400,
          );
        }
        try {
          const updated = service.updateChannel(
            instanceId,
            c.req.param("id"),
            body,
          );
          if (!updated) {
            return jsonError(c, "NOT_FOUND", "Canale non trovato", 404);
          }
          return c.json(updated);
        } catch (err) {
          if (err instanceof MediaValidationError) {
            return jsonError(c, "VALIDATION", err.message, 400);
          }
          if (err instanceof MediaConflictError) {
            return jsonError(c, "VALIDATION", err.message, 409);
          }
          throw err;
        }
      });

      // DELETE /api/media/channels/:id
      api.delete("/media/channels/:id", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "media",
          resolveInstance,
        );
        const removed = service.deleteChannel(instanceId, c.req.param("id"));
        if (!removed) {
          return jsonError(c, "NOT_FOUND", "Canale non trovato", 404);
        }
        return c.json({ ok: true });
      });
    },
  });
}

export const mediaBackendApp: RegisteredBackendApp = createMediaBackendApp();

export {
  MediaConflictError,
  MediaValidationError,
  createMediaService,
  mediaService,
  type MediaChannel,
  type MediaChannelInput,
  type MediaChannelPatch,
  type MediaCollection,
  type MediaCollectionInput,
  type MediaCollectionItem,
  type MediaCollectionItemInput,
  type MediaCollectionPatch,
  type MediaDatabase,
  type MediaItem,
  type MediaItemInput,
  type MediaKind,
  type MediaService,
} from "./mediaService";
export { mediaSchema } from "./schema";
export {
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  MAX_PROPOSAL_TRACKS,
  MediaAccountLibraryProposalPayloadSchema,
  MediaAccountPlaylistProposalPayloadSchema,
  MediaCollectionProposalPayloadSchema,
  MediaLikeProposalPayloadSchema,
  MediaMusicProposalPayloadSchema,
  RECEIPT_TITLE_LIMIT,
  createMediaHitlHandlers,
  mediaAccountLibraryProposalDedupeKey,
  mediaAccountPlaylistProposalDedupeKey,
  mediaCollectionProposalDedupeKey,
  mediaHitlHandlers,
  mediaLikeProposalDedupeKey,
  mediaMusicProposalDedupeKey,
  normalizeProposalTracks,
  type MediaAccountLibraryProposalPayload,
  type MediaAccountLibraryProposalResult,
  type MediaAccountPlaylistProposalPayload,
  type MediaAccountPlaylistProposalResult,
  type MediaCollectionOperation,
  type MediaCollectionProposalPayload,
  type MediaCollectionProposalResult,
  type MediaHitlHandlersOptions,
  type MediaLikeProposalPayload,
  type MediaLikeProposalResult,
  type MediaMusicProposalPayload,
  type MediaMusicProposalResult,
  type MediaMusicTrack,
  type MediaProposalTrack,
  type MediaPrivacy,
} from "./hitlHandlers";
export {
  MAX_SEARCH_LIMIT,
  MUSIC_SEARCH_FILTERS,
  MUSIC_TOOL_LABELS,
  createMusicTools,
  normalizeYtmTrack,
  normalizeYtmTracks,
  parseYtmDurationMs,
  type MusicToolsDeps,
  type YtmTrack,
} from "./musicTools";
export {
  VIDEO_TOOL_LABELS,
  TRANSCRIPTS_DIR,
  createVideoTools,
  type VideoToolsDeps,
} from "./videoTools";
export {
  YtDlpError,
  YtDlpNoSubtitlesError,
  YtDlpRateLimitError,
  YtDlpSessionDeadError,
  YtDlpUnavailableError,
  channelVideosUrl,
  createYtDlp,
  isYtDlpAuthText,
  isYtDlpRateLimitText,
  normalizeChannelInput,
  spawnYtDlpRunner,
  type ChannelVideoEntry,
  type ResolvedChannel,
  type TranscribedVideo,
  type TranscribeOptions,
  type VideoProbe,
  type YtDlpAccountItem,
  type YtDlpAccountStatus,
  type YtDlpOptions,
  type YtDlpProcessResult,
  type YtDlpRunner,
  type YtDlpTranscriptService,
} from "./ytdlp";
export {
  buildYoutubeCookieJar,
  parseCookieHeader,
  type CookiePair,
} from "./youtubeCookies";
export {
  LIKED_MUSIC_PLAYLIST_ID,
  accountPlaylistsLoader,
  loadAccountPlaylists,
  normalizeAccountPlaylist,
  normalizeAccountPlaylists,
  normalizeAccountTrack,
  normalizeAccountTracks,
  normalizeLibraryAlbums,
  normalizeLibraryArtists,
  normalizePlaylistDetails,
  normalizeSubscription,
  normalizeSubscriptions,
  playlistTrackCount,
  withPlaylistTrackCount,
  type AccountLibraryAlbum,
  type AccountLibraryArtist,
  type AccountPlaylist,
  type AccountPlaylistDetails,
  type AccountSubscription,
  type AccountTrackItem,
} from "./account";
export {
  cleanSubtitleText,
  transcriptToMarkdown,
  type TranscriptMarkdownInput,
} from "./subtitles";
export {
  YTM_LOGIN_COMMAND,
  YTM_ORIGIN,
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmTimeoutError,
  YtmUnavailableError,
  YtmUsageError,
  buildSapisidAuthorization,
  createYtm,
  parseYtmSessionSecret,
  redactYtmText,
  spawnYtmRunner,
  ytmLoginCommand,
  type YtmAccountInfo,
  type YtmErrorOutcome,
  type YtmOptions,
  type YtmProcessResult,
  type YtmRunner,
  type YtmRunnerOptions,
  type YtmService,
  type YtmSessionPayload,
  type YtmSessionStatus,
} from "./ytm";

export default mediaBackendApp;
