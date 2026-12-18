import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import {
  createMediaBackendApp,
  createMediaService,
  mediaBackendApp,
  type MediaDatabase,
} from "../index";
import { mediaSchema } from "../schema";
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

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "green",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

function createHarness() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-media-test-"));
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

  return { tempDir, sqlite, db, mediaDb: db as unknown as MediaDatabase };
}

function createTestApp(
  harness: ReturnType<typeof createHarness>,
  options: Omit<Parameters<typeof createMediaBackendApp>[0] & {}, "db" | "resolveInstance"> = {},
) {
  const appDef = createMediaBackendApp({
    db: harness.mediaDb,
    resolveInstance: createInstanceResolver(harness.db as never),
    ...options,
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user") ?? "user-a";
    c.set("user", makeFakeUser(userId));
    await next();
  });
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  return { app, appDef };
}

describe("plugin media: dichiarazione e confine", () => {
  test("id, capability e tabelle rispettano il contratto", () => {
    expect(mediaBackendApp.id).toBe("media");
    expect(mediaBackendApp.capabilities.tablePrefix).toBe("media_");
    expect(mediaBackendApp.capabilities.routePrefix).toBe("/media");
    expect(mediaBackendApp.tableNames).toEqual([
      "media_items",
      "media_collections",
      "media_collection_items",
      "media_channels",
    ]);
    expect(mediaBackendApp.migrationsDir).toBe(PLUGIN_MIGRATIONS_DIR);
  });

  test("il manifest web dichiara l'istanza di default «I miei media»", () => {
    const manifest = fs.readFileSync(
      path.resolve(import.meta.dir, "../../web/manifest.ts"),
      "utf8",
    );
    expect(manifest).toContain('defaultInstanceName: "I miei media"');
    expect(manifest).toContain('basePath: "/media"');
  });
});

describe("media service: catalogo", () => {
  test("upsert per videoId è unico per istanza e conserva firstSeenAt", () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });

    const first = service.upsertItem("inst-media-a", {
      videoId: "vid-1",
      kind: "music",
      title: "Canzone",
      artists: ["Artista A"],
      album: "Album A",
      durationMs: 210_000,
    });
    expect(first.videoId).toBe("vid-1");
    expect(first.artists).toEqual(["Artista A"]);

    const updated = service.upsertItem("inst-media-a", {
      videoId: "vid-1",
      kind: "music",
      title: "Canzone (remaster)",
      album: "Album B",
    });
    expect(updated.id).toBe(first.id);
    expect(updated.title).toBe("Canzone (remaster)");
    expect(updated.album).toBe("Album B");
    expect(updated.artists).toEqual(["Artista A"]);
    expect(updated.firstSeenAt).toBe(first.firstSeenAt);

    const all = service.listItems("inst-media-a");
    expect(all).toHaveLength(1);
  });

  test("catalogo mescola music e video, filtra per kind e testo, isola le istanze", () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });

    service.upsertItem("inst-media-a", {
      videoId: "music-1",
      kind: "music",
      title: "Notte",
      artists: ["Luna"],
    });
    service.upsertItem("inst-media-a", {
      videoId: "video-1",
      kind: "video",
      title: "Documentario sul mare",
      channelTitle: "Canale Blu",
    });
    service.upsertItem("inst-media-b", {
      videoId: "music-b",
      kind: "music",
      title: "Solo di Bob",
      artists: ["Bob"],
    });

    expect(service.listItems("inst-media-a").map((i) => i.videoId).sort()).toEqual([
      "music-1",
      "video-1",
    ]);
    expect(
      service.listItems("inst-media-a", { kind: "video" }).map((i) => i.videoId),
    ).toEqual(["video-1"]);
    expect(
      service.listItems("inst-media-a", { q: "luna" }).map((i) => i.videoId),
    ).toEqual(["music-1"]);
    expect(service.getItemByVideoId("inst-media-b", "music-1")).toBeNull();
    expect(service.getItemByVideoId("inst-media-a", "music-b")).toBeNull();
  });
});

