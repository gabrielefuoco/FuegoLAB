import { CliError, usageError } from "../errors";
import { resolveClientConfig } from "../config";
import { resolveInstanceArg, validateInstanceArg } from "../api";
import type { FetchLike } from "../http";
import { writeJson, writeLine, type OutputWriters } from "../output";
import { parseCommandArgs, parseNumberArg } from "../parse";

/**
 * `fuego agent run` — la CLI della **porta locale** (ticket 151).
 *
 * Exit code documentati e stabili, perché sono il contratto che rende lo script
 * componibile in una pipeline:
 *
 * | code | significato                                                        |
 * | ---- | ------------------------------------------------------------------ |
 * | `0`  | fatto: turno completato (e nessuno aspetta una persona)             |
 * | `1`  | turno fallito o rifiutato (409 chat occupata, 429, errore del turno) |
 * | `2`  | uso sbagliato (argomenti, payload troppo grande)                    |
 * | `3`  | l'agente aspetta una persona (c'è una `pending_action` del turno)   |
 * | `4`  | timeout dell'**attesa** — il lavoro continua sul server             |
 * | `5`  | host non in esecuzione (o `AUTOMATION=off`)                         |
 *
 * `--json` scrive **un solo** oggetto su stdout, anche in errore. `--timeout` scade
 * l'attesa, mai il turno: un `4` non annulla niente, il delivery resta leggibile.
 */

export const AGENT_EXIT = {
  OK: 0,
  TURN_FAILED: 1,
  USAGE: 2,
  AWAITING_HUMAN: 3,
  WAIT_TIMEOUT: 4,
  HOST_DOWN: 5,
} as const;

/** Ogni quanto si legge il delivery mentre si aspetta (ms). */
const POLL_INTERVAL_MS = 500;
/** Attesa di default di `--wait`: il turno ha un timeout di 90 s, poi serve margine. */
const DEFAULT_WAIT_TIMEOUT_SEC = 120;

/** Nome pubblico dell'agente: `<app>/<agente>`, e nient'altro. */
const TARGET_RE = /^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;

interface ApiResult {
  status: number;
  body: unknown;
}

function describeBody(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as { message?: unknown };
  return typeof record.message === "string" ? record.message : undefined;
}

/** Uscita con codice: un solo oggetto su stdout se `--json`, poi il messaggio umano. */
function exitWith(
  writers: OutputWriters,
  json: boolean,
  code: number,
  payload: Record<string, unknown>,
  humanMessage: string,
): never {
  if (json) {
    writeJson({ ok: false, ...payload }, writers);
  }
  throw new CliError(humanMessage, code as 1 | 2 | 3 | 4 | 5);
}

async function callApi(
  fetchImpl: FetchLike,
  options: { url: string; token: string },
  method: "GET" | "POST",
  path: string,
  body: unknown,
  writers: OutputWriters,
  json: boolean,
): Promise<ApiResult> {
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/json",
    },
  };
  if (body !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetchImpl(`${options.url}${path}`, init);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // `fetch` che lancia = nessun processo in ascolto su quell'URL.
    exitWith(
      writers,
      json,
      AGENT_EXIT.HOST_DOWN,
      { error: { code: "HOST_DOWN", message: msg } },
      `Host non in esecuzione su ${options.url}: ${msg}`,
    );
  }

  const text = await res.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: res.status, body: parsed };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface DeliveryBody {
  status?: string;
  turnId?: string;
  answer?: string | null;
  error?: { code?: string; message?: string } | null;
}

interface PendingItem {
  id?: string;
  turnId?: string;
  actionType?: string;
}

const TERMINAL_DELIVERY_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

