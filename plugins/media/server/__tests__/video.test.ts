import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { confirmAction } from "@core/hitl/service";
import { createInstanceResolver } from "@core/instances";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  channelVideosUrl,
  cleanSubtitleText,
  createMediaBackendApp,
  createMediaService,
  createYtDlp,
  normalizeChannelInput,
  type MediaDatabase,
} from "../index";
import { mediaSchema } from "../schema";
import { createVideoTools } from "../videoTools";
import { FAKE_YT_DLP_SCRIPT } from "./fixtures/fake-ytdlp";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);
const PLUGIN_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

// Il finto `yt-dlp` sta in `fixtures/fake-ytdlp.ts` (condiviso con lo scenario e2e di Media).
function createHarness() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-media-video-"));
  const fakeBin = path.join(tempDir, "fake-yt-dlp.ts");
  fs.writeFileSync(fakeBin, FAKE_YT_DLP_SCRIPT, "utf8");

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
      { id: "inst-media-a", appId: "media", name: "I miei media", createdAt: now },
      { id: "inst-media-b", appId: "media", name: "I miei media", createdAt: now },
    ])
    .run();

  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "inst-media-a", userId: "user-a", role: "owner" },
      { instanceId: "inst-media-b", userId: "user-b", role: "owner" },
    ])
    .run();

  // La chat del turno (le proposte HITL hanno una FK su chat_sessions).
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-video-1",
      userId: "user-a",
      appId: "media",
      agentId: "video",
      instanceId: "inst-media-a",
      piSessionPath: path.join(tempDir, "chat-video-1.jsonl"),
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const mediaDb = db as unknown as MediaDatabase;
  const service = createMediaService({ db: mediaDb });
  const appDef = createMediaBackendApp({
    db: mediaDb,
    resolveInstance: createInstanceResolver(db as never),
    dataDir: tempDir,
    // Il finto yt-dlp parla la stessa lingua del vero; delay 0 per test veloci.
    ytdlp: { command: [process.execPath, fakeBin], minIntervalMs: 0 },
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

  return { tempDir, sqlite, db, mediaDb, service, appDef };
}

function makeCtx(harness: ReturnType<typeof createHarness>) {
  const emitted: unknown[] = [];
  const ctx: ToolContext = {
    userId: "user-a",
    instanceId: "inst-media-a",
    chatInstanceId: "inst-media-a",
    authorId: "user-a",
    appId: "media",
    agentId: "video",
    chatId: "chat-video-1",
    turnId: "turn-video-1",
    emitHitlProposed: (action) => emitted.push(action),
  };
  const tools = harness.appDef.agents.video!.createTools(ctx);
  const tool = (name: string): CustomToolDefinition => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`tool mancante: ${name}`);
    return found;
  };
  const call = async (name: string, params: unknown) => {
    const res = await tool(name).execute("tc-1", params as never, undefined, undefined, {} as never);
    const content = res.content[0] as { text: string };
    return JSON.parse(content.text);
  };
  return { ctx, tools, tool, call, emitted };
}

