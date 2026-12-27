import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import { SecretNotSetError } from "@core/secrets/errors";
import type { PluginSecretReader } from "@core/secrets/service";
import { resolveUi } from "@fuegolab/shared/plugin";
import { validateCapabilities } from "@fuegolab/shared/plugin-validation";
import { filmCapabilities } from "../../capabilities";
import {
  YACA_SYSTEM_PROMPT,
  buildStremioMetaUrl,
  buildStremioMetaUrlById,
  createFilmBackendApp,
  createFilmDetailService,
  createYacaClient,
  extractTmdbIdFromString,
  normalizeStremioMeta,
  parseCardId,
} from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "green",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createHarness(options: {
  getSecret?: PluginSecretReader;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}) {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });

  const nowDate = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-owner",
      name: "Titolare",
      email: "owner@example.com",
      emailVerified: true,
      createdAt: nowDate,
      updatedAt: nowDate,
    })
    .run();

  db.insert(coreSchema.instances)
    .values([
      { id: "inst-film-1", appId: "film", name: "Cinema", createdAt: nowDate },
      { id: "inst-film-2", appId: "film", name: "Casa", createdAt: nowDate },
    ])
    .run();

  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "inst-film-1", userId: "user-owner", role: "owner" },
      { instanceId: "inst-film-2", userId: "user-owner", role: "owner" },
    ])
    .run();

  cleanups.push(() => sqlite.close());

  const pluginApp = createFilmBackendApp({
    db,
    resolveInstance: createInstanceResolver(db),
    getSecret: options.getSecret ?? (() => "tok-scheda-segreto"),
    yaca: {
      baseUrl: options.baseUrl ?? "https://yaca.test",
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs ?? 200,
    },
    detail: {
      ...(options.cacheTtlMs !== undefined ? { cacheTtlMs: options.cacheTtlMs } : {}),
      ...(options.now ? { now: options.now } : {}),
    },
  });

  const router = new Hono<AppEnv>();
  router.onError(errorHandler);
  router.use("/api/*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    c.set("user", makeFakeUser(userId));
    await next();
  });

  const api = new Hono<AppEnv>();
  pluginApp.mountRoutes?.(api);
  router.route("/api", api);

  const call = (url: string) =>
    router.request(url, {
      method: "GET",
      headers: { "x-test-user": "user-owner" },
    });

  return { pluginApp, call };
}

describe("plugin film — capabilities widget e prompt (ticket 05)", () => {
  test("dichiara ui preset full con sorgenti scheda e riga sotto /film", () => {
    const ui = resolveUi(filmCapabilities);
    expect(ui).toBeDefined();
    expect(ui?.library).toBe("chat");
    expect(ui?.preset).toBe("full");
    expect(ui?.queries).toHaveLength(2);

    const byName = new Map((ui?.queries ?? []).map((q) => [q.name, q]));
    expect(byName.get("scheda")?.route).toBe("/film/scheda");
    expect(byName.get("riga")?.route).toBe("/film/riga");
    for (const q of ui?.queries ?? []) {
      expect(q.route.startsWith("/film/")).toBe(true);
      expect(q.description.length).toBeGreaterThan(20);
    }

    expect(validateCapabilities(filmCapabilities, '"film"', "film")).toEqual([]);
  });

  test("prompt cita scheda e riga e vieta di inventare campi/trailer; skill cita dettaglio_titolo", async () => {
    const { profiliVotiSkillFiles } = await import("../skills");
    expect(YACA_SYSTEM_PROMPT).toContain('Query("scheda"');
    expect(YACA_SYSTEM_PROMPT).toContain('Query("riga"');
    expect(YACA_SYSTEM_PROMPT).toMatch(/nessun bottone trailer/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/Non inventare campi/i);
    expect(profiliVotiSkillFiles()["SKILL.md"]).toContain("dettaglio_titolo");
  });
});

