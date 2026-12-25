/**
 * Studio end-to-end (ticket 207): il giro intero di Studio in una storia sola, offline —
 * niente rete, niente chiavi LLM, l'Insegnante è un `FakeAgentSession` che usa i **tool
 * veri** (`read`, `write`, `bash`, `save_artifact`) e le **rotte vere** del Core, come
 * `briefingE2E.test.ts`.
 *
 * Lo scenario del ticket:
 *
 * 1. l'istanza di default «Studio» nasce dalla dichiarazione del plugin; si caricano due
 *    fonti in `inbox/` — un `.txt` e un `.pdf` che l'Insegnante converte con `pdftotext`
 *    via `bash` (un finto `pdftotext` dietro un finto sandbox, come il finto `yt-dlp` del
 *    ticket 199: nessun binario, nessun PDF vero);
 * 2. l'Insegnante legge le fonti, scrive `studio/reti/01-tcp-udp.md` (e `02-http.md`) col
 *    frontmatter e li registra con `save_artifact`; `fonti.md` resta un file di servizio;
 * 3. gli artefatti compaiono in `GET /api/apps/studio/artifacts`: titolo, data, tag,
 *    stato e `order` vengono dal frontmatter; il filtro per tag, quello per `folder` e
 *    l'ordine per `order` funzionano lato API (il raggruppamento in cartelle e i filtri
 *    della superficie stanno in `plugins/studio/web/__tests__/studioLibrary.test.ts`, e il
 *    documento del corpus reso in `plugins/studio/web/__tests__/studioRichRender.test.tsx`);
 * 4. si seleziona un passaggio della lezione: `composeArtifactQuestion` (la funzione pura
 *    del ticket 203) compone il messaggio con citazione, artefatto, sezione e istruzione;
 *    inviato in chat, l'Insegnante lo riceve tale e quale e risponde. (Il gesto nel
 *    renderer — selezione → «Spiega» → bozza nel composer — è in
 *    `web/src/core/layout/__tests__/artifactsSurface.test.tsx`.)
 * 5. le skill `studio` (del plugin) e `artefatti` (condivisa, seminata dal Core) sono
 *    scoperte nel prompt con **nome + descrizione**; il corpo non c'è e si legge col tool
 *    `read` solo quando serve;
 * 6. il corpus code-teacher importato (206, su fixture) diventa artefatti leggibili:
 *    qui si controlla che il contenuto servito dall'API abbia callout, tabella, mermaid e
 *    formula; il render vero è nel test web `studioRichRender.test.tsx`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import type { ChatMessageDto } from "@fuegolab/shared/apps";
import { createArtifactRoutes } from "@core/artifacts/routes";
import type { AppEnv } from "@core/auth/types";
import { createChatRoutes } from "@core/chat/routes";
import { setDefaultDb } from "@core/db/client";
import { registerPluginDefaultInstances } from "@core/instances/defaults";
import { createInstanceResolver } from "@core/instances/request";
import { createInstanceRoutes } from "@core/instances/routes";
import { ensureDefaultInstance } from "@core/instances/store";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "@core/pi/fakeSession";
import type { SessionFactory } from "@core/providers/pi/adapter";
import { PiSessionHost } from "@core/pi/sessionHost";
import type { CustomToolDefinition } from "@core/registry/types";
import { createTempTestDb, type TempTestDb } from "@core/testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "@core/testing/fakeApp";
import { seedArtefattiSkill } from "@core/workspace/artefattiSkill";
import { ensureWorkspace } from "@core/workspace/paths";
import { createWorkspaceRoutes } from "@core/workspace/routes";
import { loadAgentSkills, seedSkillFiles } from "@core/workspace/skills";
import { composeArtifactQuestion } from "../../../../web/src/core/artifacts/askAgent";
import { studioBackendApp } from "../index";
import {
  STUDIO_SKILL_DIRNAME,
  STUDIO_SKILL_FILE_PATHS,
  studioSkillFiles,
} from "../skill";
import { collectCorpus, importCorpusIntoInstance } from "../seed/importCorpus";

// ---------------------------------------------------------------------------
// Fixture dello scenario
// ---------------------------------------------------------------------------

const USER_A = "user-a";
const INSTANCE_ID = "inst-studio-user-a";

const APPUNTI_TXT = [
  "Appunti di reti (lezioni del corso)",
  "",
  "- TCP è affidabile: riscontro e ritrasmissione.",
  "- UDP è veloce ma senza garanzie.",
  "",
].join("\n");

/** Il contenuto di un PDF finto: basta che il file esista e che `pdftotext` lo converta. */
const PDF_BYTES = Buffer.from("%PDF-1.4\n% finto: nessun contenuto vero\n", "utf8");

