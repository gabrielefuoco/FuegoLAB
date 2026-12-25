/**
 * Media end-to-end (ticket 201): il giro intero di Media in una storia sola, offline —
 * niente rete, niente chiavi LLM, i CLI **finti** (`ytm` e `yt-dlp`) e le rotte **vere**
 * del Core e del plugin, come `briefingE2E.test.ts` e `studioE2E.test.ts`.
 *
 * Gli agenti sono due `FakeAgentSession` (una per `musica`, una per `video`) che usano i
 * **tool veri** del plugin e del Core (`read`, `write`, `save_artifact`): il prompt decide
 * quali chiamare, il resto — coda di `ytm`, sessione materializzata, HITL, workspace,
 * artefatti — è il codice di produzione.
 *
 * Lo scenario del ticket:
 *
 * 1. **Musica**: `media_search` («jazz per lavorare») mette gli item nel catalogo;
 *    `media_propose_collection` crea la card con i **titoli**; alla conferma la raccolta
 *    esiste in locale e sul finto `ytm` (`playlist create` + `playlist add`); una seconda
 *    proposta annullata non lascia niente e non chiama `ytm`.
 * 2. **Like**: `media_propose_like` confermato → il finto `ytm` riceve `like`; l'annulla di
 *    un `unlike` non chiama niente.
 * 3. **Video**: `media_add_channel` (handle → channelId), `media_channel_videos`,
 *    `media_transcribe` (sottotitoli finti, niente audio/video), il riassunto in chat e il
 *    `.md` salvato come artefatto (`write` + `save_artifact`); il pannello Video
 *    (`GET /api/media/videos`) dice «trascritto».
 * 4. **Passaggio**: la trascrizione nomina un artista → il `video` scrive la proposta
 *    `media.music_proposal` con `origin: video` → confermata, il `musica` la riprende e
 *    propone la raccolta con quel brano (cercato nel catalogo col nome dell'artista).
 * 5. **Sessione morta**: il finto `ytm` esce con codice 1 → `media_search` risponde
 *    `session_dead`, nessun altro tentativo, nessun segreto nell'output; `GET
 *    /api/media/ytm/status` dice «morta» (e «viva» quando il `doctor` torna 0).
 * 6. **Pannelli**: cambiando agente nel rail, il pannello passa da Musica a Video — sta
 *    nel test web `plugins/media/web/__tests__/mediaRailPanels.test.tsx` (`AppWorkspace`
 *    vero con `mediaManifest`).
 * 7. **Serializzazione**: due chiamate a `ytm` nello stesso turno non partono in parallelo
 *    (lucchetto del finto `ytm` + log `start`/`end` alternati).
 * 8. **Istanza condivisa**: un secondo membro vede le stesse raccolte e gli stessi canali;
 *    la sessione (solo titolare) resta del titolare; chi non è membro non vede nulla (404).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import { createArtifactRoutes } from "@core/artifacts/routes";
import type { AppEnv } from "@core/auth/types";
import { createChatRoutes } from "@core/chat/routes";
import { setDefaultDb } from "@core/db/client";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { createHitlRoutes } from "@core/hitl";
import { createInstanceResolver } from "@core/instances/request";
import { createInstanceRoutes } from "@core/instances/routes";
import { ensureDefaultInstance } from "@core/instances/store";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "@core/pi/fakeSession";
import { PiSessionHost } from "@core/pi/sessionHost";
import type { SessionFactory } from "@core/providers/pi/adapter";
import type { BackendAppDefinition, CustomToolDefinition } from "@core/registry/types";
import { createTempTestDb, type TempTestDb } from "@core/testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "@core/testing/fakeApp";
import { createWorkspaceRoutes } from "@core/workspace/routes";
import { workspaceDirFor } from "@core/workspace/paths";
import { createMediaBackendApp, type MediaDatabase } from "../index";
import { FAKE_YT_DLP_SCRIPT } from "./fixtures/fake-ytdlp";

// ---------------------------------------------------------------------------
// Fixture dello scenario
// ---------------------------------------------------------------------------

const FAKE_YTM = path.resolve(import.meta.dir, "fixtures", "fake-ytm.mjs");
const USER_A = "user-a";
const USER_B = "user-b";
const USER_C = "user-c";
const INSTANCE_ID = "inst-media-user-a";
const CAPTURED_AT = "2026-12-17T09:30:00.000Z";
const SECRET_COOKIE = "__Secure-3PAPISID=SUPERSEGRETO123; SID=ALTROSEGRETO";

/** Il `.md` che il `video` salva come artefatto dopo aver letto la trascrizione. */
const SUMMARY_PATH = "out/riassunti/ciao-dal-canale.md";
const SUMMARY_MD = [
  "---",
  'title: "Riassunto — Ciao dal canale"',
  "date: 2026-12-17",
  "tags: [video, riassunto]",
  "---",
  "",
  "# Ciao dal canale",
  "",
  "Il video saluta e cita **Lucio Battisti** e il brano «La canzone del sole».",
  "",
].join("\n");
const SUMMARY_REPLY =
  "Riassunto del video «Ciao dal canale»: si parla di Lucio Battisti e de «La canzone del sole». L'ho salvato come artefatto.";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function setEnv(values: Record<string, string | undefined>): void {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  cleanups.push(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

interface ToolResult {
  content: Array<{ type?: string; text?: string }>;
}

type JsonRecord = Record<string, any>;

async function callTool(
  tool: CustomToolDefinition,
  args: unknown,
  toolCallId: string,
): Promise<{ raw: ToolResult; text: string }> {
  const execute = tool.execute as unknown as (
    id: string,
    params: unknown,
    signal?: unknown,
    onUpdate?: unknown,
    ctx?: unknown,
  ) => Promise<ToolResult>;
  const toolCtx = {
    sessionManager: { getSessionId: () => "media-e2e", getSessionFile: () => null },
  };
  const raw = await execute(toolCallId, args, undefined, undefined, toolCtx as never);
  const text = raw.content.find((block) => typeof block.text === "string")?.text ?? "";
  return { raw, text };
}

/** Le chiamate arrivate al finto `ytm`, come stringa di argomenti. */
function ytmCalls(capture: string): string[] {
  if (!fs.existsSync(capture)) return [];
  return fs
    .readFileSync(capture, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { args: string[] }).args.join(" "));
}

function logLines(logPath: string): string[] {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean);
}

