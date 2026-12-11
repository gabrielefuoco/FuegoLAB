import { createCore, type Core } from "./core/core";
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

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "shutdown",
        signal,
      }),
    );

    try {
      server.stop();
      await core.shutdown();
    } catch (err) {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "error",
          event: "shutdown_error",
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  return { server, core };
}

if (import.meta.main) {
  await main();
}
