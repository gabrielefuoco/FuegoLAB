import fs from "node:fs";
import path from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { workspaceRelativePath } from "../workspace/paths";
import type { TurnProcesses } from "../process/turnProcesses";
import { signSandboxRequest } from "./hmac";

export interface SandboxConfig {
  url: string;
  /** Segreto HMAC condiviso con sandbox/supervisor (`SANDBOX_TOKEN`): non viaggia più. */
  token: string;
  /**
   * `single`: un solo container condiviso, senza root e con filesystem in sola lettura →
   * si installa solo nel workspace. `agent`: un container per workspace, con root →
   * `apt` funziona e l'installazione persiste nel container.
   */
  mode: "single" | "agent";
  /**
   * Interruttore globale per l'esecuzione di comandi: `SANDBOX_BASH=off` toglie `bash` a
   * tutti gli agenti lasciando intatti `read`/`write`. Utile per un deployment
   * “solo file” o per spegnere tutto in fretta.
   */
  bashEnabled: boolean;
}

export function readSandboxConfig(
  source: Record<string, string | undefined> = process.env,
): SandboxConfig | null {
  const url = source.SANDBOX_URL?.trim();
  const token = source.SANDBOX_TOKEN?.trim();
  if (!url || !token) return null;
  const mode = source.SANDBOX_MODE?.trim() === "agent" ? "agent" : "single";
  const bashEnabled = source.SANDBOX_BASH?.trim().toLowerCase() !== "off";
  return { url: url.replace(/\/+$/, ""), token, mode, bashEnabled };
}

export class SandboxUnavailable extends Error {
  readonly code = "SANDBOX_UNAVAILABLE" as const;
}

export class PathOutsideWorkspace extends Error {
  readonly code = "PATH_OUTSIDE_WORKSPACE" as const;
  constructor(requested: string) {
    super(
      `Comando rifiutato: la cartella "${requested}" non è dentro il workspace dell'agente.`,
    );
    this.name = "PathOutsideWorkspace";
  }
}

/**
 * Traduce il path dell'host in quello del volume, **relativo al workspace** dell'agente:
 * la radice vale `""`, `<ws>/notes` vale `"notes"`. `null` = fuori dal workspace.
 *
 * I symlink sono risolti (ticket 130): una `cwd` che passa da un link verso l'esterno non
 * deve diventare un path relativo legittimo del volume. Se il path non esiste si risolve
 * testualmente, perché la `cwd` può essere una cartella che il comando creerà.
 */
export function toVolumePath(workspaceDir: string, cwd: string): string | null {
  const root = realPathOrResolved(workspaceDir);
  const target = realPathOrResolved(cwd);
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).filter(Boolean).join("/");
}