describe("media service: raccolte e item", () => {
  test("CRUD raccolta con descrizione e playlist remota collegata", () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });

    const created = service.createCollection("inst-media-a", {
      name: "Serate",
      description: "Da ascoltare la sera",
      remotePlaylistId: "PL-123",
    });
    expect(created.instanceId).toBe("inst-media-a");
    expect(created.remotePlaylistId).toBe("PL-123");

    expect(service.listCollections("inst-media-a")).toHaveLength(1);
    expect(service.getCollection("inst-media-b", created.id)).toBeNull();
    expect(service.listCollections("inst-media-b")).toHaveLength(0);

    const updated = service.updateCollection("inst-media-a", created.id, {
      name: "Serate tranquille",
      description: null,
    });
    expect(updated?.name).toBe("Serate tranquille");
    expect(updated?.description).toBeNull();
    expect(updated?.remotePlaylistId).toBe("PL-123");

    expect(
      service.updateCollection("inst-media-b", created.id, { name: "Rubata" }),
    ).toBeNull();
    expect(service.deleteCollection("inst-media-b", created.id)).toBe(false);
    expect(service.deleteCollection("inst-media-a", created.id)).toBe(true);
    expect(service.getCollection("inst-media-a", created.id)).toBeNull();
  });

  test("una raccolta mescola brani e video; item unici e ordinati; cancellazione a cascata", () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });

    const collection = service.createCollection("inst-media-a", {
      name: "Mista",
      remotePlaylistId: "PL-MIX",
    });

    const first = service.addCollectionItem("inst-media-a", collection.id, {
      videoId: "music-1",
    });
    expect(first?.position).toBe(0);

    const second = service.addCollectionItem("inst-media-a", collection.id, {
      videoId: "video-1",
      position: 5,
    });
    expect(second?.position).toBe(5);

    // Stesso videoId: idempotente, nessun doppione.
    const duplicate = service.addCollectionItem("inst-media-a", collection.id, {
      videoId: "music-1",
      position: 99,
    });
    expect(duplicate?.id).toBe(first?.id);
    expect(service.listCollectionItems("inst-media-a", collection.id)).toHaveLength(2);

    service.addCollectionItem("inst-media-a", collection.id, {
      videoId: "music-2",
    });
    expect(
      service
        .listCollectionItems("inst-media-a", collection.id)
        .map((i) => [i.videoId, i.position]),
    ).toEqual([
      ["music-1", 0],
      ["music-2", 6],
      ["video-1", 5],
    ].sort((a, b) => (a[1] as number) - (b[1] as number)));

    // Un'altra istanza non vede né modifica gli item.
    expect(service.listCollectionItems("inst-media-b", collection.id)).toHaveLength(0);
    expect(
      service.addCollectionItem("inst-media-b", collection.id, { videoId: "x" }),
    ).toBeNull();
    expect(
      service.removeCollectionItem("inst-media-b", collection.id, "music-1"),
    ).toBe(false);

    expect(
      service.removeCollectionItem("inst-media-a", collection.id, "video-1"),
    ).toBe(true);
    expect(
      service
        .listCollectionItems("inst-media-a", collection.id)
        .map((i) => i.videoId),
    ).toEqual(["music-1", "music-2"]);

    expect(service.deleteCollection("inst-media-a", collection.id)).toBe(true);
    expect(service.listCollectionItems("inst-media-a", collection.id)).toHaveLength(0);
  });
});

