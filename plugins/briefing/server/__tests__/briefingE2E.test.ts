/**
 * Briefing end-to-end (ticket 188): il giro intero, offline — niente rete, niente chiavi
 * LLM, e le rotte vere del Core + del plugin.
 *
 * Lo scenario del ticket, tutto in un test (come `sharingE2E.test.ts`):
 *
 * 1. si aggiungono una fonte RSS e un canale YouTube (fixture locali, passando dalla
 *    discovery vera del pannello Fonti) → il job di fetch del tick delle 06:00 inserisce
 *    gli item nuovi, uno vecchio fuori finestra resta fuori; un secondo `POST
 *    /api/briefing/fetch` non duplica (ETag → 304, e la dedupe in tabella è comunque lì);
 * 2. la routine delle 06:00 (`tickRoutines`) fa girare il **fetch** (`beforeRun`) e poi il
 *    turno del Curatore: l'agente è un `FakeAgentSession` che usa i **tool veri** —
 *    `briefing_get_items` del plugin, `write` del Core e `save_artifact` del Core — per
 *    scrivere `briefings/2026-12-16.md` e registrarlo come artefatto;
 * 3. l'artefatto compare in `GET /api/apps/briefing/artifacts` e il contenuto, letto da
 *    `GET /api/artifacts/:id/content`, porta tutti i pezzi del renderer ricco: markdown,
 *    fence `openui-lang`, fence `mermaid`, HTML (con uno `<script>` da sanificare), URL
 *    YouTube da solo su una riga (embed) e un link nudo (anteprima);
 * 4. l'artefatto appena creato mette una notifica `artifact` nell'inbox dei membri che non
 *    stanno guardando (`GET /api/notifications`); la presenza sul bersaglio esatto
 *    sopprime la notifica (secondo test, con `POST /api/presence`);
 * 5. giornata senza item nuovi (secondo tick, feed 304): il briefing esiste lo stesso in
 *    `briefings/2026-12-17.md` e dice «Niente di rilevante oggi»;
 * 6. seconda generazione nello stesso giorno («fammi il briefing di oggi» in chat): stesso
 *    path = stesso artefatto (uno solo, `updatedAt` avanti, contenuto aggiornato) e nessuna
 *    seconda notifica.
 *
 * La resa vera è del web: qui si verifica che il contenuto che arriva al renderer abbia
 * tutti i pezzi; i singoli renderer (sanificazione HTML, mermaid, YouTube, anteprima link,
 * widget OpenUI) stanno nei test di `web/src/core/markdown/__tests__` e
 * `web/src/core/artifacts/__tests__`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import type { NotificationDto, NotificationsDto } from "@fuegolab/shared/notifications";
import { createArtifactRoutes } from "@core/artifacts/routes";
import type { AppEnv } from "@core/auth/types";
import { createChatRoutes } from "@core/chat/routes";
import { setDefaultDb } from "@core/db/client";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { routineRuns } from "@core/db/schema";
import { createInstanceResolver } from "@core/instances/request";
import { createInstanceRoutes } from "@core/instances/routes";
import { ensureDefaultInstance } from "@core/instances/store";
import { setPresenceCheck } from "@core/notifications/notify";
import { createNotificationRoutes } from "@core/notifications/routes";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "@core/pi/fakeSession";
import { PiSessionHost } from "@core/pi/sessionHost";
import type { SessionFactory } from "@core/providers/pi/adapter";
import type { CustomToolDefinition } from "@core/registry/types";
import { tickRoutines, syncRuns, type RoutineSchedulerDeps } from "@core/routines/scheduler";
import { PresenceStore } from "@core/presence";
import { createPresenceRoutes } from "@core/presence/routes";
import { createTempTestDb, type TempTestDb } from "@core/testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "@core/testing/fakeApp";
import { ensureWorkspace } from "@core/workspace/paths";
import {
  createBriefingBackendApp,
  type BriefingSourceDto,
  type FetchLike,
} from "../index";

// ---------------------------------------------------------------------------
// Fixture e date dello scenario
// ---------------------------------------------------------------------------

const INSTANCE_ID = "inst-briefing-user-a";
const USER_A = "user-a";
const USER_B = "user-b";

const DAY1 = "2026-12-16";
const DAY2 = "2026-12-17";
/** Il tick delle 06:00 a Roma (CET) del 16 e del 17 dicembre 2026: 05:00Z. */
const TICK1 = new Date("2026-12-16T05:00:00.000Z");
const TICK2 = new Date("2026-12-17T05:00:00.000Z");
/** L'istanza nasce il giorno prima, così la routine è già in calendario per il 16. */
const INSTANCE_BORN = new Date("2026-12-15T10:00:00.000Z");

