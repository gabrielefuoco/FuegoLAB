/**
 * Ticket 216 — slave in background: il nucleo.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - il master spawna uno slave con un brief; lo slave è una **sessione isolata** (stesso
 *   workspace e stessi tool del master, tranne i tool slave, `effort` = thinkingLevel,
 *   default `low`) che lavora in background;
 * - il brief sta in un file (`slaves/<runId>.brief.md`), il report in `slaves/<runId>.md`;
 * - `slave_done` (o `slave_ask`) accoda un messaggio nella chat del master e lo **risveglia**
 *   via coda/waits; il messaggio è durevole (se la chat è occupata aspetta in `chat_queue`);
 * - `slave_show` dà il report, `slave_check` drena la mailbox, `slave_wait` blocca una volta;
 * - i limiti (paralleli, cap del report) sono applicati con errori chiari; niente ricorsione;
 * - i tool slave sono nella tool policy: un agente li ha solo se li dichiara.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import { resetQueueDrainState, drainChatQueue } from "../../chat/queueDrain";
import { finishDurableTurn, startDurableTurn } from "../../chat/turns";
import { agentWaits, chatQueue, chatSessions } from "../../db/schema";
import { PiSessionHost } from "../../pi/sessionHost";
import { resolveAgentToolPolicy } from "../../pi/toolPolicy";
import type { SessionFactory, SessionFactoryInput } from "../../providers/pi/adapter";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
  CustomToolDefinition,
  ToolContext,
} from "../../registry/types";
import { FakeAgentSession, fakeTextDeltaEvent } from "../../testing/pi";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { withWaitTools } from "../../waits/tools";
import { workspaceDirFor, slaveBriefPath, slaveReportPath } from "../../workspace/paths";
import { DEFAULT_MAX_SLAVES } from "../protocol";
import { SlaveService } from "../service";
import { withSlaveTools } from "../tools";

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

const APP_ID = "demo";
const MASTER_AGENT = "master";
const PLAIN_AGENT = "plain";
const CHAT_ID = "chat-1";

type ToolResult = { content: Array<{ type: string; text?: string }> };

/** I tool del SDK hanno `execute` tipizzato per il modello: nei test lo si chiama diretto. */
async function execTool(tool: CustomToolDefinition, params: unknown): Promise<string> {
  const runner = tool as unknown as {
    execute: (id: string, p: unknown) => Promise<ToolResult>;
  };
  const result = await runner.execute("call-test", params);
  return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
}

interface HarnessOptions {
  maxSlaves?: number;
  maxReportBytes?: number;
  /**
   * Se assente, il turno dello slave resta appeso (hangUntilAbort): lo slave è "al lavoro"
   * finché il test non chiama `slave_done`/`slave_release`. Se presente, è il copione del
   * modello finto: riceve il prompt del turno e chiama i tool worker che servono.
   */
  slaveScript?: (ctx: {
    input: SessionFactoryInput;
    text: string;
    callTool: (name: string, params: unknown) => Promise<string>;
  }) => void | Promise<void>;
}

