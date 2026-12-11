import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as sandboxAuth from "../../../../../sandbox/auth";
import * as supervisorAuth from "../../../../../supervisor/auth";
import {
  SANDBOX_NONCE_HEADER,
  SANDBOX_SIGNATURE_HEADER,
  SANDBOX_TIMESTAMP_HEADER,
  sandboxCanonical,
  sha256Hex,
  signSandboxRequest,
} from "../hmac";
import { createSandboxBashOperations } from "../exec";

/**
 * Ticket 137 — richiesta firmata app → sandbox/supervisor.
 *
 * Le tre implementazioni (app, supervisor, sandbox) sono deliberatamente duplicate: qui
 * si verifica che producano la **stessa** canonica e che accettino/rifiutino le stesse
 * richieste. Se qualcuno cambia una delle tre, questo file cade.
 */

const SECRET = "segreto-di-prova-lungo-e-casuale-0123456789";
const NOW = 1_767_000_000; // secondi epoch fissi: niente dipendenza dall'orologio

let nonceSeq = 0;
function freshNonce(): string {
  nonceSeq += 1;
  return `nonce-${NOW}-${nonceSeq}`;
}

function signed(
  overrides: {
    cwd?: string;
    body?: string;
    timestamp?: number;
    nonce?: string;
    method?: string;
    path?: string;
    secret?: string;
  } = {},
) {
  const cwd = overrides.cwd ?? "user-a/agent-b/notes";
  const body =
    overrides.body ??
    JSON.stringify({ cmd: "ls -la", cwd, timeoutMs: 5_000 });
  const request = signSandboxRequest({
    secret: overrides.secret ?? SECRET,
    method: overrides.method ?? "POST",
    path: overrides.path ?? "/exec",
    cwd,
    body,
    timestamp: overrides.timestamp ?? NOW,
    nonce: overrides.nonce ?? freshNonce(),
  });
  return { cwd, body, request };
}

function verifyWith(
  auth: typeof supervisorAuth,
  params: {
    cwd: string;
    body: string;
    request: ReturnType<typeof signSandboxRequest>;
    now?: number;
    method?: string;
    path?: string;
  },
) {
  return auth.verifySandboxRequest({
    secret: SECRET,
    method: params.method ?? "POST",
    path: params.path ?? "/exec",
    cwd: params.cwd,
    body: params.body,
    signature: params.request.headers[SANDBOX_SIGNATURE_HEADER] ?? null,
    timestamp: params.request.headers[SANDBOX_TIMESTAMP_HEADER] ?? null,
    nonce: params.request.headers[SANDBOX_NONCE_HEADER] ?? null,
    now: params.now ?? NOW,
  });
}

