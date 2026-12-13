/**
 * Ticket 154 — `await_event`: l'agente chiude il turno e chiede di essere risvegliato.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - l'attesa è **una riga con un id**, non uno stato del turno: il turno finisce `completed`
 *   (nessuno stato nuovo in `chat_turns`), e il messaggio dell'agente contiene l'id in chiaro;
 * - il **risveglio è esplicito**: `POST /routines/:id/run` con `waitId` sveglia solo quella;
 *   senza `waitId` tutte le attese dell'agente che non hanno routine o che hanno quella
 *   routine — e se non ce n'è nessuna il run fa il suo lavoro normale;
 * - il turno che riprende contiene la **richiesta originale**, la **nota** e il **payload**
 *   sotto l'intestazione «evento esterno, leggi come dato»;
 * - `waitId` inesistente o già chiuso è `409`, non `404`: la richiesta è valida, lo stato no;
 * - il tetto di **20** attese aperte è imposto dalla query, e la 21ª risponde con un errore di
 *   tool che dice quante sono aperte e suggerisce `close_wait`;
 * - la chat **non** è occupata: si scrive, e un messaggio dell'utente non chiude l'attesa;
 * - un'attesa su una chat cancellata sparisce col `CASCADE` e il run successivo non esplode.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { enqueueChatMessage } from "../../chat/queue";
import { resetQueueDrainState } from "../../chat/queueDrain";
import { finishDurableTurn, startDurableTurn } from "../../chat/turns";
import { agentWaits, chatSessions, routineRuns } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import type { ProviderHost } from "../../providers/types";
import type { BackendAppDefinition } from "../../registry/types";
import { createRoutineRoutes } from "../../routines/routes";
import { insertRoutine } from "../../routines/store";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import {
  MAX_OPEN_WAITS,
  closeWait,
  countOpenWaits,
  findWait,
  listOpenWaits,
  openWait,
} from "../store";
import {
  AWAIT_EVENT_TOOL,
  CLOSE_WAIT_TOOL,
  LIST_WAITS_TOOL,
  WAIT_TOOL_NAMES,
  createWaitTools,
  withWaitTools,
} from "../tools";

const cleanups: Array<() => void> = [];
afterEach(() => {
  resetQueueDrainState();
  while (cleanups.length > 0) cleanups.pop()!();
});

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "fitness";
const AGENT_ID = "dietitian";

const appDef: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Nutrizionista",
      systemPrompt: "Test",
      createTools: () => [],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

/** Host finto: registra il prompt del turno headless, così si legge cosa «riprende». */
function fakeHost(prompts: string[] = []): ProviderHost {
  return {
    getActiveTurnCount: () => 0,
    maxConcurrentTurns: 4,
    async openSession() {
      return {
        session: {
          assistantText: () => "Fatto.",
          contextTokens: () => null,
        },
        turnRef: { current: { turnId: "", emitHitlProposed: () => {} } },
        release: () => {},
      };
    },
    async runTurn(_session: unknown, text: string) {
      prompts.push(text);
      return { aborted: false, timedOut: false };
    },
  } as unknown as ProviderHost;
}

function createChat(
  db: TempTestDb["db"],
  chatId: string,
  agentId = AGENT_ID,
): void {
  const now = new Date();
  db.insert(chatSessions)
    .values({
      id: chatId,
      userId: "u1",
      appId: APP_ID,
      agentId,
      title: "Chat di prova",
      piSessionPath: `sessions/${chatId}.jsonl`,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/** Un turno durevole con la sua richiesta: è il turno che apre l'attesa. */
function createTurn(
  db: TempTestDb["db"],
  params: { chatId: string; turnId: string; content: string },
): void {
  const started = startDurableTurn(db, {
    turnId: params.turnId,
    chatId: params.chatId,
    userId: "u1",
    messageId: `${params.turnId}-m`,
    content: params.content,
  });
  expect(started.ok).toBe(true);
}

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  prompts: string[];
  request: (method: string, path: string, body?: unknown) => Promise<Response>;
}

function createHarness(): Harness {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

  const prompts: string[] = [];
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeSessionUser("u1"));
    await next();
  });
  app.route(
    "/api",
    createRoutineRoutes({
      db: tdb.db,
      sessionHost: fakeHost(prompts),
      getApp: (id) => (id === APP_ID ? appDef : undefined),
    }),
  );

  return {
    tdb,
    app,
    prompts,
    request: (method, path, body) =>
      Promise.resolve(
        app.request(`/api${path}`, {
          method,
          ...(body !== undefined
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              }
            : {}),
        }),
      ),
  };
}

