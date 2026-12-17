import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";

/**
 * L'helper `ytm-login` nel ripiego `--manual` contro un server finto: verifica il PUT del
 * segreto `session` (body `{ value: JSON.stringify(payload) }`), la risoluzione nome→id e
 * che cookie/header/token non finiscano mai su stdout/stderr.
 */

const SCRIPT = path.resolve(import.meta.dir, "..", "ytm-login.ts");
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe("ytm-login: ripiego --manual verso un server finto", () => {
  test("risolve l'istanza per nome, fa il PUT del segreto e non stampa cookie né token", async () => {
    let putValue: string | null = null;
    let putAuth = "";
    let putPath = "";
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (req.headers.get("authorization") !== "Bearer fuego_testtoken") {
          return new Response(JSON.stringify({ message: "token no" }), { status: 401 });
        }
        if (req.method === "GET" && url.pathname === "/api/v1/instances") {
          return Response.json({
            instances: [
              { id: "inst-media-a", name: "I miei media", appId: "media" },
            ],
          });
        }
        if (
          req.method === "PUT" &&
          url.pathname === "/api/v1/instances/inst-media-a/secrets/session"
        ) {
          putAuth = req.headers.get("authorization") ?? "";
          putPath = url.pathname;
          const body = (await req.json()) as { value?: string };
          putValue = body.value ?? null;
          return Response.json({
            secret: {
              key: "session",
              label: "Sessione YouTube Music",
              set: true,
              updatedAt: "2026-12-17T10:00:00.000Z",
            },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    cleanups.push(() => {
      server.stop(true);
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-login-script-"));
    cleanups.push(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const headerFile = path.join(dir, "headers.txt");
    fs.writeFileSync(
      headerFile,
      [
        "cookie: __Secure-3PAPISID=manual-papi; SAPISID=manual-sapi",
        "x-goog-authuser: 0",
        "origin: https://music.youtube.com",
      ].join("\n"),
      "utf8",
    );

    const proc = Bun.spawn(
      [
        process.execPath,
        "run",
        SCRIPT,
        "--",
        "--instance",
        "I miei media",
        "--manual",
        "--file",
        headerFile,
        "--url",
        `http://127.0.0.1:${server.port}`,
        "--token",
        "fuego_testtoken",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(code).toBe(0);
    expect(putAuth).toBe("Bearer fuego_testtoken");
    expect(putPath).toBe("/api/v1/instances/inst-media-a/secrets/session");
    const payload = JSON.parse(putValue ?? "") as Record<string, string>;
    expect(payload.cookie).toBe(
      "__Secure-3PAPISID=manual-papi; SAPISID=manual-sapi",
    );
    expect(payload.authorization).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(payload.origin).toBe("https://music.youtube.com");
    expect(payload["x-goog-authuser"]).toBe("0");
    expect(typeof payload.capturedAt).toBe("string");

    for (const text of [stdout, stderr]) {
      expect(text).not.toContain("manual-papi");
      expect(text).not.toContain("manual-sapi");
      expect(text).not.toContain("SAPISIDHASH");
      expect(text).not.toContain("fuego_testtoken");
    }
    expect(stdout).toContain("I miei media");
  });
});