const RSS_URL = "https://fixtures.test/rss.xml";
const CHANNEL_ID = "UCfixture12345678";
const CHANNEL_URL = `https://www.youtube.com/channel/${CHANNEL_ID}`;
const YOUTUBE_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;
const VIDEO_ID = "M7lc1UVf-VE";

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Blog di prova</title>
    <link>https://example.com/</link>
    <description>Feed RSS di fixture</description>
    <item>
      <title>Rilascio di Fuego 2.0</title>
      <link>https://example.com/blog/fuego-2?utm_source=newsletter&amp;utm_medium=email</link>
      <guid isPermaLink="false">briefing-rss-1</guid>
      <description><![CDATA[<p>Il rilascio con i <b>widget</b> e il briefing del mattino.</p>]]></description>
      <pubDate>Wed, 16 Dec 2026 04:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Post vecchio</title>
      <link>https://example.com/blog/vecchio</link>
      <guid isPermaLink="false">briefing-rss-old</guid>
      <description>Fuori dalla finestra</description>
      <pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

const YOUTUBE_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Canale di prova</title>
  <entry>
    <id>yt:video:${VIDEO_ID}</id>
    <yt:videoId>${VIDEO_ID}</yt:videoId>
    <title>Video sui widget OpenUI</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${VIDEO_ID}"/>
    <published>2026-12-16T04:30:00+00:00</published>
    <updated>2026-12-16T04:35:00+00:00</updated>
    <media:group>
      <media:title>Video sui widget OpenUI</media:title>
      <media:description>Descrizione &lt;b&gt;video&lt;/b&gt; con &lt;script&gt;x&lt;/script&gt; testo.</media:description>
      <media:content url="https://www.youtube.com/v/${VIDEO_ID}"/>
    </media:group>
  </entry>
</feed>`;

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

interface ItemRow {
  id: string;
  source: string;
  tier: string;
  title: string;
  url: string;
  summary: string | null;
}

interface ToolResult {
  content: Array<{ type?: string; text?: string }>;
}

/** Chiama un tool come fa il SDK: `execute(id, args, signal, onUpdate, ctx)`. */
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
  const raw = await execute(`tc-${tool.name}`, args, undefined, undefined, {} as never);
  const text = raw.content.find((block) => typeof block.text === "string")?.text ?? "";
  return { raw, text };
}

function displayDate(day: string): string {
  const months = [
    "gennaio",
    "febbraio",
    "marzo",
    "aprile",
    "maggio",
    "giugno",
    "luglio",
    "agosto",
    "settembre",
    "ottobre",
    "novembre",
    "dicembre",
  ];
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${months[month! - 1]} ${year}`;
}

/**
 * Il documento che il Curatore finto scrive: tutti i pezzi del renderer ricco in un file
 * solo (markdown, widget OpenUI, mermaid, HTML con script, embed YouTube, link nudo).
 * A giornata vuota il file esiste lo stesso e dice «Niente di rilevante oggi».
 */
function composeBriefing(day: string, items: ItemRow[], promptText: string): string {
  const title = `Briefing — ${displayDate(day)}`;
  const frontmatter = `---\ntitle: "${title}"\ndate: ${day}\ntags: [briefing]\n---\n`;
  if (items.length === 0) {
    return `${frontmatter}
# ${title}

Niente di rilevante oggi.

> Nota del turno: ${promptText}
`;
  }

  const isYouTube = (item: ItemRow) => /youtube\.com|youtu\.be/.test(item.url);
  const video = items.find(isYouTube);
  const article = items.find((item) => !isYouTube(item)) ?? items[0]!;

  const lines = [
    frontmatter,
    `# ${title}`,
    "",
    `> Executive summary — ${items.length} novità dalle fonti di oggi.`,
    "",
    "## 🔥 In evidenza",
    "",
    ...items.map(
      (item) =>
        `- **[${item.title}](${item.url})** — ${item.summary ?? "senza sommario"}${
          item.tier === "important" ? " · *importante*" : ""
        }`,
    ),
    "",
  ];
  if (video) {
    lines.push("## 🎧 Da guardare", "", video.url, "");
  }
  lines.push(
    "## 📊 I temi in una vista",
    "",
    "```openui-lang",
    "root = Card([head, tbl])",
    `head = CardHeader("Fonti di oggi", "${items.length} item")`,
    'tbl = Table([Col("Fonte", fonti), Col("Item", titoli)])',
    `fonti = [${items.map((item) => JSON.stringify(item.source)).join(", ")}]`,
    `titoli = [${items.map((item) => JSON.stringify(item.title)).join(", ")}]`,
    "```",
    "",
    "## 🗺️ Il giro del briefing",
    "",
    "```mermaid",
    "graph LR",
    "  Fonti[Fonti] --> Fetch[Fetch]",
    "  Fetch --> Briefing[Briefing del giorno]",
    "```",
    "",
    "<details><summary>Approfondisci</summary><p>Testo <mark>evidenziato</mark> dal feed.</p></details>",
    "<script>window.__xss = 1</script>",
    "",
    "## 🔗 Link vault",
    "",
    `- [${article.source}](${article.url})`,
    "",
    `https://example.com/blog/fuego-2`,
    "",
    `> Nota del turno: ${promptText}`,
    "",
  );
  return lines.join("\n");
}

