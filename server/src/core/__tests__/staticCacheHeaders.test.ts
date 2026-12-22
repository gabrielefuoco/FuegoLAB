import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createCore, type Core } from "../core";
import { parseEnv, type Env } from "../env";

/**
 * Cache-Control espliciti sul guscio web (ticket 224).
 *
 * Su mobile la PWA installata serviva la versione vecchia dopo un deploy: senza header il
 * browser applica la cache euristica a `index.html` e `sw.js`, quindi il worker nuovo non
 * viene mai riscaricato. Qui si verifica il contratto del server, senza browser:
 * - `sw.js`, `index.html`, `manifest.webmanifest`, `push-sw.js` e il fallback SPA → `no-cache`
 *   (rivalida sempre con ETag/304, non `no-store`);
 * - `/assets/*` (nomi con hash) → `public, max-age=31536000, immutable`;
 * - `/api/*` invariato (nessun header di cache aggiunto dal guscio statico).
 */

const tempDirs: string[] = [];
const cores: Core[] = [];

const IMMUTABLE = "public, max-age=31536000, immutable";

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

/** Un `public/` finto come quello che il Dockerfile copia da `web/dist`. */
function fakePublicDir(dataDir: string, files: Record<string, string>): string {
  const publicDir = path.join(dataDir, "public");
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(publicDir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return publicDir;
}

function buildCore(dataDir: string): Core {
  const core = createCore({
    env: makeEnv(dataDir),
    plugins: [],
    sandboxConfig: null,
    installAsDefault: false,
  });
  cores.push(core);
  return core;
}

const SHELL_FILES: Record<string, string> = {
  "index.html": "<!doctype html><html><body>guscio</body></html>",
  "sw.js": "self.addEventListener('message', () => {});",
  "manifest.webmanifest": '{"name":"FuegoLAB"}',
  "push-sw.js": "self.addEventListener('push', () => {});",
  "assets/app-abc123.js": "console.log('guscio');",
};

afterEach(async () => {
  while (cores.length > 0) {
    await cores.pop()?.shutdown();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("guscio statico: Cache-Control espliciti (ticket 224)", () => {
  test("/, /index.html, /sw.js, manifest e push-sw.js → no-cache; /assets/* → immutable", async () => {
    const dataDir = tempDir("pos-static-cache-");
    fakePublicDir(dataDir, SHELL_FILES);
    const core = buildCore(dataDir);

    const shell = [
      ["/", SHELL_FILES["index.html"]!],
      ["/index.html", SHELL_FILES["index.html"]!],
      ["/sw.js", SHELL_FILES["sw.js"]!],
      ["/manifest.webmanifest", SHELL_FILES["manifest.webmanifest"]!],
      ["/push-sw.js", SHELL_FILES["push-sw.js"]!],
    ] as const;

    for (const [url, expectedBody] of shell) {
      const res = await core.app.request(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(await res.text()).toBe(expectedBody);
    }

    const asset = await core.app.request("/assets/app-abc123.js");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe(IMMUTABLE);
  });

  test("ETag e 304: il guscio si rivalida senza riscaricare il file", async () => {
    const dataDir = tempDir("pos-static-etag-");
    fakePublicDir(dataDir, SHELL_FILES);
    const core = buildCore(dataDir);

    for (const url of ["/", "/sw.js", "/push-sw.js", "/manifest.webmanifest"]) {
      const first = await core.app.request(url);
      const etag = first.headers.get("etag");
      expect(etag).toBeTruthy();

      const revalidated = await core.app.request(url, {
        headers: { "If-None-Match": etag! },
      });
      expect(revalidated.status).toBe(304);
      expect(revalidated.headers.get("cache-control")).toBe("no-cache");
      expect(await revalidated.text()).toBe("");
    }
  });

  test("la rotta SPA sconosciuta risponde l'HTML del fallback, con no-cache", async () => {
    const dataDir = tempDir("pos-static-fallback-");
    fakePublicDir(dataDir, SHELL_FILES);
    const core = buildCore(dataDir);

    const res = await core.app.request("/libri/una-route-del-client");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-cache");

    // Un deep-link con un punto che non è un file statico resta una rotta del client.
    const deepLink = await core.app.request("/libri/chat/v1.2");
    expect(deepLink.status).toBe(200);
    expect(deepLink.headers.get("content-type")).toContain("text/html");
  });

  test("/api/* non viene toccato dal guscio statico", async () => {
    const dataDir = tempDir("pos-static-api-");
    fakePublicDir(dataDir, SHELL_FILES);
    const core = buildCore(dataDir);

    const res = await core.app.request("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBeNull();

    // Una rotta `/api/*` sconosciuta passa dal router API (401/404 JSON), mai dal guscio.
    const missing = await core.app.request("/api/rotta-che-non-esiste");
    expect(missing.status).toBe(401);
    expect(missing.headers.get("content-type")).toContain("application/json");
    expect(missing.headers.get("cache-control")).toBeNull();
  });

  test("un file del guscio mancante non risponde l'HTML del fallback", async () => {
    const dataDir = tempDir("pos-static-missing-");
    const { "sw.js": _sw, "push-sw.js": _push, ...withoutWorkers } = SHELL_FILES;
    fakePublicDir(dataDir, withoutWorkers);
    const core = buildCore(dataDir);

    const sw = await core.app.request("/sw.js");
    expect(sw.status).toBe(404);
    expect(sw.headers.get("content-type")).not.toContain("text/html");

    const asset = await core.app.request("/assets/manca-xyz.js");
    expect(asset.status).toBe(404);
    expect(asset.headers.get("content-type")).not.toContain("text/html");
  });
});
