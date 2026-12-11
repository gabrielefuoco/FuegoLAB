/**
 * Contract test contro la versione **pinnata** di Pi SDK (ticket 139, Q18 §2).
 *
 * Gli altri test usano `FakeAgentSession`: dimostrano la nostra logica, non il contratto
 * dell'SDK. Se `@earendil-works/pi-coding-agent` cambia forma — un evento rinominato, un
 * metodo che sparisce, `getContextUsage()` che restituisce un'altra cosa — la suite
 * offline resta verde e l'app si rompe in produzione. Questo script è l'unico posto che
 * parla con l'SDK vero.
 *
 * Verifica cinque assunzioni su cui è costruito `server/src/core/pi/sessionHost.ts`:
 *
 *  1. `noTools: "all"` + `customTools` espone **esattamente** i tool dichiarati
 *     (`getActiveToolNames()`), niente tool di default nascosti;
 *  2. il fine turno è l'evento `agent_settled` (l'ultimo, uno solo);
 *  3. `getContextUsage()?.tokens` è un numero dopo un turno;
 *  4. `abort()` risolve e `prompt()` risolve comunque (non rigetta): è l'assunzione su
 *     cui si regge `runTurn()` per Stop e timeout;
 *  5. `setAutoCompactionEnabled(true)` / `autoCompactionEnabled` e `compact()` esistono e
 *     si comportano come dice la doc della compaction (ticket 147).
 *
 * ## Come si lancia
 *
 * ```
 * bun run test:contract          # dalla radice
 * cd server && bun run test:contract
 * ```
 *
 * **Non** fa parte di `bun test`: costa token e rete, quindi non deve mai girare in CI
 * senza segreti. Senza chiave API esce 0 con "skipped" (così un job che lo invoca senza
 * segreti non è rosso).
 *
 * Chiave: `OPENCODE_API_KEY` oppure una credenziale già salvata in
 * `AGENT_DIR/auth.json` (default `~/.pi/agent`). Provider/modello: `LLM_PROVIDER` /
 * `LLM_MODEL`, default `opencode-go` / `deepseek-v4.1-flash`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { strict as assert } from "node:assert";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  readStoredCredential,
  SessionManager,
  type AgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const EXPECTED_SDK_VERSION = "1.8.0";
const PROVIDER = process.env.LLM_PROVIDER?.trim() || "opencode-go";
const MODEL_ID = process.env.LLM_MODEL?.trim() || "deepseek-v4.1-flash";
const AGENT_DIR = process.env.AGENT_DIR?.trim() || path.join(os.homedir(), ".pi", "agent");
const TURN_TIMEOUT_MS = 60_000;

function log(message: string): void {
  console.log(`[contract] ${message}`);
}

/** Versione installata dell'SDK: prova sia il node_modules locale sia quello hoistato. */
function installedSdkVersion(): string | null {
  const candidates = [
    path.join(import.meta.dir, "..", "node_modules", "@earendil-works", "pi-coding-agent", "package.json"),
    path.join(import.meta.dir, "..", "..", "node_modules", "@earendil-works", "pi-coding-agent", "package.json"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const parsed: unknown = JSON.parse(fs.readFileSync(candidate, "utf8"));
    if (parsed && typeof parsed === "object" && "version" in parsed) {
      return String((parsed as { version: unknown }).version);
    }
  }
  return null;
}

function resolveApiKey(): string | null {
  const fromEnv = process.env.OPENCODE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const credential = readStoredCredential(PROVIDER, path.join(AGENT_DIR, "auth.json"));
    if (credential?.type === "api_key" && credential.key) return credential.key;
  } catch {
    // auth.json assente o illeggibile: si prova comunque l'env, già controllato sopra.
  }
  return null;
}