function realPathOrResolved(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/**
 * `BashOperations` del SDK che esegue **nel container officina**: qui non parte nessun
 * processo. L'app manda il comando e ripete l'output così com'arriva, come farebbe un
 * processo locale.
 *
 * Nessun controllo di spazio (ticket 149): il workspace non ha quota, e un comando non
 * deve mai essere rifiutato perché "il disco è pieno" da una soglia nostra.
 */
export function createSandboxBashOperations(params: {
  config: SandboxConfig;
  /** L'istanza di cui è il workspace (ticket 170): è il path nel volume. */
  instanceId: string;
  workspaceDir: string;
  /**
   * I processi del turno (ticket `156`). Qui non c'è un pid nostro — il comando gira in un
   * container — quindi il registro custodisce una chiusura **cooperativa**: alla fine del
   * turno la richiesta HTTP viene abortita, l'executor dall'altra parte vede la
   * disconnessione e chiude il gruppo del comando (`SIGTERM`, 2 s, `SIGKILL`).
   */
  processes?: TurnProcesses;
  fetchImpl?: typeof fetch;
}): BashOperations {
  const fetchImpl = params.fetchImpl ?? fetch;
  const relativeWorkspace = workspaceRelativePath(params.instanceId);

  return {
    async exec(command, cwd, options) {
      // La cwd la sceglie il runtime, non il modello: se non è nel workspace (di solito
      // è la sandbox della sessione) si esegue nella radice del workspace. Il confine
      // vero resta il volume montato nel container: fuori da lì non esiste nulla.
      const inside = toVolumePath(params.workspaceDir, cwd);
      const volumeCwd =
        inside === null || inside === ""
          ? relativeWorkspace
          : `${relativeWorkspace}/${inside}`;

      // La cwd che il container esegue è anche quella dentro la firma: senza quella
      // stringa identica la richiesta non verifica, che è esattamente il binding voluto.
      const execCwd = volumeCwd || relativeWorkspace;

      // Il pid del gruppo **dentro** il container (ticket 215): arriva con l'evento
      // `pid` dal supervisor, e alla chiusura del turno si chiude con il verbo `/kill`.
      let containerPid: number | null = null;
      const killContainerGroup = (pid: number): void => {
        const killBody = JSON.stringify({ cwd: execCwd, pid });
        const killSigned = signSandboxRequest({
          secret: params.config.token,
          method: "POST",
          path: "/kill",
          cwd: execCwd,
          body: killBody,
        });
        void fetchImpl(`${params.config.url}/kill`, {
          method: "POST",
          headers: { "content-type": "application/json", ...killSigned.headers },
          body: killBody,
        }).catch(() => {});
      };

      // Un comando che gira quando il turno finisce viene interrotto: l'abort chiude la
      // connessione e l'officina chiude il gruppo del comando (ticket 156). La registrazione
      // si toglie nel `finally`, così i comandi finiti non restano nel registro.
      const turnClosing = new AbortController();
      const untrack = params.processes?.trackCloser(
        () => {
          turnClosing.abort(new Error("turno chiuso"));
          if (containerPid !== null) killContainerGroup(containerPid);
        },
        "sandbox-command",
      );
      const signal = options.signal
        ? AbortSignal.any([options.signal, turnClosing.signal])
        : turnClosing.signal;

      const body = JSON.stringify({
        cmd: command,
        cwd: execCwd,
        timeoutMs: options.timeout,
      });
      // `SANDBOX_TOKEN` è il segreto di firma, non più una credenziale bearer: il token
      // non viaggia, viaggiano la firma e un nonce che muore dopo un uso.
      const signed = signSandboxRequest({
        secret: params.config.token,
        method: "POST",
        path: "/exec",
        cwd: execCwd,
        body,
      });

      let res: Response;
      try {
        res = await fetchImpl(`${params.config.url}/exec`, {
          method: "POST",
          headers: { "content-type": "application/json", ...signed.headers },
          body,
          signal,
        });
      } catch (error) {
        untrack?.();
        // Abortito perché il turno si è chiuso: non è un'officina irraggiungibile, è la
        // chiusura che il ticket vuole (il comando è stato interrotto, non è un guasto).
        if (turnClosing.signal.aborted) {
          throw new SandboxUnavailable(
            "Comando interrotto: il turno è finito (i suoi processi si chiudono con lui).",
          );
        }
        throw new SandboxUnavailable(
          `Officina non raggiungibile: ${error instanceof Error ? error.message : "errore di rete"}`,
        );
      }

      if (!res.ok || !res.body) {
        untrack?.();
        // Il corpo del 400 dice il motivo (`cwd non consentita`, `nonce_reused`, …):
        // buttarlo via rendeva il guasto un mistero (collaudo dal vivo, 2026-12-17).
        const reason = await res
          .text()
          .then((text) => text.trim().slice(0, 200))
          .catch(() => "");
        if (reason) {
          console.warn(
            `[sandbox] /exec ha risposto ${res.status}: ${reason}`,
          );
        }
        throw new SandboxUnavailable(
          `Officina ha risposto ${res.status}${reason ? ` (${reason})` : ""}. Controlla che il servizio sandbox sia attivo.`,
        );
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let exitCode: number | null = null;

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let evt: {
              type?: string;
              data?: string;
              code?: number;
              message?: string;
              pid?: number;
            };
            try {
              evt = JSON.parse(line);
            } catch {
              continue;
            }
            if (evt.type === "out" && typeof evt.data === "string") {
              options.onData(Buffer.from(evt.data, "utf8"));
            } else if (evt.type === "pid") {
              if (typeof evt.pid === "number" && Number.isInteger(evt.pid) && evt.pid > 0) {
                containerPid = evt.pid;
              }
            } else if (evt.type === "exit") {
              exitCode = typeof evt.code === "number" ? evt.code : null;
            } else if (evt.type === "error") {
              options.onData(Buffer.from(`\n[officina] ${evt.message ?? "errore"}\n`, "utf8"));
            }
          }
        }
      } finally {
        // Comando finito (o interrotto): non è più un processo del turno.
        untrack?.();
      }

      if (turnClosing.signal.aborted) {
        throw new SandboxUnavailable(
          "Comando interrotto: il turno è finito (i suoi processi si chiudono con lui).",
        );
      }

      if (exitCode === null) {
        throw new SandboxUnavailable(
          "Officina ha chiuso lo stream senza exit code (timeout o crash).",
        );
      }
      return { exitCode };
    },
  };
}
