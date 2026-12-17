/**
 * Ticket 218 — lo scenario end-to-end degli **slave in background** (pi + agy), senza rete.
 *
 * I test unitari di `slaves.test.ts` (216) e `agy.test.ts` (217) provano i pezzi. Qui si
 * percorre il giro intero del ticket, come lo vivrebbe un master vero:
 *
 * 1. il master (agente finto) chiama `slave_spawn` e il suo turno si chiude;
 * 2. lo slave pi (modello finto) legge il brief, scrive `slaves/<runId>.md`, manda
 *    `slave_progress` e chiude con `slave_done`;
 * 3. il Core risveglia il master via coda/waits: un nuovo turno del master chiama
 *    `slave_check` (riga del done) e `slave_show` (report completo);
 * 4. secondo giro con `agent: "agy"` (finto `agy` eseguito come processo, stessi argomenti);
 * 5. limiti: quinto slave rifiutato, report oltre il cap troncato con nota, niente ricorsione;
 * 6. `slave_ask` accoda una domanda, il master risponde con `slave_answer`, lo slave riprende e
 *    chiude con `slave_done`.
 *
 * Niente rete e niente chiavi LLM: `FakeAgentSession` per il modello, uno script `bun` per il
 * finto `agy`, DB SQLite temporaneo. È parte di `bun test`; da solo:
 *
 *   bun test server/src/core/slaves/__tests__/e2e.test.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import { spawnInOwnGroup } from "@fuegolab/shared/process";
import { runHeadlessTurn } from "../../chat/headlessTurn";
import { resetQueueDrainState, drainChatQueue } from "../../chat/queueDrain";
import { startDurableTurn } from "../../chat/turns";
import { agentWaits, chatSessions } from "../../db/schema";
import { PiSessionHost } from "../../pi/sessionHost";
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
import type { AgyLauncher } from "../agy";
import { DEFAULT_MAX_SLAVES } from "../protocol";
import { SlaveService } from "../service";
import { withSlaveTools } from "../tools";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  resetQueueDrainState();
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 4_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void> (r => {
    resolve = r;
  });
  return { promise, resolve };
}

const APP_ID = "demo";
const MASTER_AGENT = "master";
const CHAT_ID = "chat-1";

type ToolResult = { content: Array<{ type: string; text?: string }> };

/** I tool del SDK hanno `execute` tipizzato per il modello: qui lo si chiama diretto. */
async function execTool(tool: CustomToolDefinition, params: unknown): Promise<string> {
  const runner = tool as unknown as {
    execute: (id: string, p: unknown) => Promise<ToolResult>;
  };
  const result = await runner.execute("call-test", params);
  return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
}

/** Il finto `agy`: script `bun` con gli stessi argomenti del CLI; legge il brief dal prompt
 * (`slaves/<runId>.brief.md`), scrive il report (`slaves/<runId>.md`) e termina. */
function fakeAgySource(): string {
  return [
    'import fs from "node:fs";',
    'import path from "node:path";',
    "const args = process.argv.slice(2);",
    'const promptIndex = args.indexOf("-p");',
    'const prompt = promptIndex >= 0 ? args[promptIndex + 1] ?? "" : "";',
    'const reportRel = /slaves\\/[0-9a-f-]{36}\\.md/.exec(prompt)?.[0] ?? "";',
    'const briefRel = /slaves\\/[0-9a-f-]{36}\\.brief\\.md/.exec(prompt)?.[0] ?? "";',
    "const reportPath = reportRel ? path.resolve(process.cwd(), reportRel) : \"\";",
    "const brief = briefRel ? fs.readFileSync(path.resolve(process.cwd(), briefRel), \"utf8\") : \"\";",
    "if (!reportPath) { console.error(\"fake agy: il prompt non nomina il report\"); process.exit(9); }",
    "const flags = args.slice(0, Math.max(0, promptIndex)).join(\" \");",
    "fs.mkdirSync(path.dirname(reportPath), { recursive: true });",
    "fs.writeFileSync(reportPath, [",
    '  "# Report agy",',
    '  "flags: " + flags,',
    '  "brief-ok: " + (brief.includes("Trova tre ristoranti") ? "si" : "no"),',
    '  "",',
    '  "- nome: Trattoria X",',
    '  "  voto: 4.5",',
    '  "- nome: Osteria Y",',
    '  "  voto: 4.2",',
    '  "",',
    '  "REPORT: succeeded - 2 ristoranti trovati",',
    '].join("\\n"));',
    'console.log("fake agy: report scritto");',
    "process.exit(0);",
  ].join("\n");
}

