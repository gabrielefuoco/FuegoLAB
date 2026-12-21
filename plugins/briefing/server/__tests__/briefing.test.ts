import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import {
  BriefingValidationError,
  briefingItems,
  briefingSources,
  createBriefingBackendApp,
  createBriefingService,
  runFetchJob,
  type BriefingSourceDto,
  type FetchLike,
} from "../index";
import {
  ensureDefaultBriefingInstance,
  feedKindOf,
  feedTierOf,
  importBriefingFeeds,
  mapSkillFeed,
  seedBriefingSources,
  type SkillFeedEntry,
} from "../seed/importFeeds";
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

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "purple",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

function rfc(date: Date): string {
  return date.toUTCString();
}

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 3_600_000);
}

interface FeedItemInput {
  title: string;
  link: string;
  guid?: string;
  description?: string;
  pubDate?: Date;
}

function rssFeedWith(items: FeedItemInput[], channelTitle = "Feed di prova"): string {
  const entries = items
    .map(
      (item) => `
    <item>
      <title>${item.title}</title>
      <link>${item.link}</link>
      ${item.guid ? `<guid isPermaLink="false">${item.guid}</guid>` : ""}
      ${item.description ? `<description>${item.description}</description>` : ""}
      ${item.pubDate ? `<pubDate>${rfc(item.pubDate)}</pubDate>` : ""}
    </item>`,
    )
    .join("");
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${channelTitle}</title>${entries}</channel></rss>`;
}

describe("job di fetch (ETag, finestra 24–48h, dedupe)", () => {
  test("scarica da fixture, filtra la finestra, salta il secondo giro con ETag", async () => {
    const h = harness();
    let currentNow = new Date(NOW);
    const requests: Array<{
      url: string;
      ifNoneMatch: string | null;
      ifModifiedSince: string | null;
    }> = [];

    const fixtures: Record<
      string,
      { body: string; etag: string; lastModified?: string }
    > = {
      [RSS_FEED_URL]: {
        body: RSS_FEED,
        etag: '"rss-v1"',
        lastModified: "Wed, 11 Dec 2024 10:00:00 GMT",
      },
      [ATOM_FEED_URL]: { body: ATOM_FEED, etag: '"atom-v1"' },
      [YOUTUBE_FEED_URL]: { body: YOUTUBE_FEED, etag: '"yt-v1"' },
    };

    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        ifNoneMatch: headers.get("if-none-match"),
        ifModifiedSince: headers.get("if-modified-since"),
      });
      const fixture = fixtures[url];
      if (!fixture) return new Response(null, { status: 404 });
      const responseHeaders: Record<string, string> = { ETag: fixture.etag };
      if (fixture.lastModified) {
        responseHeaders["Last-Modified"] = fixture.lastModified;
      }
      if (headers.get("if-none-match") === fixture.etag) {
        return new Response(null, { status: 304, headers: responseHeaders });
      }
      return new Response(fixture.body, {
        status: 200,
        headers: { ...responseHeaders, "Content-Type": "application/xml" },
      });
    };

    const service = createBriefingService({
      db: h.scopedDb,
      fetchImpl,
      now: () => currentNow,
    });

    const rss = service.createSource(h.instA, {
      name: "Blog",
      url: RSS_FEED_URL,
      kind: "rss",
      tier: "important",
      category: "AI",
    });
    const atom = service.createSource(h.instA, {
      name: "Atom blog",
      url: ATOM_FEED_URL,
      kind: "rss",
    });
    const youtube = service.createSource(h.instA, {
      name: "Canale Video",
      url: YOUTUBE_FEED_URL,
      kind: "youtube",
      tier: "important",
      category: "Video",
    });
    service.createSource(h.instA, {
      name: "Spento",
      url: "https://fixtures.test/off.xml",
      kind: "rss",
      active: false,
    });

    const first = await service.fetch(h.instA);
    expect(first.instanceId).toBe(h.instA);
    expect(first.fetchedAt).toBe(NOW.toISOString());
    expect(first.errors).toBe(0);
    expect(first.totalParsed).toBe(6);
    expect(first.totalInserted).toBe(4);
    expect(first.sources).toHaveLength(3);
    expect(requests.map((entry) => entry.url).sort()).toEqual(
      [ATOM_FEED_URL, RSS_FEED_URL, YOUTUBE_FEED_URL].sort(),
    );

    // Mai lette: la finestra di default parte da 24h fa.
    const defaultWindowStart = hoursAgo(24).toISOString();
    for (const sourceReport of first.sources) {
      expect(sourceReport.windowStart).toBe(defaultWindowStart);
    }

    const rssReport = first.sources.find((s) => s.sourceId === rss.id);
    expect(rssReport).toMatchObject({
      status: "ok",
      httpStatus: 200,
      parsed: 3,
      inWindow: 2,
      inserted: 2,
      duplicates: 0,
      outOfWindow: 1,
    });
    expect(first.sources.find((s) => s.sourceId === atom.id)).toMatchObject({
      status: "ok",
      parsed: 2,
      inWindow: 1,
      inserted: 1,
      outOfWindow: 1,
    });
    expect(first.sources.find((s) => s.sourceId === youtube.id)).toMatchObject({
      status: "ok",
      parsed: 1,
      inWindow: 1,
      inserted: 1,
    });

    const items = service.listItems(h.instA);
    expect(items.map((item) => item.title)).toEqual([
      "Video titolo",
      "Atom uno",
      "Post uno & oltre",
      "Titolo <speciale>",
    ]);
    const rssFirst = items.find((item) => item.guid === "rss-1");
    expect(rssFirst).toMatchObject({
      sourceId: rss.id,
      url: "https://example.com/blog/post-1?id=7",
      summary: "Testo forte con script & entità.",
      publishedAt: "2024-12-11T09:30:00.000Z",
      fetchedAt: NOW.toISOString(),
      sourceName: "Blog",
      sourceKind: "rss",
      sourceTier: "important",
      sourceCategory: "AI",
    });
    expect(items.find((item) => item.guid === "yt:video:VID1")).toMatchObject({
      sourceName: "Canale Video",
      sourceKind: "youtube",
      url: "https://www.youtube.com/watch?v=VID1",
      summary: "Descrizione video con testo.",
    });

    // Stato nelle colonne della fonte (niente .state.json).
    const sources = service.listSources(h.instA);
    const rssSource = sources.find((source) => source.id === rss.id);
    expect(rssSource).toMatchObject({
      lastFetchAt: NOW.toISOString(),
      etag: '"rss-v1"',
      lastModified: "Wed, 11 Dec 2024 10:00:00 GMT",
    });
    expect(sources.find((source) => source.id === atom.id)?.etag).toBe('"atom-v1"');
    expect(sources.find((source) => source.name === "Spento")?.lastFetchAt).toBeNull();

    // Filtri di lettura item.
    expect(service.listItems(h.instA, { sourceId: rss.id })).toHaveLength(2);
    expect(
      service.listItems(h.instA, {
        publishedSince: new Date("2024-12-11T09:00:00.000Z"),
      }),
    ).toHaveLength(3);
    expect(
      service.listItems(h.instA, { since: new Date("2024-12-11T12:00:00.000Z") }),
    ).toHaveLength(4);
    expect(
      service.listItems(h.instA, { since: new Date("2024-12-11T12:00:01.000Z") }),
    ).toHaveLength(0);
    expect(service.listItems(h.instA, { limit: 2 })).toHaveLength(2);

    // Secondo giro: ETag/If-Modified-Since → 304, nessun duplicato.
    currentNow = new Date("2024-12-11T13:00:00.000Z");
    requests.length = 0;
    const second = await service.fetch(h.instA);
    expect(second.totalInserted).toBe(0);
    expect(second.totalParsed).toBe(0);
    expect(second.sources.map((source) => source.status)).toEqual([
      "not_modified",
      "not_modified",
      "not_modified",
    ]);
    expect(service.listItems(h.instA)).toHaveLength(4);

    const rssRequest = requests.find((request) => request.url === RSS_FEED_URL);
    expect(rssRequest?.ifNoneMatch).toBe('"rss-v1"');
    expect(rssRequest?.ifModifiedSince).toBe("Wed, 11 Dec 2024 10:00:00 GMT");
    const atomRequest = requests.find((request) => request.url === ATOM_FEED_URL);
    expect(atomRequest?.ifNoneMatch).toBe('"atom-v1"');
    expect(atomRequest?.ifModifiedSince).toBeNull();

    // Anche un 304 è un fetch riuscito: `lastFetchAt` avanza.
    expect(
      service.listSources(h.instA).find((source) => source.id === rss.id)?.lastFetchAt,
    ).toBe("2024-12-11T13:00:00.000Z");
  });

  test("salta gli item già visti: stesso guid o stesso URL normalizzato", async () => {
    const h = harness();
    let currentNow = new Date(NOW);
    let body = rssFeedWith([
      {
        title: "Primo",
        link: "https://dedupe.test/a",
        guid: "g1",
        pubDate: hoursAgo(1),
      },
      {
        title: "Secondo",
        link: "https://dedupe.test/b",
        guid: "g2",
        pubDate: hoursAgo(1),
      },
    ]);

    const fetchImpl: FetchLike = async () =>
      new Response(body, { status: 200, headers: { ETag: `"v${body.length}"` } });

    const service = createBriefingService({
      db: h.scopedDb,
      fetchImpl,
      now: () => currentNow,
    });
    service.createSource(h.instA, {
      name: "Dedupe",
      url: "https://dedupe.test/feed.xml",
      kind: "rss",
    });

    expect((await service.fetch(h.instA)).totalInserted).toBe(2);

    // Il secondo giro avviene 2h dopo: la finestra parte dall'ultimo fetch riuscito.
    currentNow = new Date(NOW.getTime() + 2 * 3_600_000);
    const fresh = new Date(currentNow.getTime() - 3_600_000);
    body = rssFeedWith([
      // stesso guid, URL diverso → duplicato per guid
      {
        title: "Primo rinominato",
        link: "https://dedupe.test/a-rinominato",
        guid: "g1",
        pubDate: fresh,
      },
      // guid diverso, stesso URL dopo la normalizzazione (utm_*) → duplicato per URL
      {
        title: "Secondo con utm",
        link: "https://dedupe.test/b?utm_source=newsletter",
        guid: "g3",
        pubDate: fresh,
      },
      // nuovo davvero
      {
        title: "Terzo",
        link: "https://dedupe.test/c",
        guid: "g4",
        pubDate: fresh,
      },
    ]);

    const second = await service.fetch(h.instA);
    expect(second.sources[0]).toMatchObject({
      parsed: 3,
      inWindow: 3,
      inserted: 1,
      duplicates: 2,
      outOfWindow: 0,
    });
    expect(service.listItems(h.instA).map((item) => item.title).sort()).toEqual([
      "Primo",
      "Secondo",
      "Terzo",
    ]);
  });

  test("finestra: dall'ultimo fetch riuscito, con safety cap 48h", async () => {
    const h = harness();
    const service = createBriefingService({
      db: h.scopedDb,
      now: () => NOW,
    });
    const source = service.createSource(h.instA, {
      name: "Finestra",
      url: "https://window.test/feed.xml",
      kind: "rss",
    });

    // Ultimo fetch riuscito 100h fa → il cap a 48h taglia la finestra.
    h.db
      .update(briefingSources)
      .set({ lastFetchAt: hoursAgo(100) })
      .where(eq(briefingSources.id, source.id))
      .run();

    const feed = rssFeedWith([
      {
        title: "Fuori 60h",
        link: "https://window.test/60h",
        guid: "w-60",
        pubDate: hoursAgo(60),
      },
      {
        title: "Dentro 40h",
        link: "https://window.test/40h",
        guid: "w-40",
        pubDate: hoursAgo(40),
      },
      {
        title: "Dentro 1h",
        link: "https://window.test/1h",
        guid: "w-1",
        pubDate: hoursAgo(1),
      },
    ]);
    const fetchImpl: FetchLike = async () => new Response(feed, { status: 200 });
    const serviceWithFetch = createBriefingService({
      db: h.scopedDb,
      fetchImpl,
      now: () => NOW,
    });

    const first = await serviceWithFetch.fetch(h.instA);
    expect(first.sources[0]?.windowStart).toBe(hoursAgo(48).toISOString());
    expect(first.sources[0]).toMatchObject({
      parsed: 3,
      inWindow: 2,
      inserted: 2,
      outOfWindow: 1,
    });

    // Ultimo fetch 2h fa → la finestra parte da lì, non da 24h fa.
    h.db
      .update(briefingSources)
      .set({ lastFetchAt: hoursAgo(2) })
      .where(eq(briefingSources.id, source.id))
      .run();

    const second = await runFetchJob({
      database: h.scopedDb,
      instanceId: h.instA,
      fetchImpl: async () =>
        new Response(
          rssFeedWith([
            {
              title: "Fuori 5h",
              link: "https://window.test/5h",
              guid: "w-5",
              pubDate: hoursAgo(5),
            },
            {
              title: "Dentro 1h",
              link: "https://window.test/1h-bis",
              guid: "w-1-bis",
              pubDate: hoursAgo(1),
            },
          ]),
          { status: 200 },
        ),
      now: NOW,
    });
    expect(second.sources[0]?.windowStart).toBe(hoursAgo(2).toISOString());
    expect(second.sources[0]).toMatchObject({
      parsed: 2,
      inWindow: 1,
      inserted: 1,
      outOfWindow: 1,
    });

    // Opzioni esplicite: cap configurabile.
    h.db
      .update(briefingSources)
      .set({ lastFetchAt: hoursAgo(100) })
      .where(eq(briefingSources.id, source.id))
      .run();
    const third = await serviceWithFetch.fetch(h.instA, { maxWindowHours: 6 });
    expect(third.sources[0]?.windowStart).toBe(hoursAgo(6).toISOString());
  });

  test("una fonte che fallisce non ferma le altre e non avanza lastFetchAt", async () => {
    const h = harness();
    const ok = rssFeedWith([
      {
        title: "Ok",
        link: "https://errors.test/ok-item",
        guid: "ok-1",
        pubDate: hoursAgo(1),
      },
    ]);
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url === "https://errors.test/ok.xml") {
        return new Response(ok, { status: 200, headers: { ETag: '"ok"' } });
      }
      if (url === "https://errors.test/throw.xml") {
        throw new Error("rete giù");
      }
      return new Response("boom", { status: 500 });
    };
    const service = createBriefingService({
      db: h.scopedDb,
      fetchImpl,
      now: () => NOW,
      retryDelaysMs: [],
    });
    service.createSource(h.instA, {
      name: "Ok",
      url: "https://errors.test/ok.xml",
      kind: "rss",
    });
    const throwing = service.createSource(h.instA, {
      name: "Rete giù",
      url: "https://errors.test/throw.xml",
      kind: "rss",
    });
    const serverError = service.createSource(h.instA, {
      name: "500",
      url: "https://errors.test/500.xml",
      kind: "rss",
    });

    const report = await service.fetch(h.instA);
    expect(report.errors).toBe(2);
    expect(report.totalInserted).toBe(1);
    expect(report.sources.find((s) => s.sourceId === throwing.id)).toMatchObject({
      status: "error",
      error: "rete giù",
      inserted: 0,
    });
    expect(report.sources.find((s) => s.sourceId === serverError.id)).toMatchObject({
      status: "error",
      httpStatus: 500,
      error: "HTTP 500",
    });
    expect(service.listItems(h.instA)).toHaveLength(1);

    const sources = service.listSources(h.instA);
    expect(sources.find((s) => s.id === throwing.id)?.lastFetchAt).toBeNull();
    expect(sources.find((s) => s.id === serverError.id)?.lastFetchAt).toBeNull();
    expect(sources.find((s) => s.name === "Ok")?.lastFetchAt).toBe(NOW.toISOString());
  });
});

describe("CRUD fonti e isolamento per istanza", () => {
  test("crea, valida, aggiorna tier/active/ categoria, cancella (cascade sugli item)", async () => {
    const h = harness();
    const feed = rssFeedWith([
      {
        title: "Item",
        link: "https://crud.test/item",
        guid: "crud-1",
        pubDate: hoursAgo(1),
      },
    ]);
    const service = createBriefingService({
      db: h.scopedDb,
      fetchImpl: async () => new Response(feed, { status: 200 }),
      now: () => NOW,
    });

    expect(() =>
      service.createSource(h.instA, {
        name: " ",
        url: "https://crud.test/feed.xml",
        kind: "rss",
      }),
    ).toThrow(BriefingValidationError);
    expect(() =>
      service.createSource(h.instA, {
        name: "Rotto",
        url: "ftp://crud.test/feed.xml",
        kind: "rss",
      }),
    ).toThrow(BriefingValidationError);
    expect(() =>
      service.createSource(h.instA, {
        name: "Kind",
        url: "https://crud.test/kind.xml",
        kind: "audio" as never,
      }),
    ).toThrow(BriefingValidationError);

    const source = service.createSource(h.instA, {
      name: "Feed",
      url: "https://crud.test/feed.xml",
      kind: "rss",
      tier: "normal",
      category: "  Tech  ",
      active: true,
    });
    expect(source).toMatchObject({
      instanceId: h.instA,
      name: "Feed",
      kind: "rss",
      tier: "normal",
      category: "Tech",
      active: true,
      lastFetchAt: null,
    });

    expect(() =>
      service.createSource(h.instA, {
        name: "Duplicato",
        url: "https://crud.test/feed.xml",
        kind: "rss",
      }),
    ).toThrow(BriefingValidationError);

    // Stessa URL in un'altra istanza: le fonti sono dell'istanza, non globali.
    const other = service.createSource(h.instB, {
      name: "Feed B",
      url: "https://crud.test/feed.xml",
      kind: "rss",
      tier: "important",
    });
    expect(service.listSources(h.instA).map((s) => s.id)).toEqual([source.id]);
    expect(service.listSources(h.instB).map((s) => s.id)).toEqual([other.id]);
    expect(service.updateSource(h.instA, other.id, { tier: "normal" })).toBeNull();
    expect(service.deleteSource(h.instA, other.id)).toBe(false);
    expect(service.updateSource(h.instA, "missing", { tier: "normal" })).toBeNull();

    const updated = service.updateSource(h.instA, source.id, {
      name: "Rinominata",
      tier: "important",
      active: false,
      category: null,
    });
    expect(updated).toMatchObject({
      name: "Rinominata",
      tier: "important",
      active: false,
      category: null,
    });
    expect(service.updateSource(h.instA, source.id, {})).toEqual(updated);

    // Riattivala e scarica un item: cancellando la fonte spariscono anche i suoi item.
    service.updateSource(h.instA, source.id, { active: true });
    const report = await service.fetch(h.instA);
    expect(report.totalInserted).toBe(1);
    expect(service.listItems(h.instA)).toHaveLength(1);

    expect(service.deleteSource(h.instA, source.id)).toBe(true);
    expect(service.deleteSource(h.instA, source.id)).toBe(false);
    expect(service.listItems(h.instA)).toHaveLength(0);
    expect(
      h.db
        .select()
        .from(briefingItems)
        .where(eq(briefingItems.instanceId, h.instA))
        .all(),
    ).toHaveLength(0);
  });
});

describe("rotte /api/briefing/*", () => {
  function createTestServer(
    h: BriefingHarness,
    options: { fetchImpl: FetchLike; now?: () => Date },
  ) {
    const appDef = createBriefingBackendApp({
      db: h.scopedDb,
      resolveInstance: createInstanceResolver(h.db),
      fetchImpl: options.fetchImpl,
      now: options.now ?? (() => NOW),
    });
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    const api = new Hono<AppEnv>();
    api.use("*", async (c, next) => {
      const userId = c.req.header("x-test-user") ?? "user-a";
      c.set("user", makeFakeUser(userId));
      await next();
    });
    appDef.mountRoutes(api);
    api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
    app.route("/api", api);
    return { app, appDef };
  }

  test("CRUD fonti, fetch, item nuovi e confini di istanza", async () => {
    const h = harness();
    const fetchImpl: FetchLike = async () =>
      new Response(RSS_FEED, {
        status: 200,
        headers: { ETag: '"route-feed"' },
      });
    const { app, appDef } = createTestServer(h, { fetchImpl });
    expect(appDef.id).toBe("briefing");
    expect(appDef.capabilities.routePrefix).toBe("/briefing");

    const postSource = await app.request(
      "/api/briefing/sources?instance=inst-a",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Blog",
          url: RSS_FEED_URL,
          kind: "rss",
          tier: "normal",
          category: "AI",
        }),
      },
    );
    expect(postSource.status).toBe(201);
    const created = (await postSource.json()) as BriefingSourceDto;
    expect(created).toMatchObject({
      instanceId: h.instA,
      name: "Blog",
      tier: "normal",
      category: "AI",
      active: true,
    });

    const list = await app.request("/api/briefing/sources?instance=inst-a");
    expect(list.status).toBe(200);
    expect(((await list.json()) as BriefingSourceDto[]).map((s) => s.id)).toEqual([
      created.id,
    ]);

    const patch = await app.request(
      `/api/briefing/sources/${created.id}?instance=inst-a`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tier: "important",
          active: false,
          category: "Nuova",
        }),
      },
    );
    expect(patch.status).toBe(200);
    expect((await patch.json()) as BriefingSourceDto).toMatchObject({
      tier: "important",
      active: false,
      category: "Nuova",
    });

    // Riattiva prima del fetch (le fonti spente non si scaricano).
    const reactivate = await app.request(
      `/api/briefing/sources/${created.id}?instance=inst-a`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: true }),
      },
    );
    expect(reactivate.status).toBe(200);

    const fetchRes = await app.request(
      "/api/briefing/fetch?instance=inst-a",
      { method: "POST" },
    );
    expect(fetchRes.status).toBe(200);
    const report = (await fetchRes.json()) as {
      totalInserted: number;
      sources: Array<{ status: string; inserted: number }>;
    };
    expect(report.sources[0]).toMatchObject({ status: "ok", inserted: 2 });
    expect(report.totalInserted).toBe(2);

    const itemsRes = await app.request(
      "/api/briefing/items?instance=inst-a",
    );
    expect(itemsRes.status).toBe(200);
    const items = (await itemsRes.json()) as Array<{
      title: string;
      sourceName: string;
      sourceTier: string;
    }>;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: "Post uno & oltre",
      sourceName: "Blog",
      sourceTier: "important",
    });

    const limited = await app.request(
      "/api/briefing/items?instance=inst-a&limit=1",
    );
    expect(((await limited.json()) as unknown[]).length).toBe(1);

    const badSince = await app.request(
      "/api/briefing/items?instance=inst-a&since=non-una-data",
    );
    expect(badSince.status).toBe(400);
    expect(((await badSince.json()) as { code: string }).code).toBe("VALIDATION");

    const badLimit = await app.request(
      "/api/briefing/items?instance=inst-a&limit=0",
    );
    expect(badLimit.status).toBe(400);

    // Validazione del corpo e 404 su id sconosciuto.
    const badBody = await app.request(
      "/api/briefing/sources?instance=inst-a",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Senza kind", url: RSS_FEED_URL }),
      },
    );
    expect(badBody.status).toBe(400);

    const missingPatch = await app.request(
      "/api/briefing/sources/nope?instance=inst-a",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tier: "important" }),
      },
    );
    expect(missingPatch.status).toBe(404);

    const missingDelete = await app.request(
      "/api/briefing/sources/nope?instance=inst-a",
      { method: "DELETE" },
    );
    expect(missingDelete.status).toBe(404);

    // Un non-membro non vede l'istanza: 404, non 403.
    const stranger = await app.request("/api/briefing/sources?instance=inst-a", {
      headers: { "x-test-user": "user-c" },
    });
    expect(stranger.status).toBe(404);
    expect(((await stranger.json()) as { code: string }).code).toBe("NOT_FOUND");

    // Cancella la fonte: spariscono anche i suoi item.
    const del = await app.request(
      `/api/briefing/sources/${created.id}?instance=inst-a`,
      { method: "DELETE" },
    );
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ ok: true });
    const afterDelete = await app.request("/api/briefing/items?instance=inst-a");
    expect((await afterDelete.json()) as unknown[]).toHaveLength(0);
  });
});

describe("seed delle fonti dalla skill rss-feed", () => {
  const SAMPLE_FEEDS: SkillFeedEntry[] = [
    {
      id: "canale",
      name: "Canale",
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC123",
      category: "AI",
      type: "youtube_xml",
      priority: "lead",
      active: true,
      added_at: "2026-08-27T20:38:50.915490+00:00",
    },
    {
      id: "blog",
      name: "Blog",
      url: "https://blog.example/feed.xml?utm_source=spam",
      category: "Dev",
      type: "direct_rss",
      priority: true,
      active: true,
      added_at: "2026-08-27T19:48:49.709952+00:00",
    },
    {
      id: "reddit",
      name: "Reddit ML",
      url: "https://www.reddit.com/r/MachineLearning/.rss",
      category: "",
      type: "reddit_rss",
      priority: "watch",
      active: true,
    },
    {
      id: "normale",
      name: "Normale",
      url: "https://norm.example/rss",
      category: "News",
      type: "direct_rss",
      priority: false,
      active: false,
    },
    {
      id: "rotta",
      name: "Rotta",
      url: "non un url",
      type: "direct_rss",
      priority: false,
    },
  ];

  test("mappatura: tipo, tier e categoria", () => {
    expect(feedKindOf({ type: "youtube_xml" })).toBe("youtube");
    expect(feedKindOf({ type: "reddit_rss" })).toBe("rss");
    expect(feedKindOf({ type: "direct_rss" })).toBe("rss");
    expect(feedTierOf("lead")).toBe("important");
    expect(feedTierOf(true)).toBe("important");
    expect(feedTierOf("watch")).toBe("normal");
    expect(feedTierOf(false)).toBe("normal");
    expect(feedTierOf("normal")).toBe("normal");

    const mapped = mapSkillFeed(SAMPLE_FEEDS[0]!, { now: NOW });
    expect(mapped).toMatchObject({
      feedId: "canale",
      name: "Canale",
      kind: "youtube",
      tier: "important",
      category: "AI",
      active: true,
    });
    expect(mapped?.addedAt.toISOString()).toBe("2026-08-27T20:38:50.915Z");
    expect(mapSkillFeed(SAMPLE_FEEDS[2]!)).toMatchObject({
      kind: "rss",
      tier: "normal",
      category: null,
      active: true,
    });
    expect(mapSkillFeed(SAMPLE_FEEDS[3]!)).toMatchObject({
      active: false,
      tier: "normal",
    });
    expect(mapSkillFeed(SAMPLE_FEEDS[4]!)).toBeNull();
  });

  test("import idempotente in un'istanza esistente", () => {
    const h = harness();
    const first = importBriefingFeeds(h.db, {
      instanceId: h.instA,
      feeds: SAMPLE_FEEDS,
      now: NOW,
    });
    expect(first).toEqual({ total: 5, imported: 4, skipped: 1 });

    const second = importBriefingFeeds(h.db, {
      instanceId: h.instA,
      feeds: SAMPLE_FEEDS,
      now: NOW,
    });
    expect(second).toEqual({ total: 5, imported: 0, skipped: 5 });

    const service = createBriefingService({ db: h.db });
    const sources = service.listSources(h.instA);
    expect(sources).toHaveLength(4);
    expect(sources.find((s) => s.name === "Canale")).toMatchObject({
      kind: "youtube",
      tier: "important",
      category: "AI",
      active: true,
      addedAt: "2026-08-27T20:38:50.915Z",
    });
    expect(sources.find((s) => s.name === "Blog")).toMatchObject({
      url: "https://blog.example/feed.xml",
      kind: "rss",
      tier: "important",
      category: "Dev",
    });
    expect(sources.find((s) => s.name === "Reddit ML")).toMatchObject({
      kind: "rss",
      tier: "normal",
      category: null,
    });
    expect(sources.find((s) => s.name === "Normale")).toMatchObject({
      tier: "normal",
      active: false,
    });
  });

  test("seed per utente: nasce l'istanza di default «Il mio briefing» con il Curatore", () => {
    const h = harness();
    const result = seedBriefingSources(h.db, {
      feeds: SAMPLE_FEEDS,
      userId: "user-a",
      now: NOW,
    });
    expect(result.totalFeeds).toBe(5);
    expect(result.instances).toEqual([
      {
        instanceId: "inst-briefing-user-a",
        userId: "user-a",
        imported: 4,
        skipped: 1,
      },
    ]);

    const instance = h.db
      .select()
      .from(coreSchema.instances)
      .where(eq(coreSchema.instances.id, "inst-briefing-user-a"))
      .get();
    expect(instance).toMatchObject({
      id: "inst-briefing-user-a",
      appId: "briefing",
      name: "Il mio briefing",
    });
    const member = h.db
      .select()
      .from(coreSchema.instanceMembers)
      .where(
        and(
          eq(coreSchema.instanceMembers.instanceId, "inst-briefing-user-a"),
          eq(coreSchema.instanceMembers.userId, "user-a"),
        ),
      )
      .get();
    expect(member?.role).toBe("owner");
    const agent = h.db
      .select()
      .from(coreSchema.instanceAgents)
      .where(eq(coreSchema.instanceAgents.instanceId, "inst-briefing-user-a"))
      .get();
    expect(agent).toMatchObject({ agentId: "curator", sort: 0 });

    const service = createBriefingService({ db: h.db });
    expect(service.listSources("inst-briefing-user-a")).toHaveLength(4);

    // Idempotente: la seconda volta non duplica né l'istanza né le fonti.
    const again = seedBriefingSources(h.db, {
      feeds: SAMPLE_FEEDS,
      userId: "user-a",
      now: NOW,
    });
    expect(again.instances).toEqual([
      {
        instanceId: "inst-briefing-user-a",
        userId: "user-a",
        imported: 0,
        skipped: 5,
      },
    ]);
    expect(
      h.db
        .select()
        .from(coreSchema.instances)
        .where(eq(coreSchema.instances.id, "inst-briefing-user-a"))
        .all(),
    ).toHaveLength(1);

    // Anche su istanza esplicita.
    const explicit = seedBriefingSources(h.db, {
      feeds: SAMPLE_FEEDS,
      instanceId: h.instB,
      now: NOW,
    });
    expect(explicit.instances).toEqual([
      { instanceId: h.instB, imported: 4, skipped: 1 },
    ]);

    // ensureDefaultBriefingInstance è idempotente da sola.
    expect(
      ensureDefaultBriefingInstance(h.db, { userId: "user-b", now: NOW }),
    ).toBe("inst-briefing-user-b");
    expect(
      ensureDefaultBriefingInstance(h.db, { userId: "user-b", now: NOW }),
    ).toBe("inst-briefing-user-b");
  });

  test("senza --user: seed per tutti gli utenti del DB", () => {
    const h = harness();
    const result = seedBriefingSources(h.db, { feeds: SAMPLE_FEEDS, now: NOW });
    expect(result.instances).toEqual([
      {
        instanceId: "inst-briefing-user-a",
        userId: "user-a",
        imported: 4,
        skipped: 1,
      },
      {
        instanceId: "inst-briefing-user-b",
        userId: "user-b",
        imported: 4,
        skipped: 1,
      },
    ]);
    const service = createBriefingService({ db: h.db });
    expect(service.listSources("inst-briefing-user-a")).toHaveLength(4);
    expect(service.listSources("inst-briefing-user-b")).toHaveLength(4);
  });
});

describe("fetch job: 429/5xx si riprovano, YouTube va a passo", () => {
  test("un 503 seguito da 200 riesce e non lascia errore sulla fonte", async () => {
    const h = harness();
    const feed = rssFeedWith([
      {
        title: "Dopo il 503",
        link: "https://retry.test/a",
        guid: "r1",
        pubDate: hoursAgo(1),
      },
    ]);
    let calls = 0;
    const sleeps: number[] = [];
    const service = createBriefingService({
      db: h.scopedDb,
      now: () => NOW,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response("unavailable", { status: 503 });
        return new Response(feed, { status: 200 });
      },
    });
    const source = service.createSource(h.instA, {
      name: "Retry",
      url: "https://retry.test/feed.xml",
      kind: "rss",
    });

    const report = await service.fetch(h.instA);
    expect(calls).toBe(2);
    expect(sleeps).toEqual([800]);
    expect(report.errors).toBe(0);
    expect(report.totalInserted).toBe(1);
    expect(
      service.listSources(h.instA).find((s) => s.id === source.id)?.lastError,
    ).toBeNull();
  });

  test("un 503 che resta tale dopo i tentativi chiude la fonte in errore HTTP 503", async () => {
    const h = harness();
    let calls = 0;
    const sleeps: number[] = [];
    const service = createBriefingService({
      db: h.scopedDb,
      now: () => NOW,
      retryDelaysMs: [5, 6],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        return new Response("unavailable", { status: 503 });
      },
    });
    const source = service.createSource(h.instA, {
      name: "Sempre giù",
      url: "https://down.test/feed.xml",
      kind: "rss",
    });

    const report = await service.fetch(h.instA);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([5, 6]);
    expect(report.sources.find((s) => s.sourceId === source.id)).toMatchObject({
      status: "error",
      httpStatus: 503,
      error: "HTTP 503",
    });
  });

  test("due fonti YouTube nella stessa passata sono separate da una pausa", async () => {
    const h = harness();
    const feed = rssFeedWith([]);
    const sleeps: number[] = [];
    const service = createBriefingService({
      db: h.scopedDb,
      now: () => NOW,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => new Response(feed, { status: 200 }),
    });
    service.createSource(h.instA, {
      name: "YT 1",
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC11111111",
      kind: "youtube",
    });
    service.createSource(h.instA, {
      name: "YT 2",
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC22222222",
      kind: "youtube",
    });

    await service.fetch(h.instA);
    expect(sleeps).toEqual([350]);
  });
});
