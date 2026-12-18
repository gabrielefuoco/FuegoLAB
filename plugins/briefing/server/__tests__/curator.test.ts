import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { ToolContext } from "@core/registry/types";
import {
  guardWorkspaceWrite,
  resolveAgentToolPolicy,
} from "@core/pi/toolPolicy";
import { createSaveArtifactTool } from "@core/artifacts/saveArtifactTool";
import * as coreSchema from "@core/db/schema";
import { loadAgentSkills, seedSkillFiles } from "@core/workspace/skills";
import {
  briefingSources,
  createBriefingBackendApp,
  createBriefingService,
  type FetchLike,
} from "../index";
import { CURATOR_SYSTEM_PROMPT, CURATOR_TOOL_NAMES } from "../prompt";
import { BRIEFING_SKILL_DIRNAME, briefingSkillFiles } from "../skill";
import { createBriefingTools, discoverFeed } from "../tools";
import {
  ATOM_FEED,
  ATOM_FEED_URL,
  NOW,
  RSS_FEED,
  RSS_FEED_URL,
  YOUTUBE_FEED,
  YOUTUBE_FEED_URL,
} from "./fixtures";
import { createBriefingHarness, type BriefingHarness } from "./harness";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function harness(): BriefingHarness {
  const h = createBriefingHarness();
  cleanups.push(h.tdb.cleanup);
  return h;
}

function tmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function toolContext(instanceId: string): ToolContext {
  return {
    userId: "user-a",
    instanceId,
    chatInstanceId: instanceId,
    appId: "briefing",
    agentId: "curator",
    chatId: "chat-1",
    turnId: "turn-1",
    authorId: "user-a",
    emitHitlProposed: () => {},
  };
}

/** `fetch` finto: mappa URL → corpo/status. Niente rete. */
function fakeFetch(
  routes: Record<string, { body: string; status?: number; contentType?: string }>,
  log?: string[],
): FetchLike {
  return async (input) => {
    const url = String(input);
    log?.push(url);
    const route = routes[url];
    if (!route) {
      return new Response("not found", { status: 404 });
    }
    return new Response(route.body, {
      status: route.status ?? 200,
      headers: {
        "content-type": route.contentType ?? "application/xml",
      },
    });
  };
}

interface ToolResult {
  status: string;
  [key: string]: unknown;
}

