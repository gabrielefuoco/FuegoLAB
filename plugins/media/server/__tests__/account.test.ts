import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { confirmAction, rejectAction } from "@core/hitl/service";
import { createInstanceResolver } from "@core/instances";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
  buildYoutubeCookieJar,
  createMediaBackendApp,
  createMediaService,
  createYtDlp,
  type MediaDatabase,
} from "../index";
import { mediaSchema } from "../schema";
import { FAKE_YT_DLP_SCRIPT } from "./fixtures/fake-ytdlp";

const FAKE_YTM = path.resolve(import.meta.dir, "fixtures", "fake-ytm.mjs");
const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);
const PLUGIN_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");
const INSTANCE = "inst-media-a";
const CHAT = "chat-account-1";
const SECRET_COOKIE = "__Secure-3PAPISID=SUPERSEGRETO123; SID=ALTROSEGRETO";

const cleanups: Array<() => void> = [];

// I test account lanciano piu' processi finti (ytm/yt-dlp): sotto carico il default
// di 5s e' troppo stretto.
setDefaultTimeout(30_000);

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

function sessionSecret(): string {
  return JSON.stringify({
    cookie: SECRET_COOKIE,
    authorization: "SAPISIDHASH 1700000000_supersegretohash",
    "x-goog-authuser": "0",
    origin: "https://music.youtube.com",
    capturedAt: "2026-12-17T09:30:00.000Z",
  });
}

function readerFor(secrets: Record<string, string>) {
  return (instanceId: string, key: string): string => {
    const value = secrets[`${instanceId}:${key}`];
    if (value === undefined) throw new Error("segreto non impostato");
    return value;
  };
}

function createHarness() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-media-account-"));
  const capture = path.join(tempDir, "capture.jsonl");
  const fakeYtdlpBin = path.join(tempDir, "fake-yt-dlp.ts");
  fs.writeFileSync(fakeYtdlpBin, FAKE_YT_DLP_SCRIPT, "utf8");
  setEnv({
    FAKE_YTM_CAPTURE: capture,
    FAKE_YTM_LOCK: undefined,
    FAKE_YTM_LOG: undefined,
    FAKE_YTM_CONFLICTS: undefined,
    FAKE_YTM_SLEEP_MS: undefined,
    FAKE_YTM_DOCTOR_CODE: "0",
    FAKE_YT_DLP_AUTH_FAIL: undefined,
  });

  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema: { ...coreSchema, ...mediaSchema } });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });
  runPluginMigrations(sqlite, [
    {
      id: "media",
      tableNames: Object.values(mediaSchema).map((table) => getTableName(table)),
      migrationsDir: PLUGIN_MIGRATIONS_DIR,
    },
  ]);

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  db.insert(coreSchema.instances)
    .values([
      { id: INSTANCE, appId: "media", name: "I miei media", createdAt: now },
      { id: "inst-media-b", appId: "media", name: "I miei media", createdAt: now },
    ])
    .run();

  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: INSTANCE, userId: "user-a", role: "owner" },
      { instanceId: INSTANCE, userId: "user-b", role: "member" },
      { instanceId: "inst-media-b", userId: "user-b", role: "owner" },
    ])
    .run();

  db.insert(coreSchema.chatSessions)
    .values({
      id: CHAT,
      userId: "user-a",
      appId: "media",
      agentId: "musica",
      instanceId: INSTANCE,
      piSessionPath: path.join(tempDir, `${CHAT}.jsonl`),
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const secrets: Record<string, string> = {
    [`${INSTANCE}:session`]: sessionSecret(),
  };
  const mediaDb = db as unknown as MediaDatabase;
  const service = createMediaService({ db: mediaDb });
  const appDef = createMediaBackendApp({
    db: mediaDb,
    resolveInstance: createInstanceResolver(db as never),
    dataDir: tempDir,
    getSecret: readerFor(secrets),
    ytm: {
      command: [process.execPath, FAKE_YTM],
      timeoutMs: 5000,
      now: () => new Date("2026-12-17T10:00:00.000Z"),
    },
    ytdlp: {
      command: [process.execPath, fakeYtdlpBin],
      minIntervalMs: 0,
    },
  });

  cleanups.push(() => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  return { tempDir, capture, sqlite, db, mediaDb, service, appDef, secrets };
}

type Harness = ReturnType<typeof createHarness>;

function ytmCalls(harness: Harness): string[] {
  if (!fs.existsSync(harness.capture)) return [];
  return fs
    .readFileSync(harness.capture, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { args: string[] }).args.join(" "));
}

function makeCtx(harness: Harness, agentId: "musica" | "video" = "musica") {
  const emitted: unknown[] = [];
  const ctx: ToolContext = {
    userId: "user-a",
    instanceId: INSTANCE,
    chatInstanceId: INSTANCE,
    authorId: "user-a",
    appId: "media",
    agentId,
    chatId: CHAT,
    turnId: `turn-${agentId}-1`,
    emitHitlProposed: (action) => emitted.push(action),
  };
  const tools = harness.appDef.agents[agentId]!.createTools(ctx);
  const tool = (name: string): CustomToolDefinition => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`tool mancante: ${name}`);
    return found;
  };
  const call = async (name: string, params: unknown) => {
    const res = await tool(name).execute(
      "tc-1",
      params as never,
      undefined,
      undefined,
      {} as never,
    );
    const content = res.content[0] as { text: string };
    return JSON.parse(content.text);
  };
  return { ctx, tools, tool, call, emitted };
}