/** Il testo che il finto `pdftotext` scrive in `out/reti.txt`. */
const PDF_CONVERTED_TEXT = [
  "Reti di calcolatori — capitolo 1",
  "",
  "TCP è affidabile e orientato alla connessione: riscontro, ritrasmissione, ordine.",
  "UDP è senza connessione e non garantisce la consegna: è veloce e leggero.",
  "",
].join("\n");

const LESSON_1 = [
  "---",
  'title: "TCP e UDP"',
  "date: 2026-12-16",
  "tags: [reti, protocolli]",
  "status: bozza",
  "order: 1",
  "---",
  "",
  "# TCP e UDP",
  "",
  "## Come funziona",
  "",
  "TCP garantisce la consegna: ogni segmento ha un riscontro e viene ritrasmesso se manca.",
  "",
  "> [!IMPORTANT] Affidabilità",
  "> TCP numera i segmenti e li riordina; UDP no.",
  "",
  "| Protocollo | Consegna |",
  "| --- | --- |",
  "| TCP | garantita |",
  "| UDP | best effort |",
  "",
  "## Schema",
  "",
  "```mermaid",
  "flowchart LR",
  "  Client -->|SYN| Server",
  "```",
  "",
  "## Fonti",
  "",
  "- appunti-reti.txt, reti.pdf",
  "",
].join("\n");

const LESSON_2 = [
  "---",
  'title: "HTTP"',
  "date: 2026-12-17",
  "tags: [reti]",
  "status: bozza",
  "order: 2",
  "---",
  "",
  "# HTTP",
  "",
  "## Richieste e risposte",
  "",
  "HTTP è un protocollo testuale: una richiesta, una risposta, poi la connessione si chiude.",
  "",
  "> [!NOTE] Stateless",
  "> Ogni richiesta porta con sé tutto quello che serve.",
  "",
  "## Fonti",
  "",
  "- reti.pdf",
  "",
].join("\n");

const FONTI_MD = [
  "# Fonti — Reti",
  "",
  "| Fonte | Tipo | Cosa ne ho tratto | Letto |",
  "| --- | --- | --- | --- |",
  "| appunti-reti.txt | appunti | TCP/UDP, confronto | sì |",
  "| reti.pdf | PDF | cap. 1: TCP e UDP | sì |",
  "",
].join("\n");

/** Il passaggio della lezione che «si seleziona» nella superficie. */
const PASSAGGIO_SELEZIONATO =
  "TCP garantisce la consegna: ogni segmento ha un riscontro e viene ritrasmesso se manca.";
const SEZIONE_SELEZIONATA = "Come funziona";

/** La formula dell'indice corpus: lo stesso documento del test web del renderer. */
const CORPUS_NOMI_MD = [
  "# Nomi, oggetti e mutabilità in Python",
  "",
  "_Una variabile non è una scatola: è un'etichetta incollata a un oggetto._",
  "",
  "> [!IMPORTANT] Quando usare is e quando usare ==",
  "> Usa `is` solo per i singleton.",
  "",
  "| Tipo | Categoria |",
  "| --- | --- |",
  "| `list` | Mutabile |",
  "",
  "```mermaid",
  "flowchart LR",
  '  A["nome"] --> B["oggetto"]',
  "```",
  "",
  "Formula in linea: $x^2 + y^2 = z^2$.",
  "",
  "$$",
  "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
  "$$",
  "",
].join("\n");

const CORPUS_TIPI_MD = [
  "# Tipi e contratti",
  "",
  "Testo della seconda lezione.",
  "",
].join("\n");

const CORPUS_DATE = new Date("2026-12-01T10:00:00.000Z");

const REPLY_MARKER = "TCP garantisce l'ordine: è il senso del passaggio selezionato.";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

// ---------------------------------------------------------------------------
// Il finto sandbox col finto `pdftotext`
// ---------------------------------------------------------------------------

interface FakeSandbox {
  url: string;
  commands: string[];
  stop: () => void;
}

function ndjson(events: Array<Record<string, unknown>>): Response {
  return new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
    status: 200,
    headers: { "content-type": "application/x-ndjson" },
  });
}

