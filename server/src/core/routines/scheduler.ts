import { eq, inArray, and } from "drizzle-orm";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import type { RoutineRunSource } from "@fuegolab/shared/routine";
import type { ChatDb } from "../chat/messagesRepo";
import { drainChatQueue } from "../chat/queueDrain";
import { chatQueue, chatTurns, routineRuns } from "../db/schema";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import { findOrCreateAutomationChat } from "../automation/turns";
import { enqueueChatMessage } from "../chat/queue";
import { HITL_NO_ANSWER, HITL_NO_ANSWER_MESSAGE } from "../chat/hitlPolicy";
import { wakeWaitsForRoutineRun, type WakeFailure } from "../waits/wake";
import { nextOccurrenceFor, parseCron } from "./cron";
import {
  createRun,
  dueRoutines,
  findRoutine,
  buildRoutinePrompt,
  openRuns,
  updateRun,
  updateRoutine,
  routineQueueKey,
  type RoutineRow,
} from "./store";

/**
 * Lo **scheduler** delle routine (ticket 153): **uno** nel processo (il server è uno solo,
 * quindi niente leader election e niente cron di sistema), un timer che scandisce
 * `next_run_at` ogni 30 secondi.
 *
 * Le regole, in ordine, perché l'ordine è il contratto:
 *
 * 1. **rilegge la routine** prima di far partire l'occorrenza: nel frattempo può essere
 *    stata messa in pausa, o il trigger sostituito;
 * 2. **scrive il run prima** di accodare e di avanzare il cron: un processo che muore in
 *    mezzo ritrova lo stesso run, non un'occorrenza persa;
 * 3. **accoda**, non apre un turno: se la chat è occupata, fa il suo lavoro la coda del
 *    ticket 152 — è il motivo per cui i due ticket sono un lavoro solo;
 * 4. **avanza `next_run_at`** all'occorrenza successiva **dopo adesso**: un processo fermo
 *    una settimana recupera **un** run, non sette;
 * 5. **al tetto globale** `limit_policy` decide: `wait` lascia l'elemento in coda con
 *    `hold_reason = "server-busy"`, `skip` chiude il run `cancelled` senza turno.
 *
 * Un run è un turno in coda, quindi lo stato del run è una **proiezione** dello stato
 * dell'elemento (`syncRuns`): il testo del modello non decide mai l'esito.
 */
export interface RoutineSchedulerDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
}

/** Ogni quanto lo scheduler guarda l'orologio. */
export const ROUTINE_TICK_MS = 30_000;

export interface EnqueueRunResult {
  ok: boolean;
  reason?:
    | "duplicate"
    | "payload_too_large"
    | "queue_full"
    | "skipped-limit"
    | "not_found"
    | WakeFailure;
  runId?: string;
  /** Ticket 154: un run senza `waitId` può svegliare più attese, una per chat. */
  runIds?: string[];
  /** Quante attese ha svegliato questo run (0 = il run ha fatto il suo lavoro normale). */
  woken?: number;
  chatId?: string;
}

/**
 * Il pezzo comune a tutti i trigger: la chat dell'agente + l'elemento in coda.
 *
 * **Sincrono** di proposito: chi lo chiama ha già scritto il run e deve poter contare sul
 * fatto che, quando ritorna, l'elemento esiste (lo scheduler lavora in cicli brevi e il
 * recovery di un `PROCESS_RESTART` non può lasciare un run in fila senza elemento).
 */