function sessionSecret(): string {
  return JSON.stringify({
    cookie: SECRET_COOKIE,
    authorization: "SAPISIDHASH 1700000000_supersegretohash",
    "x-goog-authuser": "0",
    origin: "https://music.youtube.com",
    capturedAt: CAPTURED_AT,
  });
}

/** Cosa hanno visto e fatto gli agenti finti, per le asserzioni. */
interface Observed {
  searches: JsonRecord[];
  collectionProposals: JsonRecord[];
  likeProposals: JsonRecord[];
  deadSearch: JsonRecord | null;
  parallelResults: JsonRecord[];
  addedChannel: JsonRecord | null;
  channelVideos: JsonRecord | null;
  transcript: JsonRecord | null;
  transcriptRead: string | null;
  artifactSave: JsonRecord | null;
  musicProposal: JsonRecord | null;
  handoffSearch: JsonRecord | null;
  handoffProposal: JsonRecord | null;
  replies: string[];
  /** I tool montati nella sessione, per agente (i tool veri del plugin + quelli del Core). */
  toolNames: Record<string, string[]>;
}

function emptyObserved(): Observed {
  return {
    searches: [],
    collectionProposals: [],
    likeProposals: [],
    deadSearch: null,
    parallelResults: [],
    addedChannel: null,
    channelVideos: null,
    transcript: null,
    transcriptRead: null,
    artifactSave: null,
    musicProposal: null,
    handoffSearch: null,
    handoffProposal: null,
    replies: [],
    toolNames: {},
  };
}

// ---------------------------------------------------------------------------
// Il mondo di prova: DB temporaneo, plugin Media vero, Core vero, CLI finti
// ---------------------------------------------------------------------------

interface MediaWorld {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  mediaApp: BackendAppDefinition;
  capture: string;
  lock: string;
  log: string;
  conflicts: string;
  fixturesDir: string;
  workspaceDir: string;
  observed: Observed;
  req: (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    urlPath: string,
    options?: { user?: string; body?: unknown },
  ) => Promise<Response>;
  json: <T>(res: Response) => Promise<T>;
  createChat: (user: string, agentId: string) => Promise<string>;
  sendMessage: (user: string, chatId: string, content: string) => Promise<void>;
  chatPage: (
    user: string,
    chatId: string,
  ) => Promise<{
    messages: Array<{ role: string; content: string }>;
    actions: Array<{
      id: string;
      actionType: string;
      status: string;
      payload: JsonRecord;
      proposedBy?: { id: string; name?: string };
    }>;
  }>;
  confirm: (
    user: string,
    actionId: string,
    payload: unknown,
  ) => Promise<{ status: string; result?: JsonRecord }>;
  reject: (user: string, actionId: string) => Promise<{ status: string }>;
}

