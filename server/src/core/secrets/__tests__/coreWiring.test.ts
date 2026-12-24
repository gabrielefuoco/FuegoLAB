import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createCore, type Core } from "../../core";
import { instanceMembers, instances, user as userTable } from "../../db/schema";
import { parseEnv, type Env } from "../../env";
import {
  defineBackendApp,
  type BackendPluginSource,
} from "../../registry/defineBackendApp";
import type {
  PluginSecretDeleter,
  PluginSecretReader,
  PluginSecretWriter,
} from "../service";

/**
 * Cablaggio nel composition root (ticket 208): il plugin dichiara un segreto, `createCore`
 * gli passa `getSecret` nel contesto, la rotta `/api/v1/instances/:id/secrets` è montata
 * sotto l'autenticazione. Qui si guarda solo il filo, non le regole (vedi `secrets.test.ts`).
 */

const tempDirs: string[] = [];
const cores: Core[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(dataDir: string, secretsKey?: string): Env {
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
    ...(secretsKey ? { SECRETS_KEY: secretsKey } : {}),
  });
  if (!parsed.ok) {
    throw new Error(`Env di test non valido: ${parsed.errors.join(" | ")}`);
  }
  return parsed.value;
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

describe("core: segreti delle istanze nel contesto del plugin", () => {
  test("getSecret arriva alla factory, la rotta è montata (401 senza sessione) e il valore resta in DB", async () => {
    const dataDir = tempDir("pos-secrets-core-");
    const secretsKey = randomBytes(32).toString("hex");

    const declaration = defineBackendApp({
      id: "media",
      capabilities: { tablePrefix: "media_", routePrefix: "/media" },
      agents: {
        curator: { id: "curator", name: "Curatore", systemPrompt: "x", createTools: () => [] },
      },
      secrets: [{ key: "session", label: "Sessione YouTube Music" }],
    });

    let getSecret: PluginSecretReader | undefined;
    let setSecret: PluginSecretWriter | undefined;
    let deleteSecret: PluginSecretDeleter | undefined;
    const source: BackendPluginSource = {
      declaration,
      create: (options) => {
        getSecret = options.getSecret;
        setSecret = options.setSecret;
        deleteSecret = options.deleteSecret;
        return declaration;
      },
    };

    const core = createCore({
      env: makeEnv(dataDir, secretsKey),
      plugins: [source],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cores.push(core);

    expect(getSecret).toBeDefined();
    expect(setSecret).toBeDefined();
    expect(deleteSecret).toBeDefined();

    // Dati minimi: un utente, la sua istanza, il titolare.
    const at = new Date("2026-12-21T09:00:00.000Z");
    core.db
      .insert(userTable)
      .values({
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    core.db
      .insert(instances)
      .values({ id: "inst-a", appId: "media", name: "Media", createdAt: at })
      .run();
    core.db
      .insert(instanceMembers)
      .values({ instanceId: "inst-a", userId: "user-a", role: "owner" })
      .run();

    // La rotta esiste ma sta dietro `requireAuth`: senza sessione è 401, non 404.
    const res = await core.app.request("/api/v1/instances/inst-a/secrets");
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("session\":");
  });

  test("senza SECRETS_KEY il core parte lo stesso, e il plugin riceve un lettore che spiega cosa manca", async () => {
    const dataDir = tempDir("pos-secrets-core-nokey-");

    const declaration = defineBackendApp({
      id: "media",
      capabilities: { tablePrefix: "media_", routePrefix: "/media" },
      agents: {
        curator: { id: "curator", name: "Curatore", systemPrompt: "x", createTools: () => [] },
      },
      secrets: [{ key: "session", label: "Sessione YouTube Music" }],
    });

    let getSecret: PluginSecretReader | undefined;
    const core = createCore({
      env: makeEnv(dataDir),
      plugins: [
        {
          declaration,
          create: (options) => {
            getSecret = options.getSecret;
            return declaration;
          },
        },
      ],
      sandboxConfig: null,
      installAsDefault: false,
    });
    cores.push(core);

    const at = new Date("2026-12-21T09:00:00.000Z");
    core.db
      .insert(instances)
      .values({ id: "inst-a", appId: "media", name: "Media", createdAt: at })
      .run();

    expect(getSecret).toBeDefined();
    expect(() => getSecret!("inst-a", "session")).toThrow(/SECRETS_KEY/);
  });
});