describe("agente video: definizione, prompt e manifest", () => {
  test("il plugin dichiara l'agente video con i suoi tool e il workspace (senza shell)", () => {
    const harness = createHarness();
    const video = harness.appDef.agents.video!;
    expect(video.id).toBe("video");
    expect(video.name).toBe("Video");
    // Il prompt dice chi è, i limiti: niente sessione, solo sottotitoli, 429 → si ferma.
    expect(video.systemPrompt).toContain("sessione");
    expect(video.systemPrompt).toContain("429");
    expect(video.systemPrompt).toContain("sottotitoli");
    expect(video.systemPrompt).toContain("musica");
    expect(video.toolbox).toEqual({
      workspace: true,
      sandbox: false,
      skills: "readonly",
    });
    expect((video as { toolNames?: string[] }).toolNames).toEqual([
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
    ]);
    for (const name of (video as { toolNames?: string[] }).toolNames!) {
      expect(video.toolLabels?.[name]?.length ?? 0).toBeGreaterThan(0);
    }
    // QA2 B4: il like del wrapper scrive sui Liked Songs di YouTube Music, non sui «Piaciuti
    // nei video»: il video non propone più una card di like e il prompt lo dice.
    expect((video as { toolNames?: string[] }).toolNames).not.toContain(
      "media_propose_like",
    );
    expect(video.systemPrompt).toContain("I like/unlike NON sono un'azione del video");

    const { tools } = makeCtx(harness);
    expect(tools.map((entry) => entry.name)).toEqual([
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
    ]);
    for (const entry of tools) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
    }
    // Accanto a musica; il segnaposto curator è stato tolto (era l'agente di default
    // che rispondeva senza tool — visto dal vivo il 17/12).
    expect(harness.appDef.agents.musica).toBeDefined();
    expect(harness.appDef.agents.curator).toBeUndefined();
  });

  test("il manifest web dichiara l'agente video accanto a quello che c'è", () => {
    const manifest = fs.readFileSync(
      path.resolve(import.meta.dir, "../../web/manifest.ts"),
      "utf8",
    );
    expect(manifest).toContain('id: "video"');
    expect(manifest).toContain('name: "Video"');
    expect(manifest).toContain('id: "musica"');
    expect(manifest).not.toContain('id: "curator"');
  });

  test("normalizzazione di URL, handle e channel_id; tab /videos per il catalogo", () => {
    expect(normalizeChannelInput("@canale-di-prova")).toEqual({
      url: "https://www.youtube.com/@canale-di-prova",
      channelId: null,
    });
    expect(normalizeChannelInput("canale-di-prova")).toEqual({
      url: "https://www.youtube.com/@canale-di-prova",
      channelId: null,
    });
    expect(normalizeChannelInput("UCprova123456")).toEqual({
      url: "https://www.youtube.com/channel/UCprova123456",
      channelId: "UCprova123456",
    });
    expect(
      normalizeChannelInput("https://www.youtube.com/channel/UCprova123456"),
    ).toEqual({
      url: "https://www.youtube.com/channel/UCprova123456",
      channelId: "UCprova123456",
    });
    expect(() => normalizeChannelInput("https://example.com/canale")).toThrow();
    expect(channelVideosUrl("https://www.youtube.com/@canale")).toBe(
      "https://www.youtube.com/@canale/videos",
    );
    expect(channelVideosUrl("https://www.youtube.com/@canale/shorts")).toBe(
      "https://www.youtube.com/@canale/shorts",
    );
  });
});

describe("agente video: canali seguiti", () => {
  test("aggiunge un canale da handle, propone il nome, rifiuta il doppione e lo rimuove", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const empty = await call("media_list_channels", {});
    expect(empty.count).toBe(0);

    const added = await call("media_add_channel", {
      url: "@canale-di-prova",
    });
    expect(added.status).toBe("ok");
    expect(added.channel.channelId).toBe("UCprova123456");
    expect(added.channel.name).toBe("Canale di prova");
    expect(added.channel.url).toBe(
      "https://www.youtube.com/channel/UCprova123456",
    );

    const listed = await call("media_list_channels", {});
    expect(listed.count).toBe(1);
    expect(listed.channels[0].channelId).toBe("UCprova123456");

    // Lo stesso canale (anche con nome diverso) è un doppione.
    const duplicate = await call("media_add_channel", {
      url: "https://www.youtube.com/@canale-di-prova/videos",
      name: "Altro nome",
    });
    expect(duplicate.status).toBe("exists");

    // Canale inesistente: yt-dlp fallisce, il tool lo dice e non inventa nulla.
    const missing = await call("media_add_channel", {
      url: "@canale-inesistente",
    });
    expect(missing.status).toBe("error");
    expect(missing.message).toContain("yt-dlp");

    // Rimozione per channel_id YouTube: ricevuta e lista vuota.
    const removed = await call("media_remove_channel", {
      channelId: "UCprova123456",
    });
    expect(removed.status).toBe("ok");
    expect(removed.removed.name).toBe("Canale di prova");
    expect((await call("media_list_channels", {})).count).toBe(0);

    const again = await call("media_remove_channel", {
      channelId: "UCprova123456",
    });
    expect(again.status).toBe("not_found");
  });
});

