import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { instanceMembers, instances } from "../../db/schema";
import { parseEnv } from "../../env";
import { errorHandler } from "../../http/errors";
import {
  createBackendRegistry,
  defineBackendApp,
  type BackendPluginSource,
} from "../../registry/defineBackendApp";
import { createScopedApp } from "../../registry/scope";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  SecretDecryptionError,
  SecretKeyNotDeclaredError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "../errors";
import {
  decryptSecret,
  encryptSecret,
  parseSecretsKey,
  secretAad,
} from "../crypto";
import { createSecretRoutes } from "../routes";
import { SecretsService, type PluginSecretReader } from "../service";

/**
 * Segreti delle istanze (ticket 208): dichiarati dai plugin, cifrati dal Core, scritti solo
 * dal titolare e letti solo lato server. Il valore non deve comparire **mai** in una
 * risposta, in un errore o in un log; in DB sta cifrato.
 */

const SECRET_KEY_HEX = randomBytes(32).toString("hex");
const SECRET_VALUE = "cookie-ytmusic=SUPER-SEGRETO-4f9c2a";

let harness: TempTestDb;
let db: TempTestDb["db"];
let cleanup: () => void;

const mediaApp = defineBackendApp({
  id: "media",
  capabilities: { tablePrefix: "media_", routePrefix: "/media" },
  agents: {
    curator: { id: "curator", name: "Curatore", systemPrompt: "x", createTools: () => [] },
  },
  secrets: [{ key: "session", label: "Sessione YouTube Music" }],
});

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

function createInstance(id: string, appId: string, ownerId: string, memberIds: string[] = []): void {
  const at = new Date("2026-12-01T09:00:00.000Z");
  db.insert(instances).values({ id, appId, name: id, createdAt: at }).run();
  // Un titolare e, se servono, dei membri semplici: qui si testa il ruolo, non le rotte.
  db.insert(instanceMembers)
    .values(
      [{ userId: ownerId, role: "owner" as const }, ...memberIds.map((userId) => ({ userId, role: "member" as const }))].map(
        (entry) => ({ instanceId: id, userId: entry.userId, role: entry.role }),
      ),
    )
    .run();
}

interface Built {
  app: Hono<AppEnv>;
  secrets: SecretsService;
  reader: PluginSecretReader;
}

function makeApp(options: { secretsKey?: string } = {}): Built {
  const secrets = new SecretsService({
    db,
    ...(options.secretsKey !== undefined ? { secretsKey: options.secretsKey } : { secretsKey: SECRET_KEY_HEX }),
    now: () => new Date("2026-12-21T10:00:00.000Z"),
  });

  // Il contesto del plugin: è da qui che un plugin legge il segreto (lato server).
  let reader: PluginSecretReader | undefined;
  const source: BackendPluginSource = {
    declaration: mediaApp,
    create: (factoryOptions) => {
      reader = factoryOptions.getSecret;
      return mediaApp;
    },
  };
  createScopedApp(db, createBackendRegistry([mediaApp]), source, { secrets });
  if (!reader) throw new Error("getSecret non passato al plugin");

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  app.route(
    "/api",
    createSecretRoutes({
      db,
      secrets,
      getApp: (appId) => (appId === "media" ? mediaApp : undefined),
    }),
  );
  return { app, secrets, reader };
}

function call(
  app: Hono<AppEnv>,
  method: "GET" | "PUT" | "DELETE",
  path: string,
  options: { user?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["x-test-user"] = options.user;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return Promise.resolve(
    app.request(`/api${path}`, {
      method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    }),
  );
}

/** Cattura tutto quello che il codice scrive su console (log, warn, error). */
function spyConsole(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const capture =
    (label: string) =>
    (...args: unknown[]) => {
      lines.push(
        `${label}: ${args
          .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
          .join(" ")}`,
      );
    };
  console.log = capture("log");
  console.warn = capture("warn");
  console.error = capture("error");
  return {
    lines,
    restore: () => {
      console.log = original.log;
      console.warn = original.warn;
      console.error = original.error;
    },
  };
}

beforeEach(() => {
  harness = createTempTestDb();
  db = harness.db;
  cleanup = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);
});