type ToolCaller = (name: string, params: unknown) => Promise<string>;

interface MasterScriptContext {
  input: SessionFactoryInput;
  text: string;
  callTool: ToolCaller;
}

interface SlaveScriptContext {
  input: SessionFactoryInput;
  text: string;
  callTool: ToolCaller;
}

interface LaunchRecord {
  command: string;
  args: string[];
  cwd: string;
}

interface E2eHarnessOptions {
  /** Cosa fa il master finto a ogni turno (prompt dell'utente o messaggio di risveglio). */
  masterScript?: (ctx: MasterScriptContext) => void | Promise<void>;
  /**
   * Cosa fa lo slave pi finto a ogni turno. Se assente lo slave resta "al lavoro"
   * (`hangUntilAbort`) finché il test non lo rilascia.
   */
  slaveScript?: (ctx: SlaveScriptContext) => void | Promise<void>;
  maxSlaves?: number;
  maxReportBytes?: number;
}

interface E2eHarness {
  tdb: TempTestDb;
  dataDir: string;
  ws: string;
  sessionHost: PiSessionHost;
  service: SlaveService;
  app: BackendAppDefinition;
  masterPrompts: string[];
  slavePrompts: string[];
  slaveSessions: Array<{ input: SessionFactoryInput; session: FakeAgentSession }>;
  launches: LaunchRecord[];
  usageLines: string[];
  callMaster: (name: string, params: unknown) => Promise<string>;
  /** Esegue un turno vero del master (headless + sessione finta) e poi drena la coda. */
  runMasterTurn: (content: string) => Promise<void>;
  drain: () => Promise<void>;
}