describe("media service: canali", () => {
  test("CRUD canali, unico per (istanza, channelId), isolamento fra istanze", () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });

    const created = service.createChannel("inst-media-a", {
      name: "Canale Musica",
      channelId: "UC-1",
      url: "@canale-musica",
    });
    expect(created.active).toBe(true);
    expect(created.url).toBe("@canale-musica");

    expect(() =>
      service.createChannel("inst-media-a", {
        name: "Doppione",
        channelId: "UC-1",
      }),
    ).toThrow();

    // Stesso channelId in un'altra istanza è lecito.
    const other = service.createChannel("inst-media-b", {
      name: "Canale Musica",
      channelId: "UC-1",
    });
    expect(other.instanceId).toBe("inst-media-b");

    expect(service.listChannels("inst-media-a")).toHaveLength(1);
    expect(service.getChannel("inst-media-a", other.id)).toBeNull();

    const updated = service.updateChannel("inst-media-a", created.id, {
      active: false,
      name: "Canale Musica 2",
    });
    expect(updated?.active).toBe(false);
    expect(updated?.name).toBe("Canale Musica 2");

    expect(
      service.updateChannel("inst-media-b", created.id, { name: "Rubato" }),
    ).toBeNull();
    expect(service.deleteChannel("inst-media-b", created.id)).toBe(false);
    expect(service.deleteChannel("inst-media-a", created.id)).toBe(true);
    expect(service.getChannel("inst-media-a", created.id)).toBeNull();
  });
});

describe("rotte /api/media scoped all'istanza", () => {
  test("CRUD raccolte, item, catalogo e canali con scope ?instance=", async () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });
    const { app } = createTestApp(harness);

    service.upsertItem("inst-media-a", {
      videoId: "vid-a",
      kind: "music",
      title: "Brano A",
      artists: ["Artista"],
    });
    service.upsertItem("inst-media-b", {
      videoId: "vid-b",
      kind: "music",
      title: "Brano B",
    });

    // Catalogo: lettura scoped.
    const itemsA = await app.request(
      "/api/media/items?instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(itemsA.status).toBe(200);
    expect((await itemsA.json()).map((i: { videoId: string }) => i.videoId)).toEqual([
      "vid-a",
    ]);

    const itemByVideo = await app.request(
      "/api/media/items/vid-a?instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(itemByVideo.status).toBe(200);

    const hiddenItem = await app.request(
      "/api/media/items/vid-b?instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(hiddenItem.status).toBe(404);

    const badKind = await app.request(
      "/api/media/items?kind=podcast&instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(badKind.status).toBe(400);

    // Non membro dell'istanza → 404.
    const nonMember = await app.request(
      "/api/media/collections?instance=inst-media-a",
      { headers: { "x-test-user": "user-b" } },
    );
    expect(nonMember.status).toBe(404);

    // Create collection.
    const createRes = await app.request(
      "/api/media/collections?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ name: "Preferiti", remotePlaylistId: "PL-1" }),
      },
    );
    expect(createRes.status).toBe(201);
    const collection = (await createRes.json()) as { id: string; name: string };
    expect(collection.name).toBe("Preferiti");

    // Validazione body.
    const invalidRes = await app.request(
      "/api/media/collections?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(invalidRes.status).toBe(400);

    // List / get / patch.
    const listRes = await app.request(
      "/api/media/collections?instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(listRes.status).toBe(200);
    expect((await listRes.json()) as unknown[]).toHaveLength(1);

    const patchRes = await app.request(
      `/api/media/collections/${collection.id}?instance=inst-media-a`,
      {
        method: "PATCH",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ description: "Raccolta personale" }),
      },
    );
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { description: string }).description).toBe(
      "Raccolta personale",
    );

    // Un'altra istanza non vede la raccolta.
    const crossGet = await app.request(
      `/api/media/collections/${collection.id}?instance=inst-media-b`,
      { headers: { "x-test-user": "user-b" } },
    );
    expect(crossGet.status).toBe(404);

    // Item della raccolta.
    const addItemRes = await app.request(
      `/api/media/collections/${collection.id}/items?instance=inst-media-a`,
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ videoId: "vid-a" }),
      },
    );
    expect(addItemRes.status).toBe(201);

    const addVideoRes = await app.request(
      `/api/media/collections/${collection.id}/items?instance=inst-media-a`,
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ videoId: "video-1", position: 2 }),
      },
    );
    expect(addVideoRes.status).toBe(201);

    const itemsRes = await app.request(
      `/api/media/collections/${collection.id}/items?instance=inst-media-a`,
      { headers: { "x-test-user": "user-a" } },
    );
    expect(itemsRes.status).toBe(200);
    expect(
      ((await itemsRes.json()) as Array<{ videoId: string }>).map((i) => i.videoId),
    ).toEqual(["vid-a", "video-1"]);

    const addToForeignRes = await app.request(
      `/api/media/collections/${collection.id}/items?instance=inst-media-b`,
      {
        method: "POST",
        headers: { "x-test-user": "user-b", "content-type": "application/json" },
        body: JSON.stringify({ videoId: "vid-b" }),
      },
    );
    expect(addToForeignRes.status).toBe(404);

    const removeItemRes = await app.request(
      `/api/media/collections/${collection.id}/items/video-1?instance=inst-media-a`,
      { method: "DELETE", headers: { "x-test-user": "user-a" } },
    );
    expect(removeItemRes.status).toBe(200);

    // Canali.
    const channelRes = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({
          name: "Canale",
          channelId: "UC-9",
          url: "@canale",
        }),
      },
    );
    expect(channelRes.status).toBe(201);
    const channel = (await channelRes.json()) as { id: string };

    const dupChannelRes = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ name: "Canale", channelId: "UC-9" }),
      },
    );
    expect(dupChannelRes.status).toBe(409);

    const channelsRes = await app.request(
      "/api/media/channels?instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect((await channelsRes.json()) as unknown[]).toHaveLength(1);

    const patchChannelRes = await app.request(
      `/api/media/channels/${channel.id}?instance=inst-media-a`,
      {
        method: "PATCH",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ active: false }),
      },
    );
    expect(patchChannelRes.status).toBe(200);
    expect(((await patchChannelRes.json()) as { active: boolean }).active).toBe(false);

    const crossPatchChannel = await app.request(
      `/api/media/channels/${channel.id}?instance=inst-media-b`,
      {
        method: "PATCH",
        headers: { "x-test-user": "user-b", "content-type": "application/json" },
        body: JSON.stringify({ name: "Rubato" }),
      },
    );
    expect(crossPatchChannel.status).toBe(404);

    const deleteChannelRes = await app.request(
      `/api/media/channels/${channel.id}?instance=inst-media-a`,
      { method: "DELETE", headers: { "x-test-user": "user-a" } },
    );
    expect(deleteChannelRes.status).toBe(200);

    const deleteCollectionRes = await app.request(
      `/api/media/collections/${collection.id}?instance=inst-media-a`,
      { method: "DELETE", headers: { "x-test-user": "user-a" } },
    );
    expect(deleteCollectionRes.status).toBe(200);
    expect(service.listCollections("inst-media-a")).toHaveLength(0);
  });
});

