import { $ } from "bun";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Readable } from "node:stream";
import { endProcessGroup, spawnInOwnGroup, waitForExit } from "./process.ts";
import {
  AGENT_GROUP_GRACE_MS,
  KILL_GROUP_SCRIPT,
  PidMarkerFilter,
  agentExecArgs,
  agentPidFile,
} from "./agentExec.ts";
import {
  SANDBOX_NONCE_HEADER,
  SANDBOX_SIGNATURE_HEADER,
  SANDBOX_TIMESTAMP_HEADER,
  verifySandboxRequest,
} from "./auth";

/**
 * Supervisor dei container per agente.
 *
 * È l'unico servizio che parla col demone Docker: l'app no. Per ogni workspace
 * (`<userId>/<agentId>`) tiene un container **suo**, con root dentro, rete, e limiti.
 * Nasce al primo comando, si ferma quando è inattivo, e si distrugge con `reset`.
 *
 * Protocollo identico all'executor semplice (`POST /exec`, NDJSON), così l'app non
 * deve sapere in quale modalità sta girando.
 *
 * Autenticazione (ticket 137): `/exec` richiede una **firma** HMAC-SHA256 della richiesta
 * (metodo, path, cwd, timestamp, nonce, sha256 del body), verificata da `./auth`.
 * `SUPERVISOR_TOKEN` è il segreto di firma e non viaggia mai in chiaro. `/reset` resta
 * sul token statico `x-sandbox-token`: è un'azione manuale dell'operatore, non una
 * chiamata dell'app, e non tocca comandi dentro un container. `/health` è pubblico.
 */

const PORT = Number(process.env.SUPERVISOR_PORT ?? "7100");
/** Segreto di firma (in `docker-compose.yml` arriva da `SANDBOX_TOKEN`). */
const TOKEN = process.env.SUPERVISOR_TOKEN ?? "";
const IMAGE = process.env.AGENT_IMAGE ?? "fuegolab-agent";
const WORKSPACES = process.env.WORKSPACES_DIR ?? "/workspaces";
const IDLE_MS = Number(process.env.AGENT_IDLE_MS ?? String(15 * 60_000));
const MEMORY = process.env.AGENT_MEMORY ?? "1g";
const CPUS = process.env.AGENT_CPUS ?? "1";
const NETWORK = process.env.AGENT_NETWORK ?? "bridge";
const PREFIX = "fuegolab-agent-";
const LABEL = "fuegolab.agent=1";

/**
 * La chiave del workspace nella cwd del client (ticket 171): **un solo segmento**, l'id
 * dell'istanza (`inst-studio-…`, `inst-books-…`; per le chat legacy `legacy-<user>-<agent>`).
 * Il vecchio formato `<userId>/<agentId>` non esiste più: la migrazione ha spostato i
 * workspace in `<instanceId>` — e il supervisor che si aspettava due segmenti rispondeva
 * 400 a ogni comando (`cwd non consentita`).
 */
const KEY_RE = /^[A-Za-z0-9_-]+$/;
const lastUsed = new Map<string, number>();

/**
 * I `docker exec` in volo adesso (ticket `156`). Ognuno è leader del proprio gruppo: allo
 * spegnimento del supervisor si chiudono, invece di restare appesi al socket di Docker.
 *
 * Non basta chiudere il `docker exec`: il comando gira **dentro** il container (ticket 215),
 * in un namespace di pid diverso. `activeGroups` tiene il pid del gruppo interno (via file
 * del pid) così allo spegnimento si chiude anche quello.
 */
const inFlight = new Set<number>();
/** pid host del `docker exec` → nome container e bersaglio del gruppo interno. */
const activeGroups = new Map<number, { name: string; target: string }>();