function createHarness(options: E2eHarnessOptions = {}): E2eHarness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slaves-e2e-"));
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slaves-e2e-agy-"));
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  cleanups.push(() => fs.rmSync(binDir, { recursive: true, force: true }));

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

  // Finto agy: file `agy` con dentro lo script; il launcher lo esegue con bun e gli stessi
  // argomenti del CLI, come farebbe il processo vero.
  const fakeBinPath = path.join(binDir, "agy");
  fs.writeFileSync(fakeBinPath, fakeAgySource(), "utf8");

  const launches: LaunchRecord[] = [];
  const children: ChildProcess[] = [];
  const agyLauncher: AgyLauncher = (command, args, opts) => {
    launches.push({ command, args, cwd: opts.cwd });
    const child = spawnInOwnGroup(process.execPath, [command, ...args], {
      cwd: opts.cwd,
      stdio: "pipe",
    });
    children.push(child);
    return child;
  };

  const masterPrompts: string[] = [];
  const slavePrompts: string[] = [];
  const slaveSessions: Array<{ input: SessionFactoryInput; session: FakeAgentSession }> = [];
  const usageLines: string[] = [];

  const sessionFactory: SessionFactory = async (input) => {
    const callTool =
      (customTools: CustomToolDefinition[]): ToolCaller =>
      async (name, params) => {
        const tool = customTools.find((candidate) => candidate.name === name);
        if (!tool) throw new Error(`tool "${name}" non montato su questa sessione`);
        return execTool(tool, params);
      };

    if (input.subagent) {
      const call = callTool(input.customTools);
      if (options.slaveScript) {
        const script = options.slaveScript;
        const session = new FakeAgentSession({
          activeToolNames: input.allowedToolNames,
          onPrompt: async (ctx) => {
            slavePrompts.push(ctx.text);
            await script({ input, text: ctx.text, callTool: call });
            ctx.emit(fakeTextDeltaEvent("testo finale dello slave"));
          },
        });
        slaveSessions.push({ input, session });
        return session;
      }
      const session = new FakeAgentSession({ activeToolNames: input.allowedToolNames });
      session.enqueueTurn({
        hangUntilAbort: true,
        onPrompt: (ctx) => {
          slavePrompts.push(ctx.text);
        },
      });
      slaveSessions.push({ input, session });
      return session;
    }

    const call = callTool(input.customTools);
    return new FakeAgentSession({
      activeToolNames: input.allowedToolNames,
      events: [fakeTextDeltaEvent("ok")],
      onPrompt: async (ctx) => {
        masterPrompts.push(ctx.text);
        if (options.masterScript) {
          await options.masterScript({ input, text: ctx.text, callTool: call });
        }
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
    },
    hitlHandlers: {},
    mountRoutes: () => {},
  };

  let app: BackendAppDefinition;
  const service = new SlaveService({
    db: tdb.db,
    sessionHost,
    getApp: (id) => (id === APP_ID ? app : undefined),
    dataDir,
    now: () => new Date(),
    agyBin: fakeBinPath,
    agyLauncher,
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

  const drain = async (): Promise<void> => {
    await drainChatQueue(
      {
        db: tdb.db,
        sessionHost,
        getApp: (id) => (id === APP_ID ? app : undefined),
        dataDir,
      },
      CHAT_ID,
    );
  };

  const runMasterTurn = async (content: string): Promise<void> => {
    const turnId = crypto.randomUUID();
    const started = startDurableTurn(tdb.db, {
      turnId,
      chatId: CHAT_ID,
      userId: "u1",
      messageId: crypto.randomUUID(),
      content,
    });
    if (!started.ok) throw new Error("runMasterTurn: turno del master già in corso");
    await runHeadlessTurn(
      {
        db: tdb.db,
        sessionHost,
        getApp: (id) => (id === APP_ID ? app : undefined),
        dataDir,
      },
      {
        userId: "u1",
        appId: APP_ID,
        agentId: MASTER_AGENT,
        chatId: CHAT_ID,
        chatTitle: "Chat del master",
        turnId,
        assistantMessageId: crypto.randomUUID(),
        content,
      },
    );
    await drain();
  };

  cleanups.push(async () => {
    service.disposeAll();
    await Promise.race([
      Promise.all(
        children.map((child) =>
          child.exitCode !== null || child.signalCode !== null
            ? Promise.resolve()
            : new Promise<void>((resolve) => child.once("exit", () => resolve())),
        ),
      ),
      Bun.sleep(5_000),
    ]);
  });

  return {
    tdb,
    dataDir,
    ws: workspaceDirFor(`legacy-u1-${MASTER_AGENT}`, dataDir),
    sessionHost,
    service,
    app,
    masterPrompts,
    slavePrompts,
    slaveSessions,
    launches,
    usageLines,
    callMaster,
    runMasterTurn,
    drain,
  };
}

describe("slave end-to-end: scenario 1–6 del ticket 218 (senza rete)", () => {
  test("1–3. pi: spawn dal master → turno chiuso → report/progress/done → risveglio → slave_check e slave_show", async () => {
    const gate = deferred();
    const masterChecks: string[] = [];
    const masterShows: string[] = [];
    const h = createHarness({
      masterScript: async ({ text, callTool }) => {
        if (text.startsWith("Delega la ricerca")) {
          await callTool("slave_spawn", {
            name: "ricerca",
            brief: "Trova tre ristoranti vicino a Cosenza. Riporta nome e voto in YAML.",
            agent: "pi",
          });
          return;
        }
        if (text.includes('[slave] Il tuo slave "ricerca"')) {
          masterChecks.push(await callTool("slave_check", {}));
          masterShows.push(await callTool("slave_show", { name: "ricerca" }));
        }
      },
      slaveScript: async ({ input, callTool }) => {
        await gate.promise; // lo slave lavora dopo che il turno del master si è chiuso
        const runId = input.subagent!.runId;
        const reportPath = slaveReportPath(input.workspaceDir!, runId);
        fs.mkdirSync(path.dirname(reportPath), { recursive: true });
        fs.writeFileSync(
          reportPath,
          "# Report\n\n- nome: Trattoria X\n  voto: 4.5\n- nome: Osteria Y\n  voto: 4.2\n",
          "utf8",
        );
        await callTool("slave_progress", { message: "letti 2 file, trovati 2 posti" });
        await callTool("slave_done", { outcome: "succeeded", body: "2 ristoranti trovati" });
      },
    });

    // 1. Il master chiama slave_spawn; il suo turno si chiude.
    await h.runMasterTurn("Delega la ricerca");
    expect(h.masterPrompts.length).toBe(1);
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const runId = slave.input.subagent!.runId;
    expect(fs.existsSync(slaveBriefPath(h.ws, runId))).toBe(true);
    expect(slave.input.workspaceDir).toBe(h.ws);
    expect(slave.input.agent.thinkingLevel).toBe("low");

    // Il turno del master è davvero chiuso: il suo prompt iniziale è finito e non c'è
    // ancora nessun risveglio in coda.
    expect(h.masterPrompts).toEqual(["Delega la ricerca"]);

    // 2. Lo slave legge il brief (nel prompt e sul file), scrive il report, manda progress e done.
    gate.resolve();
    await waitFor(() => h.slavePrompts.length === 1);
    expect(h.slavePrompts[0]).toContain("Trova tre ristoranti vicino a Cosenza");
    expect(h.slavePrompts[0]).toContain(`slaves/${runId}.md`);
    expect(fs.readFileSync(slaveBriefPath(h.ws, runId), "utf8")).toContain(
      "Trova tre ristoranti",
    );

    // 3. Il Core risveglia il master: nuovo turno → slave_check riceve la riga del done,
    //    slave_show dà il report completo.
    await waitFor(() => masterChecks.length === 1 && masterShows.length === 1);
    expect(h.masterPrompts.length).toBe(2);
    expect(h.masterPrompts[1]).toContain('[slave] Il tuo slave "ricerca"');
    expect(h.masterPrompts[1]).toContain("succeeded");
    expect(h.masterPrompts[1]).toContain("2 ristoranti trovati");
    expect(masterChecks[0]).toContain("[progress] ricerca: letti 2 file, trovati 2 posti");
    expect(masterChecks[0]).toContain("[done] ricerca");
    expect(masterChecks[0]).toContain("2 ristoranti trovati");
    expect(masterShows[0]).toContain("stato: succeeded");
    expect(masterShows[0]).toContain("Trattoria X");
    expect(masterShows[0]).toContain("Osteria Y");
    // La riga del progress era in mailbox: dopo il check non c'è più.
    const checkedAgain = await h.callMaster("slave_check", {});
    expect(checkedAgain).toContain("Mailbox vuota");

    // Report su disco intatto, attesa chiusa dal risveglio, contabilità del subagent pi.
    expect(fs.readFileSync(slaveReportPath(h.ws, runId), "utf8")).toContain("Trattoria X");
    const waits = h.tdb.db
      .select()
      .from(agentWaits)
      .where(eq(agentWaits.chatId, CHAT_ID))
      .all();
    expect(waits.length).toBe(1);
    expect(waits[0]!.closedReason).toBe("woken");
    await waitFor(() => h.usageLines.length > 0);
    const usage = JSON.parse(h.usageLines[0]!.replace(/^\[model\] /, "")) as {
      kind: string;
      runId: string;
      name: string;
      outcome: string;
    };
    expect(usage).toMatchObject({
      kind: "subagent",
      runId,
      name: "ricerca",
      outcome: "succeeded",
    });
  });

  test("4. agy: spawn dal master → finto agy scrive il report e termina → risveglio → report letto", async () => {
    const masterChecks: string[] = [];
    const masterShows: string[] = [];
    const h = createHarness({
      masterScript: async ({ text, callTool }) => {
        if (text.startsWith("Delega con agy")) {
          await callTool("slave_spawn", {
            name: "cerca",
            brief: "Trova tre ristoranti vicino a Cosenza. Riporta nome e voto in YAML.",
            agent: "agy",
          });
          return;
        }
        if (text.includes('[slave] Il tuo slave "cerca"')) {
          masterChecks.push(await callTool("slave_check", {}));
          masterShows.push(await callTool("slave_show", { name: "cerca" }));
        }
      },
    });

    await h.runMasterTurn("Delega con agy");
    await waitFor(() => masterChecks.length === 1 && masterShows.length === 1);

    // Il finto agy è partito nel workspace del master con gli argomenti del CLI.
    expect(h.launches.length).toBe(1);
    const launch = h.launches[0]!;
    expect(path.basename(launch.command)).toBe("agy");
    expect(launch.cwd).toBe(h.ws);
    expect(launch.args.slice(0, 4)).toEqual([
      "--dangerously-skip-permissions",
      "--effort",
      "low",
      "-p",
    ]);

    // Il risveglio è lo stesso dello slave pi: done in mailbox, report completo in show.
    expect(h.masterPrompts.length).toBe(2);
    expect(h.masterPrompts[1]).toContain('[slave] Il tuo slave "cerca"');
    expect(h.masterPrompts[1]).toContain("succeeded");
    expect(h.masterPrompts[1]).toContain("2 ristoranti trovati");
    expect(masterChecks[0]).toContain("[done] cerca");
    expect(masterShows[0]).toContain("agent agy, effort low");
    expect(masterShows[0]).toContain("stato: succeeded");
    expect(masterShows[0]).toContain("Trattoria X");
    expect(masterShows[0]).toContain("flags: --dangerously-skip-permissions --effort low");
    expect(masterShows[0]).toContain("brief-ok: si");

    // agy consuma l'abbonamento Antigravity, non i token del provider: nessuna riga [model].
    await Bun.sleep(30);
    expect(h.usageLines.length).toBe(0);
  });

  test("5a. limiti: il quinto slave in parallelo è rifiutato con un errore chiaro", async () => {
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
  });

  test("5b. limiti: un report oltre il cap viene troncato con nota (file e slave_show)", async () => {
    const h = createHarness({
      maxReportBytes: 1024,
      masterScript: async ({ text, callTool }) => {
        if (text.startsWith("Delega report lungo")) {
          await callTool("slave_spawn", { name: "lungo", brief: "Scrivi tanto." });
          return;
        }
        if (text.includes('[slave] Il tuo slave "lungo"')) {
          const shown = await callTool("slave_show", { name: "lungo" });
          expect(shown).toContain("stato: succeeded");
          expect(shown).toContain("troncato");
          expect(shown).toContain("limite 1024 byte");
          expect(shown.length).toBeLessThan(2_000);
        }
      },
      slaveScript: async ({ input, callTool }) => {
        const runId = input.subagent!.runId;
        const reportPath = slaveReportPath(input.workspaceDir!, runId);
        fs.mkdirSync(path.dirname(reportPath), { recursive: true });
        fs.writeFileSync(reportPath, "A".repeat(5_000), "utf8");
        await callTool("slave_done", { outcome: "succeeded", body: "report lungo" });
      },
    });

    await h.runMasterTurn("Delega report lungo");
    await waitFor(() => h.masterPrompts.length === 2);
    await waitFor(() => h.slaveSessions.length === 1);
    const runId = h.slaveSessions[0]!.input.subagent!.runId;
    const written = fs.readFileSync(slaveReportPath(h.ws, runId), "utf8");
    expect(Buffer.byteLength(written, "utf8")).toBeLessThanOrEqual(1024);
    expect(written).toContain("[report troncato");
    expect(written).toContain("limite 1024 byte");
  });

  test("5c. limiti: uno slave non può spawnare slave (niente ricorsione)", async () => {
    const h = createHarness();
    const spawned = await h.callMaster("slave_spawn", { name: "figlio", brief: "Fai un lavoro." });
    expect(spawned).toContain('Slave "figlio" avviato');
    await waitFor(() => h.slaveSessions.length === 1);
    const slave = h.slaveSessions[0]!;
    const toolNames = slave.input.customTools.map((tool) => tool.name);

    for (const forbidden of [
      "slave_spawn",
      "slave_check",
      "slave_wait",
      "slave_show",
      "slave_answer",
      "slave_release",
    ]) {
      expect(toolNames).not.toContain(forbidden);
      expect(slave.input.allowedToolNames).not.toContain(forbidden);
    }
    for (const expected of ["slave_done", "slave_progress", "slave_note", "slave_ask"]) {
      expect(toolNames).toContain(expected);
    }
    expect(slave.input.agent.policy?.slaveTools).toBe(false);
  });

  test("6. slave_ask → domanda in mailbox → il master risponde con slave_answer → lo slave riprende e chiude", async () => {
    const shows: string[] = [];
    const answers: string[] = [];
    const checks: string[] = [];
    const h = createHarness({
      masterScript: async ({ text, callTool }) => {
        if (text.startsWith("Delega la domanda")) {
          await callTool("slave_spawn", { name: "chiede", brief: "Cerca posti." });
          return;
        }
        if (text.includes("ti fa una domanda")) {
          shows.push(await callTool("slave_show", { name: "chiede" }));
          answers.push(await callTool("slave_answer", { name: "chiede", text: "Cosenza" }));
          return;
        }
        if (text.includes('[slave] Il tuo slave "chiede"') && text.includes("ha finito")) {
          checks.push(await callTool("slave_check", {}));
        }
      },
      slaveScript: async ({ text, callTool }) => {
        if (text.startsWith("Risposta del master")) {
          await callTool("slave_done", {
            outcome: "succeeded",
            body: "fatto dopo la risposta",
          });
          return;
        }
        await callTool("slave_ask", {
          question: "Quale città?",
          options: ["Cosenza", "Rende"],
        });
      },
    });

    await h.runMasterTurn("Delega la domanda");
    await waitFor(() => answers.length === 1 && h.masterPrompts.length === 3);
    expect(h.masterPrompts[1]).toContain('[slave] Il tuo slave "chiede"');
    expect(h.masterPrompts[1]).toContain("Quale città?");
    expect(h.masterPrompts[1]).toContain("Cosenza | Rende");
    expect(shows[0]).toContain("stato: waiting_answer");
    expect(shows[0]).toContain("domanda in sospeso: Quale città?");
    expect(answers[0]).toContain('Risposta inviata allo slave "chiede"');

    // La risposta apre un nuovo turno dello slave sulla stessa sessione: riprende e chiude.
    expect(h.slavePrompts.length).toBe(2);
    expect(h.slavePrompts[1]).toContain("Cosenza");
    expect(h.masterPrompts[2]).toContain("succeeded");
    expect(h.masterPrompts[2]).toContain("fatto dopo la risposta");
    await waitFor(() => checks.length === 1);
    expect(checks[0]).toContain("[done] chiede");
    expect(checks[0]).toContain("fatto dopo la risposta");
  });
});
