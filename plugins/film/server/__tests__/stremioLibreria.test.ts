/**
 * Test offline della libreria Stremio via Datastore (ticket 03 / YACA v6 §4.17 §2):
 * - lettura sanificata (`soloSospetti`, paginazione, `diagnostica`, `meta`) senza leak;
 * - correzione puntuale `tv:12477` -> `movie:12477` (azione diretta + invalidazione topic);
 * - rimozione: dryRun -> card HITL `confirm` `film.rimuovi_item_stremio` -> conferma / annulla;
 * - riparazione: dryRun default, 0 riparabili senza card, dryRun=false -> card confirm -> conferma;
 * - snapshot crea/elenca (senza esporre `dati`) e ripristino dietro card confirm;
 * - prompt: distinzione tra libreria Stremio e `/api/profilo/libreria` + regole conferma.
 */
import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import { hitlNatureOf, hitlTopicsOf } from "@core/hitl/nature";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE,
  FILM_REPAIR_STREMIO_LIBRARY_ACTION_TYPE,
  FILM_RESTORE_STREMIO_LIBRARY_ACTION_TYPE,
  YACA_SYSTEM_PROMPT,
  createFilmHitlHandlers,
  createFilmTopicInvalidator,
  createTools,
  createYacaClient,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const SECRET_TOKEN = "secret-bearer-token-do-not-leak";
const SECRET_AUTH_KEY = "stremio-auth-key-do-not-leak";
const SECRET_URL = "https://torrentio.strem.fun/debrid=SECRET_KEY/manifest.json";

interface RecordedCall {
  path: string;
  search: string;
  method: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-1",
      name: "Utente",
      email: "user-1@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(coreSchema.instances)
    .values({
      id: "inst-film-1",
      appId: "film",
      name: "Cinema",
      createdAt: now,
    })
    .run();
  db.insert(coreSchema.instanceMembers)
    .values({ instanceId: "inst-film-1", userId: "user-1", role: "owner" })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Libreria Stremio",
      piSessionPath: "/tmp/chat-stremio.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { db, sqlite };
}

function makeCtx(): ToolContext {
  return {
    userId: "user-1",
    instanceId: "inst-film-1",
    chatInstanceId: "inst-film-1",
    authorId: "user-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
  };
}

function parseToolResult(result: { content: Array<{ type: string; text?: string }> }) {
  return JSON.parse(result.content[0]?.text ?? "{}");
}

function expectNoSecrets(value: unknown) {
  const serialized = JSON.stringify(value);
  expect(serialized).not.toContain(SECRET_TOKEN);
  expect(serialized).not.toContain(SECRET_AUTH_KEY);
  expect(serialized).not.toContain(SECRET_URL);
  expect(serialized).not.toContain("transportUrl");
  expect(serialized).not.toContain("authKey");
  expect(serialized).not.toContain("stremioAuthKey");
  expect(serialized).not.toContain('"dati"');
}

function setupHarness(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const { db, sqlite } = createTestDb();
  const calls: RecordedCall[] = [];
  const yaca = createYacaClient({
    baseUrl: "http://yaca.test",
    getSecret: () => SECRET_TOKEN,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      let parsedBody: unknown = undefined;
      if (typeof init?.body === "string" && init.body.trim()) {
        try {
          parsedBody = JSON.parse(init.body);
        } catch {
          parsedBody = init.body;
        }
      }
      const call: RecordedCall = {
        path: url.pathname,
        search: url.search,
        method: (init?.method ?? "GET").toUpperCase(),
        body: parsedBody,
      };
      calls.push(call);
      return handler(call);
    }) as typeof fetch,
  });

  let invalidateRef: ReturnType<typeof createFilmTopicInvalidator> | undefined;
  const hitlHandlers = createFilmHitlHandlers({
    yaca,
    invalidateTopics: (input) => invalidateRef?.(input) ?? 0,
  });
  const invalidateTopics = createFilmTopicInvalidator({
    databases: [() => db],
    hitlHandlers,
  });
  invalidateRef = invalidateTopics;

  const tools = createTools(makeCtx(), {
    yaca,
    database: db,
    invalidateTopics,
  });
  const toolByName = (name: string) => {
    const found = tools.find((tool) => tool.name === name);
    if (!found) throw new Error(`Tool mancante: ${name}`);
    return found;
  };
  const callTool = async (name: string, params: Record<string, unknown>) =>
    parseToolResult(
      await (toolByName(name).execute as unknown as (
        id: string,
        p: unknown,
      ) => Promise<{
        content: Array<{ type: string; text?: string }>;
      }>)("tc-" + name, params),
    );
  const getApp = (appId: string) =>
    (appId === "film" ? { hitlHandlers } : undefined) as never;

  return { db, sqlite, calls, toolByName, callTool, hitlHandlers, getApp };
}