describe("plugin film — rotta GET /api/film/scheda (ticket 05)", () => {
  test("costruisce URL meta con userHandle e id tmdb:{medium}:{id} senza Bearer sul meta", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const h = createHarness({
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        seen.push({
          url,
          auth: new Headers(init?.headers).get("Authorization"),
        });

        if (url === "https://yaca.test/api/profilo") {
          return jsonResponse({
            userId: "usr con spazio",
            configVersion: "v1",
            hostUrl: "https://media.yaca.example///",
          });
        }
        if (
          url ===
          "https://media.yaca.example/usr%20con%20spazio/meta/movie/tmdb:movie:603.json"
        ) {
          return jsonResponse({
            meta: {
              id: "tmdb:movie:603",
              type: "movie",
              name: "Matrix",
              releaseInfo: "1999",
              poster: "/posters/matrix.jpg",
              description: "Un hacker scopre la vera natura della realtà.",
              imdbRating: "8.7",
              genres: ["Azione", "Fantascienza"],
              runtime: "136m",
              trailers: [
                { source: "vKQi3bBA1y8", type: "Trailer" },
                { source: "altroTeaser", type: "Teaser" },
              ],
            },
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    const res = await h.call("/api/film/scheda?instance=inst-film-1&tmdbId=603");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tmdbId: 603,
      medium: "movie",
      titolo: "Matrix",
      anno: "1999",
      poster: "https://media.yaca.example/posters/matrix.jpg",
      trama: "Un hacker scopre la vera natura della realtà.",
      voto: 8.7,
      generi: ["Azione", "Fantascienza"],
      durata: "136m",
      trailer: {
        ytId: "vKQi3bBA1y8",
        url: "https://www.youtube.com/watch?v=vKQi3bBA1y8",
      },
    });

    expect(seen).toEqual([
      { url: "https://yaca.test/api/profilo", auth: "Bearer tok-scheda-segreto" },
      {
        url: "https://media.yaca.example/usr%20con%20spazio/meta/movie/tmdb:movie:603.json",
        auth: null,
      },
    ]);

    expect(buildStremioMetaUrl("https://host.test/", "alice", "series", 1399)).toBe(
      "https://host.test/alice/meta/series/tmdb:series:1399.json",
    );
  });

  test("degrada senza campi inventati quando il meta DuckDB manca di generi, durata, trailer o trama", async () => {
    const h = createHarness({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        return jsonResponse({
          meta: {
            id: "tmdb:series:1399",
            type: "series",
            name: "Serie Parziale",
            description: "   ",
            poster: "",
            imdbRating: "0",
            genre_ids: [18, 10765],
          },
        });
      }) as unknown as typeof fetch,
    });

    const res = await h.call(
      "/api/film/scheda?instance=inst-film-1&tmdbId=1399&medium=series",
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tmdbId: 1399,
      medium: "series",
      titolo: "Serie Parziale",
      anno: null,
      poster: null,
      trama: null,
      voto: null,
      generi: [],
      durata: null,
      trailer: null,
    });

    expect(normalizeStremioMeta({ id: "tmdb:movie:1" }, 1, "movie", "https://yaca.test")).toBeNull();
  });

  test("cache in memoria evita chiamate ripetute entro TTL e ricarica dopo scadenza", async () => {
    let clock = 1_000;
    let metaCalls = 0;
    let profiloCalls = 0;

    const h = createHarness({
      cacheTtlMs: 60_000,
      now: () => clock,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          profiloCalls++;
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        metaCalls++;
        return jsonResponse({
          meta: {
            id: url.includes("series") ? "tmdb:series:603" : "tmdb:movie:603",
            name: url.includes("series") ? "Serie 603" : `Matrix #${metaCalls}`,
            releaseInfo: "1999",
          },
        });
      }) as unknown as typeof fetch,
    });

    const r1 = await (await h.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")).json();
    const r2 = await (await h.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")).json();
    expect(r1.titolo).toBe("Matrix #1");
    expect(r2.titolo).toBe("Matrix #1");
    expect(metaCalls).toBe(1);
    expect(profiloCalls).toBe(1);

    // Stesso tmdbId ma medium diverso → chiave distinta
    const rSeries = await (
      await h.call("/api/film/scheda?instance=inst-film-1&tmdbId=603&medium=series")
    ).json();
    expect(rSeries.titolo).toBe("Serie 603");
    expect(metaCalls).toBe(2);

    // Stesso tmdbId ma istanza diversa → chiave distinta
    const rInst2 = await (
      await h.call("/api/film/scheda?instance=inst-film-2&tmdbId=603")
    ).json();
    expect(rInst2.titolo).toBe("Matrix #3");
    expect(metaCalls).toBe(3);

    // Dopo la scadenza TTL → rifà il fetch
    clock += 61_000;
    const rExpired = await (
      await h.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")
    ).json();
    expect(rExpired.titolo).toBe("Matrix #4");
    expect(metaCalls).toBe(4);
  });

  test("errori 400, 404 (HTTP 404 e { meta: null }), 409 segreto mancante, 502 userHandle mancante e 503 YACA giù", async () => {
    const hVal = createHarness({});
    expect((await hVal.call("/api/film/scheda?instance=inst-film-1")).status).toBe(400);
    expect((await hVal.call("/api/film/scheda?instance=inst-film-1&tmdbId=abc")).status).toBe(400);
    expect((await hVal.call("/api/film/scheda?instance=inst-film-1&tmdbId=0")).status).toBe(400);
    expect(
      (await hVal.call("/api/film/scheda?instance=inst-film-1&tmdbId=603&medium=anime")).status,
    ).toBe(400);

    const hMetaNull = createHarness({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        return jsonResponse({ meta: null });
      }) as unknown as typeof fetch,
    });
    expect((await hMetaNull.call("/api/film/scheda?instance=inst-film-1&tmdbId=999999")).status).toBe(
      404,
    );

    const h404 = createHarness({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });
    expect((await h404.call("/api/film/scheda?instance=inst-film-1&tmdbId=999999")).status).toBe(
      404,
    );

    const hNoSecret = createHarness({
      getSecret: (instanceId, key) => {
        throw new SecretNotSetError(instanceId, key);
      },
    });
    expect((await hNoSecret.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")).status).toBe(
      409,
    );

    const hNoUser = createHarness({
      fetchImpl: (async () => jsonResponse({ configVersion: "v1" })) as unknown as typeof fetch,
    });
    expect((await hNoUser.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")).status).toBe(
      502,
    );

    const hDown = createHarness({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        throw new TypeError("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    expect((await hDown.call("/api/film/scheda?instance=inst-film-1&tmdbId=603")).status).toBe(
      503,
    );
  });

  test("accetta id card (`tmdb:`, `tmdb:movie:`, `movie:`, `tv:`, `series:`, `tt...`), cache condivisa, 400 e 404", async () => {
    const requestedUrls: string[] = [];
    const h = createHarness({
      cacheTtlMs: 60_000,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        requestedUrls.push(url);
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({
            userId: "usr_1",
            configVersion: "v1",
            hostUrl: "https://media.yaca.example",
          });
        }
        if (url.endsWith("/meta/movie/tmdb:movie:603.json")) {
          return jsonResponse({
            meta: { id: "tmdb:movie:603", type: "movie", name: "Matrix", releaseInfo: "1999" },
          });
        }
        if (url.endsWith("/meta/series/tmdb:series:79788.json")) {
          return jsonResponse({
            meta: { id: "tmdb:series:79788", type: "series", name: "Serie 79788", releaseInfo: "2020" },
          });
        }
        if (url.endsWith("/meta/movie/tt0133093.json")) {
          return jsonResponse({
            meta: { id: "tt0133093", type: "movie", name: "The Matrix", releaseInfo: "1999" },
          });
        }
        if (url.endsWith("/meta/movie/tt0111161.json")) {
          return jsonResponse({
            meta: {
              id: "tt0111161",
              tmdbId: 278,
              type: "movie",
              name: "Le ali della libertà",
              releaseInfo: "1994",
            },
          });
        }
        if (url.endsWith("/meta/movie/tt9999999.json")) {
          return jsonResponse({ meta: null });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    // Helper unit tests
    expect(buildStremioMetaUrlById("https://host.test/", "alice", "movie", "tt0133093")).toBe(
      "https://host.test/alice/meta/movie/tt0133093.json",
    );
    expect(extractTmdbIdFromString("tmdb:movie:603")).toBe(603);
    expect(extractTmdbIdFromString("tv:79788")).toBe(79788);
    expect(extractTmdbIdFromString("tt0133093")).toBeNull();
    expect(parseCardId("tmdb:603")).toEqual({ kind: "tmdb", tmdbId: 603 });
    expect(parseCardId("tmdb:movie:603")).toEqual({ kind: "tmdb", tmdbId: 603, idMedium: "movie" });
    expect(parseCardId("tmdb:tv:79788")).toEqual({ kind: "tmdb", tmdbId: 79788, idMedium: "series" });
    expect(parseCardId("series:79788")).toEqual({ kind: "tmdb", tmdbId: 79788, idMedium: "series" });
    expect(parseCardId("TT0133093")).toEqual({ kind: "imdb", id: "tt0133093" });
    expect(parseCardId("bad-id")).toBeNull();
    expect(
      normalizeStremioMeta({ id: "tt0133093", name: "The Matrix" }, null, "movie", "https://yaca.test"),
    ).toMatchObject({ tmdbId: null, titolo: "The Matrix", medium: "movie" });

    // tmdb:603&medium=movie
    const r1 = await h.call("/api/film/scheda?instance=inst-film-1&id=tmdb:603&medium=movie");
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ tmdbId: 603, medium: "movie", titolo: "Matrix" });

    // tmdb:movie:603 senza medium esplicito → cache hit condivisa
    const r2 = await h.call("/api/film/scheda?instance=inst-film-1&id=tmdb:movie:603");
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ tmdbId: 603, medium: "movie", titolo: "Matrix" });

    // movie:603 senza medium esplicito → cache hit condivisa
    const r3 = await h.call("/api/film/scheda?instance=inst-film-1&id=movie:603");
    expect(r3.status).toBe(200);
    expect(await r3.json()).toMatchObject({ tmdbId: 603, medium: "movie", titolo: "Matrix" });
    expect(requestedUrls.filter((u) => u.endsWith("/tmdb:movie:603.json"))).toHaveLength(1);

    // tv:79788&medium=series e tmdb:tv:79788 (cache hit)
    const r4 = await h.call("/api/film/scheda?instance=inst-film-1&id=tv:79788&medium=series");
    expect(r4.status).toBe(200);
    expect(await r4.json()).toMatchObject({ tmdbId: 79788, medium: "series", titolo: "Serie 79788" });
    const r5 = await h.call("/api/film/scheda?instance=inst-film-1&id=tmdb:tv:79788");
    expect(r5.status).toBe(200);
    expect(await r5.json()).toMatchObject({ tmdbId: 79788, medium: "series", titolo: "Serie 79788" });
    expect(requestedUrls.filter((u) => u.endsWith("/tmdb:series:79788.json"))).toHaveLength(1);

    // tt0133093&medium=movie → tmdbId: null, poi cache hit
    const rImdb = await h.call("/api/film/scheda?instance=inst-film-1&id=tt0133093&medium=movie");
    expect(rImdb.status).toBe(200);
    expect(await rImdb.json()).toMatchObject({
      tmdbId: null,
      medium: "movie",
      titolo: "The Matrix",
      anno: "1999",
    });
    const rImdbCached = await h.call(
      "/api/film/scheda?instance=inst-film-1&id=tt0133093&medium=movie",
    );
    expect(rImdbCached.status).toBe(200);
    expect(requestedUrls.filter((u) => u.endsWith("/meta/movie/tt0133093.json"))).toHaveLength(1);

    // IMDb con tmdbId presente nel meta → valorizzato
    const rImdbWithTmdb = await h.call(
      "/api/film/scheda?instance=inst-film-1&id=tt0111161&medium=movie",
    );
    expect(rImdbWithTmdb.status).toBe(200);
    expect(await rImdbWithTmdb.json()).toMatchObject({
      tmdbId: 278,
      medium: "movie",
      titolo: "Le ali della libertà",
    });

    // Errori 400 e 404
    expect((await h.call("/api/film/scheda?instance=inst-film-1&id=")).status).toBe(400);
    expect((await h.call("/api/film/scheda?instance=inst-film-1&id=%20%20")).status).toBe(400);
    expect((await h.call("/api/film/scheda?instance=inst-film-1&id=foo:bar")).status).toBe(400);
    expect(
      (await h.call("/api/film/scheda?instance=inst-film-1&id=tmdb:603&medium=anime")).status,
    ).toBe(400);
    expect(
      (await h.call("/api/film/scheda?instance=inst-film-1&id=tt9999999&medium=movie")).status,
    ).toBe(404);
  });
});

