import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import type { AutomationEnv } from "../env";
import { jsonError } from "../http/errors";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import { MAX_MESSAGE_CHARS } from "../http/rateLimit";
import {
  MAX_ROUTINE_PAYLOAD_CHARS,
  MAX_WEBHOOK_BODY_BYTES,
  ROUTINE_LIMIT_POLICIES,
  ROUTINE_TRIGGER_KINDS,
  type RoutineLimitPolicy,
  type RoutineTriggerKind,
} from "@fuegolab/shared/routine";
import { isValidTimeZone, nextOccurrenceFor, parseCron } from "./cron";
import {
  createRun,
  deleteRoutine,
  findRoutine,
  generateWebhookSecret,
  hashWebhookSecret,
  insertRoutine,
  listRoutines,
  listRuns,
  serializeRoutine,
  serializeRoutineRun,
  updateRoutine,
  updateRun,
  webhookSecretMatches,
  type RoutineRow,
} from "./store";
import { enqueueRoutineRun, runRoutineNow, type RoutineSchedulerDeps } from "./scheduler";
import { ensureDefaultRoutine } from "./defaults";
import {
  createInstanceResolver,
  requestInstanceId,
  requestedInstance,
} from "../instances/request";
import { assertMember, roleOf } from "../instances/membership";
import { findInstanceById, listInstancesForMember } from "../instances/store";

/**
 * Le rotte delle routine (ticket 153).
 *
 * | metodo | percorso                            | cosa fa                              |
 * | ------ | ----------------------------------- | ------------------------------------ |
 * | `GET`  | `/routines`                         | elenco con ultimo run e prossima occorrenza |
 * | `POST` | `/routines`                         | crea (e mostra il segreto **una volta**) |
 * | `GET`  | `/routines/:id`                     | dettaglio                            |
 * | `PATCH`| `/routines/:id`                     | modifica (anche il tipo di trigger)  |
 * | `DELETE`| `/routines/:id`                    | elimina (i run se ne vanno col cascade) |
 * | `POST` | `/routines/:id/run`                 | «esegui adesso» → `202 { runId }`    |
 * | `GET`  | `/routines/:id/runs`                | storico                              |
 * | `POST` | `/routines/:id/pause` `/resume`      | stato                                |
 * | `POST` | `/routines/:id/secret/rotate`       | nuovo segreto (in chiaro, una volta) |
 * | `POST` | `/routines/:id/secret/revoke`       | il canale smette di funzionare       |
 *
 * Il webhook **non** è qui: è pubblico e sta in `webhookRoutes` (montato fuori da
 * `createRequireAuth`), perché un mittente esterno non ha una sessione.
 */
export interface RoutineRoutesDeps extends Omit<RoutineSchedulerDeps, "db"> {
  db?: ChatDb;
}

const MAX_NAME_CHARS = 120;

function parseTriggerKind(raw: unknown): RoutineTriggerKind | null {
  return typeof raw === "string" &&
    (ROUTINE_TRIGGER_KINDS as readonly string[]).includes(raw)
    ? (raw as RoutineTriggerKind)
    : null;
}

function parseLimitPolicy(raw: unknown): RoutineLimitPolicy | null {
  return typeof raw === "string" &&
    (ROUTINE_LIMIT_POLICIES as readonly string[]).includes(raw)
    ? (raw as RoutineLimitPolicy)
    : null;
}

/** `next_run_at` calcolato **qui**, non dal client: il fuso è del server, l'errore è suo. */
function computeNextRun(
  cron: string | null,
  timezone: string,
  from: Date,
): { ok: true; at: Date | null } | { ok: false; error: string } {
  if (!cron) return { ok: true, at: null };
  const parsed = parseCron(cron);
  if (!parsed.ok) return { ok: false, error: `Espressione cron non valida: ${parsed.error}` };
  if (!isValidTimeZone(timezone)) {
    return { ok: false, error: `Fuso orario sconosciuto: "${timezone}"` };
  }
  return nextOccurrenceFor(cron, timezone, from);
}

