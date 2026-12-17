/**
 * Cablaggio del Web Push nel composition root (ticket 193): con le VAPID nell'env il core
 * installa l'hub (e lo stacca allo shutdown) e monta `/api/push/*` dietro l'autenticazione;
 * senza VAPID parte lo stesso, con l'hub spento.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createCore, type Core } from "../../core";
import { parseEnv, type Env } from "../../env";
import { getPushHub } from "../dispatch";
import { generateVapidKeys } from "../vapid";

const tempDirs: string[] = [];
const cores: Core[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(dataDir: string, vapid?: { publicKey: string; privateKey: string }): Env {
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
    ...(vapid
      ? {
          VAPID_PUBLIC_KEY: vapid.publicKey,
          VAPID_PRIVATE_KEY: vapid.privateKey,
          VAPID_SUBJECT: "mailto:tu@esempio.it",
        }
      : {}),
  });
  if (!parsed.ok) throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  return parsed.value;
}

afterEach(async () => {
  while (cores.length > 0) await cores.pop()?.shutdown();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("core: Web Push nel composition root", () => {
  test("con le VAPID: hub installato, rotta montata (401 senza sessione), hub tolto allo shutdown", async () => {
    const dataDir = tempDir("pos-push-core-");
    const pair = generateVapidKeys();
    const core = createCore({
      env: makeEnv(dataDir, pair),
      plugins: [],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cores.push(core);

    const hub = getPushHub();
    expect(hub).not.toBeNull();
    expect(hub?.sender).not.toBeNull();

    const res = await core.app.request("/api/push/public-key");
    expect(res.status).toBe(401);

    await core.shutdown();
    cores.pop();
    expect(getPushHub()).toBeNull();
  });

  test("senza VAPID: il core parte, l'hub resta spento e la rotta è comunque montata", async () => {
    const dataDir = tempDir("pos-push-core-off-");
    const core = createCore({
      env: makeEnv(dataDir),
      plugins: [],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cores.push(core);

    expect(getPushHub()).toBeNull();
    const res = await core.app.request("/api/push/public-key");
    expect(res.status).toBe(401);
  });
});