describe("plugin film — rotta GET /api/film/riga (ticket 05)", () => {
  test("restituisce i poster della riga idratata, 400 se manca rowId, 404 se inesistente o vuota", async () => {
    const h = createHarness({
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            righe: [
              {
                rowId: "r_scifi",
                catalog_id: "yaca_r_scifi_movie",
                nome: "Sci-fi",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [603],
                titoli: [],
              },
              {
                rowId: "r_solo_titoli",
                catalog_id: null,
                nome: "Senza catalogo",
                ordine: 2,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [27205],
                titoli: [
                  { key: "movie:27205", tmdbId: 27205, medium: "movie", titolo: "Inception" },
                ],
              },
            ],
          });
        }
        if (url === "https://yaca.test/api/configurazione/anteprima" && init?.method === "POST") {
          return jsonResponse({
            cards: [
              {
                id: "tmdb:movie:603",
                titolo: "Matrix",
                anno: "1999",
                poster: "/posters/matrix.jpg",
                type: "movie",
              },
              {
                id: "tt1375666",
                titolo: "Inception",
                anno: "2010",
                poster: "https://cdn.example.com/inception.jpg",
                type: "movie",
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    expect((await h.call("/api/film/riga?instance=inst-film-1")).status).toBe(400);
    expect((await h.call("/api/film/riga?instance=inst-film-1&rowId=r_missing")).status).toBe(404);

    const res = await h.call("/api/film/riga?instance=inst-film-1&rowId=r_scifi");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      rowId: "r_scifi",
      nome: "Sci-fi",
      ordine: 1,
      medium: "movie",
      origine: "agente",
      titoli: [
        {
          tmdbId: 603,
          titolo: "Matrix",
          poster: "https://yaca.test/posters/matrix.jpg",
          anno: "1999",
        },
        {
          tmdbId: null,
          titolo: "Inception",
          poster: "https://cdn.example.com/inception.jpg",
          anno: "2010",
        },
      ],
    });

    const resFallback = await h.call("/api/film/riga?instance=inst-film-1&rowId=r_solo_titoli");
    expect(resFallback.status).toBe(200);
    expect(await resFallback.json()).toEqual({
      rowId: "r_solo_titoli",
      nome: "Senza catalogo",
      ordine: 2,
      medium: "movie",
      origine: "agente",
      titoli: [{ tmdbId: 27205, titolo: "Inception", poster: null, anno: null }],
    });

    const hEmpty = createHarness({
      fetchImpl: (async () =>
        jsonResponse({
          versioni: { artefatto: null, ricetta: null },
          righe: [],
        })) as unknown as typeof fetch,
    });
    const rEmpty = await hEmpty.call("/api/film/riga?instance=inst-film-1&rowId=r_scifi");
    expect(rEmpty.status).toBe(404);
    expect(((await rEmpty.json()) as { message: string }).message).toMatch(/home compilata/i);
  });
});

describe("plugin film — tool dettaglio_titolo (ticket 05)", () => {
  test("restituisce la stessa forma della rotta scheda e gestisce errori senza lanciare", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok-tool-segreto",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        if (url.endsWith("/tmdb:movie:603.json")) {
          return jsonResponse({
            meta: {
              id: "tmdb:movie:603",
              name: "Matrix",
              releaseInfo: "1999",
              poster: "https://cdn.example.com/matrix.jpg",
              description: "Trama di Matrix.",
              imdbRating: "8.7",
              genres: ["Fantascienza"],
              runtime: "136m",
              trailers: [{ source: "vKQi3bBA1y8", type: "Trailer" }],
            },
          });
        }
        return jsonResponse({ meta: null });
      }) as unknown as typeof fetch,
    });
    const detail = createFilmDetailService({ yaca });
    const tool = createTools(
      {
        userId: "user-1",
        instanceId: "inst-film-1",
        chatInstanceId: "inst-film-1",
        authorId: "user-1",
        appId: "film",
        agentId: "yaca",
        chatId: "chat-1",
        turnId: "turn-1",
        emitHitlProposed: () => {},
      },
      { yaca, detail },
    ).find((t) => t.name === "dettaglio_titolo")!;

    const okRes = await tool.execute("c1", { tmdbId: 603 }, undefined, undefined, {} as any);
    const okData = JSON.parse((okRes.content[0] as { text: string }).text);
    expect(okData).toEqual({
      tmdbId: 603,
      medium: "movie",
      titolo: "Matrix",
      anno: "1999",
      poster: "https://cdn.example.com/matrix.jpg",
      trama: "Trama di Matrix.",
      voto: 8.7,
      generi: ["Fantascienza"],
      durata: "136m",
      trailer: {
        ytId: "vKQi3bBA1y8",
        url: "https://www.youtube.com/watch?v=vKQi3bBA1y8",
      },
    });

    const notFound = await tool.execute(
      "c2",
      { tmdbId: 999999, medium: "series" },
      undefined,
      undefined,
      {} as any,
    );
    const notFoundText = (notFound.content[0] as { text: string }).text;
    expect(notFoundText).not.toContain("tok-tool-segreto");
    expect(JSON.parse(notFoundText)).toMatchObject({
      status: "error",
      code: "non_trovato",
      httpStatus: 404,
    });
  });

  /**
   * Meta Tier 1 (`meta_v3`) espone `genres`, `runtime` (solo film) e `trailers`. Il tool
   * deve portarli nella scheda senza inventare nulla quando mancano (degrado pulito).
   */
  test("dettaglio_titolo degrado pulito quando il meta è senza generi, durata e trailer", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok-tool-segreto",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/profilo")) {
          return jsonResponse({ userId: "usr_1", configVersion: "v1" });
        }
        return jsonResponse({
          meta: {
            id: "tmdb:series:1399",
            type: "series",
            name: "Serie Essenziale",
            releaseInfo: "2011-2019",
            poster: "https://cdn.example.com/1399.jpg",
          },
        });
      }) as unknown as typeof fetch,
    });
    const detail = createFilmDetailService({ yaca, cacheTtlMs: 0 });
    const tool = createTools(
      {
        userId: "user-1",
        instanceId: "inst-film-1",
        chatInstanceId: "inst-film-1",
        authorId: "user-1",
        appId: "film",
        agentId: "yaca",
        chatId: "chat-1",
        turnId: "turn-1",
        emitHitlProposed: () => {},
      },
      { yaca, detail },
    ).find((t) => t.name === "dettaglio_titolo")!;

    const res = await tool.execute(
      "c3",
      { tmdbId: 1399, medium: "series" },
      undefined,
      undefined,
      {} as any,
    );
    const data = JSON.parse((res.content[0] as { text: string }).text);
    expect(data).toEqual({
      tmdbId: 1399,
      medium: "series",
      titolo: "Serie Essenziale",
      anno: "2011-2019",
      poster: "https://cdn.example.com/1399.jpg",
      trama: null,
      voto: null,
      generi: [],
      durata: null,
      trailer: null,
    });
  });
});