export function enqueueRunItem(
  deps: RoutineSchedulerDeps,
  params: {
    routine: RoutineRow;
    runId: string;
    attempt?: number;
    payload?: string | null;
    atCapacity: boolean;
  },
): EnqueueRunResult {
  const { db } = deps;
  const { routine } = params;
  const now = deps.now ?? (() => new Date());
  const attempt = params.attempt ?? 0;

  const chat = findOrCreateAutomationChat(db, {
    userId: routine.userId,
    appId: routine.appId,
    agentId: routine.agentId,
    instanceId: routine.instanceId,
    dataDir: deps.dataDir,
    now: now(),
  });

  const item = enqueueChatMessage(db, {
    chatId: chat.id,
    userId: routine.userId,
    text: buildRoutinePrompt(routine.instruction, params.payload),
    clientMessageId: routineQueueKey(params.runId, attempt),
    // Al tetto la coda deve dire *perché* aspetta, non solo che aspetta.
    holdReason: params.atCapacity ? "server-busy" : null,
    now: now(),
  });

  if (!item.ok) {
    updateRun(db, {
      id: params.runId,
      patch: {
        status: "failed",
        errorCode: "QUEUE_FULL",
        errorMessage: "La coda della chat è piena.",
        endedAt: now(),
      },
    });
    return { ok: false, reason: "queue_full", runId: params.runId };
  }

  updateRun(db, {
    id: params.runId,
    patch: { queueItemId: item.item.id },
  });

  // Il drain è esplicito e non bloccante: la routine non aspetta il turno, e se la chat è
  // occupata la coda fa il suo lavoro.
  void drainChatQueue(
    {
      db,
      sessionHost: deps.sessionHost,
      getApp: deps.getApp,
      dataDir: deps.dataDir,
      now: now,
    },
    chat.id,
  );

  return { ok: true, runId: params.runId, chatId: chat.id };
}

export async function enqueueRoutineRun(
  deps: RoutineSchedulerDeps,
  params: {
    routine: RoutineRow;
    source: RoutineRunSource;
    payload?: string | null;
    scheduledFor?: Date | null;
    attempt?: number;
    runId?: string;
  },
): Promise<EnqueueRunResult> {
  const { db } = deps;
  const { routine } = params;
  const now = deps.now ?? (() => new Date());
  const attempt = params.attempt ?? 0;

  // `limit_policy = skip`: al tetto globale il run si chiude `cancelled` senza turno.
  const atCapacity =
    deps.sessionHost.getActiveTurnCount() >= deps.sessionHost.maxConcurrentTurns;

  /**
   * Ticket 186: il **passo deterministico prima del messaggio**. Se il plugin dell'app
   * dichiara una routine di default per quell'agente con un `beforeRun` (il fetch del
   * Briefing), lo scheduler lo esegue qui, prima di accodare: il modello non decide se
   * scaricare e non c'è un secondo posto che scarica. Un passo che fallisce non ferma il
   * turno — l'agente lavora con quello che c'è.
   */
  const instanceId = routine.instanceId;
  const preparation = instanceId ? deps.getApp(routine.appId)?.defaultRoutine : undefined;
  if (
    instanceId &&
    preparation &&
    preparation.agentId === routine.agentId &&
    typeof preparation.beforeRun === "function"
  ) {
    try {
      await preparation.beforeRun({ instanceId, userId: routine.userId, now: now() });
    } catch {
      // il fetch fallito non ferma il briefing: il Curatore dirà che oggi non c'è niente
    }
  }

  const runId = params.runId ?? crypto.randomUUID();
  const created = createRun(db, {
    id: runId,
    routineId: routine.id,
    source: params.source,
    payload: params.payload ?? null,
    scheduledFor: params.scheduledFor ?? null,
    now: now(),
  });

  if (!created.ok) {
    return { ok: false, reason: created.reason };
  }

  if (atCapacity && routine.limitPolicy === "skip") {
    updateRun(db, {
      id: runId,
      patch: {
        status: "cancelled",
        errorCode: "SERVER_BUSY",
        errorMessage:
          "Tetto globale di turni raggiunto: il run è stato saltato (limit_policy = skip).",
        endedAt: now(),
      },
    });
    return { ok: false, reason: "skipped-limit", runId };
  }

  return enqueueRunItem(deps, {
    routine,
    runId,
    attempt,
    payload: params.payload,
    atCapacity,
  });
}

/**
 * Proietta l'esito dell'elemento in coda sul run. Il run **non** deduce l'esito dal testo
 * del modello: lo legge dallo stato del turno.
 *
 * `PROCESS_RESTART` merita un caso suo: un riavvio interrompe senza che il lavoro sia
 * sbagliato, quindi il run torna in fila **una volta** con lo stesso payload (attempt 1);
 * un secondo riavvio lo fa `failed`, invece di loopare.
 */