/**
 * Il sandbox finto (come il finto `yt-dlp` del ticket 199): risponde al protocollo
 * `/exec` dell'officina (JSONL `out`/`exit`) e conosce **un solo** comando, il finto
 * `pdftotext`: `pdftotext [-layout] <sorgente> <destinazione>` scrive il testo convertito
 * in `<destinazione>` dentro il workspace. Nessun processo, nessun binario, nessuna rete.
 */
function startFakeSandbox(workspaceDir: string): FakeSandbox {
  const commands: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/exec" || request.method !== "POST") {
        return new Response("rotta non supportata", { status: 404 });
      }
      const body = (await request.json().catch(() => ({}))) as { cmd?: unknown };
      const command = String(body.cmd ?? "").trim();
      commands.push(command);

      const match = /^pdftotext\s+(?:-\w+\s+)*(\S+)\s+(\S+)$/.exec(command);
      if (!match) {
        return ndjson([
          { type: "out", data: `fake sandbox: comando non supportato: ${command}\n` },
          { type: "exit", code: 2 },
        ]);
      }
      const source = path.join(workspaceDir, ...match[1]!.split("/"));
      const dest = path.join(workspaceDir, ...match[2]!.split("/"));
      if (!fs.existsSync(source)) {
        return ndjson([
          { type: "out", data: `pdftotext: ${match[1]} non esiste nel workspace\n` },
          { type: "exit", code: 1 },
        ]);
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, PDF_CONVERTED_TEXT, "utf8");
      return ndjson([{ type: "exit", code: 0 }]);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    commands,
    stop: () => {
      void server.stop(true);
    },
  };
}

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

interface ToolResult {
  content: Array<{ type?: string; text?: string }>;
}

/**
 * Chiama un tool come fa il SDK: `execute(id, args, signal, onUpdate, ctx)`. Il `ctx`
 * finto porta solo quello che serve al `bash` di Pi (`sessionManager` per le variabili
 * `PI_SESSION_*`): gli altri tool del Core non lo guardano.
 */
async function callTool(
  tool: CustomToolDefinition,
  args: unknown,
): Promise<{ raw: ToolResult; text: string }> {
  const execute = tool.execute as unknown as (
    id: string,
    params: unknown,
    signal?: unknown,
    onUpdate?: unknown,
    ctx?: unknown,
  ) => Promise<ToolResult>;
  const toolCtx = {
    sessionManager: { getSessionId: () => "e2e-session", getSessionFile: () => null },
  };
  const raw = await execute(
    `tc-${tool.name}`,
    args,
    undefined,
    undefined,
    toolCtx as never,
  );
  const text = raw.content.find((block) => typeof block.text === "string")?.text ?? "";
  return { raw, text };
}

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFixture(root: string, relative: string, content: string): string {
  const absolute = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content, "utf8");
  return absolute;
}

// ---------------------------------------------------------------------------
// Lo scenario 1–6
// ---------------------------------------------------------------------------

