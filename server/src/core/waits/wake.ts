import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import type { ChatDb } from "../chat/messagesRepo";
import { enqueueChatMessage } from "../chat/queue";
import { drainChatQueue } from "../chat/queueDrain";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import {
  createRun,
  externalEventBlock,
  routineQueueKey,
  updateRun,
  type RoutineRow,
} from "../routines/store";
import {
  closeWait,
  findWait,
  reopenWait,
  requestTextOfTurn,
  waitsForRoutineRun,
  type AgentWaitRow,
} from "./store";

/**
 * Il **risveglio** (ticket 154): il run di una routine che apre un turno nuovo nella chat
 * dove l'attesa è nata.
 *
 * Tre scelte, perché sono le trappole del ticket:
 *
 * 1. **Un run per attesa.** Il run è un elemento in coda, e un elemento vive in *una* chat:
 *    due attese in due chat sono due run (stessa richiesta HTTP, `runIds` nella risposta).
 *    Il legame `routine_runs.wait_id` è quindi 1:1 e leggibile, invece di un run con un
 *    campo che punta a una delle tante.
 * 2. **La chiusura è il claim.** `closeWait` è un `UPDATE … WHERE closed_at IS NULL`: chi
 *    lo perde non accoda niente, quindi due run ravvicinati non svegliano due volte la
 *    stessa attesa. Se poi l'accodamento fallisce, l'attesa torna aperta (`reopenWait`):
 *    meglio una riga da riprovare che un risveglio perso in silenzio.
 * 3. **Un risveglio non si salta mai.** `limit_policy = skip` vale per le occorrenze di un
 *    cron (un run saltato arriva domani); qui l'evento è già arrivato: al tetto di turni
 *    l'elemento va in coda con `hold_reason = server-busy` e parte quando c'è posto.
 */
export interface WakeDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
}

/**
 * Perché il risveglio non è partito. `wait_not_*` sono lo stato dell'attesa, gli altri la
 * coda: con un `waitId` esplicito un fallimento si dice, non si trasforma in un run normale.
 */
export type WakeFailure =
  | "wait_not_open"
  | "wait_not_wakeable"
  | "queue_full"
  | "payload_too_large"
  | "duplicate";

export type WakeResult =
  | { ok: true; runIds: string[]; woken: number }
  | { ok: false; reason: WakeFailure };

/**
 * Il testo del turno che riprende. Contiene, nell'ordine: la **richiesta originale** del
 * turno che ha aperto l'attesa, la **nota** dell'agente, e il **payload** sotto
 * l'intestazione «evento esterno» (lo stesso blocco del webhook: è la stessa diffidenza).
 *
 * La richiesta originale non è copiata nell'attesa: si rilegge da `chat_messages` con
 * `opened_turn_id`, così non esiste una seconda verità che invecchia.
 */
export function buildWakePrompt(params: {
  requestText: string | null;
  note: string;
  payload?: string | null;
}): string {
  const lines = [
    "Riprendi un lavoro che avevi lasciato in attesa: l'evento che aspettavi è arrivato.",
    "",
    "Richiesta originale (il turno in cui hai aperto l'attesa):",
    params.requestText?.trim() ? params.requestText.trim() : "(non disponibile)",
    "",
    `Cosa stavi aspettando (la tua nota): ${params.note.trim()}`,
    "",
  ];

  if (params.payload && params.payload.trim()) {
    lines.push(
      "L'evento che aspettavi è arrivato con questo contenuto.",
      ...externalEventBlock(params.payload),
    );
  } else {
    lines.push("L'evento che aspettavi è arrivato (senza payload).");
  }

  lines.push(
    "",
    "Chiudi il lavoro della richiesta originale: non riaprire l'attesa per lo stesso evento.",
  );
  return lines.join("\n");
}

/**
 * Il **risveglio senza routine** (ticket 216): lo slave che chiude (o che fa una domanda)
 * accoda un messaggio nella chat del master e chiude l'attesa che il master aveva aperto
 * allo spawn, con lo stesso `closeWait` di `wakeWaitsForRoutineRun` (`closed_at IS NULL`).
 *
 * Perché non passa da un run di routine: non c'è una routine da eseguire — c'è un messaggio
 * per il master. La **durabilità** sta nella coda della chat (`chat_queue`): se la chat è
 * occupata il messaggio resta `queued` e riparte al drain del turno in corso; se il processo
 * muore, il recovery all'avvio lo drena. Il `clientMessageId` rende il risveglio idempotente.
 */