interface Harness {
  tdb: TempTestDb;
  dataDir: string;
  sessionHost: PiSessionHost;
  service: SlaveService;
  app: BackendAppDefinition;
  /** I prompt arrivati alle sessioni del master (i risvegli compaiono qui). */
  masterPrompts: string[];
  /** Le sessioni slave create, con il loro input di apertura. */
  slaveSessions: Array<{ input: SessionFactoryInput; session: FakeAgentSession }>;
  slavePrompts: string[];
  usageLines: string[];
  masterCtx: () => ToolContext;
  callMaster: (name: string, params: unknown) => Promise<string>;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slaves-data-"));
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values({
      id: CHAT_ID,
      userId: "u1",
      appId: APP_ID,
      agentId: MASTER_AGENT,
      title: "Chat del master",
      piSessionPath: `sessions/${CHAT_ID}.jsonl`,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const masterPrompts: string[] = [];
  const slavePrompts: string[] = [];
  const slaveSessions: Array<{ input: SessionFactoryInput; session: FakeAgentSession }> = [];

  const sessionFactory: SessionFactory = async (input) => {
    if (input.subagent) {
      const callTool = async (name: string, params: unknown): Promise<string> => {
        const tool = input.customTools.find((candidate) => candidate.name === name);
        if (!tool) throw new Error(`tool worker "${name}" non montato sullo slave`);
        return execTool(tool, params);
      };
      let session: FakeAgentSession;
      if (options.slaveScript) {
        const script = options.slaveScript;
        // Il copione vale per **ogni** turno dello slave (primo, risposta del master, …).
        session = new FakeAgentSession({
          activeToolNames: input.allowedToolNames,
          onPrompt: async (ctx) => {
            slavePrompts.push(ctx.text);
            await script({ input, text: ctx.text, callTool });
            // Testo finale del "modello" finto: è il fallback del report se manca.
            ctx.emit(fakeTextDeltaEvent("testo finale dello slave"));
          },
        });
      } else {
        session = new FakeAgentSession({ activeToolNames: input.allowedToolNames });
        session.enqueueTurn({
          hangUntilAbort: true,
          onPrompt: (ctx) => {
            slavePrompts.push(ctx.text);
          },
        });
      }
      slaveSessions.push({ input, session });
      return session;
    }
    return new FakeAgentSession({
      activeToolNames: input.allowedToolNames,
      events: [fakeTextDeltaEvent("ok")],
      onPrompt: (ctx) => {
        masterPrompts.push(ctx.text);
      },
    });
  };

  const sessionHost = new PiSessionHost({
    dataDir,
    agentDir: path.join(dataDir, "pi-home"),
    sandboxDir: path.join(dataDir, "sandbox"),
    turnTimeoutMs: 5_000,
    sessionFactory,
  });
  cleanups.push(() => sessionHost.disposeAll());

  const pingTool: BackendAgentDefinition["createTools"] = (ctx) => [
    {
      name: "ping_tool",
      label: "Ping",
      description: "Tool del plugin di prova",
      parameters: Type.Object({ x: Type.String() }),
      execute: async (_id: string, params: { x: string }) => ({
        content: [{ type: "text" as const, text: `pong:${params.x}:${ctx.turnId}` }],
        details: {},
      }),
    },
  ];

  const appDef: BackendAppDefinition = {
    id: APP_ID,
    agents: {
      [MASTER_AGENT]: {
        id: MASTER_AGENT,
        name: "Master",
        systemPrompt: "Sei il master.",
        thinkingLevel: "high",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        policy: { slaveTools: true },
        createTools: pingTool,
      },
      [PLAIN_AGENT]: {
        id: PLAIN_AGENT,
        name: "Semplice",
        systemPrompt: "Sei un agente senza delega.",
        toolbox: { workspace: true, sandbox: false, skills: "readonly" },
        createTools: pingTool,
      },
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };

  const usageLines: string[] = [];
  let app: BackendAppDefinition;
  const service = new SlaveService({
    db: tdb.db,
    sessionHost,
    getApp: (id) => (id === APP_ID ? app : undefined),
    dataDir,
    now: () => new Date(),
    ...(options.maxSlaves !== undefined ? { maxSlaves: options.maxSlaves } : {}),
    ...(options.maxReportBytes !== undefined
      ? { maxReportBytes: options.maxReportBytes }
      : {}),
    writeUsage: (line) => usageLines.push(line),
  });
  app = withWaitTools(withSlaveTools(appDef, { service }), { db: tdb.db });

  const masterCtx = (): ToolContext => ({
    userId: "u1",
    appId: APP_ID,
    agentId: MASTER_AGENT,
    chatId: CHAT_ID,
    turnId: "turn-master",
    emitHitlProposed: () => {},
  });

  const callMaster = async (name: string, params: unknown): Promise<string> => {
    const tools = app.agents[MASTER_AGENT]!.createTools(masterCtx());
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`tool master "${name}" non montato`);
    return execTool(tool, params);
  };

  return {
    tdb,
    dataDir,
    sessionHost,
    service,
    app,
    masterPrompts,
    slaveSessions,
    slavePrompts,
    usageLines,
    masterCtx,
    callMaster,
  };
}

function workerTool(input: SessionFactoryInput, name: string): CustomToolDefinition {
  const tool = input.customTools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`tool worker "${name}" non montato sullo slave`);
  return tool;
}

describe("slave in background: il nucleo (ticket 216)", () => {
  test("spawn → sessione isolata in background → report → done risveglia il master → slave_show dà il report", async () => {
    const h = createHarness();
    const spawnText = await h.callMaster("slave_spawn", {
      name: "ricerca",
      brief: "Trova tre ristoranti vicino a Cosenza. Riporta nome e indirizzo in YAML.",
    });
    expect(spawnText).toContain('Slave "ricerca" avviato in background');
    expect(spawnText).toContain("agent pi, effort low");

    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const runId = slave.input.subagent!.runId;
    const ws = workspaceDirFor(`legacy-u1-${MASTER_AGENT}`, h.dataDir);

    // Il brief è un file nel workspace, e il prompt dello slave lo nomina.
    await waitFor(() => h.slavePrompts.length === 1);
    expect(h.slavePrompts[0]).toContain("Trova tre ristoranti vicino a Cosenza");
    expect(h.slavePrompts[0]).toContain(`slaves/${runId}.md`);
    const briefPath = slaveBriefPath(ws, runId);
    expect(fs.existsSync(briefPath)).toBe(true);
    expect(fs.readFileSync(briefPath, "utf8")).toContain("Trova tre ristoranti");

    // Eredita il master: stesso workspace, tool del plugin, niente tool slave (ricorsione).
    expect(slave.input.workspaceDir).toBe(ws);
    expect(slave.input.allowedToolNames).toContain("ping_tool");
    expect(slave.input.allowedToolNames).toContain("slave_done");
    expect(slave.input.allowedToolNames).toContain("slave_progress");
    expect(slave.input.allowedToolNames).not.toContain("slave_spawn");
    expect(slave.input.allowedToolNames).not.toContain("slave_release");
    expect(slave.input.agent.thinkingLevel).toBe("low");
    expect(slave.input.agent.policy?.slaveTools).toBe(false);
    // Lo slave può scrivere il report in `slaves/`.
    expect(slave.input.agent.policy?.writableDirs).toContain("slaves");

    // Lo slave scrive il report (come farebbe col tool `write`) e chiude con slave_done.
    const reportPath = slaveReportPath(ws, runId);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(
      reportPath,
      "# Report\n\n- nome: Trattoria X\n  voto: 4.5\n- nome: Osteria Y\n  voto: 4.2\n",
      "utf8",
    );
    const doneText = await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body: "3 ristoranti trovati",
    });
    expect(doneText).toContain("Report chiuso (succeeded)");

    // Il done accoda un messaggio nella chat del master e lo risveglia: un turno nuovo parte.
    await waitFor(() => h.masterPrompts.length === 1);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain('[slave] Il tuo slave "ricerca"');
    expect(wake).toContain("succeeded");
    expect(wake).toContain("3 ristoranti trovati");
    expect(wake).toContain(`slaves/${runId}.md`);

    // slave_show dà stato e report completo; il report su disco è intatto.
    const shown = await h.callMaster("slave_show", { name: "ricerca" });
    expect(shown).toContain("stato: succeeded");
    expect(shown).toContain("Trattoria X");
    expect(shown).toContain("Osteria Y");
    expect(fs.readFileSync(reportPath, "utf8")).toContain("Trattoria X");

    // La riga in `agent_waits` è stata chiusa dal done (risveglio).
    const waits = h.tdb.db
      .select()
      .from(agentWaits)
      .where(eq(agentWaits.chatId, CHAT_ID))
      .all();
    expect(waits.length).toBe(1);
    expect(waits[0]!.closedReason).toBe("woken");

    // La mailbox contiene il done: slave_check la drena (una volta).
    const checked = await h.callMaster("slave_check", {});
    expect(checked).toContain("[done] ricerca");
    expect(checked).toContain("3 ristoranti trovati");
    const empty = await h.callMaster("slave_check", {});
    expect(empty).toContain("Mailbox vuota");

    // Contabilità: una riga `[model]` con `kind: "subagent"` per il run dello slave.
    await waitFor(() => h.usageLines.length > 0);
    const usageLine = JSON.parse(h.usageLines[0]!.replace(/^\[model\] /, "")) as {
      kind: string;
      runId: string;
      name: string;
      outcome: string;
    };
    expect(usageLine.kind).toBe("subagent");
    expect(usageLine.runId).toBe(runId);
    expect(usageLine.name).toBe("ricerca");
    expect(usageLine.outcome).toBe("succeeded");
  });