describe("Studio end-to-end: fonti → lezione → artefatto → selezione → chat (207)", () => {
  test(
    "scenario 1–6: istanza «Studio», fonti (txt + pdf), Insegnante finto coi tool veri, superficie Artefatti, «spiega» e skill",
    async () => {
      const tdb: TempTestDb = createTempTestDb();
      cleanups.push(tdb.cleanup);
      tdb.seedUsers([{ id: USER_A, name: "Alice", email: "alice@example.com" }]);

      // I tool del Core (`save_artifact`) usano il db di default, come in `createCore`.
      const previousDataDir = process.env.DATA_DIR;
      setDefaultDb({
        db: tdb.db as never,
        sqlite: tdb.sqlite,
        path: tdb.dbPath,
        close: () => {},
      });
      process.env.DATA_DIR = tdb.dataDir;
      cleanups.push(() => {
        setDefaultDb(null);
        if (previousDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = previousDataDir;
      });

      // ── 1. L'istanza di default «Studio» nasce dalla dichiarazione del plugin ────────
      registerPluginDefaultInstances(tdb.db, [studioBackendApp]);
      const instance = ensureDefaultInstance(tdb.db, {
        userId: USER_A,
        appId: "studio",
      })!;
      expect(instance).toMatchObject({
        id: INSTANCE_ID,
        appId: "studio",
        name: "Studio",
      });

      // La skill condivisa `artefatti`: in produzione la semina `createCore` all'avvio.
      expect(seedArtefattiSkill(tdb.dataDir).error).toBeUndefined();

      const workspaceDir = ensureWorkspace(INSTANCE_ID, tdb.dataDir);
      const fakeSandbox = startFakeSandbox(workspaceDir);
      cleanups.push(fakeSandbox.stop);

      // Cosa ha visto e fatto l'Insegnante finto, per le asserzioni.
      const observed = {
        skills: [] as Array<{
          prompt: string;
          names: string[];
          warnings: string[];
        }>,
        skillReads: [] as string[],
        sourceReads: [] as string[],
        saveResults: [] as Array<{ status?: string; created?: boolean; path?: string }>,
        questionPrompts: [] as string[],
        toolNames: [] as string[],
      };

      const sessionFactory: SessionFactory = async (input) => {
        const byName = new Map(input.customTools.map((tool) => [tool.name, tool]));
        const readTool = byName.get("read");
        const writeTool = byName.get("write");
        const saveTool = byName.get("save_artifact");
        const bashTool = byName.get("bash");
        if (!readTool || !writeTool || !saveTool || !bashTool || !input.workspaceDir) {
          throw new Error(
            `Tool dell'Insegnante mancanti: ${[...byName.keys()].sort().join(", ")}`,
          );
        }
        if (observed.toolNames.length === 0) {
          // Nessun tool di dominio: solo quelli del Core che stanno col workspace.
          observed.toolNames = [...byName.keys()].sort();
        }

        // Lo stesso passo di `createDefaultSession`: la skill del plugin si semina nel
        // workspace prima del loader, che la scopre insieme alla skill condivisa.
        seedSkillFiles(input.workspaceDir, STUDIO_SKILL_DIRNAME, studioSkillFiles());
        const loaded = loadAgentSkills({
          workspaceDir: input.workspaceDir,
          sandboxDir: input.sandboxDir,
          agentDir: input.agentDir,
        });
        observed.skills.push({
          prompt: loaded.prompt,
          names: loaded.skills.map((skill) => skill.name).sort(),
          warnings: loaded.warnings,
        });

        return new FakeAgentSession({
          activeToolNames: input.allowedToolNames,
          onPrompt: async ({ text, emit }) => {
            const useTool = async (
              tool: CustomToolDefinition,
              args: unknown,
              callId: string,
            ): Promise<string> => {
              emit(fakeToolExecutionStartEvent(callId, tool.name, args));
              const result = await callTool(tool, args);
              emit(fakeToolExecutionEndEvent(callId, tool.name, result.raw));
              return result.text;
            };

            if (text.startsWith("Spiega questo passaggio:")) {
              // La domanda composta dalla selezione arriva tale e quale.
              observed.questionPrompts.push(text);
              emit(fakeTextDeltaEvent(REPLY_MARKER));
              return;
            }

            // ── 2. Le skill si leggono solo ora, su richiesta, col tool `read` ────────
            observed.skillReads.push(
              await useTool(readTool, { path: "skills/studio/SKILL.md" }, "tc-skill-studio"),
            );
            observed.skillReads.push(
              await useTool(
                readTool,
                { path: "skills/artefatti/SKILL.md" },
                "tc-skill-artefatti",
              ),
            );

            // Le fonti: il .txt si legge diretto, il .pdf si converte con `bash`.
            observed.sourceReads.push(
              await useTool(readTool, { path: "inbox/appunti-reti.txt" }, "tc-src-txt"),
            );
            await useTool(
              bashTool,
              { command: "pdftotext -layout inbox/reti.pdf out/reti.txt" },
              "tc-pdftotext",
            );
            observed.sourceReads.push(
              await useTool(readTool, { path: "out/reti.txt" }, "tc-src-pdf"),
            );

            // L'indice della materia è un file di servizio, non un artefatto.
            await useTool(
              writeTool,
              { path: "studio/reti/fonti.md", content: FONTI_MD },
              "tc-write-fonti",
            );

            for (const [index, lesson] of [LESSON_1, LESSON_2].entries()) {
              const path =
                index === 0
                  ? "studio/reti/01-tcp-udp.md"
                  : "studio/reti/02-http.md";
              await useTool(writeTool, { path, content: lesson }, `tc-write-${index}`);
              const saved = await useTool(saveTool, { path }, `tc-save-${index}`);
              observed.saveResults.push(JSON.parse(saved));
            }

            emit(
              fakeTextDeltaEvent(
                "Ho scritto due lezioni in studio/reti/: 01-tcp-udp.md e 02-http.md (bozze).",
              ),
            );
          },
        });
      };

      const sessionHost = new PiSessionHost({
        dataDir: tdb.dataDir,
        turnTimeoutMs: 10_000,
        // Il protocollo è quello vero dell'officina; dall'altra parte c'è il finto.
        sandboxConfig: {
          url: fakeSandbox.url,
          token: "segreto-e2e-studio",
          mode: "single",
          bashEnabled: true,
        },
        sessionFactory,
      });
      cleanups.push(() => sessionHost.disposeAll());

      const getApp = (appId: string) => (appId === "studio" ? studioBackendApp : undefined);
      const app = createHeaderAuthHono({
        [USER_A]: makeFakeSessionUser(USER_A, "Alice"),
      });
      const api = new Hono<AppEnv>();
      api.route("/", createInstanceRoutes({ db: tdb.db, getApp }));
      api.route(
        "/",
        createChatRoutes({ db: tdb.db, sessionHost, getApp, dataDir: tdb.dataDir }),
      );
      api.route("/", createArtifactRoutes({ db: tdb.db, dataDir: tdb.dataDir }));
      api.route(
        "/",
        createWorkspaceRoutes({ db: tdb.db, dataDir: tdb.dataDir, getApp }),
      );
      app.route("/api", api);

      function req(
        method: "GET" | "POST" | "PATCH" | "DELETE",
        urlPath: string,
        options: { user?: string; body?: unknown } = {},
      ): Promise<Response> {
        const headers: Record<string, string> = {};
        if (options.user) headers["x-test-user"] = options.user;
        if (options.body !== undefined) headers["content-type"] = "application/json";
        return Promise.resolve(
          app.request(`/api${urlPath}`, {
            method,
            headers,
            ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
          }),
        );
      }

      async function json<T>(res: Response): Promise<T> {
        return (await res.json()) as T;
      }

      async function upload(
        name: string,
        content: string | Uint8Array,
        type: string,
      ): Promise<Response> {
        const part: BlobPart =
          typeof content === "string" ? content : new Uint8Array(content);
        const form = new FormData();
        form.append("file", new File([part], name, { type }));
        return app.request(
          `/api/workspace/upload?appId=studio&agentId=insegnante&instanceId=${INSTANCE_ID}`,
          {
            method: "POST",
            headers: { "x-test-user": USER_A },
            body: form,
          },
        );
      }

      async function listArtifacts(
        query: {
          status?: string;
          tag?: string[];
          folder?: string;
          sort?: string;
          dir?: string;
        } = {},
      ): Promise<ArtifactDto[]> {
        const params = new URLSearchParams({ instance: INSTANCE_ID });
        if (query.status) params.set("status", query.status);
        for (const tag of query.tag ?? []) params.append("tag", tag);
        if (query.folder) params.set("folder", query.folder);
        if (query.sort) params.set("sort", query.sort);
        if (query.dir) params.set("dir", query.dir);
        const res = await req("GET", `/apps/studio/artifacts?${params.toString()}`, {
          user: USER_A,
        });
        expect(res.status).toBe(200);
        return json<ArtifactDto[]>(res);
      }

      async function artifactContent(artifactId: string): Promise<string> {
        const res = await req("GET", `/artifacts/${artifactId}/content`, {
          user: USER_A,
        });
        expect(res.status).toBe(200);
        return (await json<ArtifactContentDto>(res)).content;
      }

      async function sendMessage(content: string): Promise<void> {
        const res = await req("POST", `/chats/${chatId}/messages`, {
          user: USER_A,
          body: { content },
        });
        expect(res.status).toBe(200);
        const sse = await res.text();
        const errorAt = sse.indexOf("event: error");
        if (errorAt >= 0) {
          const dataLine = sse
            .slice(errorAt)
            .split("\n")
            .find((line) => line.startsWith("data: "));
          throw new Error(`Turno fallito: ${dataLine?.slice("data: ".length)}`);
        }
      }

      // ── 1. L'istanza si vede dalla rotta vera e accetta le fonti in `inbox/` ───────
      const instancesRes = await req("GET", "/v1/instances?app=studio", {
        user: USER_A,
      });
      expect(instancesRes.status).toBe(200);
      const instancesBody = await json<{
        instances: Array<{ id: string; appId: string; name: string }>;
      }>(instancesRes);
      expect(instancesBody.instances.map((row) => `${row.id}:${row.appId}:${row.name}`)).toEqual([
        `${INSTANCE_ID}:studio:Studio`,
      ]);

      expect((await upload("appunti-reti.txt", APPUNTI_TXT, "text/plain")).status).toBe(201);
      expect(
        (await upload("reti.pdf", PDF_BYTES, "application/pdf")).status,
      ).toBe(201);

      const inboxListRes = await req(
        "GET",
        `/workspace?appId=studio&agentId=insegnante&instanceId=${INSTANCE_ID}&path=inbox`,
        { user: USER_A },
      );
      expect(inboxListRes.status).toBe(200);
      const inboxList = await json<{ entries: Array<{ name: string; type: string }> }>(
        inboxListRes,
      );
      expect(inboxList.entries.map((entry) => entry.name).sort()).toEqual([
        "appunti-reti.txt",
        "reti.pdf",
      ]);

      const chatRes = await req("POST", "/apps/studio/chats", {
        user: USER_A,
        body: { instanceId: INSTANCE_ID, agentId: "insegnante" },
      });
      expect(chatRes.status).toBe(201);
      const chatId = (await json<{ id: string }>(chatRes)).id;

      // ── 2. L'Insegnante legge le fonti e scrive + registra le lezioni ─────────────
      await sendMessage("Prepara le lezioni dalle fonti in inbox");

      // Nessun tool di dominio: solo quelli del Core attorno al workspace e HITL.
      expect(observed.toolNames).toEqual([
        "append_file",
        "bash",
        "delete_file",
        "deliver_file",
        "enrich_places",
        "geocode_place",
        "google_maps_place",
        "hitl_status",
        "hitl_wait",
        "move_file",
        "notify_user",
        "propose_form",
        "read",
        "save_artifact",
        "write",
      ]);

      // Il .txt letto col tool `read`; il .pdf convertito col `bash` (finto pdftotext) e
      // poi letto: la fonte c'è arrivata davvero, nell'output del tool.
      expect(observed.sourceReads[0]).toContain("TCP è affidabile: riscontro e ritrasmissione");
      expect(fakeSandbox.commands).toEqual([
        "pdftotext -layout inbox/reti.pdf out/reti.txt",
      ]);
      expect(fs.readFileSync(path.join(workspaceDir, "out", "reti.txt"), "utf8")).toBe(
        PDF_CONVERTED_TEXT,
      );
      expect(observed.sourceReads[1]).toContain("UDP è senza connessione");

      // `save_artifact` ha risposto ok per entrambe le lezioni.
      expect(observed.saveResults).toHaveLength(2);
      for (const saved of observed.saveResults) {
        expect(saved).toMatchObject({ status: "ok", created: true });
      }

      // `fonti.md` è un file di servizio: sta nel workspace, non fra gli artefatti.
      expect(fs.existsSync(path.join(workspaceDir, "studio", "reti", "fonti.md"))).toBe(
        true,
      );

      // ── 3. La superficie Artefatti: elenco, proprietà dal frontmatter, filtri ──────
      const listed = await listArtifacts();
      expect(listed.map((artifact) => artifact.path).sort()).toEqual([
        "studio/reti/01-tcp-udp.md",
        "studio/reti/02-http.md",
      ]);
      // Il file di servizio non è mai diventato un artefatto.
      expect(listed.some((artifact) => artifact.path.endsWith("fonti.md"))).toBe(false);

      const tcp = listed.find(
        (artifact) => artifact.path === "studio/reti/01-tcp-udp.md",
      )!;
      expect(tcp).toMatchObject({
        instanceId: INSTANCE_ID,
        appId: "studio",
        kind: "md",
        title: "TCP e UDP",
        tags: ["reti", "protocolli"],
        status: "bozza",
        order: 1,
        createdByKind: "agent",
        createdBy: "insegnante",
        chatId,
      });
      // La data del documento viene dal frontmatter (`2026-12-16`), non dall'istante del
      // salvataggio.
      expect(tcp.date).toBe("2026-12-16T00:00:00.000Z");

      const http = listed.find(
        (artifact) => artifact.path === "studio/reti/02-http.md",
      )!;
      expect(http).toMatchObject({
        title: "HTTP",
        tags: ["reti"],
        status: "bozza",
        order: 2,
      });
      expect(http.date).toBe("2026-12-17T00:00:00.000Z");

      // Il contenuto servito è il file sul disco (frontmatter compreso) ed è il documento
      // ricco che l'Insegnante ha scritto.
      const tcpContent = await artifactContent(tcp.id);
      expect(tcpContent).toBe(
        fs.readFileSync(path.join(workspaceDir, "studio", "reti", "01-tcp-udp.md"), "utf8"),
      );
      expect(tcpContent).toContain("# TCP e UDP");
      expect(tcpContent).toContain("## Come funziona");
      expect(tcpContent).toContain("> [!IMPORTANT] Affidabilità");
      expect(tcpContent).toContain("```mermaid");
      expect(tcpContent).toContain(PASSAGGIO_SELEZIONATO);

      // Filtro per tag (ripetibile: tutti i tag), per folder, per status.
      expect((await listArtifacts({ tag: ["reti"] })).map((a) => a.path).sort()).toEqual([
        "studio/reti/01-tcp-udp.md",
        "studio/reti/02-http.md",
      ]);
      expect(
        (await listArtifacts({ tag: ["protocolli"] })).map((a) => a.path),
      ).toEqual(["studio/reti/01-tcp-udp.md"]);
      expect(await listArtifacts({ tag: ["reti", "protocolli"] })).toHaveLength(1);
      expect(await listArtifacts({ tag: ["inesistente"] })).toHaveLength(0);
      expect(await listArtifacts({ status: "pubblicata" })).toHaveLength(0);
      expect(await listArtifacts({ status: "bozza" })).toHaveLength(2);
      expect(
        (await listArtifacts({ folder: "studio/reti" })).map((a) => a.path).sort(),
      ).toEqual(["studio/reti/01-tcp-udp.md", "studio/reti/02-http.md"]);
      expect(await listArtifacts({ folder: "studio/altro" })).toHaveLength(0);

      // Ordine per `order`: la serie 01 → 02 (e il contrario con `dir=desc`).
      expect(
        (await listArtifacts({ sort: "order", dir: "asc" })).map((a) => a.order),
      ).toEqual([1, 2]);
      expect(
        (await listArtifacts({ sort: "order", dir: "desc" })).map((a) => a.order),
      ).toEqual([2, 1]);
      // Default dell'API: per data del documento, dal più recente.
      expect((await listArtifacts()).map((a) => a.path)).toEqual([
        "studio/reti/02-http.md",
        "studio/reti/01-tcp-udp.md",
      ]);

      // ── 4. Selezione di un passaggio → «chiedi all'agente» → la chat ───────────────
      // La selezione è un pezzo del documento reso: il passaggio esiste nel contenuto
      // dell'artefatto, sotto la sezione «Come funziona».
      expect(tcpContent).toContain(`## ${SEZIONE_SELEZIONATA}`);
      const domanda = composeArtifactQuestion({
        quote: PASSAGGIO_SELEZIONATO,
        artifact: { title: tcp.title, path: tcp.path },
        section: SEZIONE_SELEZIONATA,
        instruction: "Spiega questo passaggio",
      });
      expect(domanda).toBe(
        [
          "Spiega questo passaggio:",
          "",
          `> ${PASSAGGIO_SELEZIONATO}`,
          "",
          "Artefatto: TCP e UDP — studio/reti/01-tcp-udp.md",
          "Sezione: Come funziona",
        ].join("\n"),
      );

      await sendMessage(domanda);
      // L'Insegnante ha ricevuto il messaggio precompilato, citazione e contesto inclusi.
      expect(observed.questionPrompts).toEqual([domanda]);

      const messagesRes = await req("GET", `/chats/${chatId}/messages`, {
        user: USER_A,
      });
      expect(messagesRes.status).toBe(200);
      const transcript = await json<{ messages: ChatMessageDto[] }>(messagesRes);
      const userMessages = transcript.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content);
      expect(userMessages).toContain(domanda);
      const replies = transcript.messages.filter((message) => message.role === "assistant");
      expect(replies.some((message) => message.content.includes(REPLY_MARKER))).toBe(true);
      // La domanda non ha creato artefatti nuovi.
      expect(await listArtifacts()).toHaveLength(2);

      // ── 5. Le skill: nel prompt nome + descrizione, il corpo si legge su richiesta ─
      const skillSnapshot = observed.skills[0]!;
      expect(skillSnapshot.warnings).toEqual([]);
      expect(skillSnapshot.names).toEqual(["artefatti", "studio"]);
      // Nel prompt: i nomi e le descrizioni delle due skill (l'apostrofo è escape XML).
      expect(skillSnapshot.prompt).toContain("studio");
      expect(skillSnapshot.prompt).toContain("Procedura dell");
      expect(skillSnapshot.prompt).toContain("Insegnante di Studio");
      expect(skillSnapshot.prompt).toContain("artefatti");
      expect(skillSnapshot.prompt).toContain("Come scrivere un documento che resta");
      // ...ma non il corpo: la divulgazione progressiva è vera.
      expect(skillSnapshot.prompt).not.toContain("dalla fonte alla lezione");
      expect(skillSnapshot.prompt).not.toContain("Il giro è sempre lo stesso");
      expect(skillSnapshot.prompt).not.toContain("Leggere le fonti");
      expect(skillSnapshot.prompt.length).toBeLessThan(2_000);

      // Il corpo è arrivato col tool `read`, quando il finto Insegnante l'ha chiesto.
      expect(observed.skillReads).toHaveLength(2);
      expect(observed.skillReads[0]).toContain("dalla fonte alla lezione");
      expect(observed.skillReads[0]).toContain("Leggere le fonti");
      expect(observed.skillReads[1]).toContain("Il giro è sempre lo stesso");
      expect(observed.skillReads[1]).toContain("Registrare con");
      // Anche le reference stanno su disco nel workspace, pronte per lo stesso `read`.
      for (const relative of STUDIO_SKILL_FILE_PATHS) {
        expect(
          fs.existsSync(
            path.join(workspaceDir, "skills", "studio", ...relative.split("/")),
          ),
        ).toBe(true);
      }

      // ── 6. Il corpus code-teacher importato (206) si legge ────────────────────────
      const corpusDir = tempDir("studio-corpus-e2e-");
      const nomiFile = writeFixture(corpusDir, "00-python-base/01-nomi.md", CORPUS_NOMI_MD);
      const tipiFile = writeFixture(corpusDir, "00-python-base/02-tipi.md", CORPUS_TIPI_MD);
      for (const file of [nomiFile, tipiFile]) {
        fs.utimesSync(file, CORPUS_DATE, CORPUS_DATE);
      }

      const importNow = new Date("2026-12-18T08:00:00.000Z");
      const corpus = collectCorpus(corpusDir, { now: importNow });
      const summary = importCorpusIntoInstance(tdb.db, {
        corpus,
        instanceId: INSTANCE_ID,
        dataDir: tdb.dataDir,
        ownerUserId: USER_A,
        now: importNow,
      });
      expect(summary).toMatchObject({
        instanceId: INSTANCE_ID,
        lessons: 2,
        created: 2,
        updated: 0,
        written: 2,
      });

      const afterImport = await listArtifacts();
      expect(afterImport).toHaveLength(4);
      const nomi = afterImport.find(
        (artifact) => artifact.path === "studio/00-python-base/01-nomi.md",
      )!;
      expect(nomi).toMatchObject({
        title: "Nomi, oggetti e mutabilità in Python",
        tags: ["python-base"],
        status: "pubblicata",
        order: 1,
        createdByKind: "user",
        createdBy: USER_A,
      });
      expect(nomi.date).toBe("2026-12-01T00:00:00.000Z");

      // Il contenuto servito dall'API ha tutti i pezzi del documento ricco: il render
      // vero (callout, tabella, mermaid, formula) è in `studioRichRender.test.tsx`.
      const nomiContent = await artifactContent(nomi.id);
      expect(nomiContent).toContain("> [!IMPORTANT] Quando usare is e quando usare ==");
      expect(nomiContent).toContain("| `list` | Mutabile |");
      expect(nomiContent).toContain("```mermaid");
      expect(nomiContent).toContain("$x^2 + y^2 = z^2$");
      expect(nomiContent).toContain("\\int_0^1 x^2 \\, dx = \\frac{1}{3}");
      expect(nomiContent).toContain("# Nomi, oggetti e mutabilità in Python");

      // La superficie ora ha due cartelle: il filtro per tag e l'ordine valgono anche
      // sugli artefatti importati.
      expect(
        (await listArtifacts({ tag: ["python-base"] })).map((a) => a.path).sort(),
      ).toEqual([
        "studio/00-python-base/01-nomi.md",
        "studio/00-python-base/02-tipi.md",
      ]);
      expect(
        (
          await listArtifacts({
            folder: "studio/00-python-base",
            sort: "order",
            dir: "asc",
          })
        ).map((a) => a.path),
      ).toEqual([
        "studio/00-python-base/01-nomi.md",
        "studio/00-python-base/02-tipi.md",
      ]);
      expect((await listArtifacts({ tag: ["reti"] })).map((a) => a.path).sort()).toEqual([
        "studio/reti/01-tcp-udp.md",
        "studio/reti/02-http.md",
      ]);
    },
    20_000,
  );
});
