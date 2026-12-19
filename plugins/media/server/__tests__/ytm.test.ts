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
import { createScopedPluginDb } from "@core/registry/scopedDb";
import {
  YtmError,
  YtmRateLimitError,
  YtmSessionDeadError,
  YtmTimeoutError,
  YtmUnavailableError,
  YtmUsageError,
  createMediaBackendApp,
  createYtm,
  parseYtmSessionSecret,
  redactYtmText,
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
const CAPTURED_AT = "2026-12-17T09:30:00.000Z";
const SECRET_COOKIE = "__Secure-3PAPISID=SUPERSECRETO123; SID=ALTROSEGRETO";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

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

function sessionSecret(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    cookie: SECRET_COOKIE,
    authorization: "SAPISIDHASH 1700000000_supersegretohash",
    "x-goog-authuser": "0",
    origin: "https://music.youtube.com",
    dataSyncId: "sync-1",
    authUser: "0",
    visitorData: "visitor-1",
    clientVersion: "2.20261217.00.00",
    capturedAt: CAPTURED_AT,
    ...overrides,
  });
}

function readerFor(secrets: Record<string, string>) {
  return (instanceId: string, key: string): string => {
    const value = secrets[`${instanceId}:${key}`];
    if (value === undefined) throw new Error("segreto non impostato");
    return value;
  };
}

const NOW = () => new Date("2026-12-17T10:00:00.000Z");

function makeWrapper(options: {
  dataDir: string;
  secrets: Record<string, string>;
  timeoutMs?: number;
}) {
  return createYtm({
    command: [process.execPath, FAKE_YTM],
    dataDir: options.dataDir,
    getSecret: readerFor(options.secrets),
    timeoutMs: options.timeoutMs ?? 3000,
    now: NOW,
  });
}

function captureLines(file: string): Array<{ args: string[]; dataDir: string | null }> {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { args: string[]; dataDir: string | null });
}