function createWorld(): MediaWorld {
  const tdb = createTempTestDb({ prefix: "media-e2e-" });
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: USER_A, name: "Alice", email: "alice@example.com" },
    { id: USER_B, name: "Bob", email: "bob@example.com" },
    { id: USER_C, name: "Carla", email: "carla@example.com" },
  ]);

  // I CLI finti: il finto `ytm` è un file del repo, il finto `yt-dlp` si scrive qui.
  const fixturesDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-e2e-cli-"));
  cleanups.push(() => fs.rmSync(fixturesDir, { recursive: true, force: true }));
  const capture = path.join(fixturesDir, "ytm-capture.jsonl");
  const lock = path.join(fixturesDir, "ytm.lock");
  const log = path.join(fixturesDir, "ytm.log");
  const conflicts = path.join(fixturesDir, "ytm-conflicts.log");
  setEnv({
    FAKE_YTM_CAPTURE: capture,
    FAKE_YTM_LOCK: undefined,
    FAKE_YTM_LOG: undefined,
    FAKE_YTM_CONFLICTS: undefined,
    FAKE_YTM_SLEEP_MS: undefined,
    FAKE_YTM_DOCTOR_CODE: "0",
  });
  const fakeYtdlpBin = path.join(fixturesDir, "fake-yt-dlp.ts");
  fs.writeFileSync(fakeYtdlpBin, FAKE_YT_DLP_SCRIPT, "utf8");

  // I tool del Core (`save_artifact`) e le rotte degli artefatti usano il db di default.
  const previousDataDir = process.env.DATA_DIR;
  setDefaultDb({
    db: tdb.db as never,
    sqlite: tdb.sqlite,
    path: tdb.dbPath,
    close: () => {},
  });
  process.env.DATA_DIR = tdb.dataDir;
  cleanups.push(() => {
    setDefaultDb(null);
    if (previousDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDir;
  });

  const secrets: Record<string, string> = {
    [`${INSTANCE_ID}:session`]: sessionSecret(),
  };
  const mediaApp = createMediaBackendApp({
    db: tdb.db as unknown as MediaDatabase,
    resolveInstance: createInstanceResolver(tdb.db as never),
    dataDir: tdb.dataDir,
    getSecret: (instanceId, key) => {
      const value = secrets[`${instanceId}:${key}`];
      if (value === undefined) throw new Error("segreto non impostato");
      return value;
    },
    ytm: {
      command: [process.execPath, FAKE_YTM],
      timeoutMs: 5000,
      now: () => new Date("2026-12-17T10:00:00.000Z"),
    },
    ytdlp: { command: [process.execPath, fakeYtdlpBin], minIntervalMs: 0 },
  });
  runPluginMigrations(tdb.sqlite, [
    {
      id: mediaApp.id,
      tableNames: mediaApp.tableNames,
      migrationsDir: mediaApp.migrationsDir!,
    },
  ]);

  // L'istanza di default «I miei media» (catalogo storico del Core): nasce al primo uso.
  const instance = ensureDefaultInstance(tdb.db, {
    userId: USER_A,
    appId: "media",
  });
  expect(instance?.id).toBe(INSTANCE_ID);
  expect(instance?.name).toBe("I miei media");

  const observed = emptyObserved();

  // ── Gli agenti finti: i tool sono quelli veri, passati dal session host ──────────
  const say = (emit: (event: unknown) => void, text: string) => {
    observed.replies.push(text);
    emit(fakeTextDeltaEvent(text));
  };

  const musicaTurn = async (
    text: string,
    emit: (event: unknown) => void,
    useJson: (name: string, args: unknown) => Promise<JsonRecord>,
  ): Promise<void> => {
    // 4. Il passaggio dal video: la trascrizione ha nominato un artista. Il nome arriva
    //    dal messaggio (composto col nome della ricevuta della proposta del video).
    const handoff = /^Crea una raccolta con (.+?) \(proposta del video\)$/.exec(text);
    if (handoff) {
      const artist = handoff[1]!.trim();
      const search = await useJson("media_search", { query: artist, limit: 5 });
      observed.handoffSearch = search;
      const proposal = await useJson("media_propose_collection", {
        operation: "create",
        name: artist,
        description: `Brani di ${artist} citati nella trascrizione del video`,
        tracks: (search.results as Array<{ videoId: string }>).map((row) => ({
          videoId: row.videoId,
        })),
        note: "ripresa della proposta del video",
      });
      observed.handoffProposal = proposal;
      say(
        emit,
        `Ho ripreso la proposta del video: raccolta «${artist}» pronta (${proposal.trackCount} brani), manca la conferma.`,
      );
      return;
    }

    // 1. La ricerca musicale e la proposta di raccolta.
    if (text.includes("jazz per lavorare")) {
      const search = await useJson("media_search", {
        query: "jazz per lavorare",
        limit: 5,
      });
      observed.searches.push(search);
      const proposal = await useJson("media_propose_collection", {
        operation: "create",
        name: "Jazz per lavorare",
        description: "Jazz per le ore di lavoro",
        tracks: (search.results as Array<{ videoId: string }>).map((row) => ({
          videoId: row.videoId,
        })),
        note: "chiesto dall'utente",
      });
      observed.collectionProposals.push(proposal);
      say(
        emit,
        "Ho cercato «jazz per lavorare»: i brani sono nel catalogo. La proposta di raccolta è pronta: conferma la card.",
      );
      return;
    }

    // La seconda proposta della storia: verrà annullata.
    if (text.includes("Serata tranquilla")) {
      const proposal = await useJson("media_propose_collection", {
        operation: "create",
        name: "Serata tranquilla",
        description: "Da annullare",
        tracks: [{ videoId: "vid00000001" }],
      });
      observed.collectionProposals.push(proposal);
      say(emit, "Proposta «Serata tranquilla» pronta: conferma o annulla.");
      return;
    }

    // 2. Il like (e il suo contrario, che verrà annullato).
    if (text.toLowerCase().includes("togli il like")) {
      const proposal = await useJson("media_propose_like", {
        operation: "unlike",
        tracks: [{ videoId: "vid00000001" }],
      });
      observed.likeProposals.push(proposal);
      say(emit, "Proposta di unlike pronta: conferma o annulla.");
      return;
    }
    if (text.toLowerCase().includes("like")) {
      const proposal = await useJson("media_propose_like", {
        operation: "like",
        tracks: [{ videoId: "vid00000001" }, { videoId: "vid00000002" }],
      });
      observed.likeProposals.push(proposal);
      say(emit, "Proposta di like pronta: conferma la card.");
      return;
    }

    // 7. Due chiamate a ytm nello stesso turno: la coda del wrapper le serializza.
    if (text.includes("in parallelo")) {
      const results = await Promise.all([
        useJson("media_search", { query: "jazz per lavorare" }),
        useJson("media_search", { query: "due brani" }),
      ]);
      observed.parallelResults = results;
      say(emit, "Ho fatto le due ricerche: una alla volta.");
      return;
    }

    // 5. La sessione morta: il finto ytm esce con 1 e l'agente si ferma qui.
    if (text.toLowerCase().includes("sessione morta")) {
      const result = await useJson("media_search", { query: "dead sessione" });
      observed.deadSearch = result;
      say(
        emit,
        "La sessione YouTube Music è scaduta: mi fermo qui, rinnovala dalla scheda Sessione.",
      );
      return;
    }

    say(emit, `Ricevuto: ${text}`);
  };

  const videoTurn = async (
    text: string,
    emit: (event: unknown) => void,
    useJson: (name: string, args: unknown) => Promise<JsonRecord>,
    useText: (name: string, args: unknown) => Promise<string>,
  ): Promise<void> => {
    // 3. Canale, catalogo video, trascrizione, riassunto in chat e artefatto.
    if (text.includes("@canale-di-prova")) {
      const added = await useJson("media_add_channel", {
        url: "@canale-di-prova",
      });
      observed.addedChannel = added;
      const videos = await useJson("media_channel_videos", {
        channelId: added.channel.channelId,
      });
      observed.channelVideos = videos;
      const firstVideo = (videos.videos as Array<{ videoId: string }>)[0]!;
      const transcript = await useJson("media_transcribe", {
        videoId: firstVideo.videoId,
      });
      observed.transcript = transcript;
      observed.transcriptRead = await useText("read", {
        path: transcript.path,
      });
      await useText("write", { path: SUMMARY_PATH, content: SUMMARY_MD });
      observed.artifactSave = await useJson("save_artifact", {
        path: SUMMARY_PATH,
      });
      say(emit, SUMMARY_REPLY);
      return;
    }

    // 4. La proposta al musica: la trascrizione nomina un artista.
    if (text.toLowerCase().includes("proposta al musica")) {
      const proposal = await useJson("media_propose_music", {
        videoId: "vidCiao001",
        artists: ["Lucio Battisti"],
        tracks: [{ artist: "Lucio Battisti", title: "La canzone del sole" }],
        note: "Nominato nella trascrizione del video",
      });
      observed.musicProposal = proposal;
      say(
        emit,
        "La trascrizione nomina Lucio Battisti: ho lasciato la proposta al musica.",
      );
      return;
    }

    say(emit, `Ricevuto: ${text}`);
  };

  /** I preamboli `[sistema]` (esiti HITL, /human) precedono il testo della persona. */
  const testoUtente = (text: string): string => {
    let out = text;
    while (out.startsWith("[sistema]")) {
      const sep = out.indexOf("\n\n");
      if (sep === -1) break;
      out = out.slice(sep + 2);
    }
    return out;
  };

  const sessionFactory: SessionFactory = async (input) => {
    const byName = new Map(input.customTools.map((tool) => [tool.name, tool]));
    const agentId = input.agent.id;
    observed.toolNames[agentId] = [...byName.keys()].sort();

    return new FakeAgentSession({
      activeToolNames: input.allowedToolNames,
      onPrompt: async ({ text, emit }) => {
        let counter = 0;
        const call = async (
          name: string,
          args: unknown,
        ): Promise<{ text: string }> => {
          const tool = byName.get(name);
          if (!tool) {
            throw new Error(`tool mancante per ${agentId}: ${name}`);
          }
          const callId = `tc-${agentId}-${++counter}`;
          emit(fakeToolExecutionStartEvent(callId, name, args));
          const result = await callTool(tool, args, callId);
          emit(fakeToolExecutionEndEvent(callId, name, result.raw));
          return result;
        };
        const useJson = async (name: string, args: unknown): Promise<JsonRecord> =>
          JSON.parse((await call(name, args)).text);
        const useText = async (name: string, args: unknown): Promise<string> =>
          (await call(name, args)).text;

        if (agentId === "musica") {
          await musicaTurn(testoUtente(text), emit as (event: unknown) => void, useJson);
          return;
        }
        if (agentId === "video") {
          await videoTurn(
            testoUtente(text),
            emit as (event: unknown) => void,
            useJson,
            useText,
          );
          return;
        }
        say(emit as (event: unknown) => void, `Ricevuto: ${text}`);
      },
    });
  };

  const sessionHost = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 10_000,
    sessionFactory,
  });
  cleanups.push(() => sessionHost.disposeAll());

  const getApp = (appId: string) =>
    appId === "media" ? mediaApp : undefined;
  const app = createHeaderAuthHono({
    [USER_A]: makeFakeSessionUser(USER_A, "Alice"),
    [USER_B]: makeFakeSessionUser(USER_B, "Bob"),
    [USER_C]: makeFakeSessionUser(USER_C, "Carla"),
  });
  const api = new Hono<AppEnv>();
  api.route("/", createInstanceRoutes({ db: tdb.db, getApp }));
  api.route(
    "/",
    createChatRoutes({
      db: tdb.db,
      sessionHost,
      getApp,
      dataDir: tdb.dataDir,
    }),
  );
  api.route("/", createHitlRoutes({ database: tdb.hitlDb, getApp }));
  api.route("/", createArtifactRoutes({ db: tdb.db, dataDir: tdb.dataDir }));
  api.route(
    "/",
    createWorkspaceRoutes({ db: tdb.db, dataDir: tdb.dataDir, getApp }),
  );
  mediaApp.mountRoutes(api);
  app.route("/api", api);

  function req(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    urlPath: string,
    options: { user?: string; body?: unknown } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (options.user) headers["x-test-user"] = options.user;
    if (options.body !== undefined) headers["content-type"] = "application/json";
    return Promise.resolve(
      app.request(`/api${urlPath}`, {
        method,
        headers,
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
      }),
    );
  }

  async function json<T>(res: Response): Promise<T> {
    return (await res.json()) as T;
  }

  async function createChat(user: string, agentId: string): Promise<string> {
    const res = await req("POST", "/apps/media/chats", {
      user,
      body: { instanceId: INSTANCE_ID, agentId },
    });
    expect(res.status).toBe(201);
    return (await json<{ id: string }>(res)).id;
  }

  async function sendMessage(
    user: string,
    chatId: string,
    content: string,
  ): Promise<void> {
    const res = await req("POST", `/chats/${chatId}/messages`, {
      user,
      body: { content },
    });
    expect(res.status).toBe(200);
    const sse = await res.text();
    const errorAt = sse.indexOf("event: error");
    if (errorAt >= 0) {
      const dataLine = sse
        .slice(errorAt)
        .split("\n")
        .find((line) => line.startsWith("data: "));
      throw new Error(`Turno fallito: ${dataLine?.slice("data: ".length)}`);
    }
    // Il turno si chiude davvero: `turn_end` è nello stream.
    expect(sse).toContain("event: turn_end");
  }

  async function chatPage(user: string, chatId: string) {
    const res = await req("GET", `/chats/${chatId}/messages`, { user });
    expect(res.status).toBe(200);
    return json<{
      messages: Array<{ role: string; content: string }>;
      actions: Array<{
        id: string;
        actionType: string;
        status: string;
        payload: JsonRecord;
        proposedBy?: { id: string; name?: string };
      }>;
    }>(res);
  }

  async function confirm(user: string, actionId: string, payload: unknown) {
    const res = await req("POST", `/actions/${actionId}/confirm`, {
      user,
      body: { payload },
    });
    expect(res.status).toBe(200);
    return json<{ status: string; result?: JsonRecord }>(res);
  }

  async function reject(user: string, actionId: string) {
    const res = await req("POST", `/actions/${actionId}/reject`, { user });
    expect(res.status).toBe(200);
    return json<{ status: string }>(res);
  }

  return {
    tdb,
    app,
    mediaApp,
    capture,
    lock,
    log,
    conflicts,
    fixturesDir,
    workspaceDir: workspaceDirFor(INSTANCE_ID, tdb.dataDir),
    observed,
    req,
    json,
    createChat,
    sendMessage,
    chatPage,
    confirm,
    reject,
  };
}