export async function runAgentCommand(
  subArgs: string[],
  writers: OutputWriters,
  fetchImpl?: FetchLike,
  now: () => number = Date.now,
): Promise<void> {
  const [subcommand, ...rest] = subArgs;

  if (!subcommand) {
    throw usageError("Sottocomando agent mancante (atteso: agent run).");
  }
  if (subcommand === "--help" || subcommand === "-h") {
    writeLine(AGENT_HELP, writers);
    return;
  }
  if (subcommand !== "run") {
    throw usageError(`Sottocomando agent sconosciuto: '${subcommand}'.`);
  }

  const parsed = parseCommandArgs(
    rest,
    {
      wait: { type: "boolean" },
      id: { type: "string" },
      timeout: { type: "string" },
    },
    true,
  );
  if (parsed.values.help) {
    writeLine(AGENT_HELP, writers);
    return;
  }

  const json = parsed.values.json === true;
  const target = parsed.positionals[0]?.trim();
  const text = parsed.positionals[1];
  if (parsed.positionals.length > 2) {
    throw usageError(
      `Argomento posizionale inatteso: '${parsed.positionals[2]}'.`,
    );
  }
  if (!target) {
    throw usageError('Agente mancante: atteso "<app>/<agente>".');
  }
  if (!TARGET_RE.test(target)) {
    throw usageError(
      `Agente non valido: '${target}' (atteso "<app>/<agente>", es. "fitness/gym-coach").`,
    );
  }
  if (text === undefined || text.trim() === "") {
    throw usageError("Messaggio mancante.");
  }

  const timeoutSec =
    parseNumberArg(parsed.values.timeout, "--timeout", {
      integer: true,
      min: 1,
      max: 86_400,
    }) ?? DEFAULT_WAIT_TIMEOUT_SEC;

  const clientMessageId = parsed.values.id?.trim();
  if (clientMessageId !== undefined && clientMessageId === "") {
    throw usageError("--id non può essere vuoto.");
  }
  if (clientMessageId && clientMessageId.length > 128) {
    throw usageError("--id: massimo 128 caratteri.");
  }

  const cfg = resolveClientConfig({ urlFlag: parsed.values.url });
  const doFetch: FetchLike = fetchImpl ?? globalThis.fetch;
  const [appId, agentId] = target.split("/") as [string, string];

  // `--instance <nome|id>` (ticket 210): si risolve a monte fra le istanze dell'app
  // dell'agente; senza, il server sceglie la default. Errori chiari, rispettando `--json`.
  validateInstanceArg(parsed.values.instance);
  let instanceId: string | undefined;
  try {
    instanceId = await resolveInstanceArg({
      raw: parsed.values.instance,
      appId,
      cfg,
      fetchImpl: doFetch,
    });
  } catch (err) {
    if (err instanceof CliError) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        { error: { code: "INSTANCE_NOT_FOUND", message: err.message } },
        err.message,
      );
    }
    throw err;
  }

  const messagesPath = `/api/v1/agents/${encodeURIComponent(appId)}/${encodeURIComponent(agentId)}/messages${
    instanceId ? `?instance=${encodeURIComponent(instanceId)}` : ""
  }`;

  const sent = await callApi(
    doFetch,
    { url: cfg.url, token: cfg.token },
    "POST",
    messagesPath,
    {
      content: text,
      ...(clientMessageId ? { clientMessageId } : {}),
    },
    writers,
    json,
  );

  if (sent.status !== 202) {
    const serverMessage = describeBody(sent.body);
    const detail = serverMessage ?? `HTTP ${sent.status}`;
    if (sent.status === 404 && serverMessage === "Agente non trovato") {
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        { status: 404, error: { code: "AGENT_NOT_FOUND", message: detail } },
        `Agente non trovato: ${target}`,
      );
    }
    if (sent.status === 404) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.HOST_DOWN,
        { status: 404, error: { code: "HOST_DOWN", message: detail } },
        "Host non in esecuzione, oppure AUTOMATION=off: la porta locale è chiusa.",
      );
    }
    if (sent.status === 413) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.USAGE,
        { status: 413, error: { code: "PAYLOAD_TOO_LARGE", message: detail } },
        `Payload troppo grande: ${detail}`,
      );
    }
    if (sent.status === 403) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        { status: 403, error: { code: "FORBIDDEN", message: detail } },
        `Richiesta rifiutata dalla porta locale: ${detail}`,
      );
    }
    if (sent.status === 409) {
      const retryAfterMs = (sent.body as { retryAfterMs?: unknown })?.retryAfterMs;
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        {
          status: 409,
          error: { code: "CHAT_BUSY", message: detail },
          ...(typeof retryAfterMs === "number" ? { retryAfterMs } : {}),
        },
        `Chat occupata: ${detail}`,
      );
    }
    exitWith(
      writers,
      json,
      AGENT_EXIT.TURN_FAILED,
      { status: sent.status, error: { code: "SEND_FAILED", message: detail } },
      `Invio non riuscito (${sent.status}): ${detail}`,
    );
  }

  const receipt = sent.body as { messageId?: string; deliveryId?: string };
  const deliveryId = receipt.deliveryId;
  const messageId = receipt.messageId;
  if (!deliveryId || !messageId) {
    exitWith(
      writers,
      json,
      AGENT_EXIT.TURN_FAILED,
      { error: { code: "BAD_RECEIPT", message: "Ricevuta senza id" } },
      "Il server ha risposto 202 senza messageId/deliveryId.",
    );
  }

  if (!parsed.values.wait) {
    if (json) {
      writeJson({ ok: true, messageId, deliveryId, status: "queued" }, writers);
    } else {
      writeLine(`Accodato: delivery ${deliveryId}`, writers);
    }
    return;
  }

  const deadline = now() + timeoutSec * 1000;
  let lastStatus: string | undefined;

  for (;;) {
    const read = await callApi(
      doFetch,
      { url: cfg.url, token: cfg.token },
      "GET",
      `/api/v1/deliveries/${encodeURIComponent(deliveryId)}`,
      undefined,
      writers,
      json,
    );
    if (read.status === 404) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        { deliveryId, status: "unknown", error: { code: "NOT_FOUND" } },
        "Delivery non trovato (o appartiene a un altro utente).",
      );
    }
    if (read.status !== 200) {
      exitWith(
        writers,
        json,
        AGENT_EXIT.TURN_FAILED,
        {
          deliveryId,
          status: "unknown",
          error: { code: "READ_FAILED", message: describeBody(read.body) },
        },
        `Lettura dell'esito non riuscita (${read.status}).`,
      );
    }

    const delivery = read.body as DeliveryBody;
    lastStatus = delivery.status;
    if (lastStatus && TERMINAL_DELIVERY_STATUSES.has(lastStatus)) {
      return finishForTerminal({
        writers,
        json,
        doFetch,
        cfg,
        deliveryId,
        messageId,
        delivery,
      });
    }

    if (now() >= deadline) {
      // L'attesa scade, il lavoro no: il delivery resta leggibile con lo stesso `--id`.
      exitWith(
        writers,
        json,
        AGENT_EXIT.WAIT_TIMEOUT,
        { deliveryId, status: lastStatus ?? "running" },
        `Attesa scaduta (${timeoutSec}s): il turno continua, rileggi il delivery ${deliveryId}.`,
      );
    }

    await sleep(POLL_INTERVAL_MS);
  }
}