describe("wrapper ytm: sessione materializzata e mai esposta", () => {
  test("scrive browser.json in <DATA>/private/media/<instance> (0600, fuori workspace) e passa YTM_DATA_DIR", async () => {
    const dataDir = tempDir("fuegolab-ytm-");
    const capture = path.join(dataDir, "capture.jsonl");
    setEnv({ FAKE_YTM_CAPTURE: capture, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });

    const logged: unknown[] = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...args: unknown[]) => logged.push(args);
    console.error = (...args: unknown[]) => logged.push(args);
    cleanups.push(() => {
      console.log = originalLog;
      console.error = originalError;
    });

    const result = (await ytm.search(INSTANCE, "ciao", { limit: 3 })) as {
      query: string;
      count: number;
    };
    expect(result.query).toBe("ciao");
    expect(result.count).toBe(1);
    expect(logged).toEqual([]);

    const privateDir = path.join(dataDir, "private", "media", INSTANCE);
    const browserJson = path.join(privateDir, "browser.json");
    expect(fs.existsSync(browserJson)).toBe(true);
    // Fuori dal workspace dell'istanza.
    expect(privateDir.startsWith(path.join(dataDir, "workspaces"))).toBe(false);

    const auth = JSON.parse(fs.readFileSync(browserJson, "utf8")) as Record<string, string>;
    expect(auth.cookie).toBe(SECRET_COOKIE);
    expect(auth.origin).toBe("https://music.youtube.com");
    expect(auth["x-origin"]).toBe("https://music.youtube.com");
    expect(auth["x-goog-authuser"]).toBe("0");
    expect(auth.authorization).toContain("SAPISIDHASH ");
    if (process.platform !== "win32") {
      expect(fs.statSync(browserJson).mode & 0o777).toBe(0o600);
    }

    const lines = captureLines(capture);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.dataDir).toBe(privateDir);
    expect(lines[0]!.args).toEqual(["search", "ciao", "--limit", "3", "--json"]);
  });

  test("mappa 0/1/2/3 in esiti tipizzati e redige la sessione da ogni messaggio", async () => {
    const dataDir = tempDir("fuegolab-ytm-errors-");
    setEnv({ FAKE_YTM_CAPTURE: undefined, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });

    const dead = await ytm.search(INSTANCE, "dead").catch((err) => err);
    expect(dead).toBeInstanceOf(YtmSessionDeadError);
    expect((dead as YtmError).outcome).toBe("sessione_morta");
    expect((dead as YtmError).exitCode).toBe(1);

    const usage = await ytm.search(INSTANCE, "usage").catch((err) => err);
    expect(usage).toBeInstanceOf(YtmUsageError);
    expect((usage as YtmError).outcome).toBe("uso");
    expect((usage as YtmError).exitCode).toBe(2);

    const rate = await ytm.search(INSTANCE, "rate").catch((err) => err);
    expect(rate).toBeInstanceOf(YtmRateLimitError);
    expect((rate as YtmError).outcome).toBe("rate_limit");
    expect((rate as YtmError).exitCode).toBe(3);

    const crash = await ytm.search(INSTANCE, "crash").catch((err) => err);
    expect(crash).toBeInstanceOf(YtmError);
    expect((crash as YtmError).outcome).toBe("errore");
    expect((crash as YtmError).exitCode).toBe(7);

    for (const err of [dead, usage, rate, crash] as Error[]) {
      expect(err.message).not.toContain("SUPERSEGRETO123");
      expect(err.message).not.toContain("ALTROSEGRETO");
      expect(err.message).not.toContain("SAPISIDHASH 1700000000");
      expect(err.message).not.toContain(dataDir);
      expect(err.message).not.toContain("browser.json");
    }
    // Il codice 1 dice cosa fare, senza riparare nulla da solo.
    expect((dead as Error).message).toContain("ytm-login");
  });

  test("libreria: exit 4 (azione non disponibile) non e un rate limit 429; il 429 vero resta codice 3", async () => {
    const dataDir = tempDir("fuegolab-ytm-unavailable-");
    setEnv({ FAKE_YTM_CAPTURE: undefined, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });

    const unavailable = await ytm
      .libraryAdd(INSTANCE, ["vidnotoken1"])
      .catch((err) => err);
    expect(unavailable).toBeInstanceOf(YtmUnavailableError);
    expect(unavailable).not.toBeInstanceOf(YtmRateLimitError);
    expect((unavailable as YtmError).outcome).toBe("non_disponibile");
    expect((unavailable as YtmError).exitCode).toBe(4);
    expect((unavailable as Error).message).toContain(
      "Non riesco a salvare questo brano in libreria",
    );
    expect((unavailable as Error).message).toContain("video musicale");
    expect((unavailable as Error).message).not.toContain("rate limit");
    expect((unavailable as Error).message).not.toContain("SUPERSEGRETO123");

    const rate = await ytm
      .libraryAdd(INSTANCE, ["vidrate0001"])
      .catch((err) => err);
    expect(rate).toBeInstanceOf(YtmRateLimitError);
    expect((rate as YtmError).exitCode).toBe(3);
    expect((rate as Error).message).toContain("rate limit/gating");
  });

  test("like/unlike: se una riga di progresso finisce su stdout davanti al JSON, si prende il JSON", async () => {
    const dataDir = tempDir("fuegolab-ytm-noise-");
    setEnv({
      FAKE_YTM_NOISE_BEFORE_JSON: "1",
      FAKE_YTM_CAPTURE: undefined,
      FAKE_YTM_LOCK: undefined,
      FAKE_YTM_LOG: undefined,
      FAKE_YTM_CONFLICTS: undefined,
      FAKE_YTM_SLEEP_MS: undefined,
    });
    try {
      const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });
      const liked = await ytm.like(INSTANCE, ["vid-1"]);
      expect(liked).toEqual({ piaciuti: ["vid-1"], gia_piaciuti: [], falliti: [] });
      const unliked = await ytm.unlike(INSTANCE, ["vid-1"]);
      expect(unliked).toEqual({ piaciuti: [], gia_piaciuti: ["vid-1"], falliti: [] });
    } finally {
      setEnv({
        FAKE_YTM_NOISE_BEFORE_JSON: undefined,
        FAKE_YTM_CAPTURE: undefined,
        FAKE_YTM_LOCK: undefined,
        FAKE_YTM_LOG: undefined,
        FAKE_YTM_CONFLICTS: undefined,
        FAKE_YTM_SLEEP_MS: undefined,
      });
    }
  });

  test("serializza le chiamate parallele: due processi ytm non partono insieme", async () => {
    const dataDir = tempDir("fuegolab-ytm-queue-");
    const lock = path.join(dataDir, "ytm.lock");
    const log = path.join(dataDir, "ytm.log");
    const conflicts = path.join(dataDir, "conflicts.log");
    setEnv({
      FAKE_YTM_LOCK: lock,
      FAKE_YTM_LOG: log,
      FAKE_YTM_CONFLICTS: conflicts,
      FAKE_YTM_CAPTURE: undefined,
      FAKE_YTM_SLEEP_MS: undefined,
    });
    const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });

    const results = await Promise.all([
      ytm.search(INSTANCE, "uno"),
      ytm.search(INSTANCE, "due"),
      ytm.search(INSTANCE, "tre"),
    ]);
    expect(results).toHaveLength(3);
    expect(fs.existsSync(conflicts)).toBe(false);

    const lines = fs
      .readFileSync(log, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    expect(lines).toHaveLength(6);
    // start/end alternati: nessuna sovrapposizione fra processi.
    for (let i = 0; i < lines.length; i += 2) {
      expect(lines[i]!.startsWith("start search ")).toBe(true);
      expect(lines[i + 1]!.startsWith("end search ")).toBe(true);
    }
  });

  test("sessione assente: nessun processo lanciato, browser.json stantio rimosso", async () => {
    const dataDir = tempDir("fuegolab-ytm-absent-");
    const capture = path.join(dataDir, "capture.jsonl");
    setEnv({ FAKE_YTM_CAPTURE: capture, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const first = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });
    await first.search(INSTANCE, "uno");
    expect(captureLines(capture)).toHaveLength(1);
    const browserJson = path.join(dataDir, "private", "media", INSTANCE, "browser.json");
    expect(fs.existsSync(browserJson)).toBe(true);

    const second = makeWrapper({ dataDir, secrets: {} });
    const err = await second.search(INSTANCE, "due").catch((e) => e);
    expect(err).toBeInstanceOf(YtmSessionDeadError);
    expect((err as YtmError).outcome).toBe("sessione_morta");
    expect(captureLines(capture)).toHaveLength(1); // nessuna nuova chiamata
    expect(fs.existsSync(browserJson)).toBe(false);
  });

  test("segreto corrotto o senza __Secure-3PAPISID è sessione morta, senza lanciare ytm", async () => {
    const dataDir = tempDir("fuegolab-ytm-invalid-");
    expect(() => parseYtmSessionSecret("non-json")).toThrow(YtmSessionDeadError);
    expect(() => parseYtmSessionSecret(JSON.stringify({ cookie: "SID=x" }))).toThrow(
      YtmSessionDeadError,
    );
    const capture = path.join(dataDir, "capture.jsonl");
    setEnv({ FAKE_YTM_CAPTURE: capture, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const ytm = makeWrapper({
      dataDir,
      secrets: { [`${INSTANCE}:session`]: sessionSecret({ cookie: "SID=senza-papisid" }) },
    });
    const err = await ytm.search(INSTANCE, "x").catch((e) => e);
    expect(err).toBeInstanceOf(YtmSessionDeadError);
    expect(captureLines(capture)).toHaveLength(0);
  });

  test("doctor: viva, morta e assente (con data e comando, mai il segreto o il path privato)", async () => {
    const dataDir = tempDir("fuegolab-ytm-doctor-");
    const capture = path.join(dataDir, "capture.jsonl");
    setEnv({ FAKE_YTM_DOCTOR_CODE: "0", FAKE_YTM_CAPTURE: capture, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const ytm = makeWrapper({ dataDir, secrets: { [`${INSTANCE}:session`]: sessionSecret() } });

    const live = await ytm.doctor(INSTANCE);
    expect(live).toEqual({
      state: "viva",
      live: true,
      updatedAt: CAPTURED_AT,
      checkedAt: "2026-12-17T10:00:00.000Z",
      command: `bun run ytm-login -- --instance ${INSTANCE}`,
    });
    const serialized = JSON.stringify(live);
    expect(serialized).not.toContain("SUPERSEGRETO123");
    expect(serialized).not.toContain(dataDir);
    expect(serialized).not.toContain("browser.json");

    setEnv({ FAKE_YTM_DOCTOR_CODE: "1" });
    const dead = await ytm.doctor(INSTANCE);
    expect(dead.state).toBe("morta");
    expect(dead.live).toBe(false);
    expect(dead.updatedAt).toBe(CAPTURED_AT);
    expect(JSON.stringify(dead)).not.toContain("SUPERSEGRETO123");

    const absent = await makeWrapper({ dataDir, secrets: {} }).doctor(INSTANCE);
    expect(absent.state).toBe("assente");
    expect(absent.live).toBe(false);
    expect(absent.updatedAt).toBeNull();
    expect(captureLines(capture)).toHaveLength(2); // live + dead; l'assente non lancia nulla
  });

  test("timeout: un ytm appeso viene interrotto e diventa errore tipizzato", async () => {
    const dataDir = tempDir("fuegolab-ytm-timeout-");
    setEnv({
      FAKE_YTM_SLEEP_MS: "2000",
      FAKE_YTM_CAPTURE: undefined,
      FAKE_YTM_LOCK: undefined,
      FAKE_YTM_LOG: undefined,
      FAKE_YTM_CONFLICTS: undefined,
    });
    const ytm = makeWrapper({
      dataDir,
      secrets: { [`${INSTANCE}:session`]: sessionSecret() },
      timeoutMs: 150,
    });
    const err = await ytm.search(INSTANCE, "lento").catch((e) => e);
    expect(err).toBeInstanceOf(YtmTimeoutError);
    expect((err as YtmError).outcome).toBe("timeout");
  });

  test("nessun comando auth esposto e redazione di cookie/header/path", () => {
    const ytm = makeWrapper({ dataDir: tempDir("fuegolab-ytm-shape-"), secrets: {} });
    expect("auth" in ytm).toBe(false);
    const redacted = redactYtmText(
      `cookie: __Secure-3PAPISID=abc; authorization: SAPISIDHASH 1_deadbeef in /tmp/privato/media/inst`,
      "/tmp/privato/media/inst",
    );
    expect(redacted).not.toContain("__Secure-3PAPISID=abc");
    expect(redacted).not.toContain("SAPISIDHASH 1_deadbeef");
    expect(redacted).not.toContain("/tmp/privato/media/inst");
    expect(redacted).toContain("[cartella privata]");
  });
});

// ---------------------------------------------------------------------------
// Rotta di stato (solo titolare), con lo scoped db vero del Core.
// ---------------------------------------------------------------------------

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

function createRouteHarness() {
  const tempDirPath = tempDir("fuegolab-media-ytm-route-");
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
  const now = new Date("2026-12-17T09:00:00.000Z");
  db.insert(coreSchema.user)
    .values(
      ["alice", "bob", "carol"].map((id) => ({
        id,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  db.insert(coreSchema.instances)
    .values([
      { id: INSTANCE, appId: "media", name: "I miei media", createdAt: now },
      { id: "inst-media-b", appId: "media", name: "Senza sessione", createdAt: now },
    ])
    .run();
  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: INSTANCE, userId: "alice", role: "owner" },
      { instanceId: INSTANCE, userId: "bob", role: "member" },
      { instanceId: "inst-media-b", userId: "alice", role: "owner" },
    ])
    .run();
  cleanups.push(() => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
  });

  const secrets: Record<string, string> = {
    [`${INSTANCE}:session`]: sessionSecret(),
  };
  const scopedDb = createScopedPluginDb(db, "media", {
    tables: [
      "media_items",
      "media_collections",
      "media_collection_items",
      "media_channels",
      "pending_actions",
    ],
  });
  const appDef = createMediaBackendApp({
    db: scopedDb as unknown as MediaDatabase,
    resolveInstance: createInstanceResolver(db as never),
    dataDir: tempDirPath,
    getSecret: readerFor(secrets),
    ytm: {
      command: [process.execPath, FAKE_YTM],
      timeoutMs: 3000,
      now: NOW,
    },
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user") ?? "alice";
    c.set("user", makeFakeUser(userId));
    await next();
  });
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);
  return { app, tempDir: tempDirPath };
}

describe("plugin media: segreto dichiarato e rotta stato ytm", () => {
  test("dichiara il segreto session con l'etichetta per il pannello", () => {
    const declaration = createMediaBackendApp();
    expect(declaration.secrets).toEqual([
      { key: "session", label: "Sessione YouTube Music" },
    ]);
  });

  test("GET /media/ytm/status: titolare 200 (stato, data, comando, mai il valore), membro 403, estraneo 404", async () => {
    setEnv({ FAKE_YTM_DOCTOR_CODE: "0", FAKE_YTM_CAPTURE: undefined, FAKE_YTM_LOCK: undefined, FAKE_YTM_LOG: undefined, FAKE_YTM_CONFLICTS: undefined, FAKE_YTM_SLEEP_MS: undefined });
    const harness = createRouteHarness();

    const ownerRes = await harness.app.request(
      `/api/media/ytm/status?instance=${INSTANCE}`,
      { headers: { "x-test-user": "alice" } },
    );
    expect(ownerRes.status).toBe(200);
    const ownerText = await ownerRes.text();
    const status = JSON.parse(ownerText) as Record<string, unknown>;
    expect(status.state).toBe("viva");
    expect(status.live).toBe(true);
    expect(status.updatedAt).toBe(CAPTURED_AT);
    expect(status.checkedAt).toBe("2026-12-17T10:00:00.000Z");
    expect(status.command).toBe(`bun run ytm-login -- --instance ${INSTANCE}`);
    for (const forbidden of [
      "SUPERSEGRETO123",
      "SAPISIDHASH",
      "__Secure-3PAPISID",
      "browser.json",
      harness.tempDir,
    ]) {
      expect(ownerText).not.toContain(forbidden);
    }

    const memberRes = await harness.app.request(
      `/api/media/ytm/status?instance=${INSTANCE}`,
      { headers: { "x-test-user": "bob" } },
    );
    expect(memberRes.status).toBe(403);

    const strangerRes = await harness.app.request(
      `/api/media/ytm/status?instance=${INSTANCE}`,
      { headers: { "x-test-user": "carol" } },
    );
    expect(strangerRes.status).toBe(404);

    // Istanza del titolare senza segreto: assente, senza lanciare ytm.
    const absentRes = await harness.app.request(
      "/api/media/ytm/status?instance=inst-media-b",
      { headers: { "x-test-user": "alice" } },
    );
    expect(absentRes.status).toBe(200);
    const absent = (await absentRes.json()) as Record<string, unknown>;
    expect(absent.state).toBe("assente");
    expect(absent.live).toBe(false);
  });
});