export function syncRuns(deps: RoutineSchedulerDeps): number {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  let changed = 0;

  for (const run of openRuns(db)) {
    const item = run.queueItemId
      ? db
          .select()
          .from(chatQueue)
          .where(eq(chatQueue.id, run.queueItemId))
          .get()
      : null;

    if (!item) {
      // Elemento sparito (coda cancellata a mano): il run non può restare appeso.
      updateRun(db, {
        id: run.id,
        patch: {
          status: "cancelled",
          errorCode: "QUEUE_ITEM_MISSING",
          errorMessage: "L'elemento in coda non esiste più.",
          endedAt: now(),
        },
      });
      changed += 1;
      continue;
    }

    if (item.status === "queued" || item.status === "starting") {
      if (run.status !== "queued") {
        updateRun(db, { id: run.id, patch: { status: "queued" } });
        changed += 1;
      }
      continue;
    }

    if (item.status === "running") {
      updateRun(db, {
        id: run.id,
        patch: {
          status: "running",
          turnId: item.turnId,
          ...(run.startedAt ? {} : { startedAt: now() }),
        },
      });
      changed += 1;
      continue;
    }

    // Terminale: l'esito dell'elemento è l'esito del run.
    const errorCode = item.errorCode ?? null;

    if (item.status === "failed" && errorCode === "PROCESS_RESTART") {
      const routine = findRoutine(db, run.routineId);
      if (routine && run.attempt === 0) {
        updateRun(db, {
          id: run.id,
          patch: {
            status: "queued",
            attempt: 1,
            turnId: null,
            queueItemId: null,
            errorCode: null,
            errorMessage: null,
            startedAt: null,
          },
        });
        // Stesso run, **nuovo** elemento: la chiave d'idempotenza porta l'attempt, quindi
        // il vincolo `(chat_id, client_message_id)` non rifiuta il ritentativo.
        enqueueRunItem(deps, {
          routine,
          runId: run.id,
          attempt: 1,
          payload: run.payload,
          atCapacity:
            deps.sessionHost.getActiveTurnCount() >=
            deps.sessionHost.maxConcurrentTurns,
        });
        changed += 1;
        continue;
      }
    }

    const status =
      item.status === "completed"
        ? "completed"
        : item.status === "cancelled"
          ? "cancelled"
          : "failed";

    /**
     * La durata si misura dal **turno**, non dalla proiezione: fra l'avvio del turno e il
     * tick che se ne accorge possono passare 30 secondi, e attribuirli al run sarebbe una
     * bugia comoda. Se il turno non c'è più, si tiene quello che si sa.
     */
    const turnStartedAt = item.turnId
      ? (db
          .select({ startedAt: chatTurns.startedAt })
          .from(chatTurns)
          .where(eq(chatTurns.id, item.turnId))
          .get()?.startedAt ?? null)
      : null;

    updateRun(db, {
      id: run.id,
      patch: {
        status,
        turnId: item.turnId,
        ...(run.startedAt
          ? {}
          : turnStartedAt
            ? { startedAt: turnStartedAt }
            : {}),
        errorCode: status === "completed" ? null : errorCode,
        errorMessage:
          status === "completed"
            ? null
            : status === "cancelled"
              ? "Il turno è stato interrotto."
              : /**
                 * Ticket 153: una card HITL che nessuno ha confermato non è «il turno è
                 * fallito», è una cosa che si può dire con parole sue — e chi guarda lo
                 * storico deve capire che non c'è niente da riparare.
                 */
                errorCode === HITL_NO_ANSWER
                ? HITL_NO_ANSWER_MESSAGE
                : "Il turno è fallito.",
        endedAt: now(),
      },
    });
    changed += 1;
  }

  return changed;
}