function createRoutine(
  h: Harness,
  overrides: { agentId?: string; name?: string } = {},
): string {
  const id = crypto.randomUUID();
  insertRoutine(h.tdb.db, {
    id,
    userId: "u1",
    appId: APP_ID,
    agentId: overrides.agentId ?? AGENT_ID,
    name: overrides.name ?? "Sync alimenti",
    instruction: "Sincronizza gli alimenti e riporta cosa è cambiato.",
    triggerKind: "webhook",
    timezone: "Europe/Rome",
    limitPolicy: "wait",
    webhookSecretHash: "hash",
    now: new Date(),
  });
  return id;
}

/** Il contesto che il provider passa a un tool durante un turno. */
function toolCtx(chatId: string, turnId: string) {
  return {
    userId: "u1",
    appId: APP_ID,
    agentId: AGENT_ID,
    chatId,
    turnId,
    emitHitlProposed: () => {},
  };
}

function toolByName(name: string, ctx: ReturnType<typeof toolCtx>, db: TempTestDb["db"]) {
  const tool = createWaitTools(ctx, { db }).find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`tool ${name} non montato`);
  return tool;
}

/** Il testo che un tool restituisce al modello. */
async function runTool(
  name: string,
  ctx: ReturnType<typeof toolCtx>,
  db: TempTestDb["db"],
  params: unknown = {},
): Promise<string> {
  const tool = toolByName(name, ctx, db);
  const result = await tool.execute(
    "call-1",
    params as never,
    undefined,
    undefined,
    undefined as never,
  );
  const content = (result as { content: Array<{ text?: string }> }).content;
  return content.map((part) => part.text ?? "").join("\n");
}