afterEach(() => {
  cleanup();
});

describe("dichiarazione dei segreti nel contratto di backend", () => {
  test("defineBackendApp accetta chiave + etichetta e le espone risolte", () => {
    expect(mediaApp.secrets).toEqual([
      { key: "session", label: "Sessione YouTube Music" },
    ]);
  });

  test("un plugin senza segreti non ne dichiara nessuno", () => {
    const bare = defineBackendApp({
      id: "bare",
      capabilities: { tablePrefix: "bare_", routePrefix: "/bare" },
      agents: { helper: { id: "helper", name: "Helper", systemPrompt: "x", createTools: () => [] } },
    });
    expect(bare.secrets).toEqual([]);
  });

  test("chiavi slug (underscore e dash) accettate, etichette ripulite dagli spazi", () => {
    const ok = defineBackendApp({
      id: "media",
      capabilities: { tablePrefix: "media_", routePrefix: "/media" },
      agents: { curator: { id: "curator", name: "C", systemPrompt: "x", createTools: () => [] } },
      secrets: [
        { key: "session", label: "  Sessione YouTube Music  " },
        { key: "api_key", label: "Chiave API" },
        { key: "ytmusic-session", label: "Sessione YT" },
      ],
    });
    expect(ok.secrets).toEqual([
      { key: "session", label: "Sessione YouTube Music" },
      { key: "api_key", label: "Chiave API" },
      { key: "ytmusic-session", label: "Sessione YT" },
    ]);
  });

  test("defineBackendApp lancia elencando tutti i problemi sui segreti", () => {
    expect(() =>
      defineBackendApp({
        id: "media",
        capabilities: { tablePrefix: "media_", routePrefix: "/media" },
        agents: { curator: { id: "curator", name: "C", systemPrompt: "x", createTools: () => [] } },
        secrets: [
          { key: "Session!", label: "X" },
          { key: "token", label: "" },
        ],
      }),
    ).toThrow(/secrets "media"/);
  });
});

describe("cifratura (AES-256-GCM con SECRETS_KEY)", () => {
  test("parseSecretsKey accetta 32 byte in hex o base64 e rifiuta il resto", () => {
    const hex = parseSecretsKey(randomBytes(32).toString("hex"));
    expect(hex.ok).toBe(true);
    const b64 = parseSecretsKey(randomBytes(32).toString("base64"));
    expect(b64.ok).toBe(true);
    const short = parseSecretsKey("abc");
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.error).toContain("SECRETS_KEY");
    // Il messaggio d'errore non riporta mai il valore ricevuto.
    if (!short.ok) expect(short.error).not.toContain("abc");
  });

  test("roundtrip: il testo cifrato non contiene il valore in chiaro", () => {
    const parsed = parseSecretsKey(SECRET_KEY_HEX);
    if (!parsed.ok) throw new Error(parsed.error);
    const packed = encryptSecret(parsed.key, SECRET_VALUE, secretAad("inst-1", "session"));
    expect(packed.startsWith("v1.")).toBe(true);
    expect(packed).not.toContain(SECRET_VALUE);
    expect(decryptSecret(parsed.key, packed, secretAad("inst-1", "session"))).toBe(SECRET_VALUE);
  });

  test("un'altra chiave o un altro AAD non decifrano (rotazione / riga copiata)", () => {
    const key = randomBytes(32);
    const other = randomBytes(32);
    const packed = encryptSecret(key, SECRET_VALUE, secretAad("inst-1", "session"));
    expect(() => decryptSecret(other, packed, secretAad("inst-1", "session"))).toThrow();
    expect(() => decryptSecret(key, packed, secretAad("inst-2", "session"))).toThrow();
    try {
      decryptSecret(other, packed, secretAad("inst-1", "session"));
    } catch (err) {
      expect(String(err)).not.toContain(SECRET_VALUE);
    }
  });
});

