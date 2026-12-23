import type { AgentEventResult } from "../events/agentEvent";
import type {
  AgentEventRequest,
  BackendAppDefinition,
  BackendAppTick,
} from "../registry/types";

/**
 * Il **battito dei plugin** (mappa 12, ticket 229): un timer unico nel processo che chiama
 * `tick.run` delle app che ne dichiarano uno, ogni `intervalMs`. Serve a ciò che dipende
 * dal tempo e non da una richiesta — la sessione di allenamento dimenticata che dopo 4 ore
 * si chiude da sola, per esempio.
 *
 * Regole:
 *
 * - **un solo timer** (lo stesso processo che ospita le routine): niente thread nel plugin;
 * - **niente giri sovrapposti** per la stessa app: se il giro precedente è ancora in corso,
 *   il battito salta e riproverà al prossimo giro;
 * - **errori isolati**: un battito che lancia viene loggato e non ferma né gli altri né il
 *   giro dopo;
 * - il **primo giro parte subito** (come il tick delle routine all'avvio): un server appena
 *   riacceso non aspetta un intervallo intero per accorgersi di ciò che è scaduto.
 */

export interface PluginTickDeps {
  /** Le app registrate: si leggono a ogni giro (una mappa che cambia non va riavviata). */
  apps: () => Iterable<BackendAppDefinition>;
  now?: () => Date;
  /** Dove finiscono gli errori dei battiti. Default: `console.warn`. */
  log?: (message: string) => void;
  /** L'evento verso un agente (ticket 229): il Core lo fornisce, legato a se stesso. */
  raiseAgentEvent?: (appId: string, input: AgentEventRequest) => AgentEventResult;
}

export interface PluginTickHandle {
  /** Ferma il timer (i giri in corso finiscono da soli). */
  stop: () => void;
  /** Un giro a mano: esegue i battiti scaduti e dice quanti ne ha fatti partire. */
  tick: () => Promise<number>;
}

/** Ogni quanto il timer guarda se un battito è scaduto. */
export const PLUGIN_TICK_PUMP_MS = 5_000;

export function createPluginTicker(
  deps: PluginTickDeps,
): { tick: () => Promise<number> } {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message: string) => console.warn(message));
  const lastRunAt = new Map<string, number>();
  const inFlight = new Set<string>();

  async function runOne(appId: string, tick: BackendAppTick, at: Date): Promise<void> {
    inFlight.add(appId);
    lastRunAt.set(appId, at.getTime());
    try {
      await tick.run({
        now: at,
        raiseAgentEvent: (input) =>
          deps.raiseAgentEvent?.(appId, input) ?? {
            ok: false,
            reason: "chat_missing",
          },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`[tick:${appId}] battito fallito: ${reason}`);
    } finally {
      inFlight.delete(appId);
    }
  }

  async function tick(): Promise<number> {
    const at = now();
    const running: Array<Promise<void>> = [];
    for (const app of deps.apps()) {
      const beat = app.tick;
      if (!beat) continue;
      if (inFlight.has(app.id)) continue;
      const last = lastRunAt.get(app.id);
      if (last !== undefined && at.getTime() - last < beat.intervalMs) continue;
      running.push(runOne(app.id, beat, at));
    }
    await Promise.all(running);
    return running.length;
  }

  return { tick };
}

/**
 * Avvia il timer dei battiti (uno nel processo). `unref()`: non tiene vivo un processo che
 * vuole uscire (test, CLI, container in stop).
 */
export function startPluginTicks(
  deps: PluginTickDeps,
  options: { pumpMs?: number } = {},
): PluginTickHandle {
  const pumpMs = options.pumpMs ?? PLUGIN_TICK_PUMP_MS;
  const ticker = createPluginTicker(deps);
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    void ticker.tick().catch(() => {
      // Un giro fallito non ferma il timer: il prossimo riprova.
    });
  }, pumpMs);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    tick: () => (stopped ? Promise.resolve(0) : ticker.tick()),
  };
}