/** Confronto a tempo costante: serve solo a `/reset`, rimasto sul token statico. */
function staticTokenOk(header: string | null): boolean {
  if (!TOKEN || !header) return false;
  const given = Buffer.from(header, "utf8");
  const expected = Buffer.from(TOKEN, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function containerName(key: string): string {
  const hash = new Bun.CryptoHasher("sha256").update(key).digest("hex").slice(0, 12);
  return `${PREFIX}${hash}`;
}

export function parseKey(cwd: string): { key: string; inner: string } | null {
  const parts = cwd.split("/").filter(Boolean);
  if (parts.length < 1) return null;
  const key = parts[0]!;
  if (!KEY_RE.test(key)) return null;
  return { key, inner: parts.slice(1).join("/") };
}

async function withDocker<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw new Error(`docker: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Chiude il gruppo del comando **dentro** il container (ticket 215): `SIGTERM` a `-pgid`,
 * grazia breve, `SIGKILL`. `target` è un pid numerico (verbo `/kill`) o un file del pid
 * (chiusura interna). Best-effort: il container può essere già fermo o sparito.
 */
async function killContainerGroup(name: string, target: string): Promise<void> {
  try {
    await $`docker exec ${name} bash -c ${KILL_GROUP_SCRIPT} bash ${target}`.quiet().nothrow();
  } catch {
    // Chiamare la chiusura non deve mai essere ciò che fa fallire il turno.
  }
}

async function containerExists(name: string): Promise<boolean> {
  const res = await $`docker inspect --type container ${name}`.quiet().nothrow();
  return res.exitCode === 0;
}

async function containerRunning(name: string): Promise<boolean> {
  const res = await $`docker inspect -f {{.State.Running}} ${name}`.quiet().nothrow();
  return res.exitCode === 0 && res.stdout.toString().trim() === "true";
}

async function ensureContainer(key: string): Promise<string> {
  const name = containerName(key);
  const hostPath = `${WORKSPACES}/${key}`;

  if (!(await containerExists(name))) {
    await withDocker(() =>
      $`docker run -d \
        --name ${name} \
        --label ${LABEL} \
        --memory ${MEMORY} \
        --memory-swap ${MEMORY} \
        --cpus ${CPUS} \
        --pids-limit 512 \
        --network ${NETWORK} \
        --security-opt no-new-privileges:false \
        -v ${`${hostPath}:/work/${key}`} \
        -w ${`/work/${key}`} \
        ${IMAGE} \
        sleep infinity`.quiet(),
    );
  } else if (!(await containerRunning(name))) {
    await withDocker(() => $`docker start ${name}`.quiet());
  }

  lastUsed.set(key, Date.now());
  return name;
}

export async function removeContainer(key: string): Promise<void> {
  const name = containerName(key);
  await $`docker rm -f ${name}`.quiet().nothrow();
  lastUsed.delete(key);
}

/** Ferma i container inattivi: RAM a riposo zero, si riparte al comando dopo. */
export async function sweepIdle(now = Date.now()): Promise<string[]> {
  const listed = await $`docker ps -q --filter label=${LABEL}`.quiet().nothrow();
  const ids = listed.stdout.toString().trim().split("\n").filter(Boolean);
  const stopped: string[] = [];

  for (const id of ids) {
    const inspect = await $`docker inspect -f {{.Name}} ${id}`.quiet().nothrow();
    const name = inspect.stdout.toString().trim().replace(/^\//, "");
    const key = [...lastUsed.entries()].find(([k]) => containerName(k) === name)?.[0];
    const idleSince = key ? (lastUsed.get(key) ?? 0) : 0;
    if (key && now - idleSince < IDLE_MS) continue;
    await $`docker stop ${name}`.quiet().nothrow();
    if (key) lastUsed.delete(key);
    stopped.push(name);
  }
  return stopped;
}

function execEnv(key: string): string[] {
  const root = `/work/${key}`;
  const path = [`${root}/bin`, `${root}/node_modules/.bin`, "/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"].join(":");
  return ["-e", `PATH=${path}`, "-e", `PYTHONPATH=${root}/lib`, "-e", `HOME=${root}`, "-e", "TERM=dumb"];
}

export function startServer() {
  return Bun.serve({
    port: PORT,
    hostname: "0.0.0.0",
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/health") return Response.json({ ok: true });

      // reset: distrugge il container (l'ambiente torna pulito, i file restano).
      // Token statico, deliberatamente: l'operatore non sa firmare, e questa rotta non
      // esegue niente dentro il container — lo butta via.
      if (url.pathname === "/reset" && req.method === "POST") {
        if (!staticTokenOk(req.headers.get("x-sandbox-token"))) {
          return new Response("unauthorized", { status: 401 });
        }
        const body = (await req.json().catch(() => null)) as { cwd?: string } | null;
        const parsed = parseKey(typeof body?.cwd === "string" ? body.cwd : "");
        if (!parsed) return new Response("cwd non valida", { status: 400 });
        await removeContainer(parsed.key);
        return Response.json({ ok: true, key: parsed.key });
      }

      if (url.pathname === "/kill" && req.method === "POST") {
        const raw = await req.text();
        let payload: { cwd?: unknown; pid?: unknown } | null = null;
        try {
          payload = JSON.parse(raw) as { cwd?: unknown; pid?: unknown } | null;
        } catch {
          payload = null;
        }
        const auth = verifySandboxRequest({
          secret: TOKEN,
          method: req.method,
          path: url.pathname,
          cwd: typeof payload?.cwd === "string" ? payload.cwd : "",
          body: raw,
          signature: req.headers.get(SANDBOX_SIGNATURE_HEADER),
          timestamp: req.headers.get(SANDBOX_TIMESTAMP_HEADER),
          nonce: req.headers.get(SANDBOX_NONCE_HEADER),
        });
        if (!auth.ok) return new Response("unauthorized", { status: 401 });
        const pid = payload?.pid;
        const parsed = parseKey(typeof payload?.cwd === "string" ? payload.cwd : "");
        if (!parsed) return new Response("cwd non valida", { status: 400 });
        if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
          return new Response("pid non valido", { status: 400 });
        }
        await killContainerGroup(containerName(parsed.key), String(pid));
        return Response.json({ ok: true });
      }

      if (url.pathname !== "/exec" || req.method !== "POST") {
        return new Response("not found", { status: 404 });
      }

      // Il body serve **in chiaro** alla verifica (la cwd e il suo hash stanno nella
      // firma), quindi si legge una volta sola e si parsa dopo.
      const raw = await req.text();
      let payload: { cmd?: unknown; cwd?: unknown } | null = null;
      try {
        payload = JSON.parse(raw) as { cmd?: unknown; cwd?: unknown } | null;
      } catch {
        payload = null;
      }

      const auth = verifySandboxRequest({
        secret: TOKEN,
        method: req.method,
        path: url.pathname,
        cwd: typeof payload?.cwd === "string" ? payload.cwd : "",
        body: raw,
        signature: req.headers.get(SANDBOX_SIGNATURE_HEADER),
        timestamp: req.headers.get(SANDBOX_TIMESTAMP_HEADER),
        nonce: req.headers.get(SANDBOX_NONCE_HEADER),
      });
      if (!auth.ok) return new Response("unauthorized", { status: 401 });

      const cmd = typeof payload?.cmd === "string" ? payload.cmd : "";
      if (!cmd.trim()) return new Response("cmd mancante", { status: 400 });

      const parsed = parseKey(typeof payload?.cwd === "string" ? payload.cwd : "");
      if (!parsed) return new Response("cwd non consentita", { status: 400 });

      let name: string;
      try {
        name = await ensureContainer(parsed.key);
      } catch (error) {
        return new Response(String(error), { status: 503 });
      }

      const encoder = new TextEncoder();
      const workdir = parsed.inner ? `/work/${parsed.key}/${parsed.inner}` : `/work/${parsed.key}`;
      const pidFile = agentPidFile(randomBytes(8).toString("hex"));

      const stream = new ReadableStream({
        async start(controller) {
          const send = (obj: unknown) =>
            controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
          let pid: number | null = null;
          let closing: Promise<void> | null = null;
          /** Chiude gruppo interno e `docker exec` host una volta sola, in qualunque ordine. */
          const closeGroup = (): Promise<void> => {
            if (!closing) {
              closing = (async () => {
                // Prima il gruppo nel container: è quello che tiene vivi i figli del comando.
                await killContainerGroup(name, pidFile);
                if (pid !== null) {
                  await endProcessGroup(pid, { graceMs: AGENT_GROUP_GRACE_MS });
                }
              })();
            }
            return closing;
          };
          // Il client se ne va (turno chiuso dal server): il `docker exec` non ha più un
          // lettore, e il comando dentro il container non deve continuare per nessuno.
          const onAbort = (): void => void closeGroup();
          req.signal?.addEventListener("abort", onAbort, { once: true });
          try {
            const proc = spawnInOwnGroup(
              "docker",
              [
                "exec",
                "-i",
                "-w",
                workdir,
                ...execEnv(parsed.key),
                name,
                ...agentExecArgs(pidFile, cmd),
              ],
              { stdio: "pipe" },
            );
            pid = proc.pid ?? null;
            if (pid !== null) {
              inFlight.add(pid);
              activeGroups.set(pid, { name, target: pidFile });
            }
            const exited = waitForExit(proc);
            // Appena il `docker exec` esce, il gruppo interno può ancora avere figli che
            // tengono aperti stdout/stderr: si chiude subito, così i pump finiscono.
            void exited.then(() => closeGroup());
            const pump = async (stream: Readable | null) => {
              if (!stream) return;
              const dec = new TextDecoder();
              for await (const chunk of stream as AsyncIterable<Buffer>) {
                send({ type: "out", data: dec.decode(chunk, { stream: true }) });
              }
            };
            // Lo stderr porta in testa la riga col pid del gruppo interno: si toglie
            // dall'output e si annuncia al client con un evento nuovo (i client vecchi
            // ignorano i tipi che non conoscono).
            const marker = new PidMarkerFilter((containerPidValue) => {
              send({ type: "pid", pid: containerPidValue });
            });
            const pumpStderr = async (stream: Readable | null) => {
              if (!stream) return;
              const dec = new TextDecoder();
              for await (const chunk of stream as AsyncIterable<Buffer>) {
                const text = marker.push(dec.decode(chunk, { stream: true }));
                if (text) send({ type: "out", data: text });
              }
              const rest = marker.flush();
              if (rest) send({ type: "out", data: rest });
            };
            await Promise.all([
              pump(proc.stdout as Readable | null),
              pumpStderr(proc.stderr as Readable | null),
            ]);
            send({ type: "exit", code: (await exited) ?? -1 });
          } catch (error) {
            send({ type: "error", message: String(error) });
          } finally {
            req.signal?.removeEventListener("abort", onAbort);
            if (pid !== null) {
              inFlight.delete(pid);
              activeGroups.delete(pid);
            }
            // Residui del comando (un `&`, un `nohup`): si chiudono con il client, sia
            // dentro il container sia il `docker exec` sull'host.
            await closeGroup();
            lastUsed.set(parsed.key, Date.now());
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
      });
    },
  });
}

if (import.meta.main) {
  // Si parte puliti: nessun container orfano dal ciclo precedente.
  await $`docker ps -q --filter label=${LABEL}`.quiet().nothrow().then(async (r) => {
    const ids = r.stdout.toString().trim().split("\n").filter(Boolean);
    for (const id of ids) await $`docker stop ${id}`.quiet().nothrow();
  });

  const timer = setInterval(() => void sweepIdle(), 60_000);
  timer.unref?.();

  // Spegnimento (ticket 156/215): i `docker exec` in volo sono gruppi nostri, e i comandi
  // che hanno lanciato dentro i container si chiudono con loro.
  const shutdown = async (): Promise<void> => {
    const groups = [...activeGroups.values()].map((group) =>
      killContainerGroup(group.name, group.target),
    );
    const closing = [...inFlight].map((pid) => endProcessGroup(pid));
    await Promise.all([...groups, ...closing]);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  const server = startServer();
  console.log(
    `supervisor su :${server.port} · immagine ${IMAGE} · inattività ${Math.round(IDLE_MS / 60000)} min`,
  );
}