describe("rotte: set / list / read dal plugin / azzeramento", () => {
  beforeEach(() => {
    createInstance("inst-a", "media", "user-a", ["user-b"]);
  });

  test("il titolare scrive, l'elenco mostra set + data (mai il valore), il plugin lo legge", async () => {
    const { app, reader } = makeApp();

    const before = await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-a" });
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({
      secrets: [
        { key: "session", label: "Sessione YouTube Music", set: false, updatedAt: null },
      ],
    });

    const put = await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
      body: { value: SECRET_VALUE },
    });
    expect(put.status).toBe(200);
    const putText = await put.text();
    expect(putText).not.toContain(SECRET_VALUE);
    const putJson = JSON.parse(putText) as { secret: { set: boolean; updatedAt: string } };
    expect(putJson.secret.set).toBe(true);
    expect(putJson.secret.updatedAt).toBe("2026-12-21T10:00:00.000Z");

    const list = await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-a" });
    const listText = await list.text();
    expect(listText).not.toContain(SECRET_VALUE);
    expect(JSON.parse(listText)).toEqual({
      secrets: [
        {
          key: "session",
          label: "Sessione YouTube Music",
          set: true,
          updatedAt: "2026-12-21T10:00:00.000Z",
        },
      ],
    });

    // Il contesto del plugin legge il segreto lato server.
    expect(reader("inst-a", "session")).toBe(SECRET_VALUE);

    // Azzeramento: `set` torna false e il plugin non lo trova più.
    const del = await call(app, "DELETE", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({
      secret: { key: "session", label: "Sessione YouTube Music", set: false, updatedAt: null },
    });
    const after = await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-a" });
    expect(await after.json()).toEqual({
      secrets: [
        { key: "session", label: "Sessione YouTube Music", set: false, updatedAt: null },
      ],
    });
    expect(() => reader("inst-a", "session")).toThrow(SecretNotSetError);
  });

  test("in DB il valore è cifrato (non in chiaro) e la riga ricorda chi l'ha scritto", async () => {
    const { app } = makeApp();
    await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
      body: { value: SECRET_VALUE },
    });

    const raw = harness.sqlite
      .query("select instance_id, key, value_ciphertext, updated_by from instance_secrets")
      .all() as Array<{
      instance_id: string;
      key: string;
      value_ciphertext: string;
      updated_by: string;
    }>;
    expect(raw).toHaveLength(1);
    expect(raw[0]!.instance_id).toBe("inst-a");
    expect(raw[0]!.key).toBe("session");
    expect(raw[0]!.updated_by).toBe("user-a");
    expect(raw[0]!.value_ciphertext).not.toContain(SECRET_VALUE);
    expect(raw[0]!.value_ciphertext.startsWith("v1.")).toBe(true);

    // Dump dell'intera tabella: il valore non compare da nessuna parte.
    const dump = JSON.stringify(
      harness.sqlite.query("select * from instance_secrets").all(),
    );
    expect(dump).not.toContain(SECRET_VALUE);
  });

  test("un membro non titolare riceve 403 su lettura, scrittura e azzeramento", async () => {
    const { app } = makeApp();
    const read = await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-b" });
    expect(read.status).toBe(403);
    expect(((await read.json()) as { code: string }).code).toBe("FORBIDDEN");

    const write = await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-b",
      body: { value: "tentativo" },
    });
    expect(write.status).toBe(403);

    const del = await call(app, "DELETE", "/v1/instances/inst-a/secrets/session", {
      user: "user-b",
    });
    expect(del.status).toBe(403);

    // Niente è stato scritto.
    const rows = harness.sqlite.query("select * from instance_secrets").all();
    expect(rows).toHaveLength(0);
  });

  test("un non-membro riceve 404 (non deve sapere che l'istanza esiste)", async () => {
    const { app } = makeApp();
    for (const [method, path, body] of [
      ["GET", "/v1/instances/inst-a/secrets", undefined],
      ["PUT", "/v1/instances/inst-a/secrets/session", { value: "x" }],
      ["DELETE", "/v1/instances/inst-a/secrets/session", undefined],
    ] as const) {
      const res = await call(app, method, path, {
        user: "user-c",
        ...(body ? { body } : {}),
      });
      expect(res.status).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe("NOT_FOUND");
    }
    const missing = await call(app, "GET", "/v1/instances/non-esiste/secrets", { user: "user-a" });
    expect(missing.status).toBe(404);
  });

  test("una chiave non dichiarata è un errore chiaro (rotta e plugin) e non scrive niente", async () => {
    const { app, reader } = makeApp();
    const put = await call(app, "PUT", "/v1/instances/inst-a/secrets/api_key", {
      user: "user-a",
      body: { value: SECRET_VALUE },
    });
    expect(put.status).toBe(400);
    const text = await put.text();
    expect(text).toContain("api_key");
    expect(text).toContain("media");
    expect(text).not.toContain(SECRET_VALUE);

    expect(() => reader("inst-a", "api_key")).toThrow(SecretKeyNotDeclaredError);
    expect(() => reader("inst-a", "api_key")).toThrow(/non dichiara il segreto "api_key"/);
    expect(harness.sqlite.query("select * from instance_secrets").all()).toHaveLength(0);
  });

  test("il valore non compare in risposte, errori o log", async () => {
    const spy = spyConsole();
    try {
      const { app, reader } = makeApp();
      await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
        user: "user-a",
        body: { value: SECRET_VALUE },
      });
      await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-a" });
      await call(app, "PUT", "/v1/instances/inst-a/secrets/api_key", {
        user: "user-a",
        body: { value: SECRET_VALUE },
      });
      expect(reader("inst-a", "session")).toBe(SECRET_VALUE);

      // Anche l'errore di decifratura (SECRETS_KEY cambiata) non porta il valore con sé.
      const broken = makeApp({ secretsKey: randomBytes(32).toString("hex") });
      let caught: unknown;
      try {
        broken.reader("inst-a", "session");
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(SecretDecryptionError);
      expect(String(caught)).not.toContain(SECRET_VALUE);
      expect(JSON.stringify((caught as Error).stack ?? "")).not.toContain(SECRET_VALUE);

      expect(spy.lines.join("\n")).not.toContain(SECRET_VALUE);
    } finally {
      spy.restore();
    }
  });

  test("SECRETS_KEY assente: errore leggibile su scrittura, elenco e lettura dal plugin", async () => {
    const { app, reader } = makeApp({ secretsKey: "" });

    const put = await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
      body: { value: SECRET_VALUE },
    });
    expect(put.status).toBe(500);
    const putJson = (await put.json()) as { code: string; message: string };
    expect(putJson.message).toContain("SECRETS_KEY");
    expect(putJson.message).not.toContain(SECRET_VALUE);

    // L'elenco dei dichiarati funziona lo stesso: dice solo `set: false`.
    const list = await call(app, "GET", "/v1/instances/inst-a/secrets", { user: "user-a" });
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({
      secrets: [
        { key: "session", label: "Sessione YouTube Music", set: false, updatedAt: null },
      ],
    });

    expect(() => reader("inst-a", "session")).toThrow(SecretNotConfiguredError);
    expect(() => reader("inst-a", "session")).toThrow(/SECRETS_KEY/);
  });

  test("il lettore del plugin non attraversa le app: istanza di un altro plugin → 404", () => {
    createInstance("inst-altra", "books", "user-a");
    const { reader } = makeApp();
    expect(() => reader("inst-altra", "session")).toThrow(/non trovata per il plugin "media"/);
  });

  test("writerForPlugin: chiave dichiarata ok, chiave non dichiarata e altra app rifiutate, delete idempotente", () => {
    createInstance("inst-altra", "books", "user-a");
    const service = new SecretsService({ db: harness.db, secretsKey: SECRET_KEY_HEX });
    const decls = [{ key: "session", label: "Sessione" }];
    const reader = service.readerForPlugin("media", decls);
    const writer = service.writerForPlugin("media", decls);

    // Scrittura ok, non restituisce il valore.
    const ret = writer.setSecret("inst-a", "session", SECRET_VALUE, "user-a");
    expect(ret).toBeUndefined();
    expect(reader("inst-a", "session")).toBe(SECRET_VALUE);

    // Chiave non dichiarata rifiutata.
    expect(() => writer.setSecret("inst-a", "api_key", "x")).toThrow(SecretKeyNotDeclaredError);
    expect(() => writer.deleteSecret("inst-a", "api_key")).toThrow(SecretKeyNotDeclaredError);

    // Istanza di un altro plugin rifiutata (404).
    expect(() => writer.setSecret("inst-altra", "session", "x")).toThrow(
      /non trovata per il plugin "media"/,
    );
    expect(() => writer.deleteSecret("inst-altra", "session")).toThrow(
      /non trovata per il plugin "media"/,
    );

    // Delete rimuove ed è idempotente (anche su segreto assente).
    expect(writer.deleteSecret("inst-a", "session")).toBeUndefined();
    expect(() => reader("inst-a", "session")).toThrow(SecretNotSetError);
    expect(() => writer.deleteSecret("inst-a", "session")).not.toThrow();

    // SECRETS_KEY mancante → errore chiaro.
    const noKey = new SecretsService({ db: harness.db, secretsKey: "" });
    const noKeyWriter = noKey.writerForPlugin("media", decls);
    expect(() => noKeyWriter.setSecret("inst-a", "session", SECRET_VALUE)).toThrow(
      SecretNotConfiguredError,
    );
    expect(() => noKeyWriter.setSecret("inst-a", "session", SECRET_VALUE)).toThrow(/SECRETS_KEY/);
  });

  test("il valore vuoto non si scrive: si azzera con DELETE", async () => {
    const { app } = makeApp();
    const put = await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
      body: { value: "   " },
    });
    expect(put.status).toBe(400);
  });

  test("cancellare l'istanza porta via i suoi segreti (cascade)", async () => {
    const { app } = makeApp();
    await call(app, "PUT", "/v1/instances/inst-a/secrets/session", {
      user: "user-a",
      body: { value: SECRET_VALUE },
    });
    harness.sqlite.exec("delete from instances where id = 'inst-a'");
    expect(harness.sqlite.query("select * from instance_secrets").all()).toHaveLength(0);
  });
});

describe("env: SECRETS_KEY", () => {
  const base = {
    BETTER_AUTH_SECRET: "x".repeat(32),
    SIGNUP_MODE: "open",
    LLM_PROVIDER: "opencode-go",
    LLM_MODEL: "deepseek-v4.1-flash",
    OPENCODE_API_KEY: "key",
  };

  test("assente: il Core parte lo stesso (segreto non configurato, non fatale)", () => {
    const parsed = parseEnv(base);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.secretsKey).toBeUndefined();
  });

  test("32 byte in hex: accettata e conservata", () => {
    const parsed = parseEnv({ ...base, SECRETS_KEY: SECRET_KEY_HEX });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.secretsKey).toBe(SECRET_KEY_HEX);
  });

  test("valore storpiato: errore all'avvio che non riporta mai il valore", () => {
    const parsed = parseEnv({ ...base, SECRETS_KEY: "non-una-chiave-vera" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors.some((err) => err.includes("SECRETS_KEY"))).toBe(true);
      expect(parsed.errors.join("\n")).not.toContain("non-una-chiave-vera");
    }
  });
});