describe("libreria Stremio via Datastore (YACA v6 §4.17 §2)", () => {
  test("libreria_stremio legge con filtro soloSospetti, paginazione, diagnostica e meta senza leak", async () => {
    const harness = setupHarness((call) => {
      if (call.path === "/api/agent/v1/stremio/libreria") {
        return jsonResponse({
          totale: 1,
          totaleAccount: 120,
          limit: 10,
          offset: 20,
          authKey: SECRET_AUTH_KEY,
          transportUrl: SECRET_URL,
          items: [
            {
              _id: "tmdb:12477",
              chiave: "tv:12477",
              idStremio: "tmdb:12477",
              type: "series",
              name: "Fourth Reading",
              year: "1988",
              state: "inLibrary",
              removed: false,
              _ctime: "2026-01-01T00:00:00.000Z",
              _mtime: "2026-01-02T00:00:00.000Z",
              tmdbId: 12477,
              medium: "tv",
              fonte: "stremio",
              risoluzione: {
                ok: false,
                motivo: "tipo-incoerente",
                chiaveSuggerita: "movie:12477",
              },
              ignorato: false,
              visione: null,
              // Campi sensibili che devono essere eliminati dal tool:
              authKey: SECRET_AUTH_KEY,
              transportUrl: SECRET_URL,
              url: SECRET_URL,
              dati: { raw: true },
            },
          ],
        });
      }
      if (call.path === "/api/agent/v1/stremio/libreria/diagnostica") {
        return jsonResponse({
          totale: 120,
          attivi: 100,
          tombstones: 20,
          sospetti: 3,
          orfani: 1,
          perMotivo: { "tipo-incoerente": 2, "id-non-risolto": 1 },
          authKey: SECRET_AUTH_KEY,
        });
      }
      if (call.path === "/api/agent/v1/stremio/libreria/meta") {
        return jsonResponse({
          mtime: "2026-12-25T10:00:00.000Z",
          ultimoSync: "2026-12-25T09:55:00.000Z",
          cambiata: true,
          token: SECRET_TOKEN,
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "nope" } }, 404);
    });

    const res = await harness.callTool("libreria_stremio", {
      soloSospetti: true,
      limit: 10,
      offset: 20,
      diagnostica: true,
      meta: true,
      profileId: "p_gen",
    });

    expect(res.status).toBe("ok");
    expect(res.fonte).toBe("stremio");
    expect(res.totale).toBe(1);
    expect(res.totaleAccount).toBe(120);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].chiave).toBe("tv:12477");
    expect(res.items[0].risoluzione.chiaveSuggerita).toBe("movie:12477");
    expect(res.diagnostica.sospetti).toBe(3);
    expect(res.diagnostica.tombstones).toBe(20);
    expect(res.meta.cambiata).toBe(true);
    expectNoSecrets(res);

    expect(harness.calls[0]?.search).toContain("soloSospetti=1");
    expect(harness.calls[0]?.search).toContain("limit=10");
    expect(harness.calls[0]?.search).toContain("offset=20");
    expect(harness.calls[0]?.search).toContain("profileId=p_gen");
    harness.sqlite.close();
  });

  test("correggi_item_stremio corregge tv:12477 in movie:12477 con azione diretta", async () => {
    const harness = setupHarness((call) => {
      if (
        call.method === "POST" &&
        call.path === "/api/agent/v1/stremio/libreria/tv%3A12477/correggi"
      ) {
        return jsonResponse({
          da: "tv:12477",
          a: "movie:12477",
          stremio: { daId: "tmdb:12477", aId: "tmdb:12477" },
          snapshot: {
            id: "snap-1",
            tipo: "libreria",
            causa: "correggi:tv:12477",
            dati: { secret: SECRET_AUTH_KEY },
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const invalid = await harness.callTool("correggi_item_stremio", {
      chiave: "12477",
      medium: "movie",
    });
    expect(invalid.status).toBe("error");
    expect(invalid.code).toBe("richiesta_non_valida");

    const ok = await harness.callTool("correggi_item_stremio", {
      chiave: "tv:12477",
      medium: "movie",
      tmdbId: 12477,
      motivo: "La tomba delle lucciole è un film",
      profileId: "p_gen",
    });
    expect(ok.status).toBe("ok");
    expect(ok.da).toBe("tv:12477");
    expect(ok.a).toBe("movie:12477");
    expect(ok.stremio).toEqual({ daId: "tmdb:12477", aId: "tmdb:12477" });
    expect(ok.snapshot.id).toBe("snap-1");
    expectNoSecrets(ok);
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.body).toEqual({
      medium: "movie",
      tmdbId: 12477,
      motivo: "La tomba delle lucciole è un film",
      profileId: "p_gen",
    });
    harness.sqlite.close();
  });

  test("rimuovi_item_stremio fa dryRun, apre card confirm e scrive solo dopo conferma", async () => {
    const harness = setupHarness((call) => {
      if (
        call.method === "DELETE" &&
        call.path === "/api/agent/v1/stremio/libreria/tv%3A12477"
      ) {
        const body = call.body as { dryRun?: boolean };
        if (body.dryRun) {
          return jsonResponse({
            dryRun: true,
            anteprima: {
              chiave: "tv:12477",
              name: "Fourth Reading",
              type: "series",
              authKey: SECRET_AUTH_KEY,
            },
          });
        }
        return jsonResponse({
          rimosso: true,
          chiave: "tv:12477",
          snapshot: "snap-del-1",
        });
      }
      return jsonResponse({}, 404);
    });

    expect(
      hitlNatureOf(harness.getApp, "film", FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE),
    ).toBe("confirm");
    expect(
      hitlTopicsOf(
        harness.getApp,
        "film",
        FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE,
        JSON.stringify({ chiave: "tv:12477", profileId: "p_gen" }),
      ),
    ).toEqual(["film:cure:p_gen"]);

    const proposed = await harness.callTool("rimuovi_item_stremio", {
      chiave: "tv:12477",
      motivo: "Match sbagliato",
      profileId: "p_gen",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.body).toEqual({ dryRun: true, profileId: "p_gen" });
    expectNoSecrets(proposed);

    const confirmed = await confirmAction(
      {
        userId: "user-1",
        actionId: proposed.createdActionId,
        editedPayload: {
          chiave: "tv:12477",
          name: "Fourth Reading",
          type: "series",
          motivo: "Match sbagliato",
          profileId: "p_gen",
        },
      },
      { database: harness.db as never, getApp: harness.getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1]?.body).toEqual({ dryRun: false, profileId: "p_gen" });

    // Annullamento: non deve partire nessuna DELETE reale.
    const proposed2 = await harness.callTool("rimuovi_item_stremio", {
      chiave: "tv:12477",
      profileId: "p_gen",
    });
    const rejected = await rejectAction(
      { userId: "user-1", actionId: proposed2.createdActionId },
      { database: harness.db as never, getApp: harness.getApp },
    );
    expect(rejected.status).toBe("rejected");
    expect(harness.calls).toHaveLength(3); // solo dryRun di proposed2
    harness.sqlite.close();
  });

  test("ripara_libreria_stremio usa dryRun di default e apre card confirm quando dryRun=false", async () => {
    let repairable = 2;
    const harness = setupHarness((call) => {
      if (
        call.method === "POST" &&
        call.path === "/api/agent/v1/stremio/libreria/ripara"
      ) {
        const body = call.body as { dryRun?: boolean };
        if (body.dryRun) {
          return jsonResponse({
            riparabili: repairable,
            nonRiparabili: 1,
            modifiche:
              repairable > 0
                ? [
                    { id: "tmdb:100", campi: ["_ctime", "_mtime"] },
                    { id: "tmdb:200", campi: ["state.timeOffset"] },
                  ]
                : [],
            authKey: SECRET_AUTH_KEY,
          });
        }
        return jsonResponse({
          riparabili: 2,
          riparati: 2,
          nonRiparabili: 1,
          modifiche: [
            { id: "tmdb:100", campi: ["_ctime", "_mtime"] },
            { id: "tmdb:200", campi: ["state.timeOffset"] },
          ],
          snapshot: { id: "snap-rep-1" },
        });
      }
      return jsonResponse({}, 404);
    });

    const preview = await harness.callTool("ripara_libreria_stremio", {});
    expect(preview.status).toBe("preview");
    expect(preview.dryRun).toBe(true);
    expect(preview.riparabili).toBe(2);
    expect(preview.modifiche).toHaveLength(2);
    expectNoSecrets(preview);

    const proposed = await harness.callTool("ripara_libreria_stremio", {
      dryRun: false,
      motivo: "Date corrotte su 2 item",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(
      hitlNatureOf(harness.getApp, "film", FILM_REPAIR_STREMIO_LIBRARY_ACTION_TYPE),
    ).toBe("confirm");

    const confirmed = await confirmAction(
      {
        userId: "user-1",
        actionId: proposed.createdActionId,
        editedPayload: {
          riparabili: 2,
          nonRiparabili: 1,
          motivo: "Date corrotte su 2 item",
        },
      },
      { database: harness.db as never, getApp: harness.getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect(
      harness.calls.some(
        (c) =>
          c.path === "/api/agent/v1/stremio/libreria/ripara" &&
          (c.body as { dryRun?: boolean }).dryRun === false,
      ),
    ).toBe(true);

    // Con 0 riparabili non apre alcuna card.
    repairable = 0;
    const noop = await harness.callTool("ripara_libreria_stremio", {
      dryRun: false,
    });
    expect(noop.status).toBe("ok");
    expect(noop.changed).toBe(false);
    expect(noop.riparabili).toBe(0);
    harness.sqlite.close();
  });

  test("snapshot_libreria_stremio e ripristina_libreria_stremio (confirm, nessun dati/leak)", async () => {
    const harness = setupHarness((call) => {
      if (
        call.method === "POST" &&
        call.path === "/api/agent/v1/stremio/libreria/snapshot"
      ) {
        return jsonResponse({
          id: "snap-1",
          tipo: "libreria",
          causa: "backup-pre-pulizia",
          creatoIl: "2026-12-25T10:00:00.000Z",
          riepilogo: { totale: 120 },
          dati: { raw: SECRET_AUTH_KEY },
        });
      }
      if (
        call.method === "GET" &&
        call.path === "/api/agent/v1/stremio/libreria/snapshot"
      ) {
        return jsonResponse({
          snapshots: [
            {
              id: "snap-1",
              tipo: "libreria",
              causa: "backup-pre-pulizia",
              creatoIl: "2026-12-25T10:00:00.000Z",
              riepilogo: { totale: 120 },
              dati: { raw: SECRET_AUTH_KEY },
            },
          ],
        });
      }
      if (
        call.method === "POST" &&
        call.path === "/api/agent/v1/stremio/libreria/snapshot/snap-1/ripristina"
      ) {
        return jsonResponse({
          ripristinato: true,
          snapshot: { id: "snap-pre-restore-1" },
        });
      }
      return jsonResponse({}, 404);
    });

    const created = await harness.callTool("snapshot_libreria_stremio", {
      azione: "crea",
      causa: "backup-pre-pulizia",
    });
    expect(created.status).toBe("ok");
    expect(created.snapshot.id).toBe("snap-1");
    expectNoSecrets(created);

    const listed = await harness.callTool("snapshot_libreria_stremio", {
      azione: "elenca",
      limit: 5,
    });
    expect(listed.status).toBe("ok");
    expect(listed.snapshots).toHaveLength(1);
    expectNoSecrets(listed);

    expect(
      hitlNatureOf(harness.getApp, "film", FILM_RESTORE_STREMIO_LIBRARY_ACTION_TYPE),
    ).toBe("confirm");

    const proposed = await harness.callTool("ripristina_libreria_stremio", {
      snapshotId: "snap-1",
      motivo: "Ripristino dopo test",
    });
    expect(proposed.status).toBe("pending_user_confirmation");
    expect(proposed.totaleItems).toBe(120);
    expectNoSecrets(proposed);

    const confirmed = await confirmAction(
      {
        userId: "user-1",
        actionId: proposed.createdActionId,
        editedPayload: {
          snapshotId: "snap-1",
          causa: "backup-pre-pulizia",
          totaleItems: 120,
          motivo: "Ripristino dopo test",
        },
      },
      { database: harness.db as never, getApp: harness.getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect(
      harness.calls.some(
        (c) =>
          c.method === "POST" &&
          c.path === "/api/agent/v1/stremio/libreria/snapshot/snap-1/ripristina",
      ),
    ).toBe(true);
    harness.sqlite.close();
  });

  test("libreria_stremio meta: cambiata null resta null (non lo so) e mtime null non inventa date", async () => {
    const harness = setupHarness((call) => {
      if (call.path === "/api/agent/v1/stremio/libreria/meta") {
        return jsonResponse({ mtime: null, ultimoSync: null, cambiata: null });
      }
      if (call.path === "/api/agent/v1/stremio/libreria") {
        return jsonResponse({ totale: 0, totaleAccount: 0, limit: 50, offset: 0, items: [] });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "nope" } }, 404);
    });
    const res = await harness.callTool("libreria_stremio", { meta: true });
    expect(res.status).toBe("ok");
    expect(res.meta).toEqual({ mtime: null, ultimoSync: null, cambiata: null });
    harness.sqlite.close();
  });

  test("il prompt distingue libreria Stremio da vista YACA ed elenca i tool con la regola confirm", () => {
    expect(YACA_SYSTEM_PROMPT).toContain("libreria_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("correggi_item_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("rimuovi_item_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("ripara_libreria_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("snapshot_libreria_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("ripristina_libreria_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("/api/profilo/libreria");
    expect(YACA_SYSTEM_PROMPT).toContain(
      "Nessuna scrittura sulla libreria Stremio senza richiesta esplicita o conferma",
    );
  });
});