interface Check {
  name: string;
  run: () => Promise<void> | void;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${label}: nessuna risposta entro ${ms} ms`)),
        ms,
      );
      timer.unref?.();
    }),
  ]);
}

async function main(): Promise<void> {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    log(
      `skipped — nessuna chiave API per "${PROVIDER}" (OPENCODE_API_KEY o ${path.join(AGENT_DIR, "auth.json")} assenti)`,
    );
    log("lo script non fa chiamate di rete: contract test non eseguito, exit 0");
    return;
  }

  const version = installedSdkVersion();
  if (version && version !== EXPECTED_SDK_VERSION) {
    log(`ATTENZIONE: SDK installato ${version}, atteso ${EXPECTED_SDK_VERSION}`);
    assert.equal(version, EXPECTED_SDK_VERSION, "versione Pi SDK non allineata al contract");
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pos-contract-"));
  const agentDir = path.join(tmpRoot, "agent");
  const sandboxDir = path.join(tmpRoot, "sandbox");
  const sessionsDir = path.join(tmpRoot, "sessions");
  for (const dir of [agentDir, sandboxDir, sessionsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
  const events: AgentSessionEvent[] = [];

  try {
    const modelRuntime = await ModelRuntime.create({
      authPath: path.join(agentDir, "auth.json"),
      modelsPath: null,
    });
    await modelRuntime.setRuntimeApiKey(PROVIDER, apiKey);

    const model = modelRuntime.getModel(PROVIDER, MODEL_ID);
    assert.ok(model, `modello ${PROVIDER}/${MODEL_ID} non risolvibile`);

    const loader = new DefaultResourceLoader({
      cwd: sandboxDir,
      agentDir,
      noExtensions: true,
      systemPromptOverride: () =>
        "Sei un assistente di contract test. Usa contract_ping quando richiesto e rispondi in poche parole.",
      appendSystemPromptOverride: () => [],
    });
    await loader.reload();

    let pingCalls = 0;
    const opened = await createAgentSession({
      cwd: sandboxDir,
      agentDir,
      modelRuntime,
      model: model!,
      thinkingLevel: "off",
      resourceLoader: loader,
      sessionManager: SessionManager.create(sandboxDir, sessionsDir),
      noTools: "all",
      tools: ["contract_ping"],
      customTools: [
        {
          name: "contract_ping",
          label: "Ping",
          description: "Restituisce pong per il contract test",
          parameters: Type.Object({ x: Type.String() }),
          execute: async (_toolCallId: string, params: { x: string }) => {
            pingCalls += 1;
            return {
              content: [{ type: "text" as const, text: `pong:${params.x}` }],
              details: {},
            };
          },
        },
      ],
    });
    session = opened.session;
    session.subscribe((event) => {
      events.push(event);
    });

    const checks: Check[] = [
      {
        name: "auto-compaction nativa disponibile e attivabile (ticket 147)",
        run: () => {
          assert.equal(typeof session!.setAutoCompactionEnabled, "function");
          assert.equal(typeof session!.compact, "function");
          session!.setAutoCompactionEnabled(true);
          assert.equal(
            session!.autoCompactionEnabled,
            true,
            "setAutoCompactionEnabled(true) non ha effetto sul getter",
          );
        },
      },
      {
        name: "tool attivi esatti (nessun tool di default nascosto)",
        run: () => {
          assert.deepEqual(session!.getActiveToolNames(), ["contract_ping"]);
          assert.equal(typeof session!.getContextUsage, "function");
          assert.equal(typeof session!.abort, "function");
          assert.equal(typeof session!.steer, "function");
        },
      },
      {
        name: "un turno vero finisce su agent_settled (uno solo, ultimo evento)",
        run: async () => {
          events.length = 0;
          await withTimeout(
            session!.prompt("Chiama contract_ping con x='contract' e poi rispondi solo OK."),
            TURN_TIMEOUT_MS,
            "prompt()",
          );
          const settled = events.filter((event) => event.type === "agent_settled");
          assert.equal(settled.length, 1, "agent_settled deve arrivare esattamente una volta");
          assert.equal(events.at(-1)?.type, "agent_settled", "agent_settled deve chiudere il turno");
          assert.equal((settled[0] as { aborted: boolean }).aborted, false);
        },
      },
      {
        name: "il tool dichiarato è stato davvero eseguito",
        run: () => {
          assert.ok(pingCalls >= 1, "contract_ping non è stato chiamato dal modello");
        },
      },
      {
        name: "getContextUsage().tokens è un numero dopo il turno",
        run: () => {
          const usage = session!.getContextUsage();
          assert.ok(usage, "getContextUsage() ha restituito undefined");
          assert.equal(typeof usage!.tokens, "number");
          assert.ok((usage!.tokens ?? 0) > 0, `tokens attesi > 0, ottenuto ${usage!.tokens}`);
        },
      },
      {
        name: "abort() risolve e prompt() risolve comunque (nessuna eccezione)",
        run: async () => {
          events.length = 0;
          const promptPromise = session!.prompt(
            "Scrivi un elenco di 500 parole sugli oceani, senza fermarti.",
          );
          // Attende che il modello produca qualcosa, poi interrompe.
          for (let i = 0; i < 200 && events.length === 0; i += 1) {
            await Bun.sleep(10);
          }
          await withTimeout(session!.abort(), 10_000, "abort()");
          await withTimeout(promptPromise, 10_000, "prompt() dopo abort()");
          const settled = events.filter((event) => event.type === "agent_settled");
          assert.equal(settled.length, 1, "agent_settled deve chiudere anche il turno abortito");
        },
      },
    ];

    let failures = 0;
    for (const check of checks) {
      try {
        await check.run();
        log(`ok    ${check.name}`);
      } catch (error) {
        failures += 1;
        log(`FAIL  ${check.name}`);
        log(`      ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (failures > 0) {
      log(`${failures}/${checks.length} verifiche di contratto fallite — il contract Pi SDK è rotto`);
      process.exitCode = 1;
      return;
    }
    log(`tutte le ${checks.length} verifiche di contratto superate (SDK ${version ?? "?"}, ${PROVIDER}/${MODEL_ID})`);
  } finally {
    try {
      session?.dispose();
    } catch {
      // best effort
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

await main();