describe("agente video: catalogo video del canale", () => {
  test("media_channel_videos ritorna i video del canale e li mette in media_items come kind video", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);
    await call("media_add_channel", { url: "@canale-di-prova" });

    const first = await call("media_channel_videos", {
      channelId: "UCprova123456",
    });
    expect(first.status).toBe("ok");
    expect(first.count).toBe(2);
    expect(first.newCount).toBe(2);
    expect(first.videos).toEqual([
      { videoId: "vidCiao001", title: "Ciao dal canale", isNew: true },
      { videoId: "vidCiao002", title: "Secondo video", isNew: true },
    ]);

    const items = harness.service.listItems("inst-media-a", { kind: "video" });
    expect(items.map((item) => item.videoId).sort()).toEqual([
      "vidCiao001",
      "vidCiao002",
    ]);
    expect(items[0]!.channelTitle).toBe("Canale di prova");

    // Seconda lettura: stessi video, nessuno nuovo.
    const second = await call("media_channel_videos", {
      channelId: "UCprova123456",
    });
    expect(second.newCount).toBe(0);
    expect(second.videos.every((video: { isNew: boolean }) => !video.isNew)).toBe(
      true,
    );

    // Il catalogo è dell'istanza: l'altra istanza non lo vede.
    expect(harness.service.listItems("inst-media-b")).toHaveLength(0);

    const unknown = await call("media_channel_videos", {
      channelId: "UCsconosciuto",
    });
    expect(unknown.status).toBe("not_found");
  });

  test("media_channel_videos con query filtra prima di inserire nel catalogo e usa limit default 10", async () => {
    const harness = createHarness();
    const seenLimits: Array<number | undefined> = [];
    const customTools = createVideoTools(makeCtx(harness).ctx, {
      service: harness.service,
      ytdlp: {
        resolveChannel: async () => ({
          channelId: "UCted001",
          name: "TED-Ed",
          url: "https://www.youtube.com/channel/UCted001",
        }),
        listChannelVideos: async (_url, limit) => {
          seenLimits.push(limit);
          return [
            { videoId: "vid1", title: "How sleep cleans the brain" },
            { videoId: "vid2", title: "The history of pasta" },
            { videoId: "vid3", title: "Why do we SLEEP?" },
          ];
        },
        probeVideo: async () => {
          throw new Error("unused");
        },
        transcribe: async () => {
          throw new Error("unused");
        },
        accountPlaylist: async () => {
          throw new Error("unused");
        },
        videoAccountStatus: async () => ({
          connected: true,
          state: "viva" as const,
        }),
      },
    });
    const listVideosTool = customTools.find((t) => t.name === "media_channel_videos")!;
    harness.service.createChannel("inst-media-a", {
      name: "TED-Ed",
      channelId: "UCted001",
      url: "https://www.youtube.com/channel/UCted001",
    });

    const raw = await listVideosTool.execute(
      "tc-q",
      { channelId: "UCted001", query: "sleep" } as never,
      undefined,
      undefined,
      {} as never,
    );
    const parsed = JSON.parse((raw.content[0] as { text: string }).text);

    expect(seenLimits).toEqual([10]);
    expect(parsed.count).toBe(2);
    expect(parsed.newCount).toBe(2);
    expect(parsed.videos.map((v: { videoId: string }) => v.videoId)).toEqual(["vid1", "vid3"]);
    // Solo i video corrispondenti a `query` sono entrati in catalogo (vid2 escluso).
    const catalogIds = harness.service
      .listItems("inst-media-a", { kind: "video" })
      .map((item) => item.videoId)
      .sort();
    expect(catalogIds).toEqual(["vid1", "vid3"]);
  });

  test("un canale che finisce in 429/gating risponde rate_limited e non insiste", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);
    harness.service.createChannel("inst-media-a", {
      name: "Canale bloccato",
      channelId: "ratelimit-channel",
      url: "https://www.youtube.com/channel/ratelimit-channel",
    });

    const result = await call("media_channel_videos", {
      channelId: "ratelimit-channel",
    });
    expect(result.status).toBe("rate_limited");
    expect(result.message).toContain("429");
    expect(result.hint).toContain("fermati");
  });
});

