/**
 * Ticket 217 — lo slave agy: processo `agy -p` nel workspace, stesso protocollo (brief
 * file → report → done) dello slave pi, senza toccare il provider FuegoLAB.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - il Core scrive il brief in un file (`slaves/<runId>.brief.md`) e lancia il CLI agy nel
 *   workspace con `--effort <e>` (default `low`) e `-p` che punta al brief;
 * - agy scrive il report (`slaves/<runId>.md`) e termina: il Core lo legge, chiude il run e
 *   **risveglia** il master via waits/coda — lo stesso flusso dello slave pi;
 * - agy che termina senza report è `failed` (col suo output nel report di fallback);
 * - timeout: il processo si chiude e il run chiude `failed`, master risvegliato;
 * - `agy` mancante o binario che non parte → **errore chiaro**, lo spawn fallisce;
 * - il tetto dei paralleli (4) è condiviso fra pi e agy; nessuna riga `[model]` per agy.
 *
 * Il finto `agy` è uno script (eseguito da bun, con gli stessi argomenti del CLI): niente
 * rete, niente Antigravity.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import { spawnInOwnGroup } from "@fuegolab/shared/process";
import { resetQueueDrainState, drainChatQueue } from "../../chat/queueDrain";
import { finishDurableTurn, startDurableTurn } from "../../chat/turns";
import { agentWaits, chatQueue, chatSessions } from "../../db/schema";
import { PiSessionHost } from "../../pi/sessionHost";
import type { SessionFactory } from "../../providers/pi/adapter";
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
import { AGY_EFFORTS, DEFAULT_MAX_SLAVES, SLAVE_EFFORTS } from "../protocol";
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

const APP_ID = "demo";
const MASTER_AGENT = "master";
const CHAT_ID = "chat-1";

type ToolResult = { content: Array<{ type: string; text?: string }> };

async function execTool(tool: CustomToolDefinition, params: unknown): Promise<string> {
  const runner = tool as unknown as {
    execute: (id: string, p: unknown) => Promise<ToolResult>;
  };
  const result = await runner.execute("call-test", params);
  return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
}

type FakeScriptKind = "report" | "silent" | "failed-report" | "hang";

/**
 * Il finto `agy`: uno script con gli stessi argomenti del CLI. Trova brief e report nel
 * prompt (`slaves/<runId>.brief.md`, `slaves/<runId>.md`), legge il brief, scrive il report
 * e termina — esattamente il contratto dello slave agy.
 */