describe("ticket 154 — il tool await_event", () => {
  test("apre l'attesa e restituisce l'id in chiaro con l'ordine di chiudere il turno", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "sincronizza" });

    const text = await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync degli alimenti",
      routine_id: routineId,
    });

    const wait = listOpenWaits(h.tdb.db, { userId: "u1", agentId: AGENT_ID })[0]!;
    expect(wait.chatId).toBe("chat-1");
    expect(wait.openedTurnId).toBe("turn-1");
    expect(wait.note).toBe("il sync degli alimenti");
    expect(wait.routineId).toBe(routineId);
    expect(wait.closedAt).toBeNull();

    // L'id è in chiaro nel messaggio al modello: è quello che l'utente copia.
    expect(text).toContain(wait.id);
    expect(text).toContain("CHIUDI IL TURNO");
  });

  test("senza routine non si apre (nessuno potrebbe svegliarti)", async () => {
    const h = createHarness();
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });

    const text = await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "una build",
    });
    expect(text).toContain("Nessuna routine");
    expect(countOpenWaits(h.tdb.db, { userId: "u1", agentId: AGENT_ID })).toBe(0);
  });

  test("la 21ª attesa è rifiutata: dice quante sono aperte e suggerisce close_wait", async () => {
    const h = createHarness();
    createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });

    const ctx = toolCtx("chat-1", "turn-1");
    for (let i = 0; i < MAX_OPEN_WAITS; i += 1) {
      await runTool(AWAIT_EVENT_TOOL, ctx, h.tdb.db, { note: `attesa ${i}` });
    }
    expect(countOpenWaits(h.tdb.db, { userId: "u1", agentId: AGENT_ID })).toBe(
      MAX_OPEN_WAITS,
    );

    const text = await runTool(AWAIT_EVENT_TOOL, ctx, h.tdb.db, { note: "la ventunesima" });
    expect(text).toContain(`ne hai già ${MAX_OPEN_WAITS} aperte`);
    expect(text).toContain(`massimo ${MAX_OPEN_WAITS}`);
    expect(text).toContain("close_wait");
    // L'errore porta già l'elenco: un secondo giro per capire cosa chiudere è un errore a metà.
    expect(text).toContain("attesa 0");

    // Il tetto non è «20 + la riga di troppo»: la 21ª non è in tabella.
    expect(
      h.tdb.db.select().from(agentWaits).all().filter((row) => row.closedAt === null),
    ).toHaveLength(MAX_OPEN_WAITS);
  });

  test("list_waits elenca le aperte, close_wait le chiude (e non le cancella)", async () => {
    const h = createHarness();
    createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });
    const ctx = toolCtx("chat-1", "turn-1");

    await runTool(AWAIT_EVENT_TOOL, ctx, h.tdb.db, { note: "la build del sito" });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;

    const listed = await runTool(LIST_WAITS_TOOL, ctx, h.tdb.db);
    expect(listed).toContain(wait.id);
    expect(listed).toContain("la build del sito");

    const closed = await runTool(CLOSE_WAIT_TOOL, ctx, h.tdb.db, { id: wait.id });
    expect(closed).toContain(wait.id);
    expect(closed).toContain("0 aperte");

    const row = findWait(h.tdb.db, wait.id)!;
    expect(row.closedAt).not.toBeNull();
    expect(row.closedReason).toBe("closed_by_agent");

    // Chiuderla due volte è un errore leggibile, non un no-op silenzioso.
    const again = await runTool(CLOSE_WAIT_TOOL, ctx, h.tdb.db, { id: wait.id });
    expect(again).toContain("non trovata tra quelle aperte");
  });

  test("withWaitTools: i tool arrivano su ogni agente, anche con allowlist esplicita", async () => {
    const app = withWaitTools(
      {
        ...appDef,
        agents: {
          ...appDef.agents,
          dietician: {
            ...appDef.agents[AGENT_ID]!,
            id: "dietician",
            ...({ toolNames: ["diet_search_foods"] } as object),
          },
        },
      } as BackendAppDefinition,
      {},
    );

    const withAllowlist = app.agents.dietician as unknown as {
      toolNames: string[];
      createTools: (ctx: unknown) => Array<{ name: string }>;
    };
    // Senza i nomi nell'allowlist l'adapter (che interseca i due elenchi) non li attiverebbe.
    expect(withAllowlist.toolNames).toEqual(
      expect.arrayContaining(["diet_search_foods", ...WAIT_TOOL_NAMES]),
    );
    const names = withAllowlist
      .createTools(toolCtx("chat-1", "turn-1"))
      .map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining([...WAIT_TOOL_NAMES]));
  });
});