export function wakeWaitWithMessage(
  deps: Pick<WakeDeps, "db" | "sessionHost" | "getApp" | "dataDir" | "now">,
  params: {
    waitId?: string | null;
    userId: string;
    appId: string;
    agentId: string;
    chatId: string;
    text: string;
    clientMessageId: string;
  },
):
  | { ok: true; queued: boolean }
  | { ok: false; reason: "queue_full" | "chat_missing" } {
  const now = deps.now ?? (() => new Date());
  if (params.waitId) {
    // Best-effort: se l'attesa è già chiusa (scaduta, chiusa dall'agente) il messaggio
    // parte lo stesso — il messaggio è la cosa che conta, la riga è contabilità.
    closeWait(deps.db, { id: params.waitId, reason: "woken", now: now() });
  }

  const atCapacity =
    deps.sessionHost.getActiveTurnCount() >= deps.sessionHost.maxConcurrentTurns;

  let item: ReturnType<typeof enqueueChatMessage>;
  try {
    item = enqueueChatMessage(deps.db, {
      chatId: params.chatId,
      userId: params.userId,
      text: params.text,
      clientMessageId: params.clientMessageId,
      holdReason: atCapacity ? "server-busy" : null,
      now: now(),
    });
  } catch {
    // Chat sparita (FK) o DB in chiusura: nessun posto dove svegliare.
    return { ok: false, reason: "chat_missing" };
  }
  if (!item.ok) return { ok: false, reason: "queue_full" };

  // Esplicito e non bloccante, come `wakeWaitsForRoutineRun`: il risveglio non aspetta il
  // turno, e se la chat è occupata la coda fa il suo lavoro.
  void drainChatQueue(
    {
      db: deps.db,
      sessionHost: deps.sessionHost,
      getApp: deps.getApp,
      dataDir: deps.dataDir,
      now,
    },
    params.chatId,
  );

  return { ok: true, queued: item.item.status === "queued" };
}

/**
 * Sveglia le attese di un run.
 *
 * - con `waitId`: **solo** quella, e deve essere aperta e svegliabile da questa routine
 *   (`409` se no: la richiesta è valida, lo stato no);
 * - senza `waitId`: tutte le attese aperte dell'agente che non hanno routine o che hanno
 *   **questa** routine; se non ce n'è nessuna il chiamante fa il suo lavoro normale.
 */
export async function wakeWaitsForRoutineRun(
  deps: WakeDeps,
  params: { routine: RoutineRow; payload?: string | null; waitId?: string | null },
): Promise<WakeResult> {
  const { db } = deps;
  const { routine } = params;
  const now = deps.now ?? (() => new Date());

  let targets: AgentWaitRow[];
  if (params.waitId) {
    const wait = findWait(db, params.waitId);
    if (!wait || wait.closedAt) return { ok: false, reason: "wait_not_open" };
    if (
      wait.userId !== routine.userId ||
      wait.appId !== routine.appId ||
      wait.agentId !== routine.agentId
    ) {
      return { ok: false, reason: "wait_not_wakeable" };
    }
    // Un'attesa legata a **un'altra** routine non si sveglia con questa: due routine dello
    // stesso agente con lo stesso evento sarebbero ambigue.
    if (wait.routineId && wait.routineId !== routine.id) {
      return { ok: false, reason: "wait_not_wakeable" };
    }
    targets = [wait];
  } else {
    targets = waitsForRoutineRun(db, {
      userId: routine.userId,
      appId: routine.appId,
      agentId: routine.agentId,
      routineId: routine.id,
    });
  }

  if (targets.length === 0) return { ok: true, runIds: [], woken: 0 };

  const atCapacity =
    deps.sessionHost.getActiveTurnCount() >= deps.sessionHost.maxConcurrentTurns;
  const runIds: string[] = [];

  for (const wait of targets) {
    // Il claim: chi non chiude la riga non accoda niente (una sola volta, per costruzione).
    if (!closeWait(db, { id: wait.id, reason: "woken", now: now() })) {
      // Corsa persa: con un `waitId` esplicito è un fatto da dire, non da ignorare.
      if (params.waitId) return { ok: false, reason: "wait_not_open" };
      continue;
    }

    const runId = crypto.randomUUID();
    const created = createRun(db, {
      id: runId,
      routineId: routine.id,
      source: "manual",
      payload: params.payload ?? null,
      waitId: wait.id,
      now: now(),
    });

    if (!created.ok) {
      // Run non creato (payload fuori misura, o id già usato): l'attesa torna aperta.
      reopenWait(db, wait.id);
      if (params.waitId) return { ok: false, reason: created.reason };
      continue;
    }

    const text = buildWakePrompt({
      requestText: requestTextOfTurn(db, {
        chatId: wait.chatId,
        turnId: wait.openedTurnId,
      }),
      note: wait.note,
      payload: params.payload ?? null,
    });

    const item = enqueueChatMessage(db, {
      chatId: wait.chatId,
      userId: wait.userId,
      text,
      clientMessageId: routineQueueKey(runId),
      holdReason: atCapacity ? "server-busy" : null,
      now: now(),
    });

    if (!item.ok) {
      updateRun(db, {
        id: runId,
        patch: {
          status: "failed",
          errorCode: "QUEUE_FULL",
          errorMessage: "La coda della chat è piena: il risveglio non è partito.",
          endedAt: now(),
        },
      });
      reopenWait(db, wait.id);
      if (params.waitId) return { ok: false, reason: "queue_full" };
      continue;
    }

    updateRun(db, { id: runId, patch: { queueItemId: item.item.id } });
    runIds.push(runId);

    // Esplicito e non bloccante: il risveglio non aspetta il turno, e se la chat è occupata
    // la coda fa il suo lavoro (ticket 152).
    void drainChatQueue(
      {
        db,
        sessionHost: deps.sessionHost,
        getApp: deps.getApp,
        dataDir: deps.dataDir,
        now,
      },
      wait.chatId,
    );
  }

  return { ok: true, runIds, woken: runIds.length };
}