async function runTool(
  tools: ReturnType<typeof createBriefingTools>,
  name: string,
  params: Record<string, unknown> = {},
): Promise<ToolResult> {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Tool ${name} mancante`);
  const execute = tool.execute as unknown as (
    id: string,
    p: unknown,
  ) => Promise<{ content: Array<{ text: string }> }>;
  const result = await execute("call-1", params);
  return JSON.parse(result.content[0]?.text ?? "{}") as ToolResult;
}

function buildTools(
  h: BriefingHarness,
  options: {
    fetchImpl?: FetchLike;
    workspaceDir?: string;
    now?: () => Date;
  } = {},
) {
  const service = createBriefingService({
    db: h.db,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    service,
    tools: createBriefingTools(toolContext(h.instA), {
      service,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.workspaceDir !== undefined
        ? { workspaceDir: options.workspaceDir }
        : {}),
      ...(options.now ? { now: options.now } : {}),
    }),
  };
}

// ---------------------------------------------------------------------------
// briefing_list_sources
// ---------------------------------------------------------------------------

describe("briefing_list_sources", () => {
  test("elenca le fonti dell'istanza con i campi compatti", async () => {
    const h = harness();
    const { service, tools } = buildTools(h);
    expect((await runTool(tools, "briefing_list_sources")).total).toBe(0);

    service.createSource(h.instA, {
      name: "Blog",
      url: RSS_FEED_URL,
      kind: "rss",
      tier: "important",
      category: "AI",
    });
    service.createSource(h.instB, {
      name: "Altra istanza",
      url: ATOM_FEED_URL,
      kind: "rss",
    });

    const result = await runTool(tools, "briefing_list_sources");
    expect(result).toMatchObject({ status: "ok", total: 1, active: 1 });
    expect(result.sources).toEqual([
      {
        id: expect.any(String),
        name: "Blog",
        url: RSS_FEED_URL,
        kind: "rss",
        tier: "important",
        active: true,
        category: "AI",
        lastFetchAt: null,
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// briefing_add_source — discovery + validazione (fixture, niente rete)
// ---------------------------------------------------------------------------

describe("briefing_add_source — discovery del feed", () => {
  test("canale YouTube: ricava il feed nativo, lo valida e propone il nome", async () => {
    const h = harness();
    const log: string[] = [];
    const channelId = "UCfixture12345678";
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch({ [feedUrl]: { body: YOUTUBE_FEED } }, log),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: `https://www.youtube.com/channel/${channelId}`,
    });

    expect(result.status).toBe("ok");
    // Una chiamata sola: il feed scaricato è la validazione.
    expect(log).toEqual([feedUrl]);
    expect(result.source).toMatchObject({
      name: "Canale di prova",
      url: feedUrl,
      kind: "youtube",
      tier: "normal",
      active: true,
    });
    expect(result.discovered).toMatchObject({
      url: feedUrl,
      kind: "youtube",
      proposedName: "Canale di prova",
      items: 1,
    });
  });

  test("handle @: legge la pagina del canale, trova l'id e valida il feed nativo", async () => {
    const h = harness();
    const channelId = "UChandle12345678";
    const pageUrl = "https://www.youtube.com/@curatore";
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
    const html = `<html><head><title>Canale</title></head><body><script>var x = {"externalId":"${channelId}"};</script></body></html>`;
    const log: string[] = [];
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch(
        {
          [pageUrl]: { body: html, contentType: "text/html" },
          [feedUrl]: { body: YOUTUBE_FEED },
        },
        log,
      ),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: pageUrl,
      tier: "important",
    });

    expect(result.status).toBe("ok");
    expect(log).toEqual([pageUrl, feedUrl]);
    expect(result.source).toMatchObject({
      url: feedUrl,
      kind: "youtube",
      tier: "important",
    });
  });

  test("sito con <link rel=\"alternate\">: usa il feed dichiarato dalla pagina", async () => {
    const h = harness();
    const pageUrl = "https://blog.test/";
    const feedUrl = "https://blog.test/feed.xml";
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml">
    </head><body>blog</body></html>`;
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch({
        [pageUrl]: { body: html, contentType: "text/html" },
        [feedUrl]: { body: RSS_FEED },
      }),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: pageUrl,
      name: "Il mio blog",
      category: "Dev",
    });

    expect(result.status).toBe("ok");
    expect(result.source).toMatchObject({
      name: "Il mio blog",
      url: feedUrl,
      kind: "rss",
      category: "Dev",
    });
  });

  test("sito senza alternate: fa probing di /feed e /rss sull'origine", async () => {
    const h = harness();
    const pageUrl = "https://sito.test/articoli";
    const log: string[] = [];
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch(
        {
          [pageUrl]: { body: "<html><body>niente link</body></html>", contentType: "text/html" },
          "https://sito.test/feed": { body: RSS_FEED },
        },
        log,
      ),
    });
    // Il fake 404 su tutto ciò che non è in mappa: `/feed` è 200, quindi vince lui.
    const result = await runTool(tools, "briefing_add_source", { url: pageUrl });
    expect(result.status).toBe("ok");
    expect(result.source).toMatchObject({
      url: "https://sito.test/feed",
      kind: "rss",
    });
    expect(log).toEqual([
      pageUrl,
      "https://sito.test/feed",
    ]);
  });

  test("sito senza feed: dice chiaramente perché e non crea niente", async () => {
    const h = harness();
    const { service, tools } = buildTools(h, {
      fetchImpl: fakeFetch({
        "https://vuoto.test/": {
          body: "<html><head></head><body>solo testo</body></html>",
          contentType: "text/html",
        },
      }),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: "https://vuoto.test/",
    });

    expect(result.status).toBe("error");
    expect(result.reason).toBe("no_feed");
    expect(String(result.message)).toContain("alternate");
    expect(String(result.message)).toContain("/feed");
    expect(String(result.message)).toContain("/rss");
    expect(service.listSources(h.instA)).toHaveLength(0);
  });

  test("un feed RSS già pronto si valida e si usa com'è", async () => {
    const h = harness();
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch({ [RSS_FEED_URL]: { body: RSS_FEED } }),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: RSS_FEED_URL,
    });

    expect(result.status).toBe("ok");
    expect(result.source).toMatchObject({
      url: RSS_FEED_URL,
      kind: "rss",
      name: "Blog di prova",
    });
  });

  test("link di un video YouTube: rifiuta con reason unsupported e spiega cosa serve", async () => {
    const h = harness();
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch({}),
    });

    const result = await runTool(tools, "briefing_add_source", {
      url: "https://www.youtube.com/watch?v=VID1",
    });

    expect(result.status).toBe("error");
    expect(result.reason).toBe("unsupported");
    expect(String(result.message)).toContain("canale");
  });

  test("URL già presente nell'istanza: non duplica e lo dice", async () => {
    const h = harness();
    const { tools } = buildTools(h, {
      fetchImpl: fakeFetch({ [RSS_FEED_URL]: { body: RSS_FEED } }),
    });

    expect((await runTool(tools, "briefing_add_source", { url: RSS_FEED_URL })).status).toBe("ok");
    const second = await runTool(tools, "briefing_add_source", { url: RSS_FEED_URL });
    expect(second.status).toBe("error");
    expect(second.reason).toBe("not_created");
    expect(String(second.message)).toContain("Esiste già");
  });

  test("discoverFeed: URL non valido → invalid_url", async () => {
    const res = await discoverFeed({ url: "non-un-url" }, fakeFetch({}));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("invalid_url");
  });
});

// ---------------------------------------------------------------------------
// briefing_set_source
// ---------------------------------------------------------------------------

describe("briefing_set_source", () => {
  test("cambia tier, sospende e rinomina cercando per nome", async () => {
    const h = harness();
    const { service, tools } = buildTools(h);
    const created = service.createSource(h.instA, {
      name: "Blog",
      url: RSS_FEED_URL,
      kind: "rss",
    });

    const promoted = await runTool(tools, "briefing_set_source", {
      source: "blog",
      tier: "important",
    });
    expect(promoted.status).toBe("ok");
    expect(promoted.source).toMatchObject({
      id: created.id,
      tier: "important",
      active: true,
      name: "Blog",
    });

    const renamed = await runTool(tools, "briefing_set_source", {
      source: created.id,
      name: "Blog di Alice",
      active: false,
    });
    expect(renamed.status).toBe("ok");
    expect(renamed.source).toMatchObject({
      id: created.id,
      name: "Blog di Alice",
      tier: "important",
      active: false,
    });

    const stored = service
      .listSources(h.instA)
      .find((source) => source.id === created.id);
    expect(stored).toMatchObject({
      name: "Blog di Alice",
      tier: "important",
      active: false,
    });
  });

  test("fonte inesistente o nessuna modifica: errore chiaro", async () => {
    const h = harness();
    const { tools } = buildTools(h);

    const missing = await runTool(tools, "briefing_set_source", {
      source: "Fantasma",
      tier: "important",
    });
    expect(missing.status).toBe("error");
    expect(String(missing.message)).toContain("non trovata");

    const noop = await runTool(tools, "briefing_set_source", { source: "x" });
    expect(noop.status).toBe("error");
    expect(String(noop.message)).toContain("Nessuna modifica");
  });
});

// ---------------------------------------------------------------------------
// briefing_get_items
// ---------------------------------------------------------------------------

describe("briefing_get_items", () => {
  async function withFetchedItems(h: BriefingHarness, workspaceDir: string) {
    const fetchImpl = fakeFetch({
      [RSS_FEED_URL]: { body: RSS_FEED },
      [ATOM_FEED_URL]: { body: ATOM_FEED },
      [YOUTUBE_FEED_URL]: { body: YOUTUBE_FEED },
    });
    // `now` fisso a NOW: la finestra del fetch e quella di `briefing_get_items` coincidono.
    const built = buildTools(h, {
      fetchImpl,
      workspaceDir,
      now: () => NOW,
    });
    built.service.createSource(h.instA, {
      name: "Blog",
      url: RSS_FEED_URL,
      kind: "rss",
    });
    built.service.createSource(h.instA, {
      name: "Atom",
      url: ATOM_FEED_URL,
      kind: "rss",
      tier: "important",
    });
    built.service.createSource(h.instA, {
      name: "Video",
      url: YOUTUBE_FEED_URL,
      kind: "youtube",
    });
    await built.service.fetch(h.instA);
    return built;
  }

  test("da una data: ordina per publishedAt, applica il tetto, sommario compatto", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    const { tools } = await withFetchedItems(h, workspaceDir);

    const limited = await runTool(tools, "briefing_get_items", {
      since: "2024-12-11T00:00:00Z",
      limit: 2,
    });

    expect(limited).toMatchObject({
      status: "ok",
      basis: "since",
      since: "2024-12-11T00:00:00.000Z",
      total: 2,
    });
    const items = limited.items as Array<Record<string, unknown>>;
    expect(items.map((item) => item.title)).toEqual([
      "Video titolo",
      "Atom uno",
    ]);
    expect(items[0]).toMatchObject({
      source: "Video",
      tier: "normal",
      url: "https://www.youtube.com/watch?v=VID1",
      publishedAt: "2024-12-11T11:00:00.000Z",
    });
    expect(typeof items[0]?.summary).toBe("string");

    const fromTen = await runTool(tools, "briefing_get_items", {
      since: "2024-12-11T10:00:00Z",
    });
    expect(fromTen.total).toBe(2);
  });

  test("filtra per fonte (sourceId)", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    const { service, tools } = await withFetchedItems(h, workspaceDir);
    const rss = service.listSources(h.instA).find((source) => source.name === "Blog");

    const result = await runTool(tools, "briefing_get_items", {
      since: "2024-12-11T00:00:00Z",
      sourceId: rss!.id,
    });
    const items = result.items as Array<{ title: string }>;
    expect(items.map((item) => item.title)).toEqual([
      "Post uno & oltre",
      "Titolo <speciale>",
    ]);
  });

  test("senza since: parte dall'ultimo briefing PRIMA di oggi (se oggi c'è già, quello di oggi è la rigenerazione)", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    fs.mkdirSync(path.join(workspaceDir, "briefings"), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, "briefings", "2024-12-10.md"), "# vecchio");
    fs.writeFileSync(path.join(workspaceDir, "briefings", "2024-12-11.md"), "# oggi");

    const { tools } = await withFetchedItems(h, workspaceDir);
    const result = await runTool(tools, "briefing_get_items", {});

    expect(result).toMatchObject({
      status: "ok",
      basis: "last-briefing",
      lastBriefing: "2024-12-10",
      since: "2024-12-10T00:00:00.000Z",
    });
    // I 4 item scaricati sono tutti dell'11 dicembre: restano nella finestra.
    expect(result.total).toBe(4);
  });

  test("senza since e senza briefing precedenti: ultime 24 ore (non il briefing di oggi)", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    fs.mkdirSync(path.join(workspaceDir, "briefings"), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, "briefings", "2024-12-11.md"), "# oggi");

    const { tools } = await withFetchedItems(h, workspaceDir);
    const result = await runTool(tools, "briefing_get_items", {});

    expect(result).toMatchObject({
      status: "ok",
      basis: "last-24h",
      lastBriefing: null,
      since: new Date(NOW.getTime() - 24 * 3_600_000).toISOString(),
    });
  });

  test("senza briefing né since: ultime 24 ore", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    const { tools } = await withFetchedItems(h, workspaceDir);

    const result = await runTool(tools, "briefing_get_items", {});
    expect(result).toMatchObject({
      status: "ok",
      basis: "last-24h",
      lastBriefing: null,
      since: new Date(NOW.getTime() - 24 * 3_600_000).toISOString(),
    });
  });

  test("data non valida: errore esplicito", async () => {
    const h = harness();
    const workspaceDir = tmpDir("briefing-ws-");
    const { tools } = await withFetchedItems(h, workspaceDir);

    const result = await runTool(tools, "briefing_get_items", {
      since: "non-una-data",
    });
    expect(result.status).toBe("error");
    expect(String(result.message)).toContain("non valida");
  });
});

// ---------------------------------------------------------------------------
// Agente Curatore: prompt, tool, policy, skill nel workspace
// ---------------------------------------------------------------------------

describe("Curatore: agente, prompt e skill seminata", () => {
  test("il plugin dichiara il Curatore con i 4 tool, i permessi su briefings/ e la skill", () => {
    const h = harness();
    const app = createBriefingBackendApp({ db: h.db });
    const curator = app.agents.curator as typeof app.agents.curator & {
      toolNames?: string[];
    };

    expect(curator).toBeDefined();
    expect(curator.name).toBe("Curatore");
    expect(curator.toolNames).toEqual([...CURATOR_TOOL_NAMES]);
    expect(curator.toolbox).toMatchObject({
      workspace: true,
      sandbox: false,
      skills: "readonly",
    });

    const toolNames = curator.createTools(toolContext(h.instA)).map((t) => t.name);
    expect(toolNames).toEqual([
      "briefing_list_sources",
      "briefing_add_source",
      "briefing_set_source",
      "briefing_get_items",
    ]);

    const policy = resolveAgentToolPolicy({
      agent: curator,
      coreToolNames: ["read", "write"],
      pluginToolNames: toolNames,
      webAccessAvailable: true,
    });
    // Il Curatore scrive i briefing in `briefings/`; la skill resta in sola lettura.
    expect(policy.writableDirs).toContain("briefings");
    expect(policy.deniedWriteDirs).toContain("skills");
    expect(policy.allowedToolNames).toEqual(
      expect.arrayContaining([
        ...CURATOR_TOOL_NAMES,
        "web_search",
        "fetch_content",
      ]),
    );

    expect(curator.skillSeeds?.[BRIEFING_SKILL_DIRNAME]).toBeDefined();
  });

  test("il prompt nomina la skill e la regola d'oro dell'artefatto, senza il corpo della skill", () => {
    expect(CURATOR_SYSTEM_PROMPT).toContain("Curatore");
    expect(CURATOR_SYSTEM_PROMPT).toContain("briefings/AAAA-MM-GG.md");
    expect(CURATOR_SYSTEM_PROMPT).toContain("non esiste");
    expect(CURATOR_SYSTEM_PROMPT).toContain("save_artifact");
    expect(CURATOR_SYSTEM_PROMPT).toContain("senza chiedere conferma");
    expect(CURATOR_SYSTEM_PROMPT).toContain("skill `briefing`");
    expect(CURATOR_SYSTEM_PROMPT).toContain("In evidenza");
    expect(CURATOR_SYSTEM_PROMPT).toContain("Radar per tema");
    expect(CURATOR_SYSTEM_PROMPT).toContain("Action radar");
    expect(CURATOR_SYSTEM_PROMPT).toContain("Link vault");
    expect(CURATOR_SYSTEM_PROMPT).toContain("embed");
    expect(CURATOR_SYSTEM_PROMPT).toContain("OpenUI");
    // Breve: la procedura sta nella skill, non nel prompt.
    expect(CURATOR_SYSTEM_PROMPT.length).toBeLessThan(3500);
  });

  test("la skill viene seminata in <workspace>/skills/briefing ed è idempotente", () => {
    const h = harness();
    const ws = tmpDir("briefing-ws-");
    const files = briefingSkillFiles();

    expect(Object.keys(files).sort()).toEqual([
      "SKILL.md",
      "references/approfondimenti.md",
      "references/fonti.md",
      "references/redazione.md",
    ]);
    expect(files["SKILL.md"]).toStartWith("---\nname: briefing\n");
    expect(files["SKILL.md"]).toContain("description:");

    const first = seedSkillFiles(ws, BRIEFING_SKILL_DIRNAME, files);
    expect(first.error).toBeUndefined();
    expect(first.written).toBe(4);
    expect(
      fs.existsSync(path.join(ws, "skills", "briefing", "SKILL.md")),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(ws, "skills", "briefing", "references", "redazione.md"),
      ),
    ).toBe(true);

    const second = seedSkillFiles(ws, BRIEFING_SKILL_DIRNAME, files);
    expect(second).toEqual({ written: 0, unchanged: 4 });

    // Un aggiornamento del pacchetto aggiorna la skill al turno successivo.
    fs.writeFileSync(
      path.join(ws, "skills", "briefing", "references", "fonti.md"),
      "vecchia versione",
    );
    const third = seedSkillFiles(ws, BRIEFING_SKILL_DIRNAME, files);
    expect(third).toEqual({ written: 1, unchanged: 3 });
    expect(
      fs.readFileSync(
        path.join(ws, "skills", "briefing", "references", "fonti.md"),
        "utf8",
      ),
    ).toContain("# Le fonti del Briefing");
  });

  test("seedSkillFiles: nome non valido o path che esce dalla skill vengono scartati", () => {
    const ws = tmpDir("briefing-ws-");
    const bad = seedSkillFiles(ws, "../evil", { "SKILL.md": "x" });
    expect(bad.error).toContain("nome skill non valido");
    expect(bad.written).toBe(0);

    const traversal = seedSkillFiles(ws, "briefing", {
      "../../escape.md": "fuori",
      "SKILL.md": "dentro",
    });
    expect(traversal.written).toBe(1);
    expect(fs.existsSync(path.join(ws, "escape.md"))).toBe(false);
    expect(fs.existsSync(path.join(ws, "..", "escape.md"))).toBe(false);
    expect(seedSkillFiles(undefined, "briefing", { "SKILL.md": "x" })).toEqual({
      written: 0,
      unchanged: 0,
    });
  });

  test("il loader del Pi SDK scopre la skill: nome e descrizione nel prompt, corpo su disco", () => {
    const h = harness();
    const ws = tmpDir("briefing-ws-");
    seedSkillFiles(ws, BRIEFING_SKILL_DIRNAME, briefingSkillFiles());

    const loaded = loadAgentSkills({
      workspaceDir: ws,
      sandboxDir: ws,
      agentDir: ws,
    });

    expect(loaded.warnings).toEqual([]);
    const skill = loaded.skills.find((entry) => entry.name === "briefing");
    expect(skill).toBeDefined();
    expect(skill?.description).toContain("briefing giornaliero");
    // Disclosure progressiva: nel prompt solo nome e descrizione, non il corpo.
    expect(loaded.prompt).toContain("briefing");
    expect(loaded.prompt).not.toContain("Il giro del briefing");
    expect(loaded.prompt.length).toBeLessThan(1000);
  });

  test("il briefing nasce in briefings/ e finisce in tabella come artefatto", async () => {
    const h = harness();
    const nowMs = NOW.getTime();
    h.tdb.sqlite.exec(`
      INSERT INTO chat_sessions (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at, instance_id)
        VALUES ('chat-1', 'user-a', 'briefing', 'curator', 'Chat', 'p/chat-1', 0, ${nowMs}, ${nowMs}, '${h.instA}');
    `);
    const app = createBriefingBackendApp({ db: h.db });
    const curator = app.agents.curator as typeof app.agents.curator & {
      toolNames?: string[];
    };
    const ws = tmpDir("briefing-ws-");
    fs.mkdirSync(path.join(ws, "briefings"), { recursive: true });
    seedSkillFiles(ws, BRIEFING_SKILL_DIRNAME, briefingSkillFiles());

    const toolNames = curator.createTools(toolContext(h.instA)).map((t) => t.name);
    const policy = resolveAgentToolPolicy({
      agent: curator,
      coreToolNames: ["read", "write", "save_artifact"],
      pluginToolNames: toolNames,
      webAccessAvailable: true,
    });

    // La policy lascia scrivere in `briefings/` (e non in inbox/).
    const target = path.join(ws, "briefings", "2024-12-11.md");
    expect(
      guardWorkspaceWrite({ policy, workspaceDir: ws, targetPath: target }),
    ).toBe(path.resolve(target));
    expect(() =>
      guardWorkspaceWrite({
        policy,
        workspaceDir: ws,
        targetPath: path.join(ws, "inbox", "x.md"),
      }),
    ).toThrow();

    // L'agente scrive il documento e lo registra con `save_artifact`.
    fs.writeFileSync(target, "# Briefing — 11 dicembre 2024\n\nTesto.");
    const [saveTool] = createSaveArtifactTool({
      ctx: toolContext(h.instA),
      workspaceDir: ws,
      database: h.db,
    });
    const execute = saveTool.execute as unknown as (
      id: string,
      p: unknown,
    ) => Promise<{ content: Array<{ text: string }> }>;
    const saved = JSON.parse(
      (await execute("call-1", { path: "briefings/2024-12-11.md" })).content[0]!
        .text,
    ) as { status: string; created: boolean };

    expect(saved).toMatchObject({ status: "ok", created: true });
    const artifact = h.db
      .select()
      .from(coreSchema.artifacts)
      .where(eq(coreSchema.artifacts.instanceId, h.instA))
      .get();
    expect(artifact).toMatchObject({
      instanceId: h.instA,
      appId: "briefing",
      path: "briefings/2024-12-11.md",
      kind: "md",
    });

    // La fonte creata dai tool resta dell'istanza del turno.
    const sources = await runTool(
      createBriefingTools(toolContext(h.instA), {
        service: createBriefingService({ db: h.db }),
        fetchImpl: fakeFetch({ [RSS_FEED_URL]: { body: RSS_FEED } }),
      }),
      "briefing_add_source",
      { url: RSS_FEED_URL },
    );
    expect(sources.status).toBe("ok");
    const row = h.db
      .select()
      .from(briefingSources)
      .where(eq(briefingSources.instanceId, h.instA))
      .get();
    expect(row).toMatchObject({ instanceId: h.instA, name: "Blog di prova" });
  });
});