describe("agente video: trascrizione dai soli sottotitoli", () => {
  test("media_transcribe scrive markdown pulito nel workspace e ritorna il path, non il testo", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const result = await call("media_transcribe", { videoId: "vidCiao001" });
    expect(result.status).toBe("ok");
    expect(result.videoId).toBe("vidCiao001");
    expect(result.title).toBe("Video di prova");
    expect(result.channelTitle).toBe("Canale di prova");
    expect(result.language).toBe("it");
    expect(result.path).toBe("out/transcripts/vidCiao001.md");
    expect(result.lines).toBe(3);
    expect(result.chars).toBeGreaterThan(0);
    expect(result.message).toContain("riassumi");

    // Il documento grande non viaggia nel contesto del turno.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Battisti");
    expect(serialized).not.toContain("canzone del sole");

    const file = path.join(
      harness.tempDir,
      "workspaces",
      "inst-media-a",
      "out",
      "transcripts",
      "vidCiao001.md",
    );
    expect(fs.existsSync(file)).toBe(true);
    const markdown = fs.readFileSync(file, "utf8");
    expect(markdown).toContain("# Video di prova");
    expect(markdown).toContain("- Video: https://youtu.be/vidCiao001");
    expect(markdown).toContain("- Canale: Canale di prova");
    expect(markdown).toContain("- Lingua: it");
    expect(markdown).toContain("Oggi parliamo di Lucio Battisti");
    expect(markdown).toContain("e del brano La canzone del sole.");
    // Pulizia: niente intestazioni VTT, tempi, tag inline, duplicati consecutivi.
    expect(markdown).not.toContain("WEBVTT");
    expect(markdown).not.toContain("-->");
    expect(markdown).not.toContain("<v");
    expect(markdown).not.toContain("Kind:");
    expect(markdown.match(/Ciao a tutti/g)).toHaveLength(1);

    // Il video trascritto entra nel catalogo come `video`.
    const item = harness.service.getItemByVideoId("inst-media-a", "vidCiao001");
    expect(item?.kind).toBe("video");
    expect(item?.title).toBe("Video di prova");
  });

  test("video senza sottotitoli: no_subtitles, nessun file; videoId non valido: errore", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const noSubs = await call("media_transcribe", { videoId: "nosubs00001" });
    expect(noSubs.status).toBe("no_subtitles");
    const file = path.join(
      harness.tempDir,
      "workspaces",
      "inst-media-a",
      "out",
      "transcripts",
      "nosubs00001.md",
    );
    expect(fs.existsSync(file)).toBe(false);

    const invalid = await call("media_transcribe", { videoId: "../fuori" });
    expect(invalid.status).toBe("error");
    expect(invalid.message).toContain("videoId non valido");
  });

  test("YouTube blocca (429/gating): rate_limited e nessun file scritto", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const limited = await call("media_transcribe", { videoId: "ratelimit01" });
    expect(limited.status).toBe("rate_limited");
    expect(limited.message).toContain("429");
    expect(limited.hint).toContain("fermati");

    const gated = await call("media_transcribe", { videoId: "gated000001" });
    expect(gated.status).toBe("rate_limited");

    const transcriptsDir = path.join(
      harness.tempDir,
      "workspaces",
      "inst-media-a",
      "out",
      "transcripts",
    );
    expect(fs.existsSync(transcriptsDir)).toBe(false);
  });

  test("il pulitore SRT/VTT toglie indici, tempi, tag e duplicati consecutivi", () => {
    const srt = [
      "1",
      "00:00:00,000 --> 00:00:02,000",
      "<i>Prima riga</i>",
      "",
      "2",
      "00:00:02,000 --> 00:00:04,000",
      "Prima riga",
      "",
      "3",
      "00:00:04,000 --> 00:00:06,000",
      "Seconda riga",
      "",
    ].join("\n");
    expect(cleanSubtitleText(srt)).toEqual(["Prima riga", "Seconda riga"]);
  });
});