function fakeAgySource(kind: FakeScriptKind): string {
  const header = [
    'import fs from "node:fs";',
    'import path from "node:path";',
    "const args = process.argv.slice(2);",
    'const promptIndex = args.indexOf("-p");',
    'const prompt = promptIndex >= 0 ? args[promptIndex + 1] ?? "" : "";',
    "const reportRel = /slaves\\/[0-9a-f-]{36}\\.md/.exec(prompt)?.[0] ?? \"\";",
    "const briefRel = /slaves\\/[0-9a-f-]{36}\\.brief\\.md/.exec(prompt)?.[0] ?? \"\";",
    "const reportPath = reportRel ? path.resolve(process.cwd(), reportRel) : \"\";",
    "const brief = briefRel ? fs.readFileSync(path.resolve(process.cwd(), briefRel), \"utf8\") : \"\";",
    "if (!reportPath) { console.error(\"fake agy: il prompt non nomina il report\"); process.exit(9); }",
    "const flags = args.slice(0, Math.max(0, promptIndex)).join(\" \");",
  ].join("\n");
  switch (kind) {
    case "report":
      return [
        header,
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
    case "failed-report":
      return [
        header,
        "fs.mkdirSync(path.dirname(reportPath), { recursive: true });",
        'fs.writeFileSync(reportPath, "# Report agy\\n\\nREPORT: failed - nessun dato trovato\\n");',
        "process.exit(0);",
      ].join("\n");
    case "silent":
      return [
        header,
        'console.log("fake agy: niente report da scrivere");',
        'console.error("fake agy: errore di prova");',
        "process.exit(0);",
      ].join("\n");
    case "hang":
      return [
        header,
        'console.log("fake agy: sto pensando...");',
        "await Bun.sleep(60_000);",
        "process.exit(0);",
      ].join("\n");
  }
}

interface LaunchRecord {
  command: string;
  args: string[];
  cwd: string;
}

interface HarnessOptions {
  script?: FakeScriptKind;
  /** Percorso esplicito del binario agy (per il test «agy mancante»). */
  agyBin?: string;
  agyTimeoutMs?: number;
  maxAgyOutputBytes?: number;
  maxReportBytes?: number;
  maxSlaves?: number;
  /** Usa il launcher vero (nessuna iniezione): serve per il binario che non parte. */
  realLauncher?: boolean;
}

interface Harness {
  tdb: TempTestDb;
  dataDir: string;
  ws: string;
  sessionHost: PiSessionHost;
  service: SlaveService;
  app: BackendAppDefinition;
  masterPrompts: string[];
  launches: LaunchRecord[];
  usageLines: string[];
  callMaster: (name: string, params: unknown) => Promise<string>;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slaves-agy-"));
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slaves-agy-bin-"));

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

  // Il finto agy: un file chiamato `agy` con dentro uno script (bun lo esegue con gli
  // stessi argomenti del CLI). Col launcher iniettato è il test a lanciarlo.
  const fakeBinPath = path.join(binDir, "agy");
  let agyBin = options.agyBin;
  if (!agyBin) {
    if (options.realLauncher) {
      fs.writeFileSync(fakeBinPath, "non sono un eseguibile\n", "utf8");
    } else {
      fs.writeFileSync(fakeBinPath, fakeAgySource(options.script ?? "report"), "utf8");
    }
    agyBin = fakeBinPath;
  }

  const launches: LaunchRecord[] = [];
  const children: ChildProcess[] = [];
  const agyLauncher: AgyLauncher | undefined = options.realLauncher
    ? undefined
    : (command, args, opts) => {
        launches.push({ command, args, cwd: opts.cwd });
        const child = spawnInOwnGroup(process.execPath, [command, ...args], {
          cwd: opts.cwd,
          stdio: "pipe",
        });
        children.push(child);
        return child;
      };

  const masterPrompts: string[] = [];
  const sessionFactory: SessionFactory = async (input) => {
    if (input.subagent) {
      // Lo slave pi del test del tetto condiviso: resta al lavoro finché non lo si rilascia.
      const session = new FakeAgentSession({ activeToolNames: input.allowedToolNames });
      session.enqueueTurn({ hangUntilAbort: true });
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

  const pingTool: BackendAgentDefinition["createTools"] = () => [
    {
      name: "ping_tool",
      label: "Ping",
      description: "Tool del plugin di prova",
      parameters: Type.Object({ x: Type.String() }),
      execute: async (_id: string, params: { x: string }) => ({
        content: [{ type: "text" as const, text: `pong:${params.x}` }],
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

  const usageLines: string[] = [];
  let app: BackendAppDefinition;
  const service = new SlaveService({
    db: tdb.db,
    sessionHost,
    getApp: (id) => (id === APP_ID ? app : undefined),
    dataDir,
    now: () => new Date(),
    agyBin,
    ...(options.agyTimeoutMs !== undefined ? { agyTimeoutMs: options.agyTimeoutMs } : {}),
    ...(options.maxAgyOutputBytes !== undefined
      ? { maxAgyOutputBytes: options.maxAgyOutputBytes }
      : {}),
    ...(options.maxReportBytes !== undefined
      ? { maxReportBytes: options.maxReportBytes }
      : {}),
    ...(options.maxSlaves !== undefined ? { maxSlaves: options.maxSlaves } : {}),
    ...(agyLauncher ? { agyLauncher } : {}),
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

  cleanups.push(async () => {
    service.disposeAll();
    // I processi agy ancora vivi si chiudono in background (su Windows con una grazia di
    // 2 s prima del `taskkill /F`): qui si aspetta che siano davvero usciti, così la
    // cartella temporanea (che è la loro cwd) si può rimuovere.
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
    sessionHost.disposeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  });

  return {
    tdb,
    dataDir,
    ws: workspaceDirFor(`legacy-u1-${MASTER_AGENT}`, dataDir),
    sessionHost,
    service,
    app,
    masterPrompts,
    launches,
    usageLines,
    callMaster,
  };
}

describe("slave agy: processo `agy -p` nel workspace (ticket 217)", () => {
  test("brief file → finto agy scrive il report e termina → il master è risvegliato → slave_show dà il report", async () => {
    const h = createHarness();
    const spawnText = await h.callMaster("slave_spawn", {
      name: "cerca",
      brief: "Trova tre ristoranti vicino a Cosenza. Riporta nome e indirizzo in YAML.",
      agent: "agy",
    });
    expect(spawnText).toContain('Slave "cerca" avviato in background');
    expect(spawnText).toContain("agent agy, effort low");
    const runId = /run ([0-9a-f-]{36})/.exec(spawnText)![1]!;

    // Il brief è un file nel workspace; agy parte nel workspace con `--effort low` e `-p`
    // che punta al brief e nomina il report.
    const briefPath = slaveBriefPath(h.ws, runId);
    await waitFor(() => fs.existsSync(briefPath));
    const brief = fs.readFileSync(briefPath, "utf8");
    expect(brief).toContain("Trova tre ristoranti vicino a Cosenza");
    expect(brief).toContain(`slaves/${runId}.md`);
    expect(brief).toContain("REPORT: succeeded|failed");

    await waitFor(() => h.launches.length === 1);
    const launch = h.launches[0]!;
    expect(path.basename(launch.command)).toBe("agy");
    expect(launch.cwd).toBe(h.ws);
    expect(launch.args.slice(0, 4)).toEqual([
      "--dangerously-skip-permissions",
      "--effort",
      "low",
      "-p",
    ]);
    const prompt = launch.args[4]!;
    expect(prompt).toContain(`slaves/${runId}.brief.md`);
    expect(prompt).toContain(`slaves/${runId}.md`);

    // Il report lo scrive agy; il processo termina e il Core risveglia il master.
    const reportPath = slaveReportPath(h.ws, runId);
    await waitFor(() => h.masterPrompts.length === 1);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain('[slave] Il tuo slave "cerca"');
    expect(wake).toContain("succeeded");
    expect(wake).toContain("2 ristoranti trovati");
    expect(wake).toContain(`slaves/${runId}.md`);

    // slave_show: stato, agente, effort e report completo (col flag passato ad agy e la
    // prova che il brief è stato letto dal file).
    const shown = await h.callMaster("slave_show", { name: "cerca" });
    expect(shown).toContain("agent agy, effort low");
    expect(shown).toContain("stato: succeeded");
    expect(shown).toContain("Trattoria X");
    expect(shown).toContain("Osteria Y");
    expect(shown).toContain("flags: --dangerously-skip-permissions --effort low");
    expect(shown).toContain("brief-ok: si");
    expect(fs.readFileSync(reportPath, "utf8")).toContain("REPORT: succeeded");

    // La riga in `agent_waits` è stata chiusa dal done (risveglio) e la mailbox ha il done.
    const waits = h.tdb.db
      .select()
      .from(agentWaits)
      .where(eq(agentWaits.chatId, CHAT_ID))
      .all();
    expect(waits.length).toBe(1);
    expect(waits[0]!.closedReason).toBe("woken");
    const checked = await h.callMaster("slave_check", {});
    expect(checked).toContain("[done] cerca");
    expect(checked).toContain("2 ristoranti trovati");
    expect(await h.callMaster("slave_check", {})).toContain("Mailbox vuota");

    // Nessun token del provider FuegoLAB: per agy non c'è nessuna riga `[model]`.
    await Bun.sleep(30);
    expect(h.usageLines.length).toBe(0);
  });

  test("effort: default low, `high` arriva ad agy come `--effort high`; i valori sono quelli di agy", async () => {
    const h = createHarness();
    const spawnText = await h.callMaster("slave_spawn", {
      name: "su",
      brief: "Trova tre ristoranti.",
      agent: "agy",
      effort: "high",
    });
    expect(spawnText).toContain("agent agy, effort high");
    await waitFor(() => h.launches.length === 1);
    expect(h.launches[0]!.args.slice(0, 4)).toEqual([
      "--dangerously-skip-permissions",
      "--effort",
      "high",
      "-p",
    ]);
    await waitFor(() => h.masterPrompts.length === 1);

    // Valori di effort: `off` non esiste per agy (e `xhigh`/`max` non esistono per pi).
    expect(AGY_EFFORTS).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);
    expect(SLAVE_EFFORTS).toEqual(["off", "low", "medium", "high"]);
    const offForAgy = await h.callMaster("slave_spawn", {
      name: "ko1",
      brief: "x",
      agent: "agy",
      effort: "off",
    });
    expect(offForAgy).toContain('Effort non valido ("off") per lo slave agy');
    expect(offForAgy).toContain("none | low | medium | high | xhigh | max");
    const xhighForPi = await h.callMaster("slave_spawn", {
      name: "ko2",
      brief: "x",
      agent: "pi",
      effort: "xhigh",
    });
    expect(xhighForPi).toContain('Effort non valido ("xhigh") per lo slave pi');
    expect(xhighForPi).toContain("off | low | medium | high");
    expect(h.launches.length).toBe(1);
  });

  test("agy termina senza scrivere il report → chiuso failed, master risvegliato, l'output finisce nel report", async () => {
    const h = createHarness({ script: "silent" });
    const spawnText = await h.callMaster("slave_spawn", {
      name: "muto",
      brief: "Fai qualcosa e riporta.",
      agent: "agy",
    });
    const runId = /run ([0-9a-f-]{36})/.exec(spawnText)![1]!;

    await waitFor(() => h.masterPrompts.length === 1);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain('[slave] Il tuo slave "muto"');
    expect(wake).toContain("failed");
    expect(wake).toContain("senza scrivere il report (exit 0)");

    const shown = await h.callMaster("slave_show", { name: "muto" });
    expect(shown).toContain("stato: failed");
    expect(shown).toContain("nessun report scritto dallo slave agy");
    expect(shown).toContain("fake agy: niente report da scrivere");
    expect(shown).toContain("fake agy: errore di prova");
    // Il report di fallback è su disco (lo scrive il Core quando agy non l'ha fatto).
    const reportPath = slaveReportPath(h.ws, runId);
    expect(fs.existsSync(reportPath)).toBe(true);
    expect(fs.readFileSync(reportPath, "utf8")).toContain("exit 0");
  });

  test("cap dell'output: oltre il limite non si accumula altro (l'excerpt usa solo i primi byte)", async () => {
    const h = createHarness({ script: "silent", maxAgyOutputBytes: 16 });
    await h.callMaster("slave_spawn", {
      name: "chiacchiera",
      brief: "Fai qualcosa.",
      agent: "agy",
    });
    await waitFor(() => h.masterPrompts.length === 1);
    const shown = await h.callMaster("slave_show", { name: "chiacchiera" });
    expect(shown).toContain("stato: failed");
    expect(shown).toContain("fake agy: niente");
    expect(shown).not.toContain("report da scrivere");
    expect(shown).not.toContain("errore di prova");
  });

  test("report con `REPORT: failed - …` → l'esito è failed con quella sintesi", async () => {
    const h = createHarness({ script: "failed-report" });
    await h.callMaster("slave_spawn", {
      name: "vuoto",
      brief: "Cerca e riporta.",
      agent: "agy",
    });
    await waitFor(() => h.masterPrompts.length === 1);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain("failed");
    expect(wake).toContain("nessun dato trovato");
    const shown = await h.callMaster("slave_show", { name: "vuoto" });
    expect(shown).toContain("stato: failed");
    expect(shown).toContain("nessun dato trovato");
  });

  test("timeout: il processo agy viene chiuso, il run chiude failed e il master è risvegliato", async () => {
    const h = createHarness({ script: "hang", agyTimeoutMs: 150 });
    const spawnText = await h.callMaster("slave_spawn", {
      name: "lento",
      brief: "Trova tre ristoranti.",
      agent: "agy",
    });
    expect(spawnText).toContain('Slave "lento" avviato in background');
    await waitFor(() => h.masterPrompts.length === 1, 5_000);
    const wake = h.masterPrompts[0]!;
    expect(wake).toContain('[slave] Il tuo slave "lento"');
    expect(wake).toContain("failed");
    expect(wake).toContain("Timeout");
    expect(wake).toContain("150ms");

    const shown = await h.callMaster("slave_show", { name: "lento" });
    expect(shown).toContain("stato: failed");
    expect(shown).toContain("Timeout");
    expect(shown).toContain("fake agy: sto pensando...");
  });

  test("agy mancante → errore chiaro e lo spawn fallisce (nessuno slave creato)", async () => {
    const missing = path.join(os.tmpdir(), "pos-slaves-agy-non-ce", "agy");
    const h = createHarness({ agyBin: missing });
    const text = await h.callMaster("slave_spawn", {
      name: "orfano",
      brief: "Trova tre ristoranti.",
      agent: "agy",
    });
    expect(text).toContain("CLI `agy` non trovato");
    expect(text).toContain("lo slave agy non è partito");
    expect(text).toContain("AGY_BIN");

    // Nessuno slave registrato, nessun processo lanciato, nessun brief lasciato in giro.
    expect(
      await h.callMaster("slave_show", { name: "orfano" }),
    ).toContain('Slave "orfano" non trovato');
    const checked = await h.callMaster("slave_check", {});
    expect(checked).toContain("Mailbox vuota");
    expect(checked).not.toContain("orfano");
    const slavesDir = path.join(h.ws, "slaves");
    const leftovers = fs.existsSync(slavesDir) ? fs.readdirSync(slavesDir) : [];
    expect(leftovers).toEqual([]);
    expect(h.masterPrompts.length).toBe(0);
  });

  test("binario agy che non parte (file non eseguibile) → errore chiaro, lo spawn fallisce", async () => {
    const h = createHarness({ realLauncher: true });
    const text = await h.callMaster("slave_spawn", {
      name: "rotto",
      brief: "Trova tre ristoranti.",
      agent: "agy",
    });
    expect(text).toContain("Impossibile avviare `agy`");
    expect(text).toContain("Lo slave non è partito");
    expect(await h.callMaster("slave_check", {})).toContain("Mailbox vuota");
    expect(await h.callMaster("slave_check", {})).not.toContain("rotto");
    expect(h.masterPrompts.length).toBe(0);
  });

  test("tetto dei paralleli condiviso fra pi e agy; slave_release chiude il processo agy e libera lo slot", async () => {
    const h = createHarness({ script: "hang" });
    expect(
      await h.callMaster("slave_spawn", { name: "a1", brief: "x", agent: "agy" }),
    ).toContain('Slave "a1" avviato');
    expect(
      await h.callMaster("slave_spawn", { name: "a2", brief: "x", agent: "agy" }),
    ).toContain('Slave "a2" avviato');
    expect(await h.callMaster("slave_spawn", { name: "p1", brief: "x" })).toContain(
      'Slave "p1" avviato',
    );
    expect(await h.callMaster("slave_spawn", { name: "p2", brief: "x" })).toContain(
      'Slave "p2" avviato',
    );
    await waitFor(() => h.launches.length === 2);

    const fifth = await h.callMaster("slave_spawn", {
      name: "a3",
      brief: "x",
      agent: "agy",
    });
    expect(fifth).toContain("Limite raggiunto");
    expect(fifth).toContain(`massimo ${DEFAULT_MAX_SLAVES} in parallelo`);
    expect(fifth).toContain("a1");
    expect(fifth).toContain("p1");
    expect(h.launches.length).toBe(2);

    // Rilasciare lo slave agy chiude il processo e libera lo slot (per pi o per agy).
    const released = await h.callMaster("slave_release", { name: "a1" });
    expect(released).toContain('Slave "a1" rilasciato');
    expect(await h.callMaster("slave_show", { name: "a1" })).toContain("stato: released");

    const retry = await h.callMaster("slave_spawn", {
      name: "a3",
      brief: "x",
      agent: "agy",
    });
    expect(retry).toContain('Slave "a3" avviato');
    await waitFor(() => h.launches.length === 3);
    // Nessuno degli slave è finito: la mailbox resta vuota.
    await Bun.sleep(50);
    expect(h.masterPrompts.length).toBe(0);
  });

  test("durabilità del risveglio: chat occupata → il messaggio dello slave agy resta in coda", async () => {
    const h = createHarness();
    const started = startDurableTurn(h.tdb.db, {
      turnId: "turn-live",
      chatId: CHAT_ID,
      userId: "u1",
      messageId: "m-live",
      content: "lavoro del master in corso",
    });
    expect(started.ok).toBe(true);
    await h.callMaster("slave_spawn", {
      name: "bg",
      brief: "Trova tre ristoranti.",
      agent: "agy",
    });

    // La chat è occupata: nessun turno nuovo parte, ma il messaggio è durevole in chat_queue.
    await waitFor(() =>
      h.tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, CHAT_ID)).all().length > 0,
    );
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
    expect(queued[0]!.text).toContain("2 ristoranti trovati");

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
});
