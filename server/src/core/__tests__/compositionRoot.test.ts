import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createCore, type Core } from "../core";
import { db as legacyDb, openCoreDatabase } from "../db/client";
import * as coreSchema from "../db/schema";
import { parseEnv, type Env } from "../env";

const tempDirs: string[] = [];
const cores: Core[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(dataDir: string): Env {
  const parsed = parseEnv({
    PORT: "3000",
    DATA_DIR: dataDir,
    DB_PATH: path.join(dataDir, "app.db"),
    PUBLIC_DIR: path.join(dataDir, "public"),
    PUID: "1000",
    PGID: "1000",
    BETTER_AUTH_URL: "http://127.0.0.1:3000",
    TRUSTED_ORIGINS: "http://127.0.0.1:3000",
    BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
    SIGNUP_MODE: "open",
    LLM_PROVIDER: "opencode-go",
    LLM_MODEL: "deepseek-v4.1-flash",
    OPENCODE_API_KEY: "test-key",
    GOOGLE_BOOKS_API_KEY: "test-books-key",
  });
  if (!parsed.ok) {
    throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  }
  return parsed.value;
}

function buildCore(dataDir: string, installAsDefault = false): Core {
  const core = createCore({
    env: makeEnv(dataDir),
    plugins: [],
    sandboxConfig: null,
    installAsDefault,
  });
  cores.push(core);
  return core;
}

afterEach(async () => {
  while (cores.length > 0) {
    const core = cores.pop();
    await core?.shutdown();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("composition root: parseEnv + createCore", () => {
  test("parseEnv accumula tutti gli errori senza mai uscire dal processo", () => {
    const result = parseEnv({
      PORT: "-5",
      SIGNUP_MODE: "invite",
      BETTER_AUTH_SECRET: "corto",
      BETTER_AUTH_URL: "non-un-url",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errors.some((e) => e.includes("PORT"))).toBe(true);
    expect(result.errors.some((e) => e.includes("BETTER_AUTH_SECRET"))).toBe(
      true,
    );
    expect(result.errors.some((e) => e.includes("INVITE_CODE"))).toBe(true);
    expect(result.errors.some((e) => e.includes("LLM_PROVIDER"))).toBe(true);
    expect(result.errors.some((e) => e.includes("GOOGLE_BOOKS_API_KEY"))).toBe(
      true,
    );
  });

  test("parseEnv valido restituisce un Env completo (publicDir incluso)", () => {
    const dir = tempDir("pos-core-env-");
    const env = makeEnv(dir);
    expect(env.dataDir).toBe(dir);
    expect(env.dbPath).toBe(path.join(dir, "app.db"));
    expect(env.publicDir).toBe(path.join(dir, "public"));
    expect(env.signupMode).toBe("open");
  });

  test("l'export legacy `db` è lazy: lancia un errore chiaro se nessuno ha registrato l'istanza", () => {
    expect(() => legacyDb.select()).toThrow(/Database di default non inizializzato/);
  });

  test("openCoreDatabase non apre nulla all'import e close() è idempotente", () => {
    const dir = tempDir("pos-core-open-");
    const dbPath = path.join(dir, "nested", "app.db");

    const handle = openCoreDatabase({ dbPath });
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(handle.path).toBe(dbPath);

    handle.close();
    handle.close();
  });

  test("due core nello stesso processo sono isolati e rispondono entrambi a /api/health", async () => {
    const dirA = tempDir("pos-core-a-");
    const dirB = tempDir("pos-core-b-");

    const coreA = buildCore(dirA);
    const coreB = buildCore(dirB);

    expect(coreA.db).not.toBe(coreB.db);
    expect(coreA.database.path).toBe(path.join(dirA, "app.db"));
    expect(coreB.database.path).toBe(path.join(dirB, "app.db"));
    expect(fs.existsSync(path.join(dirA, "app.db"))).toBe(true);
    expect(fs.existsSync(path.join(dirB, "app.db"))).toBe(true);

    const healthA = await coreA.app.request("/api/health");
    const healthB = await coreB.app.request("/api/health");
    expect(healthA.status).toBe(200);
    expect(healthB.status).toBe(200);
    expect(await healthA.json()).toEqual({ ok: true });
    expect(await healthB.json()).toEqual({ ok: true });

    // Signup su A: la riga esiste nel DB di A e non in quello di B.
    const signup = await coreA.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alice",
        email: "alice@example.com",
        password: "password-sicura-123",
      }),
    });
    expect(signup.status).toBe(200);

    const usersA = coreA.db.select().from(coreSchema.user).all();
    const usersB = coreB.db.select().from(coreSchema.user).all();
    expect(usersA.map((u) => u.email)).toEqual(["alice@example.com"]);
    expect(usersB).toEqual([]);

    const loginOnB = await coreB.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "password-sicura-123",
      }),
    });
    expect(loginOnB.status).toBe(401);
  });

  test("createCore installa (e rimuove allo shutdown) il default legacy per i plugin", async () => {
    const dir = tempDir("pos-core-default-");
    const core = createCore({
      env: makeEnv(dir),
      plugins: [],
      sandboxConfig: null,
      installAsDefault: true,
    });

    // `db` legacy ora risolve l'istanza del core, quindi i plugin possono usarlo.
    expect(legacyDb.select().from(coreSchema.user).all()).toEqual([]);

    // shutdown() è idempotente e chiude sessioni + SQLite.
    await core.shutdown();
    await core.shutdown();

    expect(() => legacyDb.select()).toThrow(/Database di default non inizializzato/);
  });
});
