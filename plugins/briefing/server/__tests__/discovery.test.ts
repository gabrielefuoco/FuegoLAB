import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import {
  createBriefingBackendApp,
  createBriefingService,
  type BriefingSourceDto,
  type FetchLike,
} from "../index";
import { discoverFeed, type FeedDiscoveryResult } from "../tools";
import { NOW, RSS_FEED, RSS_FEED_URL } from "./fixtures";
import { createBriefingHarness, type BriefingHarness } from "./harness";

/**
 * Ticket 187: la discovery del feed dal **pulsante** «Aggiungi fonte» e lo stato
 * dell'ultimo errore della fonte. La discovery è **una funzione sola** — `discoverFeed`
 * di `tools.ts`, la stessa del tool `briefing_add_source` (185) — e la rotta la espone;
 * l'errore dell'ultimo fetch si persiste sulla fonte (0001) e si azzera al primo riuscito.
 */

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

function createTestServer(h: BriefingHarness, fetchImpl: FetchLike) {
  const appDef = createBriefingBackendApp({
    db: h.scopedDb,
    resolveInstance: createInstanceResolver(h.db),
    fetchImpl,
    now: () => NOW,
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    c.set("user", makeFakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);
  return { app, appDef };
}

const SITE_HTML = `<!doctype html><html><head>
<link rel="alternate" type="application/rss+xml" title="Blog" href="/feed.xml">
</head><body>ciao</body></html>`;

describe("discovery del feed (rotta /api/briefing/discover)", () => {
  test("un sito con <link rel=\"alternate\"> trova il feed; l'URL già feed si valida da sé", async () => {
    const h = harness();
    const requests: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      requests.push(url);
      if (url === "https://sito.test/") {
        return new Response(SITE_HTML, {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url === "https://sito.test/feed.xml") {
        return new Response(RSS_FEED, {
          status: 200,
          headers: { "content-type": "application/rss+xml" },
        });
      }
      if (url === RSS_FEED_URL) {
        return new Response(RSS_FEED, { status: 200 });
      }
      return new Response("nope", { status: 404 });
    };
    const { app } = createTestServer(h, fetchImpl);

    const fromSite = await app.request("/api/briefing/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://sito.test/" }),
    });
    expect(fromSite.status).toBe(200);
    const siteResult = (await fromSite.json()) as FeedDiscoveryResult;
    expect(siteResult.ok).toBe(true);
    if (!siteResult.ok) return;
    expect(siteResult.feed).toMatchObject({
      url: "https://sito.test/feed.xml",
      kind: "rss",
      title: "Blog di prova",
      items: 3,
    });
    expect(siteResult.feed.latestPublishedAt).toBe("2024-12-11T09:30:00.000Z");

    const direct = await app.request("/api/briefing/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: RSS_FEED_URL }),
    });
    const directResult = (await direct.json()) as FeedDiscoveryResult;
    expect(directResult.ok).toBe(true);
    if (!directResult.ok) return;
    expect(directResult.feed).toMatchObject({
      url: RSS_FEED_URL,
      kind: "rss",
      items: 3,
    });
  });

  test("un URL senza feed risponde ok:false con il motivo, non 500", async () => {
    const h = harness();
    const fetchImpl: FetchLike = async () =>
      new Response("<html><body>niente feed</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    const { app } = createTestServer(h, fetchImpl);

    const res = await app.request("/api/briefing/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://senza-feed.test/" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as FeedDiscoveryResult;
    expect(body.ok).toBe(false);
    if (body.ok) return;
    expect(body.reason).toBe("no_feed");
    expect(body.message).toContain("Nessun feed trovato");
  });

  test("corpo non valido → 400 VALIDATION", async () => {
    const h = harness();
    const { app } = createTestServer(h, async () => new Response("", { status: 500 }));
    const res = await app.request("/api/briefing/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  test("la funzione condivisa riconosce il feed di un canale YouTube dal suo URL", async () => {
    const feedUrl = "https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefgh12345678";
    const result = await discoverFeed({ url: feedUrl }, async () =>
      new Response(
        `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Canale</title><entry><title>Video</title><yt:videoId>abc</yt:videoId></entry></feed>`,
        { status: 200 },
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed.kind).toBe("youtube");
    expect(result.feed.title).toBe("Canale");
  });
});

describe("stato dell'ultimo errore della fonte (ticket 187)", () => {
  test("un fetch fallito lascia lastError/lastErrorAt; il fetch riuscito li azzera", async () => {
    const h = harness();
    const url = "https://rotto.test/feed.xml";
    let mode: "error" | "ok" = "error";
    const fetchImpl: FetchLike = async () =>
      mode === "error"
        ? new Response("boom", { status: 500 })
        : new Response(RSS_FEED, { status: 200 });
    const service = createBriefingService({
      db: h.scopedDb,
      fetchImpl,
      now: () => NOW,
    });

    const source = service.createSource(h.instA, {
      name: "Rotto",
      url,
      kind: "rss",
    });
    expect(source.lastError).toBeNull();
    expect(source.lastErrorAt).toBeNull();

    const failed = await service.fetch(h.instA);
    expect(failed.errors).toBe(1);
    const afterError = service
      .listSources(h.instA)
      .find((entry) => entry.id === source.id) as BriefingSourceDto;
    expect(afterError.lastFetchAt).toBeNull();
    expect(afterError.lastError).toBe("HTTP 500");
    expect(afterError.lastErrorAt).toBe(NOW.toISOString());

    mode = "ok";
    const recovered = await service.fetch(h.instA);
    expect(recovered.errors).toBe(0);
    const afterOk = service
      .listSources(h.instA)
      .find((entry) => entry.id === source.id) as BriefingSourceDto;
    expect(afterOk.lastFetchAt).toBe(NOW.toISOString());
    expect(afterOk.lastError).toBeNull();
    expect(afterOk.lastErrorAt).toBeNull();
  });
});