  test("se lo slave non scrive il report, slave_done lo scrive dal body (col cap)", async () => {
    const h = createHarness({ maxReportBytes: 512 });
    await h.callMaster("slave_spawn", {
      name: "breve",
      brief: "Rispondi con una riga.",
      effort: "high",
    });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const runId = slave.input.subagent!.runId;
    const ws = workspaceDirFor(`legacy-u1-${MASTER_AGENT}`, h.dataDir);
    const reportPath = slaveReportPath(ws, runId);

    // effort passato al thinkingLevel della sessione slave.
    expect(slave.input.agent.thinkingLevel).toBe("high");
    expect(fs.existsSync(reportPath)).toBe(false);

    const body = "riga di sintesi\n" + "x".repeat(2_000);
    await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body,
    });

    const written = fs.readFileSync(reportPath, "utf8");
    expect(Buffer.byteLength(written, "utf8")).toBeLessThanOrEqual(512);
    expect(written).toContain("[report troncato");
    expect(written).toContain("limite 512 byte");
  });

  test("cap del report: un report oltre il limite viene troncato con una nota, anche in slave_show", async () => {
    const h = createHarness({ maxReportBytes: 1024 });
    await h.callMaster("slave_spawn", { name: "lungo", brief: "Scrivi tanto." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const runId = slave.input.subagent!.runId;
    const ws = workspaceDirFor(`legacy-u1-${MASTER_AGENT}`, h.dataDir);
    const reportPath = slaveReportPath(ws, runId);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, "A".repeat(5_000), "utf8");

    await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body: "report lungo",
    });

    await waitFor(() => fs.readFileSync(reportPath, "utf8").includes("troncato"));
    const capped = fs.readFileSync(reportPath, "utf8");
    expect(Buffer.byteLength(capped, "utf8")).toBeLessThanOrEqual(1024);
    expect(capped).toContain("limite 1024 byte");

    const shown = await h.callMaster("slave_show", { name: "lungo" });
    expect(shown).toContain("troncato");
    expect(shown.length).toBeLessThan(2_000);
  });

  test("limiti: massimo N slave in parallelo, errore chiaro; slave_release libera lo slot", async () => {
    const h = createHarness();
    for (let i = 1; i <= DEFAULT_MAX_SLAVES; i += 1) {
      const text = await h.callMaster("slave_spawn", {
        name: `s${i}`,
        brief: `Compito ${i}`,
      });
      expect(text).toContain(`Slave "s${i}" avviato`);
    }
    await waitFor(() => h.slaveSessions.length === DEFAULT_MAX_SLAVES);

    const fifth = await h.callMaster("slave_spawn", { name: "s5", brief: "Compito 5" });
    expect(fifth).toContain("Limite raggiunto");
    expect(fifth).toContain(`massimo ${DEFAULT_MAX_SLAVES} in parallelo`);
    expect(fifth).toContain("slave_release");
    expect(fifth).toContain("s1");
    expect(h.slaveSessions.length).toBe(DEFAULT_MAX_SLAVES);

    // Rilasciare uno slave interrompe la sessione e libera lo slot.
    const released = await h.callMaster("slave_release", { name: "s1" });
    expect(released).toContain('Slave "s1" rilasciato');
    const first = h.slaveSessions[0]!;
    await waitFor(() => first.session.disposed);

    const retry = await h.callMaster("slave_spawn", { name: "s5", brief: "Compito 5" });
    expect(retry).toContain('Slave "s5" avviato');
    await waitFor(() => h.slaveSessions.length === DEFAULT_MAX_SLAVES + 1);

    // Dopo il release, slave_show continua a funzionare sull'archivio.
    const shown = await h.callMaster("slave_show", { name: "s1" });
    expect(shown).toContain("stato: released");

    // Nomi duplicati tra gli slave non rilasciati: errore, non una seconda sessione.
    const dup = await h.callMaster("slave_spawn", { name: "s2", brief: "Doppione" });
    expect(dup).toContain('esiste già');
  });

  test("niente ricorsione: i tool slave del master non esistono nella sessione dello slave", async () => {
    const h = createHarness();
    await h.callMaster("slave_spawn", { name: "figlio", brief: "Fai un lavoro." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const workerNames = slave.input.customTools.map((tool) => tool.name);
    for (const forbidden of [
      "slave_spawn",
      "slave_check",
      "slave_wait",
      "slave_show",
      "slave_answer",
      "slave_release",
    ]) {
      expect(workerNames).not.toContain(forbidden);
      expect(slave.input.allowedToolNames).not.toContain(forbidden);
    }
    for (const expected of ["slave_done", "slave_progress", "slave_note", "slave_ask"]) {
      expect(workerNames).toContain(expected);
      expect(slave.input.allowedToolNames).toContain(expected);
    }
  });

  test("tool policy: i tool slave sono montati solo sugli agenti che li dichiarano", () => {
    const h = createHarness();
    const masterNames = h.app.agents[MASTER_AGENT]!.createTools(h.masterCtx()).map((tool) => tool.name);
    const plainNames = h.app.agents[PLAIN_AGENT]!.createTools(h.masterCtx()).map((tool) => tool.name);

    expect(masterNames).toContain("slave_spawn");
    expect(masterNames).toContain("slave_release");
    expect(plainNames).not.toContain("slave_spawn");
    expect(plainNames).not.toContain("slave_release");
    expect(plainNames).toContain("ping_tool");

    const masterPolicy = resolveAgentToolPolicy({
      agent: h.app.agents[MASTER_AGENT]!,
      coreToolNames: ["read", "write", "deliver_file"],
      pluginToolNames: masterNames,
    });
    expect(masterPolicy.slaveTools).toBe(true);
    expect(masterPolicy.coreToolNames).toContain("slave_spawn");
    expect(masterPolicy.allowedToolNames).toContain("slave_wait");

    const plainPolicy = resolveAgentToolPolicy({
      agent: h.app.agents[PLAIN_AGENT]!,
      coreToolNames: ["read", "write", "deliver_file"],
      pluginToolNames: plainNames,
    });
    expect(plainPolicy.slaveTools).toBe(false);
    expect(plainPolicy.coreToolNames).not.toContain("slave_spawn");
    expect(plainPolicy.allowedToolNames).not.toContain("slave_spawn");

    // Anche la diagnostica dell'host racconta la stessa superficie.
    expect(h.sessionHost.inspectAgentPolicy(h.app.agents[MASTER_AGENT]!).allowedToolNames).toContain(
      "slave_spawn",
    );
    expect(h.sessionHost.inspectAgentPolicy(h.app.agents[PLAIN_AGENT]!).allowedToolNames).not.toContain(
      "slave_spawn",
    );
  });

  test("durabilità del risveglio: chat occupata → il messaggio resta in coda e riparte a turno finito", async () => {
    const h = createHarness();
    const started = startDurableTurn(h.tdb.db, {
      turnId: "turn-live",
      chatId: CHAT_ID,
      userId: "u1",
      messageId: "m-live",
      content: "lavoro del master in corso",
    });
    expect(started.ok).toBe(true);

    await h.callMaster("slave_spawn", { name: "bg", brief: "Lavoro lungo." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body: "fatto in background",
    });

    // La chat è occupata: nessun turno nuovo parte, ma il messaggio è durevole in chat_queue.
    await Bun.sleep(30);
    expect(h.masterPrompts.length).toBe(0);
    const queued = h.tdb.db
      .select()
      .from(chatQueue)
      .where(eq(chatQueue.chatId, CHAT_ID))
      .all();
    expect(queued.length).toBe(1);
    expect(queued[0]!.status).toBe("queued");
    expect(queued[0]!.text).toContain('Il tuo slave "bg"');
    expect(queued[0]!.text).toContain("fatto in background");

    // Il turno del master finisce: il drain riparte e il master viene risvegliato davvero.
    finishDurableTurn(h.tdb.db, { turnId: "turn-live", status: "completed" });
    await drainChatQueue(
      {
        db: h.tdb.db,
        sessionHost: h.sessionHost,
        getApp: (id) => (id === APP_ID ? h.app : undefined),
        dataDir: h.dataDir,
      },
      CHAT_ID,
    );
    await waitFor(() => h.masterPrompts.length === 1);
    expect(h.masterPrompts[0]).toContain('Il tuo slave "bg"');
  });

  test("messaggio letto nel turno (slave_check) ritira il risveglio accodato: nessun turno in più", async () => {
    const h = createHarness();
    const started = startDurableTurn(h.tdb.db, {
      turnId: "turn-live",
      chatId: CHAT_ID,
      userId: "u1",
      messageId: "m-live",
      content: "lavoro del master in corso",
    });
    expect(started.ok).toBe(true);

    await h.callMaster("slave_spawn", { name: "bg", brief: "Lavoro lungo." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body: "fatto in background",
    });

    // Chat occupata: il risveglio è in coda.
    await Bun.sleep(30);
    const queued = h.tdb.db
      .select()
      .from(chatQueue)
      .where(eq(chatQueue.chatId, CHAT_ID))
      .all();
    expect(queued.some((q) => q.status === "queued")).toBe(true);

    // Il master, ancora nel suo turno, drena la mailbox: il messaggio è consegnato.
    const esito = await h.callMaster("slave_check", {});
    expect(esito).toContain("fatto in background");

    // Il risveglio accodato è stato ritirato: a turno finito non parte nessun turno nuovo.
    finishDurableTurn(h.tdb.db, { turnId: "turn-live", status: "completed" });
    await drainChatQueue(
      {
        db: h.tdb.db,
        sessionHost: h.sessionHost,
        getApp: (id) => (id === APP_ID ? h.app : undefined),
        dataDir: h.dataDir,
      },
      CHAT_ID,
    );
    await Bun.sleep(30);
    expect(h.masterPrompts).toHaveLength(0);
  });

  test("slave_ask → il master viene risvegliato con la domanda → slave_answer riprende lo slave → done", async () => {
    const h = createHarness({
      slaveScript: async ({ text, callTool }) => {
        if (text.startsWith("Risposta del master")) {
          await callTool("slave_done", { outcome: "succeeded", body: "fatto dopo la risposta" });
          return;
        }
        await callTool("slave_ask", {
          question: "Quale città?",
          options: ["Cosenza", "Rende"],
        });
      },
    });
    await h.callMaster("slave_spawn", { name: "chiede", brief: "Cerca posti." });

    // Prima domanda: il master è risvegliato con la domanda e le opzioni.
    await waitFor(() => h.masterPrompts.length === 1);
    const askWake = h.masterPrompts[0]!;
    expect(askWake).toContain('Il tuo slave "chiede"');
    expect(askWake).toContain("Quale città?");
    expect(askWake).toContain("Cosenza | Rende");
    expect(askWake).toContain("slave_answer");

    const shown = await h.callMaster("slave_show", { name: "chiede" });
    expect(shown).toContain("stato: waiting_answer");
    expect(shown).toContain("domanda in sospeso: Quale città?");

    // Il master risponde: lo slave riprende con un nuovo turno sulla stessa sessione.
    const answerText = await h.callMaster("slave_answer", {
      name: "chiede",
      text: "Cosenza",
    });
    expect(answerText).toContain('Risposta inviata allo slave "chiede"');

    // Il secondo turno porta la risposta e chiude con done → secondo risveglio.
    await waitFor(() => h.masterPrompts.length === 2);
    expect(h.slavePrompts.length).toBe(2);
    expect(h.slavePrompts[1]).toContain("Cosenza");
    const doneWake = h.masterPrompts[1]!;
    expect(doneWake).toContain("succeeded");
    expect(doneWake).toContain("fatto dopo la risposta");

    // Una risposta a uno slave che non ha domande in sospeso è un errore chiaro.
    const late = await h.callMaster("slave_answer", { name: "chiede", text: "tardi" });
    expect(late).toContain("non ha una domanda in sospeso");
  });

  test("progress e note finiscono in mailbox senza svegliare il master", async () => {
    const h = createHarness();
    await h.callMaster("slave_spawn", { name: "silenzioso", brief: "Lavora." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;

    await execTool(workerTool(slave.input, "slave_progress"), { message: "letti 3 file" });
    await execTool(workerTool(slave.input, "slave_note"), { text: "forse manca un dato" });

    await Bun.sleep(30);
    expect(h.masterPrompts.length).toBe(0);

    const checked = await h.callMaster("slave_check", {});
    expect(checked).toContain("[progress] silenzioso: letti 3 file");
    expect(checked).toContain("[note] silenzioso: forse manca un dato");
    expect(await h.callMaster("slave_check", {})).toContain("Mailbox vuota");
  });

  test("slave_wait blocca una volta: timeout chiaro, oppure si sveglia sull'evento senza drenare la mailbox", async () => {
    const h = createHarness();
    await h.callMaster("slave_spawn", { name: "atteso", brief: "Lavora piano." });
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;

    // Timeout: una sola attesa, con lo stato di chi è ancora al lavoro.
    const timedOut = await h.callMaster("slave_wait", { name: "atteso", timeout_ms: 30 });
    expect(timedOut).toContain("Nessun evento dagli slave entro 30ms");
    expect(timedOut).toContain("atteso (running)");

    // Attesa su un nome sconosciuto: errore immediato, non 30 secondi di sonno.
    const unknown = await h.callMaster("slave_wait", { name: "nessuno", timeout_ms: 5_000 });
    expect(unknown).toContain('Slave "nessuno" non trovato');

    // Attesa che si risolve sull'evento: il done arriva mentre slave_wait è in volo.
    const waiting = h.callMaster("slave_wait", { name: "atteso", timeout_ms: 2_000 });
    await Bun.sleep(10);
    await execTool(workerTool(slave.input, "slave_done"), {
      outcome: "succeeded",
      body: "eccomi",
    });
    const resolved = await waiting;
    expect(resolved).toContain("[done] atteso");
    expect(resolved).toContain("eccomi");

    // slave_wait non drena: il messaggio è ancora in mailbox per slave_check.
    const checked = await h.callMaster("slave_check", {});
    expect(checked).toContain("[done] atteso");
  });

  test("lo slave che chiude il turno senza slave_done viene chiuso failed e il master è risvegliato", async () => {
    const h = createHarness({
      // Il modello finto non chiama nessun tool: il turno finisce e basta.
      slaveScript: () => {},
    });
    await h.callMaster("slave_spawn", { name: "muto", brief: "Fai qualcosa." });

    await waitFor(() => h.masterPrompts.length === 1);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain('Il tuo slave "muto"');
    expect(wake).toContain("failed");
    expect(wake).toContain("senza chiamare slave_done");

    const shown = await h.callMaster("slave_show", { name: "muto" });
    expect(shown).toContain("stato: failed");
    // Il fallback del report è il testo finale dell'assistente.
    expect(shown).toContain("testo finale dello slave");
  });

  test("errori di spawn chiari: nome non valido, agente sconosciuto, brief vuoto, effort non valido", async () => {
    const h = createHarness();
    expect(await h.callMaster("slave_spawn", { name: "../etc", brief: "x" })).toContain(
      "Nome dello slave non valido",
    );
    expect(await h.callMaster("slave_spawn", { name: "ok", brief: "   " })).toContain(
      "Brief mancante",
    );
    expect(
      await h.callMaster("slave_spawn", { name: "ok", brief: "x", agent: "boh" }),
    ).toContain("Agente slave sconosciuto");
    expect(
      await h.callMaster("slave_spawn", { name: "ok", brief: "x", effort: "tantissimo" }),
    ).toContain("Effort non valido");
    expect(h.slaveSessions.length).toBe(0);
  });
});