/** La proposta in attesa di un certo tipo nella pagina della chat. */
async function pendingProposal(
  world: MediaWorld,
  chatId: string,
  actionType: string,
): Promise<{ id: string; payload: JsonRecord; proposedBy?: { id: string; name?: string } }> {
  const page = await world.chatPage(USER_A, chatId);
  const found = page.actions.find(
    (action) => action.actionType === actionType && action.status === "pending",
  );
  if (!found) {
    throw new Error(
      `Nessuna proposta ${actionType} in attesa (viste: ${page.actions
        .map((action) => `${action.actionType}:${action.status}`)
        .join(", ")})`,
    );
  }
  return { id: found.id, payload: found.payload, ...(found.proposedBy ? { proposedBy: found.proposedBy } : {}) };
}

// ---------------------------------------------------------------------------
// Lo scenario 1–5 e 7
// ---------------------------------------------------------------------------

describe("Media end-to-end: ricerca → proposta → conferma → raccolta, video → trascrizione → proposta al musica (201)", () => {
  test(
    "scenario 1–5 e 7: musica, like, video, passaggio, sessione morta, serializzazione",
    async () => {
      const world = createWorld();
      const { req, json, observed } = world;

      // ── 0. L'istanza di default e i due agenti ────────────────────────────────
      const instancesRes = await req("GET", "/v1/instances?app=media", {
        user: USER_A,
      });
      expect(instancesRes.status).toBe(200);
      const instancesBody = await json<{
        instances: Array<{
          id: string;
          appId: string;
          name: string;
          role: string;
          agents: Array<{ agentId: string }>;
        }>;
      }>(instancesRes);
      expect(instancesBody.instances).toHaveLength(1);
      expect(instancesBody.instances[0]).toMatchObject({
        id: INSTANCE_ID,
        appId: "media",
        name: "I miei media",
        role: "owner",
      });
      expect(
        instancesBody.instances[0]!.agents.map((agent) => agent.agentId).sort(),
      ).toEqual(["musica", "video"]);

      const musicaChatId = await world.createChat(USER_A, "musica");
      const videoChatId = await world.createChat(USER_A, "video");

      // ── 1. Musica: cerca, propone, conferma; una proposta annullata non lascia niente ──
      await world.sendMessage(
        USER_A,
        musicaChatId,
        "Cerca «jazz per lavorare» e proponi una raccolta",
      );

      // I tool del musica sono gli otto del plugin (più quelli sempre presenti del Core:
      // `read`, `hitl_status`, `hitl_wait`, senza workspace): niente file, niente comandi, nessun tool del video.
      expect(observed.toolNames.musica).toEqual([
        "enrich_places",
        "geocode_place",
        "google_maps_place",
        "hitl_status",
        "hitl_wait",
        "media_account_history",
        "media_account_library",
        "media_account_liked_songs",
        "media_account_playlists",
        "media_get_collection",
        "media_get_history",
        "media_get_library",
        "media_list_collections",
        "media_list_music_proposals",
        "media_playlist_items",
        "media_propose_account_playlist",
        "media_propose_collection",
        "media_propose_library",
        "media_propose_like",
        "media_search",
        "notify_user",
        "propose_form",
        "read",
      ]);

      const searched = observed.searches[0]!;
      expect(searched.status).toBe("ok");
      expect(searched.count).toBe(2);
      expect(
        (searched.results as Array<{ videoId: string; title: string }>).map(
          (row) => `${row.videoId}:${row.title}`,
        ),
      ).toEqual(["vid00000001:Brano di prova", "vid00000002:Secondo brano"]);
      expect(ytmCalls(world.capture)).toContain(
        "search jazz per lavorare --limit 5 --json",
      );

      // Gli item sono nel catalogo dell'istanza (kind music).
      const itemsRes = await req(
        "GET",
        `/media/items?instance=${INSTANCE_ID}&kind=music`,
        { user: USER_A },
      );
      expect(itemsRes.status).toBe(200);
      const items = await json<Array<{ videoId: string; kind: string; title: string }>>(
        itemsRes,
      );
      expect(items.map((item) => item.videoId).sort()).toEqual([
        "vid00000001",
        "vid00000002",
      ]);
      expect(items.every((item) => item.kind === "music")).toBe(true);

      // La card HITL: la proposta è in attesa nella chat, con i TITOLI (non solo id).
      const collection = await pendingProposal(
        world,
        musicaChatId,
        "media.collection",
      );
      expect(collection.proposedBy?.id).toBe(USER_A);
      expect(collection.payload).toMatchObject({
        operation: "create",
        name: "Jazz per lavorare",
        description: "Jazz per le ore di lavoro",
        note: "chiesto dall'utente",
      });
      expect(collection.payload.tracks).toEqual([
        {
          videoId: "vid00000001",
          title: "Brano di prova",
          artists: ["Artista di prova"],
        },
        { videoId: "vid00000002", title: "Secondo brano", artists: ["Altro artista"] },
      ]);

      // La coda del pannello Musica legge le stesse `pending_actions`.
      const queueRes = await req(
        "GET",
        `/media/proposals?instance=${INSTANCE_ID}`,
        { user: USER_A },
      );
      expect(queueRes.status).toBe(200);
      const queue = await json<{
        proposals: Array<{ id: string; actionType: string; payload: JsonRecord }>;
      }>(queueRes);
      expect(queue.proposals.map((row) => row.id)).toEqual([collection.id]);
      expect(queue.proposals[0]!.actionType).toBe("media.collection");

      // Prima della conferma: niente in locale, nessuna scrittura su ytm.
      expect(
        (await json<unknown[]>(
          await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
            user: USER_A,
          }),
        )).length,
      ).toBe(0);
      expect(
        ytmCalls(world.capture).filter((entry) => entry.startsWith("playlist")),
      ).toHaveLength(0);

      // Alla conferma: la raccolta esiste in locale e sul finto ytm.
      const confirmed = await world.confirm(
        USER_A,
        collection.id,
        collection.payload,
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        acknowledged: true,
        operation: "create",
        name: "Jazz per lavorare",
        remotePlaylistId: "PLcreata01",
        remoteApplied: true,
        tracks: { count: 2, titles: ["Brano di prova", "Secondo brano"] },
      });
      const callsAfterCreate = ytmCalls(world.capture);
      expect(callsAfterCreate).toContain(
        "playlist create Jazz per lavorare --description Jazz per le ore di lavoro --json",
      );
      expect(callsAfterCreate).toContain(
        "playlist add PLcreata01 --json -- vid00000001 vid00000002",
      );

      const collectionsRes = await req(
        "GET",
        `/media/collections?instance=${INSTANCE_ID}`,
        { user: USER_A },
      );
      const collections = await json<
        Array<{ id: string; name: string; remotePlaylistId: string | null }>
      >(collectionsRes);
      expect(collections).toHaveLength(1);
      expect(collections[0]).toMatchObject({
        name: "Jazz per lavorare",
        remotePlaylistId: "PLcreata01",
      });
      const collectionId = collections[0]!.id;
      const collectionItems = await json<Array<{ videoId: string; position: number }>>(
        await req(
          "GET",
          `/media/collections/${collectionId}/items?instance=${INSTANCE_ID}`,
          { user: USER_A },
        ),
      );
      expect(collectionItems.map((row) => row.videoId)).toEqual([
        "vid00000001",
        "vid00000002",
      ]);

      // «All'annulla niente»: una seconda proposta annullata non lascia niente e non
      // chiama ytm.
      await world.sendMessage(
        USER_A,
        musicaChatId,
        "Prepara un'altra raccolta: «Serata tranquilla»",
      );
      const annullata = await pendingProposal(
        world,
        musicaChatId,
        "media.collection",
      );
      expect(annullata.payload.name).toBe("Serata tranquilla");
      const callsBeforeReject = ytmCalls(world.capture).length;
      const rejected = await world.reject(USER_A, annullata.id);
      expect(rejected.status).toBe("rejected");
      expect(ytmCalls(world.capture)).toHaveLength(callsBeforeReject);
      expect(
        (await json<unknown[]>(
          await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
            user: USER_A,
          }),
        )).length,
      ).toBe(1);

      // ── 2. Like: proposto e confermato → il finto ytm riceve il like ─────────────
      await world.sendMessage(
        USER_A,
        musicaChatId,
        "Metti like a quei due brani",
      );
      const like = await pendingProposal(world, musicaChatId, "media.like");
      expect(like.payload.tracks).toEqual([
        {
          videoId: "vid00000001",
          title: "Brano di prova",
          artists: ["Artista di prova"],
        },
        { videoId: "vid00000002", title: "Secondo brano", artists: ["Altro artista"] },
      ]);
      expect(
        ytmCalls(world.capture).filter((entry) => entry.startsWith("like")),
      ).toHaveLength(0);

      const likeConfirmed = await world.confirm(USER_A, like.id, like.payload);
      expect(likeConfirmed.status).toBe("confirmed");
      expect(likeConfirmed.result).toMatchObject({
        acknowledged: true,
        operation: "like",
        remoteApplied: true,
        count: 2,
        titles: ["Brano di prova", "Secondo brano"],
      });
      expect(ytmCalls(world.capture)).toContain(
        "like --json -- vid00000001 vid00000002",
      );

      // Un `unlike` annullato non chiama ytm.
      await world.sendMessage(USER_A, musicaChatId, "Togli il like ai brani");
      const unlike = await pendingProposal(world, musicaChatId, "media.like");
      expect(unlike.payload.operation).toBe("unlike");
      const unlikeRejected = await world.reject(USER_A, unlike.id);
      expect(unlikeRejected.status).toBe("rejected");
      expect(
        ytmCalls(world.capture).filter((entry) => entry.startsWith("unlike")),
      ).toHaveLength(0);

      // ── 3. Video: canale (handle → channelId), catalogo, trascrizione, riassunto, artefatto ──
      await world.sendMessage(
        USER_A,
        videoChatId,
        "Aggiungi il canale @canale-di-prova, leggi i video, trascrivi il primo e riassumilo",
      );

      // I tool del video sono quelli veri: i sei del plugin più quelli del Core col
      // workspace (`read`, `hitl_status`, `hitl_wait`, `write`, `move_file`, `delete_file`, `deliver_file`, `save_artifact`).
      expect(observed.toolNames.video).toEqual([
        "append_file",
        "delete_file",
        "deliver_file",
        "enrich_places",
        "geocode_place",
        "google_maps_place",
        "hitl_status",
        "hitl_wait",
        "media_account_playlists",
        "media_add_channel",
        "media_channel_videos",
        "media_list_channels",
        "media_playlist_items",
        "media_propose_account_playlist",
        "media_propose_music",
        "media_remove_channel",
        "media_transcribe",
        "media_video_liked",
        "media_video_watch_later",
        "move_file",
        "notify_user",
        "propose_form",
        "read",
        "save_artifact",
        "write",
      ]);

      expect(observed.addedChannel).toMatchObject({
        status: "ok",
        channel: {
          name: "Canale di prova",
          channelId: "UCprova123456",
          url: "https://www.youtube.com/channel/UCprova123456",
        },
      });
      expect(observed.channelVideos).toMatchObject({
        status: "ok",
        count: 2,
        newCount: 2,
        videos: [
          { videoId: "vidCiao001", title: "Ciao dal canale", isNew: true },
          { videoId: "vidCiao002", title: "Secondo video", isNew: true },
        ],
      });

      // La trascrizione: solo sottotitoli, markdown pulito nel workspace, il testo NON
      // viaggia nel risultato del tool (l'agente lo legge dal file).
      expect(observed.transcript).toMatchObject({
        status: "ok",
        videoId: "vidCiao001",
        title: "Video di prova",
        channelTitle: "Canale di prova",
        language: "it",
        path: "out/transcripts/vidCiao001.md",
      });
      expect(JSON.stringify(observed.transcript)).not.toContain("Battisti");
      expect(observed.transcriptRead).toContain("Oggi parliamo di Lucio Battisti");
      expect(observed.transcriptRead).toContain("e del brano La canzone del sole.");
      expect(observed.transcriptRead).not.toContain("WEBVTT");
      const transcriptFile = path.join(
        world.workspaceDir,
        "out",
        "transcripts",
        "vidCiao001.md",
      );
      expect(fs.existsSync(transcriptFile)).toBe(true);

      // Il riassunto è in chat…
      const videoPage = await world.chatPage(USER_A, videoChatId);
      const replies = videoPage.messages
        .filter((message) => message.role === "assistant")
        .map((message) => message.content);
      expect(replies.some((content) => content.includes(SUMMARY_REPLY))).toBe(true);

      // …e il `.md` è stato registrato come artefatto dell'istanza.
      expect(observed.artifactSave).toMatchObject({ status: "ok", created: true });
      const artifactsRes = await req(
        "GET",
        `/apps/media/artifacts?instance=${INSTANCE_ID}`,
        { user: USER_A },
      );
      expect(artifactsRes.status).toBe(200);
      const artifacts = await json<ArtifactDto[]>(artifactsRes);
      expect(artifacts).toHaveLength(1);
      expect(artifacts[0]).toMatchObject({
        instanceId: INSTANCE_ID,
        appId: "media",
        path: SUMMARY_PATH,
        title: "Riassunto — Ciao dal canale",
        tags: ["video", "riassunto"],
        createdByKind: "agent",
        createdBy: "video",
        chatId: videoChatId,
      });
      const contentRes = await req(
        "GET",
        `/artifacts/${artifacts[0]!.id}/content`,
        { user: USER_A },
      );
      expect(contentRes.status).toBe(200);
      expect((await json<ArtifactContentDto>(contentRes)).content).toContain(
        "**Lucio Battisti**",
      );

      // Il pannello Video: il canale c'è, e i video dicono chi è trascritto.
      const channels = await json<
        Array<{ name: string; channelId: string; active: boolean }>
      >(
        await req("GET", `/media/channels?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      expect(channels).toMatchObject([
        { name: "Canale di prova", channelId: "UCprova123456", active: true },
      ]);
      const videosRes = await req(
        "GET",
        `/media/videos?instance=${INSTANCE_ID}`,
        { user: USER_A },
      );
      const videosPanel = await json<{
        videos: Array<{ videoId: string; transcribed: boolean }>;
      }>(videosRes);
      expect(
        videosPanel.videos
          .map((row) => `${row.videoId}:${row.transcribed}`)
          .sort(),
      ).toEqual(["vidCiao001:true", "vidCiao002:false"]);

      // ── 4. Il passaggio: la trascrizione nomina un artista → proposta `origin: video`
      //       → il musica la riprende in una proposta di raccolta ─────────────────────
      await world.sendMessage(
        USER_A,
        videoChatId,
        "Se la trascrizione nomina un artista, scrivi la proposta al musica",
      );
      const musicProposal = await pendingProposal(
        world,
        videoChatId,
        "media.music_proposal",
      );
      expect(musicProposal.proposedBy?.id).toBe(USER_A);
      expect(musicProposal.payload).toMatchObject({
        origin: "video",
        videoId: "vidCiao001",
        videoTitle: "Ciao dal canale",
        artists: ["Lucio Battisti"],
        tracks: [{ artist: "Lucio Battisti", title: "La canzone del sole" }],
        note: "Nominato nella trascrizione del video",
      });
      // Nessuna scrittura diretta in raccolte o catalogo musicale: solo la proposta.
      expect(
        (await json<unknown[]>(
          await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
            user: USER_A,
          }),
        )).length,
      ).toBe(1);

      const musicProposalConfirmed = await world.confirm(
        USER_A,
        musicProposal.id,
        musicProposal.payload,
      );
      expect(musicProposalConfirmed.status).toBe("confirmed");
      expect(musicProposalConfirmed.result).toMatchObject({
        acknowledged: true,
        origin: "video",
        videoId: "vidCiao001",
        artists: ["Lucio Battisti"],
        trackCount: 1,
      });

      // Il `musica` riprende la proposta: il nome dell'artista arriva dalla ricevuta
      // della card confermata (come lo leggerebbe l'agente dal messaggio dell'utente).
      const artist = (musicProposalConfirmed.result!.artists as string[])[0]!;
      await world.sendMessage(
        USER_A,
        musicaChatId,
        `Crea una raccolta con ${artist} (proposta del video)`,
      );
      expect(observed.handoffSearch).toMatchObject({ status: "ok", count: 1 });
      expect(
        (observed.handoffSearch!.results as Array<{ videoId: string; title: string }>)[0],
      ).toMatchObject({ videoId: "vidBattisti1", title: "La canzone del sole" });
      expect(ytmCalls(world.capture)).toContain(
        "search Lucio Battisti --limit 5 --json",
      );

      const handoffProposal = await pendingProposal(
        world,
        musicaChatId,
        "media.collection",
      );
      expect(handoffProposal.payload).toMatchObject({
        operation: "create",
        name: "Lucio Battisti",
        description: "Brani di Lucio Battisti citati nella trascrizione del video",
        tracks: [
          {
            videoId: "vidBattisti1",
            title: "La canzone del sole",
            artists: ["Lucio Battisti"],
          },
        ],
      });
      const handoffConfirmed = await world.confirm(
        USER_A,
        handoffProposal.id,
        handoffProposal.payload,
      );
      expect(handoffConfirmed.status).toBe("confirmed");
      expect(handoffConfirmed.result).toMatchObject({
        operation: "create",
        name: "Lucio Battisti",
        remoteApplied: true,
        tracks: { count: 1, titles: ["La canzone del sole"] },
      });
      const allCollections = await json<Array<{ id: string; name: string }>>(
        await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      expect(allCollections.map((row) => row.name).sort()).toEqual([
        "Jazz per lavorare",
        "Lucio Battisti",
      ]);
      expect(ytmCalls(world.capture)).toContain(
        "playlist create Lucio Battisti --description Brani di Lucio Battisti citati nella trascrizione del video --json",
      );

      // ── 5. Sessione morta: il finto ytm esce con 1, il tool lo dice e non insiste ──
      const callsBeforeDead = ytmCalls(world.capture).length;
      await world.sendMessage(
        USER_A,
        musicaChatId,
        "Cerca un brano con la sessione morta",
      );
      expect(observed.deadSearch).toMatchObject({ status: "session_dead" });
      expect(observed.deadSearch!.message).toContain("ytm-login");
      expect(observed.deadSearch!.hint).toContain("fermati");
      // Nessun retry, nessun altro comando: una sola chiamata a ytm, quella fallita.
      expect(ytmCalls(world.capture).length).toBe(callsBeforeDead + 1);
      expect(ytmCalls(world.capture)).toContain("search dead sessione --limit 10 --json");
      const deadSerialized = JSON.stringify(observed.deadSearch);
      expect(deadSerialized).not.toContain("SUPERSEGRETO123");
      expect(deadSerialized).not.toContain("ALTROSEGRETO");
      expect(deadSerialized).not.toContain("SAPISIDHASH 1700000000");
      expect(deadSerialized).not.toContain(world.fixturesDir);

      // Impostazioni/pannello: `GET /api/media/ytm/status` esegue `ytm doctor`.
      setEnv({ FAKE_YTM_DOCTOR_CODE: "1" });
      const deadStatus = await json<{
        state: string;
        live: boolean;
        updatedAt: string | null;
        command: string;
      }>(
        await req("GET", `/media/ytm/status?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      expect(deadStatus).toMatchObject({
        state: "morta",
        live: false,
        updatedAt: CAPTURED_AT,
        command: `bun run ytm-login -- --instance ${INSTANCE_ID}`,
      });
      expect(JSON.stringify(deadStatus)).not.toContain("SUPERSEGRETO123");

      setEnv({ FAKE_YTM_DOCTOR_CODE: "0" });
      const liveStatus = await json<{ state: string; live: boolean }>(
        await req("GET", `/media/ytm/status?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      expect(liveStatus).toMatchObject({ state: "viva", live: true });

      // ── 7. Serializzazione: due chiamate a ytm nello stesso turno, una alla volta ──
      setEnv({
        FAKE_YTM_LOCK: world.lock,
        FAKE_YTM_LOG: world.log,
        FAKE_YTM_CONFLICTS: world.conflicts,
        FAKE_YTM_SLEEP_MS: "150",
      });
      await world.sendMessage(
        USER_A,
        musicaChatId,
        "Cerca due brani in parallelo",
      );
      expect(observed.parallelResults).toHaveLength(2);
      for (const result of observed.parallelResults) {
        expect(result.status).toBe("ok");
      }
      // Il finto ytm registra un conflitto (exit 90) se due processi si sovrappongono:
      // qui non deve esserci nessun conflitto…
      expect(fs.existsSync(world.conflicts)).toBe(false);
      // …e il log dice start/end alternati: le due ricerche sono in fila.
      const lines = logLines(world.log);
      expect(lines).toHaveLength(4);
      for (let index = 0; index < lines.length; index += 2) {
        expect(lines[index]!.startsWith("start search ")).toBe(true);
        expect(lines[index + 1]!.startsWith("end search ")).toBe(true);
      }
      // Le due chiamate sono davvero arrivate entrambe al CLI.
      const parallelCalls = ytmCalls(world.capture);
      expect(parallelCalls).toContain("search jazz per lavorare --limit 10 --json");
      expect(parallelCalls).toContain("search due brani --limit 10 --json");
      setEnv({
        FAKE_YTM_LOCK: undefined,
        FAKE_YTM_LOG: undefined,
        FAKE_YTM_CONFLICTS: undefined,
        FAKE_YTM_SLEEP_MS: undefined,
      });
    },
    30_000,
  );
});

// ---------------------------------------------------------------------------
// Lo scenario 8
// ---------------------------------------------------------------------------

describe("Media end-to-end: istanza condivisa (201)", () => {
  test(
    "scenario 8: un secondo membro vede le stesse raccolte e gli stessi canali; la sessione resta del titolare",
    async () => {
      const world = createWorld();
      const { req, json } = world;

      // A (titolare) riempie l'istanza dalle rotte del pannello: un canale risolto da
      // handle con yt-dlp, una raccolta con un brano.
      const channelRes = await req(
        "POST",
        `/media/channels?instance=${INSTANCE_ID}`,
        { user: USER_A, body: { url: "@canale-di-prova" } },
      );
      expect(channelRes.status).toBe(201);
      expect(await json<JsonRecord>(channelRes)).toMatchObject({
        instanceId: INSTANCE_ID,
        name: "Canale di prova",
        channelId: "UCprova123456",
        url: "https://www.youtube.com/channel/UCprova123456",
      });

      const createdRes = await req(
        "POST",
        `/media/collections?instance=${INSTANCE_ID}`,
        {
          user: USER_A,
          body: { name: "Raccolta condivisa", description: "Per tutti i membri" },
        },
      );
      expect(createdRes.status).toBe(201);
      const collection = await json<{ id: string; name: string }>(createdRes);
      const itemRes = await req(
        "POST",
        `/media/collections/${collection.id}/items?instance=${INSTANCE_ID}`,
        { user: USER_A, body: { videoId: "vid00000001" } },
      );
      expect(itemRes.status).toBe(201);

      // A aggiunge B (utente già registrato).
      const added = await req("POST", `/v1/instances/${INSTANCE_ID}/members`, {
        user: USER_A,
        body: { userId: USER_B },
      });
      expect(added.status).toBe(201);

      // B vede l'istanza (role=member) e gli stessi dati: raccolte, brani, canali.
      const bInstances = await json<{
        instances: Array<{ id: string; name: string; role: string }>;
      }>(await req("GET", "/v1/instances?app=media", { user: USER_B }));
      expect(bInstances.instances).toMatchObject([
        { id: INSTANCE_ID, name: "I miei media", role: "member" },
      ]);

      const aCollections = await json<Array<{ id: string; name: string }>>(
        await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      const bCollections = await json<Array<{ id: string; name: string }>>(
        await req("GET", `/media/collections?instance=${INSTANCE_ID}`, {
          user: USER_B,
        }),
      );
      expect(bCollections).toEqual(aCollections);
      expect(bCollections).toMatchObject([
        { name: "Raccolta condivisa" },
      ]);

      const bItems = await json<Array<{ videoId: string }>>(
        await req(
          "GET",
          `/media/collections/${collection.id}/items?instance=${INSTANCE_ID}`,
          { user: USER_B },
        ),
      );
      expect(bItems.map((row) => row.videoId)).toEqual(["vid00000001"]);

      const aChannels = await json<Array<{ channelId: string; name: string }>>(
        await req("GET", `/media/channels?instance=${INSTANCE_ID}`, {
          user: USER_A,
        }),
      );
      const bChannels = await json<Array<{ channelId: string; name: string }>>(
        await req("GET", `/media/channels?instance=${INSTANCE_ID}`, {
          user: USER_B,
        }),
      );
      expect(bChannels).toEqual(aChannels);
      expect(bChannels).toMatchObject([
        { channelId: "UCprova123456", name: "Canale di prova" },
      ]);

      // La sessione YouTube Music è del titolare: il membro non la vede (403).
      const bStatus = await req(
        "GET",
        `/media/ytm/status?instance=${INSTANCE_ID}`,
        { user: USER_B },
      );
      expect(bStatus.status).toBe(403);

      // C non è membro: l'istanza non esiste per lui (404), su ogni rotta.
      const cCollections = await req(
        "GET",
        `/media/collections?instance=${INSTANCE_ID}`,
        { user: USER_C },
      );
      expect(cCollections.status).toBe(404);
      const cChannels = await req(
        "GET",
        `/media/channels?instance=${INSTANCE_ID}`,
        { user: USER_C },
      );
      expect(cChannels.status).toBe(404);
      const cItems = await req("GET", `/media/items?instance=${INSTANCE_ID}`, {
        user: USER_C,
      });
      expect(cItems.status).toBe(404);
      const cVideos = await req("GET", `/media/videos?instance=${INSTANCE_ID}`, {
        user: USER_C,
      });
      expect(cVideos.status).toBe(404);
    },
    20_000,
  );
});
