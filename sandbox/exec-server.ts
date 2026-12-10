import path from "node:path";

/**
 * Executor dentro il container "officina".
 *
 * Non ha segreti (nel compose non c'è `env_file`), non ha internet (rete `internal`) e
 * non vede il filesystem dell'host: solo il volume dei workspace. L'app non esegue
 * comandi, li chiede qui.
 *
 * Protocollo: `POST /exec` con `{ cmd, cwd, timeoutMs }`, risposta NDJSON:
 *   {"type":"out","data":"..."}  ripetuto
 *   {"type":"exit","code":0}
 */

const WORKSPACES_ROOT = process.env.SANDBOX_WORKSPACES ?? "/work";
const TOKEN = process.env.SANDBOX_TOKEN ?? "";
const PORT = Number(process.env.SANDBOX_PORT ?? "7100");
const MAX_OUTPUT_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;

/** Solo un path relativo, senza risalite: il sandbox non accetta path dell'host. */
export function resolveCwd(relative: string): string | null {
  if (typeof relative !== "string" || relative.length === 0) return null;
  const normalized = path.posix.normalize(relative);
  if (normalized.startsWith("/") || normalized === ".." || normalized.startsWith("../")) {
    return null;
  }
  const resolved = path.resolve(WORKSPACES_ROOT, normalized);
  const prefix = WORKSPACES_ROOT.endsWith("/") ? WORKSPACES_ROOT : WORKSPACES_ROOT + "/";
  return resolved.startsWith(prefix) ? resolved : null;
}

/**
 * Radice del workspace a partire dalla cwd relativa: `<userId>/<agentId>[/...]`.
 * Serve perché `lib/` e `bin/` stanno sempre nella radice, non nella sottocartella.
 */
export function workspaceRootOf(cwdRelative: string): string {
  const segments = cwdRelative.split("/").filter(Boolean);
  return `/work/${segments.slice(0, 2).join("/")}`;
}

function sandboxEnv(cwd: string): Record<string, string> {
  const relative = path.relative(WORKSPACES_ROOT, cwd).split(path.sep).join("/");
  const workspaceRoot = workspaceRootOf(relative);
  // Niente passthrough: le variabili dell'app non esistono qui, e comunque si azzerano.
  // PATH e PYTHONPATH puntano al workspace, così `pip install --target lib` e i binari
  // in `bin/` funzionano subito, senza root e senza toccare il sistema.
  return {
    PATH: [
      `${workspaceRoot}/bin`,
      `${workspaceRoot}/node_modules/.bin`,
      "/usr/local/sbin",
      "/usr/local/bin",
      "/usr/sbin",
      "/usr/bin",
      "/sbin",
      "/bin",
    ].join(":"),
    PYTHONPATH: `${workspaceRoot}/lib`,
    HOME: workspaceRoot,
    TMPDIR: "/tmp",
    LANG: "C.UTF-8",
    TERM: "dumb",
  };
}

export async function runExec(input: {
  cmd: string;
  cwd: string;
  timeoutMs?: number;
  onData: (chunk: string) => void;
}): Promise<{ exitCode: number; truncated: boolean }> {
  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000),
    MAX_TIMEOUT_MS,
  );

  const proc = Bun.spawn(["bash", "-lc", input.cmd], {
    cwd: input.cwd,
    env: sandboxEnv(input.cwd),
    stdout: "pipe",
    stderr: "pipe",
  });

  let written = 0;
  let truncated = false;

  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (written >= MAX_OUTPUT_BYTES) {
          truncated = true;
          continue;
        }
        const text = decoder.decode(value, { stream: true });
        written += text.length;
        input.onData(text);
      }
    } catch {
      // stream chiuso dal kill: si prosegue, l'exit code racconta il resto
    }
  };

  const timer = setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch {
      // già terminato
    }
  }, timeoutMs);

  try {
    await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
    const exitCode = await proc.exited;
    return { exitCode, truncated };
  } finally {
    clearTimeout(timer);
  }
}

export function startServer() {
  return Bun.serve({
    port: PORT,
    hostname: "0.0.0.0",
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);

      if (url.pathname === "/health") {
        return Response.json({ ok: true });
      }

      if (url.pathname !== "/exec" || req.method !== "POST") {
        return new Response("not found", { status: 404 });
      }

      if (!TOKEN || req.headers.get("x-sandbox-token") !== TOKEN) {
        return new Response("unauthorized", { status: 401 });
      }

      const body = (await req.json().catch(() => null)) as {
        cmd?: unknown;
        cwd?: unknown;
        timeoutMs?: unknown;
      } | null;

      const cmd = typeof body?.cmd === "string" ? body.cmd : "";
      const cwdRelative = typeof body?.cwd === "string" ? body.cwd : "";
      if (!cmd.trim()) return new Response("cmd mancante", { status: 400 });

      const cwd = resolveCwd(cwdRelative);
      if (!cwd) return new Response("cwd non consentita", { status: 400 });

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (obj: unknown) =>
            controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));

          try {
            const { exitCode, truncated } = await runExec({
              cmd,
              cwd,
              timeoutMs:
                typeof body?.timeoutMs === "number" ? body.timeoutMs : undefined,
              onData: (data) => send({ type: "out", data }),
            });
            send({ type: "exit", code: exitCode, truncated });
          } catch (error) {
            send({ type: "error", message: String(error) });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "content-type": "application/x-ndjson",
          "cache-control": "no-store",
        },
      });
    },
  });
}

if (import.meta.main) {
  const server = startServer();
  console.log(`sandbox exec su :${server.port} (workspaces: ${WORKSPACES_ROOT})`);
}