function pendingRow(harness: Harness, actionId: string) {
  const row = harness.db
    .select()
    .from(coreSchema.pendingActions)
    .where(eq(coreSchema.pendingActions.id, actionId))
    .get();
  if (!row) throw new Error(`proposta ${actionId} non trovata`);
  return row;
}

async function confirmProposal(harness: Harness, actionId: string) {
  const row = pendingRow(harness, actionId);
  const confirmed = await confirmAction(
    {
      userId: "user-a",
      actionId,
      editedPayload: JSON.parse(row.payloadJson),
    },
    {
      database: harness.db as never,
      getApp: (id) => (id === "media" ? harness.appDef : undefined),
    },
  );
  return confirmed as typeof confirmed & { result: Record<string, any> };
}

async function rejectProposal(harness: Harness, actionId: string) {
  return rejectAction(
    { userId: "user-a", actionId },
    {
      database: harness.db as never,
      getApp: (id) => (id === "media" ? harness.appDef : undefined),
    },
  );
}

async function callRoute(
  harness: Harness,
  pathname: string,
  userId = "user-a",
): Promise<{ status: number; body: Record<string, any> }> {
  const appDef = harness.appDef;
  const { Hono } = await import("hono");
  const { jsonError, errorHandler } = await import("@core/http/errors");
  const app = new Hono<any>();
  app.onError(errorHandler);
  const api = new Hono<any>();
  api.use("*", async (c: any, next: any) => {
    c.set("user", {
      id: userId,
      name: userId,
      email: `${userId}@example.com`,
    });
    await next();
  });
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);
  const res = await app.request(pathname);
  const body = (await res.json()) as Record<string, any>;
  return { status: res.status, body };
}