async function readJson(
  c: Context<AppEnv>,
): Promise<Record<string, unknown> | null> {
  const body = await c.req.json<unknown>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

export function createRoutineRoutes(deps: RoutineRoutesDeps): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const schedDeps: RoutineSchedulerDeps = { ...deps, db };
  const router = new Hono<AppEnv>();
  const now = deps.now ?? (() => new Date());
  const resolveInstance = createInstanceResolver(db);

  /**
   * Una routine è dell'**istanza** (ticket 170/210): la vedono e la usano i membri
   * dell'istanza. Le routine storiche senza istanza restano dell'autore (`userId`).
   * Un estraneo riceve `null` → `404`, senza confermare che l'id esiste.
   */
  const loadAccessible = (id: string, userId: string): RoutineRow | null => {
    const routine = findRoutine(db, id);
    if (!routine) return null;
    if (routine.instanceId) {
      return roleOf(db, routine.instanceId, userId) ? routine : null;
    }
    return routine.userId === userId ? routine : null;
  };

  /**
   * «Esegui adesso», con l'aggiunta del ticket 154: `waitId`.
   *
   * | corpo                        | cosa succede                                                |
   * | ---------------------------- | ----------------------------------------------------------- |
   * | niente / `{ payload }`       | sveglia le attese compatibili; **se non ce ne sono**, fa il |
   * |                              | suo lavoro normale (una routine nessuno la aspetta)          |
   * | `{ payload, waitId }`        | sveglia **solo** quell'attesa                               |
   * | `waitId` non stringa/vuoto   | `400` (solo il formato è una domanda di validazione)        |
   * | `waitId` inesistente/chiuso  | `409 WAIT_NOT_OPEN`, non `404`: la richiesta è valida, lo    |
   * |                              | stato no (OpenBot invece l'id lo ignora: è una loro scelta)  |
   * | `waitId` di un'altra routine | `409 WAIT_NOT_OPEN`, con il messaggio che dice perché        |
   * | coda della chat piena        | `429`: il risveglio non è partito, l'attesa resta aperta     |
   */
  const runHandler = async (c: Context<AppEnv>) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id") ?? "", user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);

    const body = (await c.req.json<unknown>().catch(() => null)) as
      | { payload?: unknown; waitId?: unknown }
      | null;
    let payload: string | null = null;
    if (body && typeof body === "object" && body.payload !== undefined) {
      if (typeof body.payload === "string") {
        payload = body.payload;
      } else {
        payload = JSON.stringify(body.payload);
      }
      if (payload.length > MAX_ROUTINE_PAYLOAD_CHARS) {
        return jsonError(
          c,
          "VALIDATION",
          `Payload troppo grande (massimo ${MAX_ROUTINE_PAYLOAD_CHARS} caratteri)`,
          413,
        );
      }
    }

    // Solo il **formato** qui (`400`): se l'id esista è una domanda sullo stato, e la
    // risposta è `409` (come una proposta HITL già risolta).
    let waitId: string | null = null;
    if (body && typeof body === "object" && body.waitId !== undefined) {
      if (typeof body.waitId !== "string" || !body.waitId.trim()) {
        return jsonError(c, "VALIDATION", "`waitId` deve essere una stringa non vuota", 400);
      }
      waitId = body.waitId.trim();
    }

    const result = await runRoutineNow(schedDeps, { routine, payload, waitId });
    if (!result.ok) {
      if (result.reason === "skipped-limit") {
        return c.json({ runId: result.runId, status: "cancelled" }, 202);
      }
      if (result.reason === "wait_not_open" || result.reason === "wait_not_wakeable") {
        return jsonError(
          c,
          "WAIT_NOT_OPEN",
          result.reason === "wait_not_open"
            ? "L'attesa non esiste o è già chiusa: non c'è niente da svegliare."
            : "Quest'attesa appartiene a un altro agente o è legata a un'altra routine.",
          409,
        );
      }
      if (result.reason === "queue_full") {
        return jsonError(
          c,
          "RATE_LIMITED",
          "La coda della chat è piena: il risveglio non è partito, l'attesa è ancora aperta. Riprova quando la coda si svuota.",
          429,
        );
      }
      return jsonError(c, "INTERNAL", "Impossibile avviare il run", 500);
    }
    return c.json(
      {
        runId: result.runId,
        ...(result.runIds ? { runIds: result.runIds } : {}),
        ...(result.woken ? { woken: result.woken } : {}),
        status: "queued",
      },
      202,
    );
  };

  router.get("/routines", async (c) => {
    const user = c.get("user");
    const appId = c.req.query("appId");
    const agentId = c.req.query("agentId");
    const requested = requestedInstance(c);
    if (requested) {
      // Un non-membro (o un'istanza di un'altra app quando `appId` è indicato) → 404.
      assertMember(db, requested, user.id);
      if (appId && findInstanceById(db, requested)?.appId !== appId) {
        return jsonError(
          c,
          "NOT_FOUND",
          `Istanza "${requested}" non trovata per l'app "${appId}".`,
          404,
        );
      }
    }
    const accessibleInstanceIds = requested
      ? undefined
      : listInstancesForMember(db, {
          userId: user.id,
          ...(appId ? { appId } : {}),
        }).map((instance) => instance.id);
    /**
     * Ticket 186: «ensure alla lettura». Le istanze nate prima che esistesse la routine di
     * default (o con le righe seminate a mano) la vedono comparire qui alla prima apertura;
     * l'id è deterministico, quindi sui giri successivi non si scrive nulla.
     */
    for (const instanceId of accessibleInstanceIds ?? [requested!]) {
      const instance = findInstanceById(db, instanceId);
      if (!instance) continue;
      ensureDefaultRoutine(db, {
        instanceId: instance.id,
        appId: instance.appId,
        declaration: deps.getApp(instance.appId)?.defaultRoutine ?? null,
        now: now(),
      });
    }
    return c.json({
      routines: listRoutines(db, {
        userId: user.id,
        ...(appId ? { appId } : {}),
        ...(agentId ? { agentId } : {}),
        ...(requested ? { instanceId: requested } : { accessibleInstanceIds }),
      }),
    });
  });

  router.post("/routines", async (c) => {
    const user = c.get("user");
    const body = await readJson(c);
    if (!body) return jsonError(c, "VALIDATION", "Body JSON non valido", 400);

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const instruction =
      typeof body.instruction === "string" ? body.instruction.trim() : "";
    const appId = typeof body.appId === "string" ? body.appId.trim() : "";
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    const triggerKind = parseTriggerKind(body.triggerKind);
    const limitPolicy = parseLimitPolicy(body.limitPolicy ?? "wait");
    const timezone =
      typeof body.timezone === "string" && body.timezone.trim()
        ? body.timezone.trim()
        : "Europe/Rome";
    const cron = typeof body.cron === "string" ? body.cron.trim() : null;

    if (!name || name.length > MAX_NAME_CHARS) {
      return jsonError(c, "VALIDATION", "Nome mancante o troppo lungo", 400);
    }
    if (!instruction || instruction.length > MAX_MESSAGE_CHARS) {
      return jsonError(c, "VALIDATION", "Istruzione mancante o troppo lunga", 400);
    }
    if (!appId || !agentId) {
      return jsonError(c, "VALIDATION", "Servono appId e agentId", 400);
    }
    if (!deps.getApp(appId)?.agents[agentId]) {
      return jsonError(c, "NOT_FOUND", "Agente non trovato", 404);
    }
    if (!triggerKind) {
      return jsonError(c, "VALIDATION", "triggerKind deve essere schedule o webhook", 400);
    }
    if (!limitPolicy) {
      return jsonError(c, "VALIDATION", "limitPolicy deve essere wait o skip", 400);
    }
    if (!isValidTimeZone(timezone)) {
      return jsonError(c, "VALIDATION", `Fuso orario sconosciuto: ${timezone}`, 400);
    }

    let nextRunAt: Date | null = null;
    if (triggerKind === "schedule") {
      if (!cron) {
        return jsonError(c, "VALIDATION", "Una routine a orario richiede `cron`", 400);
      }
      const next = computeNextRun(cron, timezone, now());
      if (!next.ok) return jsonError(c, "VALIDATION", next.error, 400);
      nextRunAt = next.at;
    } else if (cron) {
      return jsonError(
        c,
        "VALIDATION",
        "Una routine webhook non ha un'espressione cron",
        400,
      );
    }

    const secret = triggerKind === "webhook" ? generateWebhookSecret() : null;
    for (const key of ["instanceId", "instance"] as const) {
      if (
        body[key] !== undefined &&
        (typeof body[key] !== "string" || !body[key].trim())
      ) {
        return jsonError(
          c,
          "VALIDATION",
          `Il campo \`${key}\` deve essere una stringa non vuota`,
          400,
        );
      }
    }
    // Convenzione unica (ticket 210): istanza esplicita (query o corpo), altrimenti la
    // default dell'app per il chiamante (auto-creata se l'app la dichiara).
    const instanceId = requestInstanceId(c, user, appId, resolveInstance, body);
    const routine = insertRoutine(db, {
      id: crypto.randomUUID(),
      userId: user.id,
      instanceId,
      appId,
      agentId,
      name,
      instruction,
      triggerKind,
      cron: triggerKind === "schedule" ? cron : null,
      timezone,
      limitPolicy,
      nextRunAt,
      webhookSecretHash: secret ? hashWebhookSecret(secret) : null,
      now: now(),
    });

    return c.json(
      {
        routine: serializeRoutine(routine, null),
        // Il segreto esiste in chiaro **solo qui**: dopo, solo l'hash.
        ...(secret ? { webhookSecret: secret } : {}),
      },
      201,
    );
  });

  /**
   * Anteprima della prossima occorrenza: il calcolo del cron vive **solo** sul server.
   * Un secondo parser nel browser sarebbe la copia che diverge al primo cambio di regola —
   * e questa rotta costa cinque righe.
   */
  router.get("/routines/preview", async (c) => {
    const cron = (c.req.query("cron") ?? "").trim();
    const timezone = (c.req.query("timezone") ?? "Europe/Rome").trim();
    if (!cron) return jsonError(c, "VALIDATION", "Serve `cron`", 400);
    const next = computeNextRun(cron, timezone, now());
    if (!next.ok) return jsonError(c, "VALIDATION", next.error, 400);
    return c.json({
      cron,
      timezone,
      nextRunAt: next.at ? next.at.toISOString() : null,
    });
  });

  router.get("/routines/:id", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    return c.json({ routine: serializeRoutine(routine) });
  });

  router.patch("/routines/:id", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);

    const body = await readJson(c);
    if (!body) return jsonError(c, "VALIDATION", "Body JSON non valido", 400);

    const patch: Parameters<typeof updateRoutine>[1]["patch"] = {};
    const triggerKind =
      body.triggerKind === undefined ? undefined : parseTriggerKind(body.triggerKind);
    if (body.triggerKind !== undefined && !triggerKind) {
      return jsonError(c, "VALIDATION", "triggerKind deve essere schedule o webhook", 400);
    }

    const timezone =
      typeof body.timezone === "string" ? body.timezone.trim() : routine.timezone;
    if (!isValidTimeZone(timezone)) {
      return jsonError(c, "VALIDATION", `Fuso orario sconosciuto: ${timezone}`, 400);
    }

    const effectiveTrigger = triggerKind ?? (routine.triggerKind as RoutineTriggerKind);
    /**
     * Cambiando tipo, il campo dell'altro trigger non si trascina dietro: passando a
     * `webhook` il cron della routine va ignorato (altrimenti il PATCH si rifiuterebbe da
     * solo), passando a `schedule` il cron deve arrivare dal corpo.
     */
    const cron =
      typeof body.cron === "string"
        ? body.cron.trim()
        : effectiveTrigger === "webhook"
          ? null
          : routine.cron;

    if (typeof body.name === "string") {
      const name = body.name.trim();
      if (!name || name.length > MAX_NAME_CHARS) {
        return jsonError(c, "VALIDATION", "Nome non valido", 400);
      }
      patch.name = name;
    }
    if (typeof body.instruction === "string") {
      const instruction = body.instruction.trim();
      if (!instruction || instruction.length > MAX_MESSAGE_CHARS) {
        return jsonError(c, "VALIDATION", "Istruzione non valida", 400);
      }
      patch.instruction = instruction;
    }
    if (body.limitPolicy !== undefined) {
      const limitPolicy = parseLimitPolicy(body.limitPolicy);
      if (!limitPolicy) {
        return jsonError(c, "VALIDATION", "limitPolicy deve essere wait o skip", 400);
      }
      patch.limitPolicy = limitPolicy;
    }
    if (body.paused !== undefined) {
      if (typeof body.paused !== "boolean") {
        return jsonError(c, "VALIDATION", "paused deve essere un booleano", 400);
      }
      patch.paused = body.paused;
    }

    patch.timezone = timezone;
    if (triggerKind) patch.triggerKind = triggerKind;

    /**
     * Trigger e routine sono la **stessa riga** (ticket 153): cambiare tipo non cambia
     * l'id né lo storico dei run. Cambia solo cosa serve: un cron o un segreto.
     */
    let secret: string | null = null;
    if (effectiveTrigger === "schedule") {
      if (!cron) {
        return jsonError(c, "VALIDATION", "Una routine a orario richiede `cron`", 400);
      }
      const next = computeNextRun(cron, timezone, now());
      if (!next.ok) return jsonError(c, "VALIDATION", next.error, 400);
      patch.cron = cron;
      patch.nextRunAt = next.at;
      // Tornando a `schedule` il canale webhook non ha più senso: lo si revoca.
      if (triggerKind === "schedule") patch.webhookSecretHash = null;
    } else {
      if (cron) {
        return jsonError(
          c,
          "VALIDATION",
          "Una routine webhook non ha un'espressione cron",
          400,
        );
      }
      patch.cron = null;
      patch.nextRunAt = null;
      if (!routine.webhookSecretHash) {
        secret = generateWebhookSecret();
        patch.webhookSecretHash = hashWebhookSecret(secret);
      }
    }

    const updated = updateRoutine(db, {
      id: routine.id,
      patch,
      now: now(),
    });
    if (!updated) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);

    return c.json({
      routine: serializeRoutine(updated),
      ...(secret ? { webhookSecret: secret } : {}),
    });
  });

  router.delete("/routines/:id", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    deleteRoutine(db, routine.id);
    return c.json({ ok: true });
  });

  router.post("/routines/:id/pause", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    const updated = updateRoutine(db, {
      id: routine.id,
      patch: { paused: true },
      now: now(),
    });
    return c.json({ routine: serializeRoutine(updated ?? routine) });
  });

  router.post("/routines/:id/resume", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);

    // Riprendendo, la prossima occorrenza si ricalcola da **adesso**: una pausa lunga non
    // deve far partire dieci run arretrati.
    let nextRunAt = routine.nextRunAt;
    if (routine.triggerKind === "schedule" && routine.cron) {
      const next = computeNextRun(routine.cron, routine.timezone, now());
      if (!next.ok) return jsonError(c, "VALIDATION", next.error, 400);
      nextRunAt = next.at;
    }

    const updated = updateRoutine(db, {
      id: routine.id,
      patch: { paused: false, nextRunAt },
      now: now(),
    });
    return c.json({ routine: serializeRoutine(updated ?? routine) });
  });

  router.post("/routines/:id/run", runHandler);
  /**
   * La stessa cosa sulla porta locale (ticket 151): uno script che consegna l'evento ha in
   * mano il `waitId` che l'agente gli ha mostrato. `AUTOMATION=off` la fa sparire (la
   * guardia su `/v1/*`), perché è la stessa promessa delle altre rotte `/api/v1`.
   */
  router.post("/v1/routines/:id/run", runHandler);

  router.get("/routines/:id/runs", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    const raw = Number(c.req.query("limit") ?? 50);
    const limit = Number.isFinite(raw) ? Math.min(Math.max(raw, 1), 200) : 50;
    return c.json({ runs: listRuns(db, { routineId: routine.id, limit }) });
  });

  router.post("/routines/:id/secret/rotate", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    if (routine.triggerKind !== "webhook") {
      return jsonError(
        c,
        "VALIDATION",
        "Solo una routine webhook ha un segreto da ruotare",
        400,
      );
    }
    const secret = generateWebhookSecret();
    updateRoutine(db, {
      id: routine.id,
      patch: { webhookSecretHash: hashWebhookSecret(secret) },
      now: now(),
    });
    // Il vecchio segreto smette di funzionare **subito**: c'è un solo hash.
    return c.json({ webhookSecret: secret });
  });

  router.post("/routines/:id/secret/revoke", async (c) => {
    const user = c.get("user");
    const routine = loadAccessible(c.req.param("id"), user.id);
    if (!routine) return jsonError(c, "NOT_FOUND", "Routine non trovata", 404);
    updateRoutine(db, {
      id: routine.id,
      patch: { webhookSecretHash: null },
      now: now(),
    });
    return c.json({ ok: true, hasWebhookSecret: false });
  });

  return router;
}

