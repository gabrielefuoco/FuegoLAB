import { createCore, SHUTDOWN_DEADLINE_MS, type Core } from "./core/core";
import { loadEnv } from "./core/env";
import { backendPluginSources } from "./core/registry";

/**
 * Entry point: **solo** bootstrap. Nessun effetto collaterale all'import.
 *
 * `.env` / variabili non valide → stampa gli errori ed esce (unico `process.exit` del
 * server, dentro `loadEnv`). Poi: core (DB + migration + auth + session host + router),
 * `Bun.serve`, handler di spegnimento.
 */
export async function main(): Promise<{
  server: ReturnType<typeof Bun.serve>;
  core: Core;
}> {
  const env = loadEnv();

  const core = createCore({ env, plugins: backendPluginSources });

  const server = Bun.serve({
    port: env.port,
    fetch: core.app.fetch,
    idleTimeout: 120,
  });

  const shutdown = createShutdown({ server, core });
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  return { server, core };
}

function defaultLog(line: Record<string, unknown>): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...line }));
}

export interface ShutdownDeps {
  /** Solo `stop()`: qui interessa fermare l'accettazione, non il tipo di `Bun.serve`. */
  server: { stop(): void };
  core: Pick<Core, "shutdown">;
  log?: (line: Record<string, unknown>) => void;
  exit?: (code: number) => void;
  /** Default: `SHUTDOWN_DEADLINE_MS` (5 s). I test lo accorciano. */
  deadlineMs?: number;
}

/**
 * Lo spegnimento (ticket `156`), estratto da `main()` perché **si possa misurare**: su
 * Windows `process.kill(pid, "SIGTERM")` è un `TerminateProcess` e l'handler non gira mai,
 * quindi l'unico modo di provarlo su una macchina di sviluppo è chiamarlo.
 *
 * L'ordine è il contratto:
 *
 * 1. **smettere di accettare** (`server.stop()`): le richieste già aperte finiscono, le
 *    nuove non entrano — un turno non nasce mentre si spegne;
 * 2. `core.shutdown()`: turni attivi chiusi `PROCESS_RESTART`, `SIGTERM` ai gruppi di
 *    processi del turno, chiusura del DB, grazia, `SIGKILL` a chi resta;
 * 3. uscire — ma **non oltre 5 s**: la scadenza qui sotto è dura, perché un figlio che
 *    ignora il `SIGTERM` non deve diventare un container che non si spegne (il gestore del
 *    servizio manda `SIGKILL` e i processi dei turni restano orfani, che è il bug che
 *    questa metà del ticket chiude).
 *
 * Idempotente: il secondo segnale è un no-op (Docker manda `SIGTERM` e poi riprova).
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  const log = deps.log ?? defaultLog;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const deadlineMs = deps.deadlineMs ?? SHUTDOWN_DEADLINE_MS;
  let shuttingDown = false;

  return async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    const startedAt = Date.now();
    log({ event: "shutdown", signal, deadlineMs });

    // La scadenza è una promessa, non un `process.exit` dentro un timer: così anche chi
    // chiama (un test, un secondo segnale) vede lo spegnimento **finire**, invece di
    // restare appeso a un turno che non collabora.
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const deadline = new Promise<"deadline">((resolve) => {
      watchdog = setTimeout(() => resolve("deadline"), deadlineMs);
    });

    // 1. Niente più richieste in ingresso: si fa subito, prima di ogni attesa.
    deps.server.stop();

    try {
      // 2. Turni, gruppi di processi, DB — contro il budget.
      const outcome = await Promise.race([
        deps.core.shutdown().then((report) => ({ kind: "ok" as const, report })),
        deadline,
      ]);
      if (outcome === "deadline") {
        // Il budget è finito: meglio uscire con un errore dichiarato che restare appesi con
        // il DB mezzo chiuso. La riga dice quanto ci si è messi, così il prossimo lo sa.
        log({
          level: "error",
          event: "shutdown_deadline",
          signal,
          ms: Date.now() - startedAt,
        });
        exit(1);
        return;
      }
      log({
        event: "shutdown_done",
        signal,
        ms: Date.now() - startedAt,
        interruptedTurns: outcome.report.interruptedTurns,
        processes: outcome.report.processes,
      });
    } catch (err) {
      log({
        level: "error",
        event: "shutdown_error",
        signal,
        ms: Date.now() - startedAt,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (watchdog) clearTimeout(watchdog);
    }
    exit(0);
  };
}

if (import.meta.main) {
  await main();
}