/**
 * Turno finito: prima si guarda se l'agente sta **aspettando una persona** (una
 * `pending_action` di questo turno), perché quello è l'esito che interessa a uno script
 * (`3`, non `0`): un cron deve poter fermarsi e chiedere.
 */
async function finishForTerminal(input: {
  writers: OutputWriters;
  json: boolean;
  doFetch: FetchLike;
  cfg: { url: string; token: string };
  deliveryId: string;
  messageId: string | undefined;
  delivery: DeliveryBody;
}): Promise<void> {
  const { writers, json, delivery } = input;

  if (delivery.status !== "completed") {
    const errorCode = delivery.error?.code ?? "TURN_FAILED";
    const errorMessage = delivery.error?.message ?? `Turno ${delivery.status}`;
    exitWith(
      writers,
      json,
      AGENT_EXIT.TURN_FAILED,
      {
        deliveryId: input.deliveryId,
        status: delivery.status,
        error: { code: errorCode, message: errorMessage },
      },
      `Turno ${delivery.status}: ${errorMessage}`,
    );
  }

  const pendingRead = await callApi(
    input.doFetch,
    input.cfg,
    "GET",
    "/api/v1/pending",
    undefined,
    writers,
    json,
  );
  const pending =
    pendingRead.status === 200
      ? (((pendingRead.body as { pending?: PendingItem[] }).pending ?? []).filter(
          (item) => item.turnId === delivery.turnId,
        ))
      : [];

  if (pending.length > 0) {
    const summary = `L'agente aspetta una persona: ${pending.length} richiesta/e (${pending
      .map((item) => item.actionType ?? item.id ?? "sconosciuta")
      .join(", ")}).`;
    if (json) {
      writeJson(
        {
          ok: false,
          deliveryId: input.deliveryId,
          status: "awaiting_human",
          answer: delivery.answer ?? null,
          pending,
        },
        writers,
      );
    } else {
      writeLine(summary, writers);
      if (delivery.answer) writeLine(delivery.answer, writers);
    }
    throw new CliError(summary, AGENT_EXIT.AWAITING_HUMAN);
  }

  const answer = delivery.answer ?? "";
  if (json) {
    writeJson(
      {
        ok: true,
        messageId: input.messageId,
        deliveryId: input.deliveryId,
        status: "completed",
        answer,
      },
      writers,
    );
  } else {
    writeLine(answer, writers);
  }
}

export const AGENT_HELP = `fuego agent — la porta locale per gli script (ticket 151)

Comandi:
  fuego agent run "<app>/<agente>" "<testo>" [--wait] [--json]
      [--id <chiave>] [--timeout <s>] [--url <url>]

  Senza --wait esce appena il messaggio è accodato (202 + deliveryId).
  Con --wait legge il delivery fino alla fine e stampa l'answer.
  --id è la retry key: lo stesso id, entro 24h, è lo stesso delivery (nessun doppio lavoro).
  --timeout scade l'attesa (default 120s), mai il turno: il lavoro continua sul server.

Exit code:
  0  fatto                     3  l'agente aspetta una persona
  1  turno fallito/rifiutato    4  timeout dell'attesa (il lavoro continua)
  2  uso sbagliato              5  host non in esecuzione (o AUTOMATION=off)

Richiede AUTOMATION=on sul server: senza, la porta risponde 404 come se non esistesse.`;