describe("agente video: la proposta al musica", () => {
  test("media_propose_music scrive una proposta HITL con origin video, deduplicata e confermabile dal motore", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness);
    harness.service.upsertItem("inst-media-a", {
      videoId: "vidCiao001",
      kind: "video",
      title: "Video di prova",
    });

    const proposed = await call("media_propose_music", {
      videoId: "vidCiao001",
      artists: ["Lucio Battisti"],
      tracks: [
        { artist: "Lucio Battisti", title: "La canzone del sole" },
      ],
      note: "Citato nella trascrizione del video",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.origin).toBe("video");
    expect(proposed.deduplicated).toBe(false);
    expect(emitted).toHaveLength(1);

    // Nel motore: riga in pending_actions dell'istanza, con l'autore del turno.
    const rows = harness.db
      .select()
      .from(coreSchema.pendingActions)
      .where(eq(coreSchema.pendingActions.actionType, MEDIA_MUSIC_PROPOSAL_ACTION_TYPE))
      .all();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.appId).toBe("media");
    expect(row.instanceId).toBe("inst-media-a");
    expect(row.proposedBy).toBe("user-a");
    expect(row.status).toBe("pending");
    const payload = JSON.parse(row.payloadJson);
    expect(payload.origin).toBe("video");
    expect(payload.videoId).toBe("vidCiao001");
    expect(payload.videoTitle).toBe("Video di prova");
    expect(payload.artists).toEqual(["Lucio Battisti"]);
    expect(payload.tracks).toEqual([
      { artist: "Lucio Battisti", title: "La canzone del sole" },
    ]);

    // Stessa proposta nello stesso turno: deduplicata, nessuna seconda card.
    const again = await call("media_propose_music", {
      videoId: "vidCiao001",
      artists: ["Lucio Battisti"],
    });
    expect(again.deduplicated).toBe(true);
    expect(again.actionId).toBe(proposed.actionId);
    expect(emitted).toHaveLength(1);

    // Il motore HITL la conosce: l'handler del plugin la conferma con una ricevuta.
    const confirmed = await confirmAction(
      {
        userId: "user-a",
        actionId: proposed.actionId,
        editedPayload: payload,
      },
      {
        database: harness.db as never,
        getApp: (id) =>
          id === "media" ? harness.appDef : undefined,
      },
    );
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      origin: "video",
      videoId: "vidCiao001",
      artists: ["Lucio Battisti"],
      trackCount: 1,
    });

    // Nessuna scrittura diretta in raccolte o catalogo musicale.
    expect(harness.service.listCollections("inst-media-a")).toHaveLength(0);
  });

  test("senza artisti la proposta non nasce", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness);
    const result = await call("media_propose_music", {
      videoId: "vidCiao001",
      artists: ["  "],
    });
    expect(result.status).toBe("error");
    expect(emitted).toHaveLength(0);
  });
});

describe("yt-dlp: serializzazione e delay anti-ban", () => {
  test("due chiamate in parallelo non partono insieme e rispettano il delay minimo", async () => {
    let clock = 0;
    let active = 0;
    let maxActive = 0;
    const starts: number[] = [];
    const ytdlp = createYtDlp({
      minIntervalMs: 3000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      runner: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        starts.push(clock);
        clock += 100; // il processo dura 100 ms
        active--;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            channel_id: "UCprova123456",
            channel: "Canale di prova",
          }),
          stderr: "",
        };
      },
    });

    const [first, second] = await Promise.all([
      ytdlp.resolveChannel("@canale-di-prova"),
      ytdlp.resolveChannel("@canale-di-prova"),
    ]);
    expect(first.channelId).toBe("UCprova123456");
    expect(second.channelId).toBe("UCprova123456");
    expect(maxActive).toBe(1);
    expect(starts).toHaveLength(2);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(3000);
  });
});