/**
 * Il webhook **pubblico**: `POST /api/hooks/:routineId/:secret`.
 *
 * Ordine dei rifiuti, prima di leggere il corpo: `404` se la routine non esiste o non è
 * webhook (non si rivela cosa c'è dietro un id), `401` se il segreto non torna, `413` se il
 * corpo supera 32 KiB. Un `200`/`202` significa **run in coda**, non run finito.
 *
 * Cosa **non** si fa: nessun corpo salvato in chiaro oltre il limite dei 4 KiB, nessun
 * segreto nei log (il path è redatto dal logger: il segreto sta nell'URL).
 */
export function createWebhookRoutes(deps: RoutineSchedulerDeps): Hono<AppEnv> {
  const db = deps.db;
  const router = new Hono<AppEnv>();
  const now = deps.now ?? (() => new Date());

  router.post("/hooks/:routineId/:secret", async (c) => {
    const routine = findRoutine(db, c.req.param("routineId"));
    if (!routine || routine.triggerKind !== "webhook") {
      return jsonError(c, "NOT_FOUND", "Rotta non trovata", 404);
    }
    if (!webhookSecretMatches(routine.webhookSecretHash, c.req.param("secret"))) {
      return jsonError(c, "UNAUTHENTICATED", "Firma non valida", 401);
    }

    const declared = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BODY_BYTES) {
      return jsonError(c, "VALIDATION", "Corpo troppo grande (massimo 32 KiB)", 413);
    }

    const raw = await c.req.text().catch(() => "");
    if (raw.length > MAX_WEBHOOK_BODY_BYTES) {
      return jsonError(c, "VALIDATION", "Corpo troppo grande (massimo 32 KiB)", 413);
    }

    const trimmed = raw.trim();
    const tooLarge = trimmed.length > MAX_ROUTINE_PAYLOAD_CHARS;

    if (tooLarge) {
      // Il run esiste comunque — lo storico non deve avere buchi — ma è `failed`.
      const runId = crypto.randomUUID();
      const created = createRun(db, {
        id: runId,
        routineId: routine.id,
        source: "webhook",
        payload: null,
        now: now(),
      });
      if (created.ok) {
        updateRun(db, {
          id: runId,
          patch: {
            status: "failed",
            errorCode: "PAYLOAD_TOO_LARGE",
            errorMessage: `Il corpo supera ${MAX_ROUTINE_PAYLOAD_CHARS} caratteri: nessun payload al modello.`,
            endedAt: now(),
          },
        });
      }
      return c.json({ runId, status: "failed", reason: "PAYLOAD_TOO_LARGE" }, 202);
    }

    const result = await enqueueRoutineRun({ ...deps, db }, {
      routine,
      source: "webhook",
      payload: trimmed.length > 0 ? trimmed : null,
    });

    if (!result.ok) {
      if (result.reason === "skipped-limit") {
        return c.json({ runId: result.runId, status: "cancelled" }, 202);
      }
      return jsonError(c, "INTERNAL", "Impossibile accodare il run", 500);
    }

    // La risposta non contiene il payload: un mittente non deve poter leggere indietro
    // quello che ha mandato (e il log non lo ha mai visto).
    return c.json({ runId: result.runId, status: "queued" }, 202);
  });

  return router;
}
