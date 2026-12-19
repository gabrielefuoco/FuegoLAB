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
import { confirmAction, rejectAction } from "@core/hitl/service";
import { createInstanceResolver } from "@core/instances";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
  MAX_PROPOSAL_TRACKS,
  createMediaBackendApp,
  createMediaService,
  parseYtmDurationMs,
  type MediaDatabase,
} from "../index";
import { mediaSchema } from "../schema";

const FAKE_YTM = path.resolve(import.meta.dir, "fixtures", "fake-ytm.mjs");
const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);
const PLUGIN_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");
const INSTANCE = "inst-media-a";
const CHAT = "chat-musica-1";
const SECRET_COOKIE = "__Secure-3PAPISID=SUPERSEGRETO123; SID=ALTROSEGRETO";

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
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-media-music-"));
  const capture = path.join(tempDir, "capture.jsonl");
  setEnv({
    FAKE_YTM_CAPTURE: capture,
    FAKE_YTM_LOCK: undefined,
    FAKE_YTM_LOG: undefined,
    FAKE_YTM_CONFLICTS: undefined,
    FAKE_YTM_SLEEP_MS: undefined,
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

  const mediaDb = db as unknown as MediaDatabase;
  const service = createMediaService({ db: mediaDb });
  const appDef = createMediaBackendApp({
    db: mediaDb,
    resolveInstance: createInstanceResolver(db as never),
    dataDir: tempDir,
    getSecret: readerFor({ [`${INSTANCE}:session`]: sessionSecret() }),
    ytm: {
      command: [process.execPath, FAKE_YTM],
      timeoutMs: 5000,
      now: () => new Date("2026-12-17T10:00:00.000Z"),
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

  return { tempDir, capture, sqlite, db, mediaDb, service, appDef };
}

type Harness = ReturnType<typeof createHarness>;

/** Le chiamate arrivate al finto `ytm`, come stringa di argomenti. */
function ytmCalls(harness: Harness): string[] {
  if (!fs.existsSync(harness.capture)) return [];
  return fs
    .readFileSync(harness.capture, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { args: string[] }).args.join(" "));
}

function makeCtx(harness: Harness) {
  const emitted: unknown[] = [];
  const ctx: ToolContext = {
    userId: "user-a",
    instanceId: INSTANCE,
    chatInstanceId: INSTANCE,
    authorId: "user-a",
    appId: "media",
    agentId: "musica",
    chatId: CHAT,
    turnId: "turn-musica-1",
    emitHitlProposed: (action) => emitted.push(action),
  };
  const tools = harness.appDef.agents.musica!.createTools(ctx);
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
  // La ricevuta dell'handler è un oggetto del dominio (unknown nel DTO del motore).
  return confirmed as typeof confirmed & { result: Record<string, any> };
}

// ---------------------------------------------------------------------------
// Definizione d'agente, prompt e manifest
// ---------------------------------------------------------------------------

describe("agente musica: definizione, prompt e manifest", () => {
  test("il plugin dichiara l'agente musica con i suoi tool, senza workspace né shell", () => {
    const harness = createHarness();
    const musica = harness.appDef.agents.musica!;
    expect(musica.id).toBe("musica");
    expect(musica.name).toBe("Musica");

    // Il prompt dice chi è, che tutto è una proposta, la sessione morta, i dati d'account,
    // nome e descrizione per le raccolte, il 429 senza insistere.
    const prompt = musica.systemPrompt;
    expect(prompt).toContain("proponi");
    expect(prompt).toContain("conferma");
    expect(prompt).toContain("Sessione YouTube Music morta");
    expect(prompt).toContain("fermati");
    expect(prompt).toContain("dati dell'account");
    expect(prompt).toContain("descrizione");
    expect(prompt).toContain("rate_limited");
    expect(prompt).toContain("Non ritentare");
    // Gli spunti del video si leggono con il tool dedicato, non a memoria.
    expect(prompt).toContain("media_list_music_proposals");

    // Solo tool: niente file, niente comandi, niente skill.
    expect(musica.toolbox).toEqual({
      workspace: false,
      sandbox: false,
      skills: "off",
    });

    const expectedTools = [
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
    ];
    expect((musica as { toolNames?: string[] }).toolNames).toEqual(expectedTools);

    const { tools } = makeCtx(harness);
    expect(tools.map((entry) => entry.name)).toEqual(expectedTools);
    for (const entry of tools) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
      expect(musica.toolLabels?.[entry.name]?.length ?? 0).toBeGreaterThan(0);
    }

    // Accanto a video; il segnaposto curator non c'è più.
    expect(harness.appDef.agents.video).toBeDefined();
    expect(harness.appDef.agents.curator).toBeUndefined();
  });

  test("il manifest web e l'istanza di default dichiarano l'agente musica", () => {
    const manifest = fs.readFileSync(
      path.resolve(import.meta.dir, "../../web/manifest.ts"),
      "utf8",
    );
    expect(manifest).toContain('id: "musica"');
    expect(manifest).toContain('name: "Musica"');
    expect(manifest).toContain('id: "video"');

    const defaults = fs.readFileSync(
      path.resolve(
        import.meta.dir,
        "../../../../server/src/core/instances/defaults.ts",
      ),
      "utf8",
    );
    expect(defaults).toContain('agentId: "musica"');
  });

  test("durata: duration_seconds vince, altrimenti si parsa m:ss / h:mm:ss", () => {
    expect(parseYtmDurationMs("3:45", 225)).toBe(225_000);
    expect(parseYtmDurationMs("3:45")).toBe(225_000);
    expect(parseYtmDurationMs("1:02:03")).toBe(3_723_000);
    expect(parseYtmDurationMs(undefined, undefined)).toBeNull();
    expect(parseYtmDurationMs("non-una-durata")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Tool di lettura
// ---------------------------------------------------------------------------

describe("agente musica: lettura", () => {
  test("media_list_music_proposals: solo gli spunti in attesa dell'istanza, senza scritture né HITL", async () => {
    const harness = createHarness();
    const { call, emitted, ctx } = makeCtx(harness);
    const now = new Date("2026-12-17T10:00:00.000Z");

    // La chat del video e quella di un'altra istanza (le proposte stanno sulla loro chat).
    harness.db
      .insert(coreSchema.chatSessions)
      .values([
        {
          id: "chat-video-1",
          userId: "user-a",
          appId: "media",
          agentId: "video",
          instanceId: INSTANCE,
          piSessionPath: path.join(harness.tempDir, "chat-video-1.jsonl"),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "chat-altra-istanza",
          userId: "user-b",
          appId: "media",
          agentId: "video",
          instanceId: "inst-media-b",
          piSessionPath: path.join(harness.tempDir, "chat-altra-istanza.jsonl"),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const payload = {
      origin: "video",
      videoId: "vidCiao001",
      videoTitle: "Ciao dal canale",
      artists: ["Lucio Battisti"],
      tracks: [
        { artist: "Lucio Battisti", title: "La canzone del sole", note: "citato" },
      ],
      note: "Nominato nella trascrizione del video",
    };
    const row = (
      id: string,
      overrides: {
        status?: "pending" | "confirmed" | "rejected" | "expired";
        userId?: string;
        instanceId?: string;
        chatId?: string;
        actionType?: string;
        payloadJson?: string;
      } = {},
    ) => ({
      id,
      userId: "user-a",
      instanceId: INSTANCE,
      appId: "media",
      chatId: "chat-video-1",
      turnId: "turn-video-1",
      actionType: "media.music_proposal",
      payloadJson: JSON.stringify(payload),
      status: "pending" as const,
      createdAt: now,
      ...overrides,
    });
    harness.db
      .insert(coreSchema.pendingActions)
      .values([
        row("spunto-pending"),
        row("spunto-confermata", { status: "confirmed" }),
        row("spunto-rifiutata", { status: "rejected" }),
        row("spunto-scaduta", { status: "expired" }),
        row("spunto-altra-istanza", {
          userId: "user-b",
          instanceId: "inst-media-b",
          chatId: "chat-altra-istanza",
        }),
        row("raccolta-non-spunto", {
          actionType: MEDIA_COLLECTION_ACTION_TYPE,
          payloadJson: JSON.stringify({ operation: "create", name: "Serate" }),
        }),
      ])
      .run();

    const result = await call("media_list_music_proposals", {});
    expect(result.status).toBe("ok");
    expect(result.count).toBe(1);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toEqual({
      id: "spunto-pending",
      createdAt: now.toISOString(),
      origin: "video",
      videoId: "vidCiao001",
      videoTitle: "Ciao dal canale",
      artists: ["Lucio Battisti"],
      tracks: [
        { title: "La canzone del sole", artist: "Lucio Battisti", note: "citato" },
      ],
      note: "Nominato nella trascrizione del video",
      chatId: "chat-video-1",
    });

    // Sola lettura: nessuna card proposta, nessuna riga toccata, nessuna chiamata a ytm.
    expect(emitted).toHaveLength(0);
    expect(ytmCalls(harness)).toHaveLength(0);
    const still = pendingRow(harness, "spunto-pending");
    expect(still.status).toBe("pending");
    expect(still.chatId).toBe("chat-video-1");

    // Il limite taglia, non cambia il filtro.
    const limited = await call("media_list_music_proposals", { limit: 1 });
    expect(limited.count).toBe(1);

    // E senza istanza nel contesto il tool non ha perimetro di dati.
    const { instanceId: _senzaIstanza, ...restoCtx } = ctx;
    const senzaIstanza = harness.appDef.agents.musica!.createTools({
      ...restoCtx,
      chatInstanceId: null,
    } as ToolContext);
    const tool = senzaIstanza.find(
      (entry) => entry.name === "media_list_music_proposals",
    )!;
    await expect(
      tool.execute("tc-2", {} as never, undefined, undefined, {} as never),
    ).rejects.toThrow(/istanza|instanceId/i);
  });

  test("media_search salva i brani nel catalogo (kind music) e li ritorna con isNew", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const first = await call("media_search", { query: "brano", limit: 5 });
    expect(first.status).toBe("ok");
    expect(first.count).toBe(1);
    expect(first.newCount).toBe(1);
    expect(first.results[0]).toMatchObject({
      videoId: "vid00000001",
      title: "Brano di prova",
      artists: ["Artista di prova"],
      album: "Album di prova",
      durationMs: 225_000,
      thumbnailUrl: "https://img.example/1.jpg",
      isNew: true,
    });

    const item = harness.service.getItemByVideoId(INSTANCE, "vid00000001");
    expect(item?.kind).toBe("music");
    expect(item?.title).toBe("Brano di prova");
    expect(item?.artists).toEqual(["Artista di prova"]);
    expect(item?.durationMs).toBe(225_000);

    // Le chiamate passano dalla coda del wrapper con --limit e --json.
    expect(ytmCalls(harness)).toContain("search brano --limit 5 --json");

    // Seconda ricerca: lo stesso brano non è più nuovo.
    const second = await call("media_search", { query: "brano" });
    expect(second.newCount).toBe(0);
    expect(second.results[0].isNew).toBe(false);

    // Il catalogo è dell'istanza.
    expect(harness.service.listItems("inst-media-b")).toHaveLength(0);

    const empty = await call("media_search", { query: "vuoto" });
    expect(empty.status).toBe("ok");
    expect(empty.count).toBe(0);
  });

  test("media_search con filter playlists ritrova una playlist già esistente (id per remotePlaylistId)", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const result = await call("media_search", {
      query: "playlist",
      filter: "playlists",
    });
    expect(result.status).toBe("ok");
    expect(result.filter).toBe("playlists");
    expect(result.count).toBe(2);
    expect(result.playlists[0]).toEqual({
      playlistId: "PLesistente",
      title: "Playlist esistente",
      description: "Una playlist già su YouTube Music",
      trackCount: 2,
    });
    expect(result.hint).toContain("remotePlaylistId");
    // Le playlist non entrano nel catalogo come brani.
    expect(harness.service.listItems(INSTANCE)).toHaveLength(0);
    expect(ytmCalls(harness)).toContain(
      "search playlist --limit 10 --filter playlists --json",
    );
  });

  test("sessione morta e rate limit: esiti tipizzati, niente segreti, catalogo intatto", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const dead = await call("media_search", { query: "dead" });
    expect(dead.status).toBe("session_dead");
    expect(dead.hint).toContain("fermati");
    expect(dead.message).toContain("ytm-login");

    const rate = await call("media_search", { query: "rate" });
    expect(rate.status).toBe("rate_limited");
    expect(rate.hint).toContain("fermati");

    for (const result of [dead, rate]) {
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain("SUPERSEGRETO123");
      expect(serialized).not.toContain("ALTROSEGRETO");
      expect(serialized).not.toContain("SAPISIDHASH 1700000000");
      expect(serialized).not.toContain(harness.tempDir);
    }
    expect(harness.service.listItems(INSTANCE)).toHaveLength(0);
  });

  test("media_get_library e media_get_history leggono; la libreria entra nel catalogo, la history no", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const library = await call("media_get_library", { limit: 10 });
    expect(library.status).toBe("ok");
    expect(library.count).toBe(2);
    expect(library.songs[0]).toMatchObject({
      videoId: "lib00000001",
      title: "In libreria",
      artists: ["Artista libreria"],
      durationMs: 180_000,
      isNew: true,
    });
    expect(
      harness.service.getItemByVideoId(INSTANCE, "lib00000001")?.kind,
    ).toBe("music");
    expect(ytmCalls(harness)).toContain("library songs --limit 10 --json");

    const history = await call("media_get_history", { limit: 10 });
    expect(history.status).toBe("ok");
    expect(history.count).toBe(2);
    // Un ascolto senza artisti né durata non rompe il parsing.
    expect(history.history[1]).toMatchObject({
      videoId: "hist00000002",
      title: "Senza artisti",
      artists: [],
      durationMs: null,
    });
    expect(harness.service.getItemByVideoId(INSTANCE, "hist00000001")).toBeNull();
    expect(ytmCalls(harness)).toContain("history --limit 10 --json");
  });

  test("media_list_collections e media_get_collection leggono le raccolte locali", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const empty = await call("media_list_collections", {});
    expect(empty.status).toBe("ok");
    expect(empty.count).toBe(0);

    const created = harness.service.createCollection(INSTANCE, {
      name: "Sera",
      description: "Musica della sera",
      remotePlaylistId: "PLesistente",
    });
    harness.service.upsertItem(INSTANCE, {
      videoId: "vid-att-1",
      kind: "music",
      title: "Brano in raccolta",
      artists: ["Artista"],
    });
    harness.service.addCollectionItem(INSTANCE, created.id, {
      videoId: "vid-att-1",
    });

    const list = await call("media_list_collections", {});
    expect(list.count).toBe(1);
    expect(list.collections[0]).toMatchObject({
      id: created.id,
      name: "Sera",
      description: "Musica della sera",
      remotePlaylistId: "PLesistente",
      itemCount: 1,
    });

    const got = await call("media_get_collection", { collectionId: created.id });
    expect(got.status).toBe("ok");
    expect(got.collection.name).toBe("Sera");
    expect(got.count).toBe(1);
    expect(got.items[0]).toMatchObject({
      position: 0,
      videoId: "vid-att-1",
      title: "Brano in raccolta",
      artists: ["Artista"],
    });

    // Per nome (anche con maiuscole diverse) e per id.
    const byName = await call("media_get_collection", { name: "sera" });
    expect(byName.collection.id).toBe(created.id);

    const missing = await call("media_get_collection", { collectionId: "nope" });
    expect(missing.status).toBe("not_found");

    // Nessuna chiamata a ytm: le raccolte locali si leggono dal database.
    expect(ytmCalls(harness)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Proposte HITL: raccolte
// ---------------------------------------------------------------------------

describe("agente musica: proposta di raccolta", () => {
  test("create: la card mostra i titoli, alla conferma la raccolta esiste in locale e su ytm", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness);
    await call("media_search", { query: "brano", limit: 5 });

    const proposed = await call("media_propose_collection", {
      operation: "create",
      name: "Viaggio",
      description: "Brani per il viaggio",
      tracks: [{ videoId: "vid00000001" }],
      note: "chiesto dall'utente",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.operation).toBe("create");
    expect(proposed.trackCount).toBe(1);
    expect(proposed.summary).toContain("Viaggio");
    expect(emitted).toHaveLength(1);

    // La card nel motore: payload dell'istanza, con i TITOLI (non solo id).
    const row = pendingRow(harness, proposed.actionId);
    expect(row.actionType).toBe(MEDIA_COLLECTION_ACTION_TYPE);
    expect(row.appId).toBe("media");
    expect(row.instanceId).toBe(INSTANCE);
    expect(row.proposedBy).toBe("user-a");
    expect(row.status).toBe("pending");
    const payload = JSON.parse(row.payloadJson);
    expect(payload.name).toBe("Viaggio");
    expect(payload.description).toBe("Brani per il viaggio");
    expect(payload.tracks).toEqual([
      { videoId: "vid00000001", title: "Brano di prova", artists: ["Artista di prova"] },
    ]);

    // Prima della conferma non si scrive nulla, né in locale né su ytm.
    expect(harness.service.listCollections(INSTANCE)).toHaveLength(0);
    expect(ytmCalls(harness).filter((call) => call.startsWith("playlist"))).toHaveLength(0);

    // Stessa proposta nello stesso turno: deduplicata, nessuna seconda card.
    const again = await call("media_propose_collection", {
      operation: "create",
      name: "Viaggio",
      description: "Brani per il viaggio",
      tracks: [{ videoId: "vid00000001" }],
    });
    expect(again.deduplicated).toBe(true);
    expect(again.actionId).toBe(proposed.actionId);
    expect(emitted).toHaveLength(1);

    // Conferma: l'handler chiama ytm e aggiorna la raccolta locale.
    const confirmed = await confirmProposal(harness, proposed.actionId);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      operation: "create",
      name: "Viaggio",
      remotePlaylistId: "PLcreata01",
      remoteApplied: true,
      tracks: { count: 1, titles: ["Brano di prova"] },
    });
    expect(confirmed.result.message).toContain("Viaggio");
    expect(confirmed.result.message).toContain("PLcreata01");

    const collections = harness.service.listCollections(INSTANCE);
    expect(collections).toHaveLength(1);
    expect(collections[0]).toMatchObject({
      name: "Viaggio",
      description: "Brani per il viaggio",
      remotePlaylistId: "PLcreata01",
    });
    expect(
      harness.service
        .listCollectionItems(INSTANCE, collections[0]!.id)
        .map((item) => item.videoId),
    ).toEqual(["vid00000001"]);

    // La playlist remota: creata VUOTA, poi popolata (issue #19).
    const calls = ytmCalls(harness);
    expect(calls).toContain(
      "playlist create Viaggio --description Brani per il viaggio --json",
    );
    expect(calls).toContain("playlist add PLcreata01 --json -- vid00000001");
  });

  test("una raccolta si propone con un nome e una descrizione; un brano senza titolo non entra in card", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness);

    const noDescription = await call("media_propose_collection", {
      operation: "create",
      name: "Senza descrizione",
    });
    expect(noDescription.status).toBe("error");
    expect(noDescription.message).toContain("descrizione");

    const noName = await call("media_propose_collection", {
      operation: "create",
      description: "Manca il nome",
    });
    expect(noName.status).toBe("error");
    expect(noName.message).toContain("nome");

    const unknownTrack = await call("media_propose_collection", {
      operation: "create",
      name: "Con brano ignoto",
      description: "Un videoId che non è nel catalogo",
      tracks: [{ videoId: "vid-sconosciuto" }],
    });
    expect(unknownTrack.status).toBe("error");
    expect(unknownTrack.message).toContain("media_search");

    // Oltre il tetto del payload: si divide in più proposte.
    const tooMany = await call("media_propose_like", {
      operation: "like",
      tracks: Array.from({ length: MAX_PROPOSAL_TRACKS + 1 }, (_, index) => ({
        videoId: `vid-${index}`,
        title: `Brano ${index}`,
      })),
    });
    expect(tooMany.status).toBe("error");
    expect(tooMany.message).toContain(String(MAX_PROPOSAL_TRACKS));
    expect(emitted).toHaveLength(0);
  });

  test("collegare una playlist già esistente su YouTube Music: legge nome e tracce, nessuna scrittura remota", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const proposed = await call("media_propose_collection", {
      operation: "create",
      remotePlaylistId: "PLesistente",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.trackCount).toBe(2);

    const payload = JSON.parse(pendingRow(harness, proposed.actionId).payloadJson);
    expect(payload.remotePlaylistId).toBe("PLesistente");
    expect(payload.name).toBe("Playlist esistente");
    expect(payload.description).toBe("Una playlist già su YouTube Music");
    expect(payload.tracks.map((track: { title: string }) => track.title)).toEqual([
      "Prima traccia esistente",
      "Seconda traccia esistente",
    ]);

    const confirmed = await confirmProposal(harness, proposed.actionId);
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      operation: "create",
      remotePlaylistId: "PLesistente",
      remoteApplied: false,
      tracks: { count: 2 },
    });
    expect(confirmed.result.message).toContain("collegata");

    const collections = harness.service.listCollections(INSTANCE);
    expect(collections).toHaveLength(1);
    expect(collections[0]!.remotePlaylistId).toBe("PLesistente");
    expect(
      harness.service
        .listCollectionItems(INSTANCE, collections[0]!.id)
        .map((item) => item.videoId),
    ).toEqual(["esist0000001", "esist0000002"]);
    // Le tracce della playlist esistente entrano nel catalogo.
    expect(
      harness.service.getItemByVideoId(INSTANCE, "esist0000001")?.title,
    ).toBe("Prima traccia esistente");

    // Nessuna scrittura remota: solo la lettura della playlist.
    const calls = ytmCalls(harness);
    expect(calls).toContain("playlist show PLesistente --limit 100 --json");
    expect(calls.filter((call) => call.startsWith("playlist create"))).toHaveLength(0);
  });

  /** Una raccolta locale collegata alla playlist `PLesistente` con due brani. */
  async function seedLinkedCollection(
    harness: Harness,
    call: (name: string, params: unknown) => Promise<Record<string, any>>,
  ): Promise<{ collectionId: string }> {
    const proposed = await call("media_propose_collection", {
      operation: "create",
      remotePlaylistId: "PLesistente",
    });
    await confirmProposal(harness, proposed.actionId);
    const collection = harness.service.listCollections(INSTANCE)[0]!;
    return { collectionId: collection.id };
  }

  test("add_items, remove_items, update e delete su una raccolta collegata", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);
    const { collectionId } = await seedLinkedCollection(harness, call);
    await call("media_search", { query: "brano" });

    // add_items: ytm `playlist add` con --duplicates (salta i già presenti).
    const add = await call("media_propose_collection", {
      operation: "add_items",
      collectionId,
      tracks: [{ videoId: "vid00000001" }],
    });
    expect(add.status).toBe("pending_user_confirmation");
    await confirmProposal(harness, add.actionId);
    expect(ytmCalls(harness)).toContain(
      "playlist add PLesistente --json --duplicates -- vid00000001",
    );
    expect(
      harness.service.listCollectionItems(INSTANCE, collectionId),
    ).toHaveLength(3);

    // remove_items: ricevuta con i titoli tolti, in locale e sul remoto.
    const remove = await call("media_propose_collection", {
      operation: "remove_items",
      collectionId,
      tracks: [{ videoId: "esist0000001" }],
    });
    const removed = await confirmProposal(harness, remove.actionId);
    expect(removed.result).toMatchObject({
      acknowledged: true,
      operation: "remove_items",
      remoteApplied: true,
      tracks: { count: 1, titles: ["Prima traccia esistente"] },
    });
    expect(ytmCalls(harness)).toContain(
      "playlist remove-items PLesistente -- esist0000001",
    );
    expect(
      harness.service
        .listCollectionItems(INSTANCE, collectionId)
        .map((item) => item.videoId),
    ).not.toContain("esist0000001");

    // update: nome e descrizione, in locale e sulla playlist remota.
    const update = await call("media_propose_collection", {
      operation: "update",
      collectionId,
      name: "Nuovo nome",
      description: "Nuova descrizione",
    });
    const updated = await confirmProposal(harness, update.actionId);
    expect(updated.result).toMatchObject({
      operation: "update",
      name: "Nuovo nome",
      remoteApplied: true,
    });
    expect(ytmCalls(harness)).toContain(
      "playlist edit PLesistente --title Nuovo nome --description Nuova descrizione --json",
    );
    expect(
      harness.service.getCollection(INSTANCE, collectionId),
    ).toMatchObject({ name: "Nuovo nome", description: "Nuova descrizione" });

    // delete: la card mostra cosa si perde, la conferma cancella playlist e raccolta.
    const del = await call("media_propose_collection", {
      operation: "delete",
      collectionId,
    });
    expect(del.trackCount).toBe(2);
    const deletePayload = JSON.parse(
      pendingRow(harness, del.actionId).payloadJson,
    );
    expect(deletePayload.tracks.map((track: { title: string }) => track.title)).toEqual([
      "Seconda traccia esistente",
      "Brano di prova",
    ]);
    const deleted = await confirmProposal(harness, del.actionId);
    expect(deleted.result).toMatchObject({
      acknowledged: true,
      operation: "delete",
      remoteApplied: true,
      tracks: { count: 2 },
    });
    expect(ytmCalls(harness)).toContain("playlist delete PLesistente --json");
    expect(harness.service.listCollections(INSTANCE)).toHaveLength(0);
    expect(harness.service.getCollection(INSTANCE, collectionId)).toBeNull();
  });

  test("se ytm fallisce alla conferma (429) la card resta in attesa e non si scrive nulla in locale", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const proposed = await call("media_propose_collection", {
      operation: "create",
      name: "rate raccolta",
      description: "Titolo che il finto ytm rifiuta con un 429",
    });
    expect(proposed.status).toBe("pending_user_confirmation");

    const err = await confirmProposal(harness, proposed.actionId).catch(
      (error) => error,
    );
    expect((err as { status?: number }).status).toBe(429);
    expect(String((err as Error).message)).toContain("rate limit");

    expect(pendingRow(harness, proposed.actionId).status).toBe("pending");
    expect(harness.service.listCollections(INSTANCE)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Proposte HITL: like
// ---------------------------------------------------------------------------

describe("agente musica: proposta di like", () => {
  test("il like proposto si applica alla conferma; l'annulla non chiama ytm", async () => {
    const harness = createHarness();
    const { call, emitted } = makeCtx(harness);
    await call("media_search", { query: "due brani", limit: 5 });

    const proposed = await call("media_propose_like", {
      operation: "like",
      tracks: [
        { videoId: "vid00000001" },
        { videoId: "vid00000002", title: "Titolo indicato dall'agente" },
      ],
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.operation).toBe("like");
    expect(proposed.trackCount).toBe(2);
    expect(emitted).toHaveLength(1);

    const row = pendingRow(harness, proposed.actionId);
    expect(row.actionType).toBe(MEDIA_LIKE_ACTION_TYPE);
    expect(row.instanceId).toBe(INSTANCE);
    const payload = JSON.parse(row.payloadJson);
    expect(payload.tracks.map((track: { title: string }) => track.title)).toEqual([
      "Brano di prova",
      "Titolo indicato dall'agente",
    ]);

    // Niente like prima della conferma.
    expect(ytmCalls(harness).filter((entry) => entry.startsWith("like"))).toHaveLength(0);

    const confirmed = await confirmProposal(harness, proposed.actionId);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      operation: "like",
      remoteApplied: true,
      count: 2,
      titles: ["Brano di prova", "Titolo indicato dall'agente"],
    });
    expect(confirmed.result.message).toContain("Like messi su 2 brani");
    expect(ytmCalls(harness)).toContain(
      "like --json -- vid00000001 vid00000002",
    );

    // Annulla: una proposta di unlike rifiutata non tocca né ytm né il catalogo.
    const unlike = await call("media_propose_like", {
      operation: "unlike",
      tracks: [{ videoId: "vid00000001" }],
    });
    const rejected = await rejectAction(
      { userId: "user-b", actionId: unlike.actionId },
      {
        database: harness.db as never,
        getApp: (id) => (id === "media" ? harness.appDef : undefined),
      },
    );
    expect(rejected.status).toBe("rejected");
    expect(ytmCalls(harness).filter((entry) => entry.startsWith("unlike"))).toHaveLength(0);
  });

  test("unlike confermato: chiama ytm e riporta la ricevuta", async () => {
    const harness = createHarness();
    const { call } = makeCtx(harness);

    const proposed = await call("media_propose_like", {
      operation: "unlike",
      tracks: [
        {
          videoId: "vid00000001",
          title: "Brano di prova",
          artists: ["Artista di prova"],
        },
      ],
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.summary).toContain("Togliere il like");

    const confirmed = await confirmProposal(harness, proposed.actionId);
    expect(confirmed.result).toMatchObject({
      acknowledged: true,
      operation: "unlike",
      remoteApplied: true,
      count: 1,
      titles: ["Brano di prova"],
    });
    expect(confirmed.result.message).toContain("Like tolti da 1 brano");
    expect(ytmCalls(harness)).toContain("unlike --json -- vid00000001");

    // Il brano citato dalla proposta entra nel catalogo (kind music).
    expect(
      harness.service.getItemByVideoId(INSTANCE, "vid00000001"),
    ).toMatchObject({ kind: "music", title: "Brano di prova" });
  });
});