describe("cookie jar YouTube per yt-dlp", () => {
  test("Netscape: dominio .youtube.com, tutte le coppie, nessun valore perso", () => {
    const jar = buildYoutubeCookieJar(
      "__Secure-3PAPISID=SUPERSEGRETO123; SID=ALTROSEGRETO; empty=; bad",
    );
    expect(jar).toContain("# Netscape HTTP Cookie File");
    expect(jar).toContain(
      ".youtube.com\tTRUE\t/\tTRUE\t2147483647\t__Secure-3PAPISID\tSUPERSEGRETO123",
    );
    expect(jar).toContain(
      ".youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tALTROSEGRETO",
    );
    expect(jar).not.toContain("empty");
    expect(jar).not.toContain("bad");
  });

  test("yt-dlp: file 0600 temporaneo passato con --cookies, poi rimosso", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-cookie-jar-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const seen: { args: string[]; file: string; mode: number; content: string }[] = [];
    const ytdlp = createYtDlp({
      dataDir: dir,
      getSecret: readerFor({ [`${INSTANCE}:session`]: sessionSecret() }),
      minIntervalMs: 0,
      runner: async (args) => {
        const index = args.indexOf("--cookies");
        const file = index >= 0 ? args[index + 1]! : "";
        seen.push({
          args,
          file,
          mode: fs.statSync(file).mode & 0o777,
          content: fs.readFileSync(file, "utf8"),
        });
        return {
          exitCode: 0,
          stderr: "",
          stdout:
            "vidWL000001\tVideo da vedere\tCanale WL\thttps://img.example/wl1.jpg\n",
        };
      },
    });

    const items = await ytdlp.accountPlaylist(INSTANCE, "WL", { limit: 5 });
    expect(items).toEqual([
      {
        videoId: "vidWL000001",
        title: "Video da vedere",
        channelTitle: "Canale WL",
        thumbUrl: "https://img.example/wl1.jpg",
      },
    ]);
    expect(seen).toHaveLength(1);
    const call = seen[0]!;
    expect(call.args).toContain("--cookies");
    expect(call.args).toContain("--flat-playlist");
    expect(call.args).toContain(
      "https://www.youtube.com/playlist?list=WL",
    );
    expect(call.content).toContain("__Secure-3PAPISID\tSUPERSEGRETO123");
    if (process.platform !== "win32") {
      expect(call.mode).toBe(0o600);
    }
    // Dopo l'uso il cookie jar non esiste più.
    expect(fs.existsSync(call.file)).toBe(false);
    const privateDir = path.join(dir, "private", "media", INSTANCE);
    const leftovers = fs
      .readdirSync(privateDir)
      .filter((name) => name.startsWith("yt-dlp-cookies-"));
    expect(leftovers).toHaveLength(0);
  });
});