function notifyType(rows: NotificationDto[], type: "artifact"): NotificationDto[] {
  return rows.filter((row) => row.type === type);
}

// ---------------------------------------------------------------------------
// Lo scenario 1–6
// ---------------------------------------------------------------------------

describe("briefing end-to-end: fonti → fetch → Curatore → artefatto → notifica (188)", () => {
  test("scenario 1–6: fixture locali, tool veri, artefatto del giorno e aggiornamento silenzioso", async () => {
    const tdb: TempTestDb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([
      { id: USER_A, name: "Alice", email: "alice@example.com" },
      { id: USER_B, name: "Bob", email: "bob@example.com" },
    ]);

    // L'istanza di default del Briefing nasce il 15: la routine delle 06:00 è già in
    // calendario per il 16 (id deterministico `inst-briefing-user-a`).
    const instance = ensureDefaultInstance(tdb.db, {
      userId: USER_A,
      appId: "briefing",
      now: INSTANCE_BORN,
    })!;
    expect(instance.id).toBe(INSTANCE_ID);

    // Il Core collega il db di default (lo usano i tool del Core come `save_artifact`) e
    // `DATA_DIR` (lo usano i tool del plugin per il workspace dell'istanza).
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

    // Orologio dello scenario: pilotato dai passi (tick del 16, chat del 16, tick del 17).
    const clock = {
      now: new Date(TICK1),
      day: DAY1,
      prompts: [] as string[],
    };

    // Feed di fixture, con ETag: il secondo fetch riceve 304 (nessun item nuovo).
    const feedCalls: string[] = [];
    const feeds: Record<string, { body: string; etag: string }> = {
      [RSS_URL]: { body: RSS_FIXTURE, etag: '"rss-188-v1"' },
      [YOUTUBE_FEED_URL]: { body: YOUTUBE_FIXTURE, etag: '"yt-188-v1"' },
    };
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      feedCalls.push(url);
      const feed = feeds[url];
      if (!feed) return new Response("not found", { status: 404 });
      const headers = new Headers(init?.headers);
      if (headers.get("if-none-match") === feed.etag) {
        return new Response(null, {
          status: 304,
          headers: { ETag: feed.etag, "Content-Type": "application/xml" },
        });
      }
      return new Response(feed.body, {
        status: 200,
        headers: { ETag: feed.etag, "Content-Type": "application/xml" },
      });
    };

    const resolveInstance = createInstanceResolver(tdb.db);
    const briefingApp = createBriefingBackendApp({
      db: tdb.db,
      resolveInstance,
      fetchImpl,
      now: () => new Date(clock.now),
    });
    runPluginMigrations(tdb.sqlite, [
      {
        id: briefingApp.id,
        tableNames: briefingApp.tableNames,
        migrationsDir: briefingApp.migrationsDir!,
      },
    ]);
    const getApp = (appId: string) => (appId === "briefing" ? briefingApp : undefined);

    // Il Curatore finto usa i **tool veri** della sessione: `briefing_get_items` (plugin),
    // `write` e `save_artifact` (Core). La giornata la sa dal clock dello scenario.
    const sessionFactory: SessionFactory = async (input) => {
      const byName = new Map(input.customTools.map((tool) => [tool.name, tool]));
      const itemsTool = byName.get("briefing_get_items");
      const writeTool = byName.get("write");
      const saveTool = byName.get("save_artifact");
      if (!itemsTool || !writeTool || !saveTool) {
        throw new Error(
          `Tool del Curatore mancanti: ${[...byName.keys()].sort().join(", ")}`,
        );
      }
      return new FakeAgentSession({
        activeToolNames: input.allowedToolNames,
        onPrompt: async ({ text, emit }) => {
          clock.prompts.push(text);
          const day = clock.day;
          const filePath = `briefings/${day}.md`;

          emit(fakeToolExecutionStartEvent("tc-items", "briefing_get_items", { since: day }));
          const itemsOut = await callTool(itemsTool, { since: day });
          emit(fakeToolExecutionEndEvent("tc-items", "briefing_get_items", itemsOut.raw));
          const items =
            (JSON.parse(itemsOut.text || "{}") as { items?: ItemRow[] }).items ?? [];

          const document = composeBriefing(day, items, text);

          emit(fakeToolExecutionStartEvent("tc-write", "write", { path: filePath }));
          const writeOut = await callTool(writeTool, { path: filePath, content: document });
          emit(fakeToolExecutionEndEvent("tc-write", "write", writeOut.raw));

          emit(fakeToolExecutionStartEvent("tc-save", "save_artifact", { path: filePath }));
          const saveOut = await callTool(saveTool, { path: filePath });
          emit(fakeToolExecutionEndEvent("tc-save", "save_artifact", saveOut.raw));

          emit(
            fakeTextDeltaEvent(
              items.length > 0
                ? `Briefing del ${day} scritto.`
                : "Niente di rilevante oggi: il briefing è scritto lo stesso.",
            ),
          );
        },
      });
    };

    const sessionHost = new PiSessionHost({
      dataDir: tdb.dataDir,
      turnTimeoutMs: 10_000,
      sessionFactory,
    });
    cleanups.push(() => sessionHost.disposeAll());

    // Presenza in memoria come in `createCore`: `POST /api/presence` la aggiorna e
    // `notify()` la consulta per zittire chi sta già guardando.
    const presence = new PresenceStore();
    setPresenceCheck(presence.isPresent);
    cleanups.push(() => setPresenceCheck(null));

    // Il nuovo id degli artefatti registrati dalla persona, per il test della presenza.
    let injectedArtifactId: string | null = null;

    const app = createHeaderAuthHono({
      [USER_A]: makeFakeSessionUser(USER_A, "Alice"),
      [USER_B]: makeFakeSessionUser(USER_B, "Bob"),
    });
    const api = new Hono<AppEnv>();
    api.route("/", createInstanceRoutes({ db: tdb.db, getApp }));
    api.route(
      "/",
      createChatRoutes({ db: tdb.db, sessionHost, getApp, dataDir: tdb.dataDir }),
    );
    api.route(
      "/",
      createArtifactRoutes({
        db: tdb.db,
        dataDir: tdb.dataDir,
        newId: () => injectedArtifactId ?? crypto.randomUUID(),
      }),
    );
    api.route("/", createNotificationRoutes({ db: tdb.db }));
    api.route("/", createPresenceRoutes({ presence }));
    briefingApp.mountRoutes(api);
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

    async function listArtifacts(user: string, instanceId = INSTANCE_ID): Promise<ArtifactDto[]> {
      const res = await req("GET", `/apps/briefing/artifacts?instance=${instanceId}`, {
        user,
      });
      expect(res.status).toBe(200);
      return json<ArtifactDto[]>(res);
    }

    async function artifactContent(user: string, artifactId: string): Promise<string> {
      const res = await req("GET", `/artifacts/${artifactId}/content`, { user });
      expect(res.status).toBe(200);
      return (await json<ArtifactContentDto>(res)).content;
    }

    async function inbox(user: string): Promise<NotificationsDto> {
      const res = await req("GET", "/notifications", { user });
      expect(res.status).toBe(200);
      return json<NotificationsDto>(res);
    }

    async function waitFor(
      predicate: () => boolean | Promise<boolean>,
      timeoutMs = 10_000,
    ): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await predicate()) return;
        await Bun.sleep(10);
      }
      throw new Error("waitFor: condizione non raggiunta entro il timeout");
    }

    async function sendMessage(user: string, chatId: string, content: string): Promise<void> {
      const res = await req("POST", `/chats/${chatId}/messages`, {
        user,
        body: { content },
      });
      expect(res.status).toBe(200);
      await res.text();
    }

    const scheduler: RoutineSchedulerDeps = {
      db: tdb.db,
      sessionHost,
      getApp,
      dataDir: tdb.dataDir,
      now: () => new Date(clock.now),
    };

    async function runDueRoutine(expectedRuns: number): Promise<void> {
      const tick = await tickRoutines(scheduler);
      expect(tick.enqueued).toBe(1);
      await waitFor(() => {
        syncRuns(scheduler);
        const runs = tdb.db.select().from(routineRuns).all();
        return (
          runs.length === expectedRuns &&
          runs.every((run) => run.status === "completed")
        );
      });
    }

    // ── 1. Fonti: RSS e canale YouTube, con la discovery vera del pannello Fonti ────
    const rssDiscoveryRes = await req("POST", "/briefing/discover", {
      user: USER_A,
      body: { url: RSS_URL },
    });
    expect(rssDiscoveryRes.status).toBe(200);
    const rssDiscovery = await json<{
      ok: boolean;
      feed: { url: string; kind: string; title: string; items: number };
    }>(rssDiscoveryRes);
    expect(rssDiscovery).toMatchObject({
      ok: true,
      feed: { url: RSS_URL, kind: "rss", title: "Blog di prova", items: 2 },
    });

    const addRssRes = await req("POST", "/briefing/sources", {
      user: USER_A,
      body: {
        name: rssDiscovery.feed.title,
        url: rssDiscovery.feed.url,
        kind: rssDiscovery.feed.kind,
        tier: "important",
        category: "AI",
      },
    });
    expect(addRssRes.status).toBe(201);

    const ytDiscoveryRes = await req("POST", "/briefing/discover", {
      user: USER_A,
      body: { url: CHANNEL_URL },
    });
    expect(ytDiscoveryRes.status).toBe(200);
    const ytDiscovery = await json<{
      ok: boolean;
      feed: { url: string; kind: string; title: string; items: number };
    }>(ytDiscoveryRes);
    expect(ytDiscovery).toMatchObject({
      ok: true,
      feed: {
        url: YOUTUBE_FEED_URL,
        kind: "youtube",
        title: "Canale di prova",
        items: 1,
      },
    });

    const addYtRes = await req("POST", "/briefing/sources", {
      user: USER_A,
      body: {
        name: ytDiscovery.feed.title,
        url: ytDiscovery.feed.url,
        kind: ytDiscovery.feed.kind,
        tier: "normal",
      },
    });
    expect(addYtRes.status).toBe(201);

    // B è membro dell'istanza di A (aggiunto dalla rotta vera): vedrà fonti, artefatti e
    // notifiche, e la sua presenza conta per la soppressione.
    const addMemberRes = await req("POST", `/v1/instances/${INSTANCE_ID}/members`, {
      user: USER_A,
      body: { userId: USER_B },
    });
    expect(addMemberRes.status).toBe(201);

    const sourcesRes = await req("GET", `/briefing/sources?instance=${INSTANCE_ID}`, {
      user: USER_B,
    });
    expect(sourcesRes.status).toBe(200);
    const sources = await json<BriefingSourceDto[]>(sourcesRes);
    expect(sources.map((source) => source.name).sort()).toEqual([
      "Blog di prova",
      "Canale di prova",
    ]);

    // ── 2. La routine delle 06:00: prima il fetch, poi il Curatore ──────────────────
    await runDueRoutine(1);
    expect(clock.prompts).toEqual(["Scrivi il briefing di oggi"]);

    // Il fetch ha inserito i due item in finestra, scartando quello vecchio (1° dicembre).
    const itemsRes = await req("GET", "/briefing/items", { user: USER_A });
    expect(itemsRes.status).toBe(200);
    const items = await json<Array<{ title: string; url: string; sourceId: string }>>(itemsRes);
    expect(items.map((item) => item.url).sort()).toEqual([
      "https://example.com/blog/fuego-2",
      `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    ]);
    expect(items.map((item) => item.title).sort()).toEqual([
      "Rilascio di Fuego 2.0",
      "Video sui widget OpenUI",
    ]);

    // Un secondo fetch non duplica: ETag → 304 su entrambe le fonti, zero inserimenti.
    const secondFetchRes = await req("POST", "/briefing/fetch", { user: USER_A });
    expect(secondFetchRes.status).toBe(200);
    const secondFetch = await json<{
      totalInserted: number;
      sources: Array<{ status: string; inserted: number }>;
    }>(secondFetchRes);
    expect(secondFetch.totalInserted).toBe(0);
    expect(secondFetch.sources).toHaveLength(2);
    expect(secondFetch.sources.every((entry) => entry.status === "not_modified")).toBe(true);
    expect(secondFetch.sources.every((entry) => entry.inserted === 0)).toBe(true);
    const itemsAfter = await json<unknown[]>(
      await req("GET", "/briefing/items", { user: USER_A }),
    );
    expect(itemsAfter).toHaveLength(2);

    // ── 3. L'artefatto in superficie Artefatti, con il contenuto del renderer ricco ───
    const artifacts = await listArtifacts(USER_A);
    expect(artifacts).toHaveLength(1);
    const briefing = artifacts[0]!;
    expect(briefing).toMatchObject({
      instanceId: INSTANCE_ID,
      appId: "briefing",
      path: "briefings/2026-12-16.md",
      kind: "md",
      title: "Briefing — 16 dicembre 2026",
      createdByKind: "agent",
      createdBy: "curator",
    });

    const content = await artifactContent(USER_A, briefing.id);
    // Markdown
    expect(content).toContain("# Briefing — 16 dicembre 2026");
    expect(content).toContain("## 🔥 In evidenza");
    expect(content).toContain("Rilascio di Fuego 2.0");
    // Widget OpenUI (fence riconosciuta dal renderer della chat e degli artefatti)
    expect(content).toContain("```openui-lang");
    expect(content).toContain("root = Card([head, tbl])");
    // Mermaid
    expect(content).toContain("```mermaid");
    expect(content).toContain("graph LR");
    // HTML: uno innocuo da tenere e uno script che il renderer deve sanificare
    expect(content).toContain("<details><summary>Approfondisci</summary>");
    expect(content).toContain("<mark>evidenziato</mark>");
    expect(content).toContain("<script>window.__xss = 1</script>");
    // Embed YouTube: l'URL da solo su una riga
    expect(content).toContain(`https://www.youtube.com/watch?v=${VIDEO_ID}`);
    // Anteprima di link: il link esterno nudo su una riga
    expect(content).toContain("https://example.com/blog/fuego-2");
    // La richiesta della routine è arrivata all'agente
    expect(content).toContain("Nota del turno: Scrivi il briefing di oggi");

    // Il file sul disco del workspace è la verità: stesso contenuto servito dall'API.
    const workspaceDir = ensureWorkspace(INSTANCE_ID, tdb.dataDir);
    const onDisk = fs.readFileSync(
      path.join(workspaceDir, "briefings", "2026-12-16.md"),
      "utf8",
    );
    expect(onDisk).toBe(content);

    // Anche B (membro) vede l'artefatto e lo apre, come farebbe dal link della notifica.
    const openByB = await req("GET", `/artifacts/${briefing.id}`, { user: USER_B });
    expect(openByB.status).toBe(200);
    expect((await json<ArtifactDto>(openByB)).title).toBe("Briefing — 16 dicembre 2026");

    // ── 4. La notifica in inbox: c'è per chi non sta guardando ───────────────────────
    // Nessuno ha lasciato un battito sull'artefatto (non esisteva): A e B hanno la riga.
    const inboxA = await inbox(USER_A);
    const artifactNotifsA = notifyType(inboxA.notifications, "artifact");
    expect(artifactNotifsA).toHaveLength(1);
    expect(artifactNotifsA[0]).toMatchObject({
      instanceId: INSTANCE_ID,
      recipientId: USER_A,
      type: "artifact",
      title: "Nuovo artefatto: Briefing — 16 dicembre 2026",
      link: { kind: "artifact", appId: "briefing", artifactId: briefing.id },
      actorId: null,
      readAt: null,
    });

    const inboxB = await inbox(USER_B);
    const artifactNotifsB = notifyType(inboxB.notifications, "artifact");
    expect(artifactNotifsB).toHaveLength(1);
    expect(artifactNotifsB[0]).toMatchObject({
      instanceId: INSTANCE_ID,
      recipientId: USER_B,
      type: "artifact",
      title: "Nuovo artefatto: Briefing — 16 dicembre 2026",
      link: { kind: "artifact", appId: "briefing", artifactId: briefing.id },
      actorId: null,
    });

    // ── 6. Seconda generazione nello stesso giorno: aggiorna, non duplica ─────────────
    // A apre l'artefatto nella superficie (battito di presenza sul bersaglio) e chiede
    // «fammi il briefing di oggi» in chat: il Curatore riscrive lo stesso path.
    const presenceRes = await req("POST", "/presence", {
      user: USER_A,
      body: { appId: "briefing", instanceId: INSTANCE_ID, artifactId: briefing.id },
    });
    expect(presenceRes.status).toBe(200);
    expect(await json<{ ok: boolean; ttlMs: number }>(presenceRes)).toMatchObject({
      ok: true,
    });

    const chatRes = await req("POST", "/apps/briefing/chats", {
      user: USER_A,
      body: { instanceId: INSTANCE_ID, agentId: "curator" },
    });
    expect(chatRes.status).toBe(201);
    const chatId = (await json<{ id: string }>(chatRes)).id;

    await sendMessage(USER_A, chatId, "fammi il briefing di oggi");
    expect(clock.prompts).toEqual([
      "Scrivi il briefing di oggi",
      "fammi il briefing di oggi",
    ]);

    await waitFor(async () =>
      (await artifactContent(USER_A, briefing.id)).includes(
        "Nota del turno: fammi il briefing di oggi",
      ),
    );

    const afterRegen = await listArtifacts(USER_A);
    expect(afterRegen).toHaveLength(1);
    expect(afterRegen[0]).toMatchObject({
      id: briefing.id,
      path: "briefings/2026-12-16.md",
    });
    // L'aggiornamento è silenzioso: una sola notifica per membro (quella della creazione).
    expect(notifyType((await inbox(USER_A)).notifications, "artifact")).toHaveLength(1);
    expect(notifyType((await inbox(USER_B)).notifications, "artifact")).toHaveLength(1);

    // ── 5. Giornata senza item nuovi: l'artefatto esiste lo stesso ───────────────────
    clock.now = new Date(TICK2);
    clock.day = DAY2;

    // A sta ancora guardando il briefing di ieri quando arriva quello di oggi: la
    // presenza è stretta al bersaglio (stesso artefatto), quindi non zittisce il nuovo.
    await req("POST", "/presence", {
      user: USER_A,
      body: { appId: "briefing", instanceId: INSTANCE_ID, artifactId: briefing.id },
    });

    await runDueRoutine(2);
    expect(clock.prompts).toHaveLength(3);
    expect(clock.prompts[2]).toBe("Scrivi il briefing di oggi");

    // Il secondo fetch (ETag) non ha inserito nulla: gli item sono sempre i due di ieri.
    const itemsDay2 = await json<unknown[]>(
      await req("GET", "/briefing/items", { user: USER_A }),
    );
    expect(itemsDay2).toHaveLength(2);

    const artifactsDay2 = await listArtifacts(USER_A);
    expect(artifactsDay2).toHaveLength(2);
    const day2Artifact = artifactsDay2.find(
      (artifact) => artifact.path === "briefings/2026-12-17.md",
    )!;
    expect(day2Artifact).toMatchObject({
      kind: "md",
      title: "Briefing — 17 dicembre 2026",
      createdByKind: "agent",
      createdBy: "curator",
    });
    const day2Content = await artifactContent(USER_A, day2Artifact.id);
    expect(day2Content).toContain("# Briefing — 17 dicembre 2026");
    expect(day2Content).toContain("Niente di rilevante oggi.");
    expect(day2Content).not.toContain("Rilascio di Fuego 2.0");
    expect(day2Content).not.toContain("```openui-lang");

    // La prima creazione del 17 notifica chi non sta guardando *quell'artefatto*: A ha la
    // presenza sul briefing di ieri (un altro artefatto), quindi la riga nasce anche per
    // lei; B non ha nessun battito. Totale: due notifiche `artifact` a testa.
    for (const user of [USER_A, USER_B]) {
      const rows = notifyType((await inbox(user)).notifications, "artifact");
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.link.kind === "artifact" && row.link.artifactId)).toEqual(
        expect.arrayContaining([briefing.id, day2Artifact.id]),
      );
    }

    // Storico routine: due run, entrambi completati.
    const runs = tdb.db.select().from(routineRuns).all();
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.status === "completed")).toBe(true);
  });

  test("presenza: la notifica compare solo se la persona non sta guardando quell'artefatto", async () => {
    const tdb: TempTestDb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([
      { id: USER_A, name: "Alice", email: "alice@example.com" },
      { id: USER_B, name: "Bob", email: "bob@example.com" },
    ]);
    ensureDefaultInstance(tdb.db, {
      userId: USER_A,
      appId: "briefing",
      now: INSTANCE_BORN,
    });
    // B è membro dell'istanza di A (direttamente in tabella: qui non è il gesto in prova).
    tdb.sqlite.exec(`
      INSERT INTO instance_members (instance_id, user_id, role)
      VALUES ('${INSTANCE_ID}', '${USER_B}', 'member');
    `);

    const resolveInstance = createInstanceResolver(tdb.db);
    const briefingApp = createBriefingBackendApp({ db: tdb.db, resolveInstance });
    runPluginMigrations(tdb.sqlite, [
      {
        id: briefingApp.id,
        tableNames: briefingApp.tableNames,
        migrationsDir: briefingApp.migrationsDir!,
      },
    ]);

    const presence = new PresenceStore();
    setPresenceCheck(presence.isPresent);
    cleanups.push(() => setPresenceCheck(null));

    // Nella vita vera l'id nasce con la riga (random): qui lo iniettiamo dalla rotta
    // (`newId`, lo stesso punto di sutura dei test del Core) per poter puntare il battito
    // di presenza sul bersaglio **prima** che l'artefatto venga creato.
    let nextArtifactId = "";
    const app = createHeaderAuthHono({
      [USER_A]: makeFakeSessionUser(USER_A, "Alice"),
      [USER_B]: makeFakeSessionUser(USER_B, "Bob"),
    });
    const api = new Hono<AppEnv>();
    api.route("/", createInstanceRoutes({ db: tdb.db, getApp: (appId) =>
      appId === "briefing" ? briefingApp : undefined }));
    api.route(
      "/",
      createArtifactRoutes({
        db: tdb.db,
        dataDir: tdb.dataDir,
        newId: () => nextArtifactId,
      }),
    );
    api.route("/", createNotificationRoutes({ db: tdb.db }));
    api.route("/", createPresenceRoutes({ presence }));
    briefingApp.mountRoutes(api);
    app.route("/api", api);

    function req(
      method: "GET" | "POST",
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

    async function artifactNotifs(user: string): Promise<NotificationDto[]> {
      const res = await req("GET", "/notifications", { user });
      expect(res.status).toBe(200);
      const body = (await res.json()) as NotificationsDto;
      return body.notifications.filter((row) => row.type === "artifact");
    }

    const workspaceDir = ensureWorkspace(INSTANCE_ID, tdb.dataDir);
    fs.mkdirSync(path.join(workspaceDir, "briefing"), { recursive: true });

    // B sta guardando l'artefatto `art-watched-1` (battito via POST /api/presence).
    const beatRes = await req("POST", "/presence", {
      user: USER_B,
      body: { appId: "briefing", instanceId: INSTANCE_ID, artifactId: "art-watched-1" },
    });
    expect(beatRes.status).toBe(200);

    // A registra un documento nel workspace: la prima creazione notificherebbe i membri
    // (tranne l'autore), ma B sta già guardando *quell'artefatto* → nessuna riga per lui.
    fs.writeFileSync(
      path.join(workspaceDir, "briefing", "nota-1.md"),
      "# Nota uno\n\ncontenuto di prova\n",
      "utf8",
    );
    nextArtifactId = "art-watched-1";
    const firstRes = await req("POST", "/apps/briefing/artifacts", {
      user: USER_A,
      body: { path: "briefing/nota-1.md" },
    });
    expect(firstRes.status).toBe(201);
    expect((await firstRes.json()) as ArtifactDto).toMatchObject({
      id: "art-watched-1",
      createdByKind: "user",
      path: "briefing/nota-1.md",
    });
    expect(await artifactNotifs(USER_A)).toHaveLength(0);
    expect(await artifactNotifs(USER_B)).toHaveLength(0);

    // Su un artefatto nuovo che B non sta guardando, la notifica arriva (link all'id).
    fs.writeFileSync(
      path.join(workspaceDir, "briefing", "nota-2.md"),
      "# Nota due\n\naltra nota\n",
      "utf8",
    );
    nextArtifactId = "art-unwatched-2";
    const secondRes = await req("POST", "/apps/briefing/artifacts", {
      user: USER_A,
      body: { path: "briefing/nota-2.md" },
    });
    expect(secondRes.status).toBe(201);

    const notifsB = await artifactNotifs(USER_B);
    expect(notifsB).toHaveLength(1);
    expect(notifsB[0]).toMatchObject({
      instanceId: INSTANCE_ID,
      recipientId: USER_B,
      type: "artifact",
      title: "Nuovo artefatto: Nota due",
      link: { kind: "artifact", appId: "briefing", artifactId: "art-unwatched-2" },
      actorId: USER_A,
      readAt: null,
    });
    // L'autore del salvataggio non si notifica mai.
    expect(await artifactNotifs(USER_A)).toHaveLength(0);
  });
});