/** Un giro dello scheduler: prima la proiezione, poi le occorrenze scadute. */
export async function tickRoutines(
  deps: RoutineSchedulerDeps,
): Promise<{ due: number; enqueued: number }> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  syncRuns(deps);

  let enqueued = 0;
  const due = dueRoutines(db, now());
  for (const dueRow of due) {
    // 1. Rilettura: pausa o trigger cambiato nel frattempo annullano l'occorrenza.
    const routine = findRoutine(db, dueRow.id);
    if (!routine || routine.paused || routine.triggerKind !== "schedule") continue;
    if (!routine.cron || !routine.nextRunAt) continue;

    const parsed = parseCron(routine.cron);
    if (!parsed.ok) continue;

    const scheduledFor = routine.nextRunAt;
    const result = await enqueueRoutineRun(deps, {
      routine,
      source: "schedule",
      scheduledFor,
    });

    // 2. Avanzamento del cron **dopo** il run: un'occorrenza saltata non si ripete.
    const next = nextOccurrenceFor(routine.cron, routine.timezone, now());
    updateRoutine(db, {
      id: routine.id,
      patch: {
        lastRunAt: now(),
        nextRunAt: next.ok ? next.at : null,
      },
      now: now(),
    });

    if (result.ok) enqueued += 1;
  }

  return { due: due.length, enqueued };
}

export interface RoutineSchedulerHandle {
  stop: () => void;
  /** Un tick a mano (test e "esegui adesso" non lo usano: hanno la loro strada). */
  tick: () => Promise<{ due: number; enqueued: number }>;
}

/**
 * Il timer del processo. `unref()`: uno scheduler non tiene vivo un processo che vuole
 * uscire (test, CLI, container in stop).
 */
export function startRoutineScheduler(
  deps: RoutineSchedulerDeps,
  options: { intervalMs?: number } = {},
): RoutineSchedulerHandle {
  const intervalMs = options.intervalMs ?? ROUTINE_TICK_MS;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    void tickRoutines(deps).catch(() => {
      // Un tick fallito non ferma lo scheduler: il prossimo riprova.
    });
  }, intervalMs);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    tick: () => tickRoutines(deps),
  };
}

/**
 * «Esegui adesso»: stesso percorso, `source = manual`, nessuna occorrenza (quindi nessun
 * vincolo di idempotenza sull'orario) e `next_run_at` **non** toccato — chiedere un run
 * fuori orario non sposta il calendario.
 *
 * Con `waitId` (ticket 154) il run **sveglia**, invece di lavorare: apre un turno nuovo
 * nella chat dove l'attesa è nata, con la richiesta originale, la nota e il payload. Senza
 * `waitId` sveglia tutte le attese compatibili dell'agente; se non ce n'è nessuna, il run fa
 * il suo lavoro normale (una routine che nessuno aspetta non cambia comportamento).
 */
export async function runRoutineNow(
  deps: RoutineSchedulerDeps,
  params: { routine: RoutineRow; payload?: string | null; waitId?: string | null },
): Promise<EnqueueRunResult> {
  const wake = await wakeWaitsForRoutineRun(deps, {
    routine: params.routine,
    payload: params.payload ?? null,
    waitId: params.waitId ?? null,
  });

  if (!wake.ok) return { ok: false, reason: wake.reason };

  if (wake.woken > 0) {
    return {
      ok: true,
      runId: wake.runIds[0],
      runIds: wake.runIds,
      woken: wake.woken,
    };
  }

  // Con un `waitId` esplicito e nessun risveglio la richiesta non era «fai il tuo lavoro»:
  // l'attesa è sparita in mezzo (chat cancellata) o l'ha già presa un altro run.
  if (params.waitId) return { ok: false, reason: "wait_not_open" };

  return enqueueRoutineRun(deps, {
    routine: params.routine,
    source: "manual",
    payload: params.payload ?? null,
  });
}

/**
 * L'esito dell'ultimo turno di un run, letto da `chat_turns`: serve alla diagnostica
 * (e alla UI), non allo stato del run.
 */
export function runTurnOutcome(
  db: ChatDb,
  turnId: string,
): { status: string; errorCode: string | null } | null {
  const row = db
    .select({ status: chatTurns.status, errorCode: chatTurns.errorCode })
    .from(chatTurns)
    .where(eq(chatTurns.id, turnId))
    .get();
  return row ?? null;
}

/** I run aperti di **una** routine (un run vivo per routine: è la regola anti-doppione). */
export function hasLiveRun(db: ChatDb, routineId: string): boolean {
  const rows = db
    .select({ id: routineRuns.id })
    .from(routineRuns)
    .where(
      and(
        eq(routineRuns.routineId, routineId),
        inArray(routineRuns.status, ["queued", "running"]),
      ),
    )
    .all();
  return rows.length > 0;
}