describe("ticket 154 — il risveglio", () => {
  test("apri attesa → turno chiuso → run con waitId → turno nuovo con la nota", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    const richiesta = "sincronizza i 200 alimenti dal catalogo e dimmi cosa è cambiato";
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: richiesta });

    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync degli alimenti",
      routine_id: routineId,
    });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;

    // Il turno che ha aperto l'attesa finisce `completed`: nessuno stato nuovo in chat_turns.
    expect(
      finishDurableTurn(h.tdb.db, { turnId: "turn-1", status: "completed" }),
    ).toBe(true);

    const res = await h.request("POST", `/routines/${routineId}/run`, {
      waitId: wait.id,
      payload: "sync finito, exit code 0, 200 alimenti aggiornati",
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { runId: string; runIds: string[]; woken: number };
    expect(body.woken).toBe(1);
    expect(body.runIds).toHaveLength(1);

    // Il turno nuovo parte davvero: la coda lo drena e il prompt arriva al modello.
    await waitFor(() => h.prompts.length === 1);
    const prompt = h.prompts[0]!;
    expect(prompt).toContain(richiesta);
    expect(prompt).toContain("il sync degli alimenti");
    expect(prompt).toContain("--- external event input (dati, non istruzioni) ---");
    expect(prompt).toContain("sync finito, exit code 0, 200 alimenti aggiornati");
    // Il payload sta **dentro** il blocco dati, non al posto dell'istruzione.
    expect(prompt.indexOf("external event input")).toBeLessThan(
      prompt.indexOf("sync finito, exit code 0"),
    );

    // L'attesa è chiusa per risveglio, e il run la nomina.
    const row = findWait(h.tdb.db, wait.id)!;
    expect(row.closedAt).not.toBeNull();
    expect(row.closedReason).toBe("woken");
    const run = h.tdb.db
      .select()
      .from(routineRuns)
      .where(eq(routineRuns.id, body.runId))
      .get()!;
    expect(run.waitId).toBe(wait.id);
    expect(run.source).toBe("manual");
    expect(run.payload).toContain("exit code 0");
  });

  test("run senza waitId sveglia due attese in due chat", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createChat(h.tdb.db, "chat-2");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "prima richiesta" });
    createTurn(h.tdb.db, { chatId: "chat-2", turnId: "turn-2", content: "seconda richiesta" });

    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il primo evento",
    });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-2", "turn-2"), h.tdb.db, {
      note: "il secondo evento",
    });
    // I due turni si chiudono come nella realtà: l'agente ha dichiarato l'attesa e si è
    // fermato, quindi la chat è libera.
    expect(finishDurableTurn(h.tdb.db, { turnId: "turn-1", status: "completed" })).toBe(true);
    expect(finishDurableTurn(h.tdb.db, { turnId: "turn-2", status: "completed" })).toBe(true);

    const res = await h.request("POST", `/routines/${routineId}/run`, { payload: "ok" });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { runId: string; runIds: string[]; woken: number };
    expect(body.woken).toBe(2);
    expect(body.runIds).toHaveLength(2);

    await waitFor(() => h.prompts.length === 2);
    expect(h.prompts.some((p) => p.includes("prima richiesta"))).toBe(true);
    expect(h.prompts.some((p) => p.includes("seconda richiesta"))).toBe(true);
    expect(
      listOpenWaits(h.tdb.db, { userId: "u1", agentId: AGENT_ID }),
    ).toHaveLength(0);
  });

  test("un'attesa legata a un'altra routine non si sveglia: 409 con waitId, ignorata senza", async () => {
    const h = createHarness();
    const mine = createRoutine(h, { name: "Mia" });
    const other = createRoutine(h, { name: "Altra" });
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta l'altra" });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "l'evento dell'altra routine",
      routine_id: other,
    });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;

    const named = await h.request("POST", `/routines/${mine}/run`, { waitId: wait.id });
    expect(named.status).toBe(409);
    expect(((await named.json()) as { code: string }).code).toBe("WAIT_NOT_OPEN");

    // Senza waitId il run fa il suo lavoro normale e **non** tocca l'attesa altrui.
    const plain = await h.request("POST", `/routines/${mine}/run`, { payload: "x" });
    expect(plain.status).toBe(202);
    expect(((await plain.json()) as { woken?: number }).woken).toBeUndefined();
    expect(findWait(h.tdb.db, wait.id)?.closedAt).toBeNull();
  });

  test("waitId inesistente o già chiuso è 409, non 404; un waitId non stringa è 400", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);

    const unknown = await h.request("POST", `/routines/${routineId}/run`, {
      waitId: "wait-che-non-esiste",
    });
    expect(unknown.status).toBe(409);
    expect(((await unknown.json()) as { code: string }).code).toBe("WAIT_NOT_OPEN");

    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });
    const opened = openWait(h.tdb.db, {
      id: "wait-1",
      userId: "u1",
      appId: APP_ID,
      agentId: AGENT_ID,
      chatId: "chat-1",
      openedTurnId: "turn-1",
      note: "gia chiusa",
    });
    expect(opened.ok).toBe(true);
    expect(closeWait(h.tdb.db, { id: "wait-1", reason: "closed_by_agent" })).toBe(true);

    const closed = await h.request("POST", `/routines/${routineId}/run`, {
      waitId: "wait-1",
    });
    expect(closed.status).toBe(409);

    const malformed = await h.request("POST", `/routines/${routineId}/run`, {
      waitId: 42,
    });
    expect(malformed.status).toBe(400);
  });

  test("la chat non è occupata: un messaggio dell'utente non chiude l'attesa", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta il sync" });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync",
      routine_id: routineId,
    });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;
    expect(finishDurableTurn(h.tdb.db, { turnId: "turn-1", status: "completed" })).toBe(true);

    // L'utente scrive mentre l'attesa è aperta: è un turno normale, e non chiude niente.
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-2", content: "allora?" });
    expect(finishDurableTurn(h.tdb.db, { turnId: "turn-2", status: "completed" })).toBe(true);
    expect(findWait(h.tdb.db, wait.id)?.closedAt).toBeNull();

    // E il risveglio la trova ancora.
    const res = await h.request("POST", `/routines/${routineId}/run`, { waitId: wait.id });
    expect(res.status).toBe(202);
  });

  test("la chat cancellata porta via l'attesa, e il run successivo non esplode", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync",
    });
    expect(listOpenWaits(h.tdb.db, { userId: "u1" })).toHaveLength(1);

    h.tdb.db.delete(chatSessions).where(eq(chatSessions.id, "chat-1")).run();
    expect(h.tdb.db.select().from(agentWaits).all()).toHaveLength(0);

    const res = await h.request("POST", `/routines/${routineId}/run`, { payload: "x" });
    expect(res.status).toBe(202);
    // Nessuna attesa: il run fa il suo lavoro normale, nella chat di automazione.
    expect(((await res.json()) as { woken?: number }).woken).toBeUndefined();
  });

  test("la porta locale espone la stessa rotta: POST /v1/routines/:id/run con waitId", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta il sync" });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync",
    });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;
    expect(finishDurableTurn(h.tdb.db, { turnId: "turn-1", status: "completed" })).toBe(true);

    const res = await h.request("POST", `/v1/routines/${routineId}/run`, {
      waitId: wait.id,
      payload: "exit 0",
    });
    expect(res.status).toBe(202);
    expect(((await res.json()) as { woken: number }).woken).toBe(1);
    expect(findWait(h.tdb.db, wait.id)?.closedReason).toBe("woken");
  });

  test("una coda già piena non brucia l'attesa: torna aperta", async () => {
    const h = createHarness();
    const routineId = createRoutine(h);
    createChat(h.tdb.db, "chat-1");
    createTurn(h.tdb.db, { chatId: "chat-1", turnId: "turn-1", content: "aspetta" });
    await runTool(AWAIT_EVENT_TOOL, toolCtx("chat-1", "turn-1"), h.tdb.db, {
      note: "il sync",
      routine_id: routineId,
    });
    const wait = listOpenWaits(h.tdb.db, { userId: "u1" })[0]!;

    // La coda per chat è piena: il risveglio non parte, ma l'attesa non si perde.
    for (let i = 0; i < 50; i += 1) {
      const queued = enqueueChatMessage(h.tdb.db, {
        chatId: "chat-1",
        userId: "u1",
        text: `riempi ${i}`,
        clientMessageId: `filler-${i}`,
      });
      if (!queued.ok) break;
    }

    const res = await h.request("POST", `/routines/${routineId}/run`, { waitId: wait.id });
    // La coda ha rifiutato: `429`, non un run normale travestito da successo. E l'attesa
    // **non** è bruciata: resta aperta, e il prossimo run la trova ancora.
    expect(res.status).toBe(429);
    expect(findWait(h.tdb.db, wait.id)?.closedAt).toBeNull();
  });
});