describe("pannelli Media: rotte del ticket 200", () => {
  test("POST /api/media/channels con { url } risolve il canale con yt-dlp e lo aggiunge", async () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });
    const { app } = createTestApp(harness, {
      ytdlp: {
        minIntervalMs: 0,
        runner: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            channel_id: "UCabcdefghijklmnopqrstuv",
            channel: "Canale Risolto",
          }),
          stderr: "",
        }),
      },
    });

    const res = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ url: "@canale" }),
      },
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as {
      name: string;
      channelId: string;
      url: string;
      active: boolean;
    };
    expect(created.name).toBe("Canale Risolto");
    expect(created.channelId).toBe("UCabcdefghijklmnopqrstuv");
    expect(created.url).toBe(
      "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
    );
    expect(service.listChannels("inst-media-a")).toHaveLength(1);

    // Stesso canale, di nuovo: 409.
    const dup = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ url: "@canale" }),
      },
    );
    expect(dup.status).toBe(409);

    // Un corpo senza url né channelId resta un 400.
    const bad = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ name: "Solo nome" }),
      },
    );
    expect(bad.status).toBe(400);
  });

  test("POST /api/media/channels con { url } e yt-dlp che fallisce → 400 leggibile", async () => {
    const harness = createHarness();
    const { app } = createTestApp(harness, {
      ytdlp: {
        minIntervalMs: 0,
        runner: async () => ({
          exitCode: 0,
          stdout: "non json",
          stderr: "",
        }),
      },
    });
    const res = await app.request(
      "/api/media/channels?instance=inst-media-a",
      {
        method: "POST",
        headers: { "x-test-user": "user-a", "content-type": "application/json" },
        body: JSON.stringify({ url: "@rotto" }),
      },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain("yt-dlp");
  });

  test("GET /api/media/proposals elenca solo le proposte in attesa dell'istanza", async () => {
    const harness = createHarness();
    const now = new Date();
    harness.db
      .insert(coreSchema.chatSessions)
      .values([
        {
          id: "chat-media-a",
          userId: "user-a",
          appId: "media",
          agentId: "musica",
          instanceId: "inst-media-a",
          piSessionPath: "/tmp/sess-a",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "chat-media-b",
          userId: "user-b",
          appId: "media",
          agentId: "musica",
          instanceId: "inst-media-b",
          piSessionPath: "/tmp/sess-b",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    harness.db
      .insert(coreSchema.pendingActions)
      .values([
        {
          id: "act-a-pending",
          userId: "user-a",
          instanceId: "inst-media-a",
          appId: "media",
          chatId: "chat-media-a",
          turnId: "turn-1",
          actionType: "media.collection",
          payloadJson: JSON.stringify({ operation: "create", name: "Serate" }),
          status: "pending",
          createdAt: now,
        },
        {
          id: "act-a-confirmed",
          userId: "user-a",
          instanceId: "inst-media-a",
          appId: "media",
          chatId: "chat-media-a",
          turnId: "turn-1",
          actionType: "media.like",
          payloadJson: JSON.stringify({ operation: "like", tracks: [] }),
          status: "confirmed",
          createdAt: now,
        },
        {
          id: "act-b-pending",
          userId: "user-b",
          instanceId: "inst-media-b",
          appId: "media",
          chatId: "chat-media-b",
          turnId: "turn-2",
          actionType: "media.collection",
          payloadJson: JSON.stringify({ operation: "delete" }),
          status: "pending",
          createdAt: now,
        },
      ])
      .run();

    const { app } = createTestApp(harness);
    const res = await app.request("/api/media/proposals?instance=inst-media-a", {
      headers: { "x-test-user": "user-a" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proposals: Array<{
        id: string;
        chatId: string;
        actionType: string;
        payload: Record<string, unknown>;
        createdAt: string;
      }>;
    };
    expect(body.proposals).toHaveLength(1);
    expect(body.proposals[0]!.id).toBe("act-a-pending");
    expect(body.proposals[0]!.chatId).toBe("chat-media-a");
    expect(body.proposals[0]!.actionType).toBe("media.collection");
    expect(body.proposals[0]!.payload).toEqual({
      operation: "create",
      name: "Serate",
    });
    expect(Number.isFinite(Date.parse(body.proposals[0]!.createdAt))).toBe(true);

    // Un'estranea non vede le proposte dell'istanza: 404.
    const foreign = await app.request(
      "/api/media/proposals?instance=inst-media-a",
      { headers: { "x-test-user": "user-b" } },
    );
    expect(foreign.status).toBe(404);
  });

  test("GET /api/media/proposals include gli spunti del video, con l'agente d'origine e la chat del video", async () => {
    const harness = createHarness();
    const now = new Date("2026-12-17T10:00:00.000Z");
    harness.db
      .insert(coreSchema.chatSessions)
      .values([
        {
          id: "chat-media-a",
          userId: "user-a",
          appId: "media",
          agentId: "musica",
          instanceId: "inst-media-a",
          piSessionPath: "/tmp/sess-a",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "chat-video-a",
          userId: "user-a",
          appId: "media",
          agentId: "video",
          instanceId: "inst-media-a",
          piSessionPath: "/tmp/sess-video-a",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    const musicPayload = {
      origin: "video",
      videoId: "vidCiao001",
      videoTitle: "Ciao dal canale",
      artists: ["Lucio Battisti"],
      tracks: [{ artist: "Lucio Battisti", title: "La canzone del sole" }],
      note: "Nominato nella trascrizione del video",
    };
    harness.db
      .insert(coreSchema.pendingActions)
      .values([
        {
          id: "act-video-pending",
          userId: "user-a",
          instanceId: "inst-media-a",
          appId: "media",
          chatId: "chat-video-a",
          turnId: "turn-video-1",
          actionType: "media.music_proposal",
          payloadJson: JSON.stringify(musicPayload),
          status: "pending",
          createdAt: now,
        },
        {
          id: "act-musica-pending",
          userId: "user-a",
          instanceId: "inst-media-a",
          appId: "media",
          chatId: "chat-media-a",
          turnId: "turn-1",
          actionType: "media.collection",
          payloadJson: JSON.stringify({ operation: "create", name: "Serate" }),
          status: "pending",
          createdAt: new Date(now.getTime() + 1000),
        },
        {
          id: "act-video-confermata",
          userId: "user-a",
          instanceId: "inst-media-a",
          appId: "media",
          chatId: "chat-video-a",
          turnId: "turn-video-1",
          actionType: "media.music_proposal",
          payloadJson: JSON.stringify(musicPayload),
          status: "confirmed",
          createdAt: now,
        },
      ])
      .run();

    const { app } = createTestApp(harness);
    const res = await app.request("/api/media/proposals?instance=inst-media-a", {
      headers: { "x-test-user": "user-a" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proposals: Array<{
        id: string;
        chatId: string;
        actionType: string;
        payload: Record<string, unknown>;
        originAgent: string | null;
        createdAt: string;
      }>;
    };
    // Lo spunto del video entra nella coda accanto alle proposte del musica.
    expect(body.proposals.map((row) => row.id)).toEqual([
      "act-musica-pending",
      "act-video-pending",
    ]);
    const spunto = body.proposals.find((row) => row.id === "act-video-pending")!;
    expect(spunto.actionType).toBe("media.music_proposal");
    // La proposta resta legata alla chat che l'ha scritta: quella del video.
    expect(spunto.chatId).toBe("chat-video-a");
    expect(spunto.originAgent).toBe("video");
    expect(spunto.payload).toEqual(musicPayload);
    // Le proposte del musica non hanno un `origin` nel payload: nessun agente inventato.
    expect(
      body.proposals.find((row) => row.id === "act-musica-pending")!.originAgent,
    ).toBeNull();
    // Una proposta confermata non è più in coda.
    expect(body.proposals.map((row) => row.id)).not.toContain("act-video-confermata");
  });

  test("GET /api/media/videos dice quali video hanno il transcript nel workspace", async () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });
    const { app } = createTestApp(harness, { dataDir: harness.tempDir });

    service.upsertItem("inst-media-a", {
      videoId: "vid-transcribed",
      kind: "video",
      title: "Video trascritto",
      channelTitle: "Canale",
    });
    service.upsertItem("inst-media-a", {
      videoId: "vid-fresh",
      kind: "video",
      title: "Video nuovo",
    });
    service.upsertItem("inst-media-a", {
      videoId: "vid-music",
      kind: "music",
      title: "Brano",
    });

    const transcriptDir = path.join(
      harness.tempDir,
      "workspaces",
      "inst-media-a",
      "out",
      "transcripts",
    );
    fs.mkdirSync(transcriptDir, { recursive: true });
    fs.writeFileSync(
      path.join(transcriptDir, "vid-transcribed.md"),
      "# Trascrizione",
      "utf8",
    );

    const res = await app.request("/api/media/videos?instance=inst-media-a", {
      headers: { "x-test-user": "user-a" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      videos: Array<{ videoId: string; transcribed: boolean; title: string }>;
    };
    const byId = new Map(body.videos.map((video) => [video.videoId, video]));
    expect([...byId.keys()].sort()).toEqual(["vid-fresh", "vid-transcribed"]);
    expect(byId.get("vid-transcribed")!.transcribed).toBe(true);
    expect(byId.get("vid-fresh")!.transcribed).toBe(false);
    expect(byId.get("vid-fresh")!.title).toBe("Video nuovo");
  });
});

describe("GET /api/media/items: filtro testo q (catalogo Musica)", () => {
  test("q filtra case-insensitive su titolo, artisti e album e si combina con kind", async () => {
    const harness = createHarness();
    const service = createMediaService({ db: harness.mediaDb });
    const { app } = createTestApp(harness);

    service.upsertItem("inst-media-a", {
      videoId: "vid-battisti",
      kind: "music",
      title: "La canzone del sole",
      artists: ["Lucio Battisti"],
      album: "Umanamente uomo",
    });
    service.upsertItem("inst-media-a", {
      videoId: "vid-altro",
      kind: "music",
      title: "Altro brano",
      artists: ["Artista Due"],
      album: "Un altro album",
    });
    service.upsertItem("inst-media-a", {
      videoId: "vid-video",
      kind: "video",
      title: "Video su Battisti",
      channelTitle: "Canale",
    });

    const perArtista = await app.request(
      "/api/media/items?kind=music&q=BATTISTI&instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(perArtista.status).toBe(200);
    expect(
      ((await perArtista.json()) as Array<{ videoId: string }>).map((i) => i.videoId),
    ).toEqual(["vid-battisti"]);

    // Anche l'album è nel testo cercato, e `kind` continua a filtrare.
    const perAlbum = await app.request(
      "/api/media/items?kind=music&q=umanamente&instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(
      ((await perAlbum.json()) as Array<{ videoId: string }>).map((i) => i.videoId),
    ).toEqual(["vid-battisti"]);

    const senzaMatch = await app.request(
      "/api/media/items?kind=music&q=zzz&instance=inst-media-a",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(await senzaMatch.json()).toEqual([]);
  });
});

describe("POST /api/media/videos/:id/transcribe", () => {
  function harnessConFakeYtDlp() {
    const harness = createHarness();
    const fakeBin = path.join(harness.tempDir, "fake-yt-dlp.ts");
    fs.writeFileSync(fakeBin, FAKE_YT_DLP_SCRIPT, "utf8");
    const service = createMediaService({ db: harness.mediaDb });
    const { app } = createTestApp(harness, {
      dataDir: harness.tempDir,
      ytdlp: { command: [process.execPath, fakeBin], minIntervalMs: 0 },
    });
    return { harness, service, app, fakeBin };
  }

  test("trascrive un video del catalogo senza agente: file nel workspace e video «trascritto»", async () => {
    const { harness, service, app } = harnessConFakeYtDlp();
    service.upsertItem("inst-media-a", {
      videoId: "vidCiao001",
      kind: "video",
      title: "Ciao dal canale",
      channelTitle: "Canale di prova",
    });

    const res = await app.request(
      "/api/media/videos/vidCiao001/transcribe?instance=inst-media-a",
      { method: "POST", headers: { "x-test-user": "user-a" } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      transcript: { path: string; language?: string; lines?: number; chars?: number };
    };
    expect(body.transcript.path).toBe("out/transcripts/vidCiao001.md");
    expect(body.transcript.language).toBe("it");
    expect(body.transcript.lines).toBeGreaterThan(0);
    expect(body.transcript.chars).toBeGreaterThan(0);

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
    // Il titolo viene dalla sonda di yt-dlp (il finto risponde «Video di prova»).
    expect(markdown).toContain("# Video di prova");
    expect(markdown).toContain("- Canale: Canale di prova");
    expect(markdown).toContain("Lucio Battisti");

    // La GET dei video lo dà ormai per trascritto.
    const list = await app.request("/api/media/videos?instance=inst-media-a", {
      headers: { "x-test-user": "user-a" },
    });
    const videos = ((await list.json()) as {
      videos: Array<{ videoId: string; transcribed: boolean }>;
    }).videos;
    expect(videos.find((v) => v.videoId === "vidCiao001")?.transcribed).toBe(true);
  });

  test("video inesistente nel catalogo → 404", async () => {
    const { app } = harnessConFakeYtDlp();
    const res = await app.request(
      "/api/media/videos/vidSconosciuto/transcribe?instance=inst-media-a",
      { method: "POST", headers: { "x-test-user": "user-a" } },
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe("NOT_FOUND");
  });

  test("idempotente: se il transcript c'è già non richiama yt-dlp e lo restituisce", async () => {
    const { harness, service, app, fakeBin } = harnessConFakeYtDlp();
    service.upsertItem("inst-media-a", {
      videoId: "vid-idem",
      kind: "video",
      title: "Video idempotente",
    });
    const url = "/api/media/videos/vid-idem/transcribe?instance=inst-media-a";
    const first = await app.request(url, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
    });
    expect(first.status).toBe(200);

    // Il finto yt-dlp sparisce: se la rotta lo richiamasse fallirebbe.
    fs.rmSync(fakeBin, { force: true });
    const second = await app.request(url, {
      method: "POST",
      headers: { "x-test-user": "user-a" },
    });
    expect(second.status).toBe(200);
    const body = (await second.json()) as {
      transcript: { path: string; chars: number; alreadyExisted?: boolean };
    };
    expect(body.transcript.path).toBe("out/transcripts/vid-idem.md");
    expect(body.transcript.alreadyExisted).toBe(true);
    expect(body.transcript.chars).toBeGreaterThan(0);
    // Il workspace esiste davvero: il file c'è.
    expect(
      fs.existsSync(
        path.join(
          harness.tempDir,
          "workspaces",
          "inst-media-a",
          "out",
          "transcripts",
          "vid-idem.md",
        ),
      ),
    ).toBe(true);
  });

  test("senza sottotitoli → 422; yt-dlp assente nel processo → 503 tipizzato", async () => {
    const harness = createHarness();
    const fakeBin = path.join(harness.tempDir, "fake-yt-dlp.ts");
    fs.writeFileSync(fakeBin, FAKE_YT_DLP_SCRIPT, "utf8");
    const service = createMediaService({ db: harness.mediaDb });
    service.upsertItem("inst-media-a", {
      videoId: "vidnosubs001",
      kind: "video",
      title: "Senza sottotitoli",
    });
    const { app } = createTestApp(harness, {
      dataDir: harness.tempDir,
      ytdlp: { command: [process.execPath, fakeBin], minIntervalMs: 0 },
    });
    const noSubs = await app.request(
      "/api/media/videos/vidnosubs001/transcribe?instance=inst-media-a",
      { method: "POST", headers: { "x-test-user": "user-a" } },
    );
    expect(noSubs.status).toBe(422);
    expect(((await noSubs.json()) as { code: string }).code).toBe("VALIDATION");

    // yt-dlp non eseguibile: errore tipizzato e chiaro, non un 500 nudo.
    const harness2 = createHarness();
    const service2 = createMediaService({ db: harness2.mediaDb });
    service2.upsertItem("inst-media-a", {
      videoId: "vid-senza-bin",
      kind: "video",
      title: "Video senza binario",
    });
    const { app: app2 } = createTestApp(harness2, {
      dataDir: harness2.tempDir,
      ytdlp: {
        command: ["yt-dlp-binario-che-non-esiste-xyz"],
        minIntervalMs: 0,
      },
    });
    const unavailable = await app2.request(
      "/api/media/videos/vid-senza-bin/transcribe?instance=inst-media-a",
      { method: "POST", headers: { "x-test-user": "user-a" } },
    );
    expect(unavailable.status).toBe(503);
    const body = (await unavailable.json()) as { code: string; message: string };
    expect(body.code).toBe("INTERNAL");
    expect(body.message).toContain("yt-dlp non è disponibile");
  });
});