describe("canonica firmata", () => {
  test("è method\\npath\\ncwd\\ntimestamp\\nnonce\\nsha256(body), in hex", () => {
    const { cwd, body, request } = signed();
    const expected =
      `POST\n/exec\n${cwd}\n${NOW}\n${request.nonce}\n${sha256Hex(body)}`;
    expect(
      sandboxCanonical({
        method: "POST",
        path: "/exec",
        cwd,
        timestamp: String(NOW),
        nonce: request.nonce,
        body,
      }),
    ).toBe(expected);
    // il metodo conta come metodo, non come stringa arbitraria
    expect(
      sandboxCanonical({
        method: "post",
        path: "/exec",
        cwd,
        timestamp: String(NOW),
        nonce: request.nonce,
        body,
      }),
    ).toBe(expected);
  });

  test("app, supervisor e sandbox producono la stessa canonica", () => {
    const { cwd, body, request } = signed();
    // stessi nomi di header nelle tre implementazioni
    for (const auth of [supervisorAuth, sandboxAuth]) {
      expect(auth.SANDBOX_SIGNATURE_HEADER).toBe(SANDBOX_SIGNATURE_HEADER);
      expect(auth.SANDBOX_TIMESTAMP_HEADER).toBe(SANDBOX_TIMESTAMP_HEADER);
      expect(auth.SANDBOX_NONCE_HEADER).toBe(SANDBOX_NONCE_HEADER);
    }
    const input = {
      method: "POST",
      path: "/exec",
      cwd,
      timestamp: request.timestamp,
      nonce: request.nonce,
      body,
    };
    const app = sandboxCanonical(input);
    expect(supervisorAuth.sandboxCanonical(input)).toBe(app);
    expect(sandboxAuth.sandboxCanonical(input)).toBe(app);
    // e la firma dell'app è quella che i due verificatori si aspettano
    expect(supervisorAuth.verifySandboxRequest({
      secret: SECRET,
      ...input,
      signature: request.signature,
      now: NOW,
    })).toEqual({ ok: true });
  });

  test("la firma è HMAC-SHA256 esadecimale e il nonce è casuale", () => {
    const a = signed();
    const b = signed();
    expect(a.request.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(a.request.nonce).not.toBe(b.request.nonce);
    expect(a.request.signature).not.toBe(b.request.signature);
  });
});

describe("verifica: firma valida", () => {
  test("supervisor e sandbox accettano la richiesta firmata dall'app", () => {
    const { cwd, body, request } = signed();
    expect(verifyWith(supervisorAuth, { cwd, body, request })).toEqual({ ok: true });
    expect(verifyWith(sandboxAuth, { cwd, body, request })).toEqual({ ok: true });
  });

  test("±25 s di deriva dell'orologio è ancora dentro la finestra", () => {
    for (const skew of [-25, 25]) {
      const { cwd, body, request } = signed();
      expect(
        verifyWith(supervisorAuth, { cwd, body, request, now: NOW + skew }),
      ).toEqual({ ok: true });
    }
  });
});

describe("verifica: 401", () => {
  test("body alterato dopo la firma", () => {
    const { cwd, body, request } = signed();
    const tampered = body.replace("ls -la", "rm -rf /");
    for (const auth of [supervisorAuth, sandboxAuth]) {
      expect(verifyWith(auth, { cwd, body: tampered, request })).toEqual({
        ok: false,
        reason: "invalid_signature",
      });
    }
  });

  test("timestamp scaduto (oltre ±30 s)", () => {
    const { cwd, body, request } = signed();
    for (const skew of [-31, 31, -3_600]) {
      for (const auth of [supervisorAuth, sandboxAuth]) {
        expect(
          verifyWith(auth, { cwd, body, request, now: NOW + skew }),
        ).toEqual({ ok: false, reason: "expired_timestamp" });
      }
    }
  });

  test("nonce riusato → replay rifiutato", () => {
    const { cwd, body, request } = signed();
    // stessa cache, stessa richiesta: la prima passa, la seconda no
    expect(verifyWith(supervisorAuth, { cwd, body, request })).toEqual({ ok: true });
    expect(verifyWith(supervisorAuth, { cwd, body, request })).toEqual({
      ok: false,
      reason: "nonce_reused",
    });
    expect(verifyWith(sandboxAuth, { cwd, body, request })).toEqual({ ok: true });
    expect(verifyWith(sandboxAuth, { cwd, body, request })).toEqual({
      ok: false,
      reason: "nonce_reused",
    });
  });

  test("cwd diverso: la firma non vale per un altro workspace", () => {
    const { body, request } = signed({ cwd: "user-a/agent-b" });
    for (const auth of [supervisorAuth, sandboxAuth]) {
      expect(
        verifyWith(auth, { cwd: "user-c/agent-d", body, request }),
      ).toEqual({ ok: false, reason: "invalid_signature" });
    }
  });

  test("body con la cwd di un altro workspace, firma originale", () => {
    const { body, request } = signed({ cwd: "user-a/agent-b" });
    const other = body.replace("user-a/agent-b", "user-c/agent-d");
    expect(
      verifyWith(supervisorAuth, { cwd: "user-c/agent-d", body: other, request }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });

  test("metodo o path diversi", () => {
    const { cwd, body, request } = signed();
    expect(
      verifyWith(supervisorAuth, { cwd, body, request, path: "/reset" }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
    expect(
      verifyWith(supervisorAuth, { cwd, body, request, method: "GET" }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });

  test("segreto sbagliato, header mancanti, segreto non configurato", () => {
    const wrong = signed({ secret: "un-altro-segreto" });
    expect(
      verifyWith(supervisorAuth, {
        cwd: wrong.cwd,
        body: wrong.body,
        request: wrong.request,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });

    const { cwd, body, request } = signed();
    expect(
      supervisorAuth.verifySandboxRequest({
        secret: SECRET,
        method: "POST",
        path: "/exec",
        cwd,
        body,
        signature: null,
        timestamp: request.timestamp,
        nonce: request.nonce,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing_headers" });

    expect(
      supervisorAuth.verifySandboxRequest({
        secret: "",
        method: "POST",
        path: "/exec",
        cwd,
        body,
        signature: request.signature,
        timestamp: request.timestamp,
        nonce: request.nonce,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing_secret" });

    expect(
      supervisorAuth.verifySandboxRequest({
        secret: SECRET,
        method: "POST",
        path: "/exec",
        cwd,
        body,
        signature: "zz".repeat(32),
        timestamp: request.timestamp,
        nonce: request.nonce,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });
});

describe("l'app firma davvero quello che manda", () => {
  test("`/exec` parte con la firma e senza il token in chiaro", async () => {
    const workspaceDir = mkdtempSync(path.join(tmpdir(), "sandbox-hmac-"));
    let captured: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      captured = { url: String(url), init };
      return new Response(`${JSON.stringify({ type: "exit", code: 0 })}\n`, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    }) as unknown as typeof fetch;

    const ops = createSandboxBashOperations({
      config: { url: "http://sandbox:7100", token: SECRET, mode: "single", bashEnabled: true },
      userId: "user-a",
      agentId: "agent-b",
      workspaceDir,
      fetchImpl,
    });

    const chunks: string[] = [];
    const result = await ops.exec("ls -la", path.join(workspaceDir, "notes"), {
      onData: (data) => chunks.push(data.toString()),
      timeout: 5_000,
    });

    expect(result.exitCode).toBe(0);
    expect(captured).not.toBeNull();
    const { url, init } = captured!;
    const headers = init.headers as Record<string, string>;
    const body = String(init.body);

    expect(url).toBe("http://sandbox:7100/exec");
    expect(init.method).toBe("POST");
    expect(headers["x-sandbox-token"]).toBeUndefined();
    expect(headers["x-sandbox-signature"]).toMatch(/^[0-9a-f]{64}$/);

    const cwd = (JSON.parse(body) as { cwd: string }).cwd;
    expect(cwd).toBe("user-a/agent-b/notes");

    const now = Number(headers["x-sandbox-timestamp"]);
    const verdict = supervisorAuth.verifySandboxRequest({
      secret: SECRET,
      method: "POST",
      path: "/exec",
      cwd,
      body,
      signature: headers["x-sandbox-signature"] ?? null,
      timestamp: headers["x-sandbox-timestamp"] ?? null,
      nonce: headers["x-sandbox-nonce"] ?? null,
      now,
    });
    expect(verdict).toEqual({ ok: true });
  });
});