describe("rotte account: stato, playlist, preferiti, cronologia, iscrizioni, video WL/LL", () => {
  test("GET /api/media/account: viva per musica e video con nome account; assente/morta senza segreto valido", async () => {
    const harness = createHarness();
    const ok = await callRoute(harness, `/api/media/account?instance=${INSTANCE}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      music: {
        connected: true,
        state: "viva",
        accountName: "Alice Prova",
      },
      video: { connected: true, state: "viva" },
    });

    // Istanza senza segreto: assente per entrambi.
    const absent = await callRoute(
      harness,
      "/api/media/account?instance=inst-media-b",
      "user-b",
    );
    expect(absent.status).toBe(200);
    expect(absent.body).toEqual({
      music: { connected: false, state: "assente", accountName: null },
      video: { connected: false, state: "assente" },
    });

    // Segreto corrotto: morta per entrambi.
    harness.secrets[`${INSTANCE}:session`] = "non-json";
    const dead = await callRoute(harness, `/api/media/account?instance=${INSTANCE}`);
    expect(dead.status).toBe(200);
    expect(dead.body).toEqual({
      music: { connected: false, state: "morta", accountName: null },
      video: { connected: false, state: "morta" },
    });
  });

  test("playlists: forma contrattuale, editable, conteggio di Liked Music e cache breve (una sola chiamata a ytm)", async () => {
    const harness = createHarness();
    const first = await callRoute(
      harness,
      `/api/media/account/playlists?instance=${INSTANCE}`,
    );
    expect(first.status).toBe(200);
    expect(first.body.playlists).toEqual([
      {
        // QA2 B3: il feed `playlist list` non porta il conteggio di LM (0 brani): il numero
        // vero arriva dal dettaglio (`playlist show LM` → trackCount 316).
        id: "LM",
        title: "Liked Music",
        description: "Auto playlist",
        privacy: null,
        itemCount: 316,
        thumbnails: ["https://img.example/liked.jpg"],
        editable: false,
      },
      {
        id: "PLesistente",
        title: "Playlist esistente",
        description: "Una playlist già su YouTube Music",
        privacy: null,
        itemCount: 2,
        thumbnails: ["https://img.example/playlist.jpg"],
        editable: true,
      },
    ]);
    expect(first.body.playlists[0].itemCount).not.toBe(0);
    const callsAfterFirst = ytmCalls(harness).filter((call) =>
      call.startsWith("playlist list"),
    );
    expect(callsAfterFirst).toHaveLength(1);
    expect(
      ytmCalls(harness).filter((call) => call.startsWith("playlist show LM")),
    ).toEqual(["playlist show LM --limit 1 --json"]);

    const second = await callRoute(
      harness,
      `/api/media/account/playlists?instance=${INSTANCE}`,
    );
    expect(second.status).toBe(200);
    expect(
      ytmCalls(harness).filter((call) => call.startsWith("playlist list")),
    ).toHaveLength(1);
    // Anche il conteggio di LM viene dalla cache breve: nessuna seconda chiamata.
    expect(
      ytmCalls(harness).filter((call) => call.startsWith("playlist show LM")),
    ).toHaveLength(1);
  });

  test("liked-songs, history, subscriptions: forma contrattuale e limit", async () => {
    const harness = createHarness();
    const liked = await callRoute(
      harness,
      `/api/media/account/liked-songs?instance=${INSTANCE}&limit=1`,
    );
    expect(liked.status).toBe(200);
    expect(liked.body.items).toHaveLength(1);
    expect(liked.body.items[0]).toEqual({
      videoId: "like0000001",
      title: "Brano piaciuto",
      artists: ["Artista like"],
      album: "Album like",
      thumbUrl: "https://img.example/like.jpg",
    });

    const history = await callRoute(
      harness,
      `/api/media/account/history?instance=${INSTANCE}&limit=10`,
    );
    expect(history.status).toBe(200);
    expect(history.body.items[0]).toMatchObject({
      videoId: "hist00000001",
      title: "Ascoltato di recente",
      artists: ["Artista storico"],
      album: null,
      thumbUrl: null,
    });

    const subscriptions = await callRoute(
      harness,
      `/api/media/account/subscriptions?instance=${INSTANCE}`,
    );
    expect(subscriptions.status).toBe(200);
    expect(subscriptions.body.items).toEqual([
      {
        channelId: "UCiscritto1",
        name: "Artista seguito",
        thumbUrl: "https://img.example/sub.jpg",
      },
    ]);

    const badLimit = await callRoute(
      harness,
      `/api/media/account/liked-songs?instance=${INSTANCE}&limit=zero`,
    );
    expect(badLimit.status).toBe(400);
  });

  test("sessione assente/morta → 409 {code,message} sulle rotte dati", async () => {
    const harness = createHarness();
    const absent = await callRoute(
      harness,
      "/api/media/account/playlists?instance=inst-media-b",
      "user-b",
    );
    expect(absent.status).toBe(409);
    expect(absent.body.code).toBe("SESSION_ABSENT");
    expect(absent.body.message).toContain("ytm-login");

    harness.secrets[`${INSTANCE}:session`] = JSON.stringify({ cookie: "SID=x" });
    const dead = await callRoute(
      harness,
      `/api/media/account/liked-songs?instance=${INSTANCE}`,
    );
    expect(dead.status).toBe(409);
    expect(dead.body.code).toBe("SESSION_DEAD");
    expect(dead.body.message).toContain("ytm-login");

    const deadVideo = await callRoute(
      harness,
      `/api/media/account/video/watch-later?instance=${INSTANCE}`,
    );
    expect(deadVideo.status).toBe(409);
    expect(deadVideo.body.code).toBe("SESSION_DEAD");
  });

  test("video liked/watch-later: yt-dlp con cookie jar, forma contrattuale e 409 su login required", async () => {
    const harness = createHarness();
    const liked = await callRoute(
      harness,
      `/api/media/account/video/liked?instance=${INSTANCE}&limit=10`,
    );
    expect(liked.status).toBe(200);
    expect(liked.body.items).toEqual([
      {
        videoId: "vidLL000001",
        title: "Video piaciuto",
        channelTitle: "Canale LL",
        thumbUrl: "https://img.example/ll1.jpg",
      },
    ]);

    const later = await callRoute(
      harness,
      `/api/media/account/video/watch-later?instance=${INSTANCE}&limit=10`,
    );
    expect(later.status).toBe(200);
    expect(later.body.items).toEqual([
      {
        videoId: "vidWL000001",
        title: "Video da vedere",
        channelTitle: "Canale WL",
        thumbUrl: "https://img.example/wl1.jpg",
      },
      {
        videoId: "vidWL000002",
        title: "Altro da vedere",
        channelTitle: null,
        thumbUrl: "https://i.ytimg.com/vi/vidWL000002/mqdefault.jpg",
      },
    ]);

    // Nessun cookie jar lasciato in giro.
    const privateDir = path.join(
      harness.tempDir,
      "private",
      "media",
      INSTANCE,
    );
    expect(
      fs
        .readdirSync(privateDir)
        .filter((name) => name.startsWith("yt-dlp-cookies-")),
    ).toHaveLength(0);

    // yt-dlp dice login required: 409 SESSION_DEAD (limit diverso, nessuna cache).
    setEnv({ FAKE_YT_DLP_AUTH_FAIL: "1" });
    const dead = await callRoute(
      harness,
      `/api/media/account/video/watch-later?instance=${INSTANCE}&limit=9`,
    );
    expect(dead.status).toBe(409);
    expect(dead.body.code).toBe("SESSION_DEAD");
  });
});

describe("tool account: letture", () => {
  test("musica legge playlist, piaciuti, cronologia, libreria e contenuto playlist senza catalogo locale", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness, "musica");

    const playlists = await call("media_account_playlists", {});
    expect(playlists.status).toBe("ok");
    expect(playlists.count).toBe(2);
    expect(playlists.playlists[0]).toMatchObject({
      id: "LM",
      title: "Liked Music",
      itemCount: 316,
      editable: false,
    });
    expect(playlists.playlists[1]).toMatchObject({
      id: "PLesistente",
      title: "Playlist esistente",
      editable: true,
    });

    const liked = await call("media_account_liked_songs", { limit: 10 });
    expect(liked.status).toBe("ok");
    expect(liked.items.map((item: { videoId: string }) => item.videoId)).toEqual([
      "like0000001",
      "like0000002",
    ]);

    const history = await call("media_account_history", { limit: 10 });
    expect(history.status).toBe("ok");
    expect(history.items.map((item: { videoId: string }) => item.videoId)).toEqual([
      "hist00000001",
      "hist00000002",
    ]);

    const library = await call("media_account_library", {});
    expect(library.status).toBe("ok");
    expect(library.albums[0]).toMatchObject({
      browseId: "MPREb_album1",
      title: "Album in libreria",
    });
    expect(library.artists[0]).toMatchObject({
      channelId: "UCartista1",
      name: "Artista in libreria",
    });
    expect(library.subscriptions[0]).toMatchObject({
      channelId: "UCiscritto1",
      name: "Artista seguito",
    });

    const items = await call("media_playlist_items", {
      playlistId: "PLesistente",
      limit: 10,
    });
    expect(items.status).toBe("ok");
    expect(items.playlist).toMatchObject({
      id: "PLesistente",
      title: "Playlist esistente",
      privacy: "Privata",
    });
    expect(items.items.map((item: { videoId: string }) => item.videoId)).toEqual([
      "esist0000001",
      "esist0000002",
    ]);

    // Il catalogo locale è rimasto vuoto: le letture account non scrivono da sole.
    expect(harness.service.listItems(INSTANCE)).toHaveLength(0);
  });

  test("video legge playlist, contenuto, piaciuti e Guarda dopo; sessione morta → session_dead", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness, "video");

    const playlists = await call("media_account_playlists", {});
    expect(playlists.status).toBe("ok");
    expect(playlists.count).toBe(2);

    const items = await call("media_playlist_items", { playlistId: "PLesistente" });
    expect(items.status).toBe("ok");
    expect(items.count).toBe(2);

    const liked = await call("media_video_liked", { limit: 5 });
    expect(liked.status).toBe("ok");
    expect(liked.items[0].videoId).toBe("vidLL000001");

    const later = await call("media_video_watch_later", { limit: 5 });
    expect(later.status).toBe("ok");
    expect(later.items.map((item: { videoId: string }) => item.videoId)).toEqual([
      "vidWL000001",
      "vidWL000002",
    ]);

    // Sessione corrotta: esito tipizzato, nessun segreto.
    harness.secrets[`${INSTANCE}:session`] = "non-json";
    const dead = await call("media_video_liked", {});
    expect(dead.status).toBe("session_dead");
    expect(dead.hint).toContain("fermati");
  });
});

describe("proposte HITL account: playlist, libreria, like video", () => {
  test("media_propose_account_playlist: create → card con titoli, conferma → ytm create+add, reject → nessuna scrittura", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness, "musica");
    // Un brano nel catalogo (da media_search) per risolvere titolo/artisti.
    await call("media_search", { query: "brano", limit: 5 });

    const proposed = await call("media_propose_account_playlist", {
      operation: "create",
      name: "Nuova playlist",
      description: "Per il viaggio",
      tracks: [{ videoId: "vid00000001" }],
      note: "chiesto dall'utente",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.summary).toContain("Nuova playlist");
    expect(emitted).toHaveLength(1);
    const row = pendingRow(harness, proposed.actionId);
    expect(row.actionType).toBe(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE);
    const payload = JSON.parse(row.payloadJson);
    expect(payload).toMatchObject({
      operation: "create",
      name: "Nuova playlist",
      description: "Per il viaggio",
      tracks: [
        {
          videoId: "vid00000001",
          title: "Brano di prova",
          artists: ["Artista di prova"],
        },
      ],
    });
    expect(ytmCalls(harness).filter((c) => c.startsWith("playlist"))).toHaveLength(0);

    const confirmed = await confirmProposal(harness, proposed.actionId);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      operation: "create",
      playlistId: "PLcreata01",
      name: "Nuova playlist",
      remoteApplied: true,
      tracks: { count: 1, titles: ["Brano di prova"] },
    });
    const calls = ytmCalls(harness);
    expect(calls).toContain(
      "playlist create Nuova playlist --description Per il viaggio --json",
    );
    expect(calls).toContain("playlist add PLcreata01 --json -- vid00000001");

    // Un'altra proposta rifiutata non tocca ytm.
    const rejected = await call("media_propose_account_playlist", {
      operation: "delete",
      playlistId: "PLesistente",
    });
    expect(rejected.status).toBe("pending_user_confirmation");
    const beforeReject = ytmCalls(harness).length;
    const rejectedResult = await rejectProposal(harness, rejected.actionId);
    expect(rejectedResult.status).toBe("rejected");
    expect(ytmCalls(harness)).toHaveLength(beforeReject);
  });

  test("playlist account: update, add_items, remove_items e delete su playlist esistente", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness, "musica");
    await call("media_search", { query: "brano", limit: 5 });

    const update = await call("media_propose_account_playlist", {
      operation: "update",
      playlistId: "PLesistente",
      description: "Nuova descrizione",
    });
    expect(update.status).toBe("pending_user_confirmation");
    expect(update.summary).toContain("Playlist esistente");
    const updated = await confirmProposal(harness, update.actionId);
    expect(updated.result).toMatchObject({
      operation: "update",
      playlistId: "PLesistente",
      name: "Playlist esistente",
      remoteApplied: true,
    });
    expect(ytmCalls(harness)).toContain(
      "playlist edit PLesistente --description Nuova descrizione --json",
    );
    expect(
      ytmCalls(harness).some((c) => c.includes("playlist edit PLesistente --title")),
    ).toBe(false);

    const add = await call("media_propose_account_playlist", {
      operation: "add_items",
      playlistId: "PLesistente",
      tracks: [{ videoId: "vid00000001" }],
    });
    expect(add.status).toBe("pending_user_confirmation");
    const added = await confirmProposal(harness, add.actionId);
    expect(added.result.tracks).toEqual({ count: 1, titles: ["Brano di prova"] });
    expect(ytmCalls(harness)).toContain(
      "playlist add PLesistente --json --duplicates -- vid00000001",
    );

    const remove = await call("media_propose_account_playlist", {
      operation: "remove_items",
      playlistId: "PLesistente",
      tracks: [{ videoId: "esist0000001" }],
    });
    expect(remove.status).toBe("pending_user_confirmation");
    const removed = await confirmProposal(harness, remove.actionId);
    expect(removed.result.tracks).toEqual({
      count: 1,
      titles: ["Prima traccia esistente"],
    });
    expect(ytmCalls(harness)).toContain(
      "playlist remove-items PLesistente -- esist0000001",
    );

    const del = await call("media_propose_account_playlist", {
      operation: "delete",
      playlistId: "PLesistente",
    });
    expect(del.status).toBe("pending_user_confirmation");
    expect(del.trackCount).toBe(2);
    const deleted = await confirmProposal(harness, del.actionId);
    expect(deleted.result).toMatchObject({
      operation: "delete",
      playlistId: "PLesistente",
      name: "Playlist esistente",
      tracks: { count: 2 },
    });
    expect(ytmCalls(harness)).toContain("playlist show PLesistente --limit 100 --json");
    expect(ytmCalls(harness)).toContain("playlist delete PLesistente --json");
  });

  test("media_propose_library: add/remove e subscribe/unsubscribe via HITL", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness, "musica");
    await call("media_search", { query: "brano", limit: 5 });

    const add = await call("media_propose_library", {
      operation: "add",
      tracks: [{ videoId: "vid00000001" }],
    });
    expect(add.status).toBe("pending_user_confirmation");
    const addRow = pendingRow(harness, add.actionId);
    expect(addRow.actionType).toBe(MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE);
    expect(add.summary).toContain("libreria");
    const added = await confirmProposal(harness, add.actionId);
    expect(added.result).toMatchObject({
      acknowledged: true,
      operation: "add",
      remoteApplied: true,
      tracks: { count: 1, titles: ["Brano di prova"] },
    });
    expect(ytmCalls(harness)).toContain("library add --json -- vid00000001");

    const remove = await call("media_propose_library", {
      operation: "remove",
      tracks: [{ videoId: "vid00000001" }],
    });
    const removed = await confirmProposal(harness, remove.actionId);
    expect(removed.result.operation).toBe("remove");
    expect(removed.result.message).toContain("Tolti dalla libreria");
    expect(ytmCalls(harness)).toContain("library remove --json -- vid00000001");

    const subscribe = await call("media_propose_library", {
      operation: "subscribe",
      artists: [{ channelId: "UCiscritto1", name: "Artista seguito" }],
    });
    const subscribed = await confirmProposal(harness, subscribe.actionId);
    expect(subscribed.result).toMatchObject({
      operation: "subscribe",
      artists: { count: 1, names: ["Artista seguito"] },
    });
    expect(ytmCalls(harness)).toContain("library subscribe --json -- UCiscritto1");

    const unsubscribe = await call("media_propose_library", {
      operation: "unsubscribe",
      artists: [{ channelId: "UCiscritto1", name: "Artista seguito" }],
    });
    const unsubscribed = await confirmProposal(harness, unsubscribe.actionId);
    expect(unsubscribed.result.operation).toBe("unsubscribe");
    expect(ytmCalls(harness)).toContain(
      "library unsubscribe --json -- UCiscritto1",
    );
  });

  test("media_propose_library: add di un video musicale risponde 422 chiaro, non 429", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness, "musica");
    await call("media_search", { query: "brano", limit: 5 });

    const add = await call("media_propose_library", {
      operation: "add",
      tracks: [{ videoId: "vidnotoken1", title: "Video musicale" }],
    });
    expect(add.status).toBe("pending_user_confirmation");
    const err = await confirmProposal(harness, add.actionId).catch((error) => error);
    expect((err as { status?: number }).status).toBe(422);
    expect(String((err as Error).message)).toContain(
      "Non riesco a salvare questo brano in libreria",
    );
    expect(String((err as Error).message)).toContain("video musicale");
    expect(String((err as Error).message)).not.toContain("rate limit");
    // La scrittura non e mai partita: nessuna chiamata di modifica a ytm.
    expect(ytmCalls(harness).filter((entry) => entry.includes("library add"))).toEqual([
      "library add --json -- vidnotoken1",
    ]);
  });

  test("video: media_propose_account_playlist con handler condivisi (niente like dai video)", async () => {
    const harness = createHarness();
    const { call, tools } = makeCtx(harness, "video");

    // QA2 B4: il like video non è supportato in modo affidabile (rate_song tocca i Liked
    // Songs di YouTube Music, non i «Piaciuti nei video»): il tool non esiste più.
    expect(tools.map((tool) => tool.name)).not.toContain("media_propose_like");

    const created = await call("media_propose_account_playlist", {
      operation: "create",
      name: "Video da rivedere",
      tracks: [{ videoId: "vidLL000001", title: "Video piaciuto" }],
    });
    expect(created.status).toBe("pending_user_confirmation");
    const confirmed = await confirmProposal(harness, created.actionId);
    expect(confirmed.result).toMatchObject({
      operation: "create",
      playlistId: "PLcreata01",
    });
    expect(ytmCalls(harness)).toContain(
      "playlist create Video da rivedere --json",
    );
    expect(ytmCalls(harness)).toContain(
      "playlist add PLcreata01 --json -- vidLL000001",
    );
  });
});
