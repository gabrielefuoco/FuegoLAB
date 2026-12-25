/**
 * Ticket film-v6/02 — gestione addon Stremio con HITL `confirm`, snapshot e ripristino.
 *
 * Verifica:
 * - `film.addon_stremio` è `confirm` con topic `film:stremio:addon`;
 * - `gestisci_addon_stremio` e `ripristina_addon_stremio` aprono card pending senza scrivere;
 * - conferma applica la chiamata YACA e riporta esito sanificato (versioni, conteggi, snapshot);
 * - annulla non esegue alcuna chiamata di scrittura;
 * - shrink guard `409 addon_collezione_sospetta` viene esposto in modo leggibile;
 * - `force: true` passa il flag alla DELETE;
 * - nessun leak di URL/token nei payload card, in `pending_actions` o nelle risposte dei tool;
 * - `snapshot_addon_stremio` crea/elenca direttamente senza esporre `dati`;
 * - confermare un'azione addon invalida altre card addon pendenti ma non proposte/voti.
 */
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import { hitlNatureOf, hitlTopicsOf } from "@core/hitl/nature";
import { proposePendingAction } from "@core/hitl/propose";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_STREMIO_ADDON_ACTION_TYPE,
  FILM_VOTES_ACTION_TYPE,
  FilmStremioAddonPayloadSchema,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createTools,
  createYacaClient,
} from "../index";
import { clearPendingAddonInstallUrls } from "../stremioAddon";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const SECRET_TOKEN = "SECRET_DEBRID_TOKEN_ABC123";
const SECRET_INSTALL_URL = `https://addon.example.com/${SECRET_TOKEN}/manifest.json`;

interface RecordedCall {
  url: string;
  path: string;
  method: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createHitlDb() {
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
      title: "Addon Stremio",
      piSessionPath: "/tmp/chat-1.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { db, sqlite };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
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
    ...overrides,
  };
}

function makeFetchRecorder(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function parseToolData(res: { content: ReadonlyArray<unknown> }) {
  const first = res.content[0] as { text?: string } | undefined;
  return JSON.parse(first?.text ?? "{}") as Record<string, unknown>;
}

const SAMPLE_ADDON_LIST = {
  addon: [
    {
      id: "com.linvo.cinemeta",
      nome: "Cinemeta",
      versione: "3.0.13",
      host: "v3-cinemeta.strem.io",
      haConfig: false,
      abilitato: true,
      ordine: 0,
      flags: { official: true, protected: true, disabled: false },
      transportUrl: `https://v3-cinemeta.strem.io/${SECRET_TOKEN}/manifest.json`,
    },
    {
      id: "org.stremio.yaca.catalog",
      nome: "YACA",
      versione: "1.2.0+v1",
      host: "mate.example.ts.net",
      haConfig: true,
      abilitato: true,
      ordine: 1,
      flags: { official: false, protected: false, disabled: false },
      transportUrl: `https://mate.example.ts.net/${SECRET_TOKEN}/manifest.json`,
    },
    {
      id: "com.example.streams",
      nome: "Streams Pro",
      versione: "0.5.0",
      host: "addon.example.com",
      haConfig: true,
      abilitato: false,
      ordine: 2,
      flags: { official: false, protected: false, disabled: true },
      transportUrl: SECRET_INSTALL_URL,
    },
  ],
  yaca: {
    installato: true,
    versioneInstallata: "1.2.0+v1",
    versioneUltima: "1.3.0+v2",
    aggiornabile: true,
  },
};

afterEach(() => {
  clearPendingAddonInstallUrls();
});

describe("plugin film — natura, topic e prompt addon Stremio (v6/02)", () => {
  test("film.addon_stremio è confirm con topic film:stremio:addon", () => {
    const app = createFilmBackendApp({ getSecret: () => "tok-addon" });
    const getApp = (appId: string) => (appId === "film" ? app : undefined);

    expect(hitlNatureOf(getApp, "film", FILM_STREMIO_ADDON_ACTION_TYPE)).toBe(
      "confirm",
    );
    expect(
      hitlTopicsOf(
        getApp,
        "film",
        FILM_STREMIO_ADDON_ACTION_TYPE,
        JSON.stringify({
          title: "Disabilita Cinemeta",
          azione: "disabilita",
          addonId: "com.linvo.cinemeta",
        }),
      ),
    ).toEqual(["film:stremio:addon"]);
  });

  test("il prompt aggiorna mappa HITL, snapshot automatico e regole addon", () => {
    const confirmLine = YACA_SYSTEM_PROMPT.split("\n").find((line) =>
      /`confirm` — si propongono e si aspettano/.test(line),
    )!;
    expect(confirmLine).toContain("gestisci_addon_stremio");
    expect(confirmLine).toContain("ripristina_addon_stremio");

    const directLine = YACA_SYSTEM_PROMPT.split("\n").find((line) =>
      /Tutto il resto è azione diretta/.test(line),
    )!;
    expect(directLine).toContain("snapshot_addon_stremio");

    expect(YACA_SYSTEM_PROMPT).toMatch(/film\.addon_stremio/);
    expect(YACA_SYSTEM_PROMPT).toMatch(/shrink guard/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/snapshot/i);
  });

  test("schema rifiuta campi extra come url/transportUrl/token", () => {
    expect(
      Value.Check(FilmStremioAddonPayloadSchema, {
        title: "Installa",
        azione: "installa",
        addonId: "com.test",
        url: SECRET_INSTALL_URL,
      }),
    ).toBe(false);
    expect(
      Value.Check(FilmStremioAddonPayloadSchema, {
        title: "Installa",
        azione: "installa",
        addonId: "com.test",
        transportUrl: SECRET_INSTALL_URL,
      }),
    ).toBe(false);
    expect(
      Value.Check(FilmStremioAddonPayloadSchema, {
        title: "Installa",
        azione: "installa",
        addonId: "com.test",
        token: SECRET_TOKEN,
      }),
    ).toBe(false);
  });
});

describe("plugin film — gestisci_addon_stremio e hitlHandler (v6/02)", () => {
  test("disabilita e riordina: proposta → confirm applica, annulla non scrive", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
          return jsonResponse(SAMPLE_ADDON_LIST);
        }
        if (
          call.method === "PATCH" &&
          call.path === "/api/agent/v1/stremio/addon/com.linvo.cinemeta"
        ) {
          const body = call.body as Record<string, unknown>;
          return jsonResponse({
            success: true,
            addon: {
              ...SAMPLE_ADDON_LIST.addon[0],
              abilitato: body.abilitato ?? true,
              ordine: body.ordine ?? 0,
            },
            snapshot: { id: "snap_patch_1", tipo: "addon", causa: "modifica-addon:com.linvo.cinemeta" },
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });

      // 1) Proposta disabilita → annulla: nessuna PATCH.
      const emitted: Array<{ actionType: string; payload: unknown }> = [];
      const tools = createTools(
        makeCtx({ emitHitlProposed: (a) => emitted.push({ actionType: a.actionType, payload: a.payload }) }),
        { yaca, database: db as never },
      );
      const gestisci = tools.find((t) => t.name === "gestisci_addon_stremio")!;

      const proposed = parseToolData(
        await gestisci.execute(
          "call-1",
          { azione: "disabilita", id: "com.linvo.cinemeta" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(proposed.status).toBe("pending_user_confirmation");
      expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
      expect(JSON.stringify(emitted[0]?.payload)).not.toContain(SECRET_TOKEN);
      expect(JSON.stringify(emitted[0]?.payload)).not.toMatch(/https?:\/\//);

      const rejected = await rejectAction(
        { userId: "user-1", actionId: String(proposed.createdActionId) },
        { database: db as never, getApp },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);

      // 2) Proposta riordina (turno nuovo) → conferma: PATCH con ordine 2.
      const toolsT2 = createTools(makeCtx({ turnId: "turn-2" }), {
        yaca,
        database: db as never,
      });
      const gestisciT2 = toolsT2.find((t) => t.name === "gestisci_addon_stremio")!;
      const reorderRes = parseToolData(
        await gestisciT2.execute(
          "call-2",
          { azione: "riordina", id: "com.linvo.cinemeta", ordine: 2 },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(reorderRes.ordinePrima).toBe(0);
      expect(reorderRes.ordineNuovo).toBe(2);

      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(reorderRes.createdActionId)))
        .get()!;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: row.id,
          editedPayload: JSON.parse(row.payloadJson),
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        azione: "riordina",
        ordine: 2,
        snapshotId: "snap_patch_1",
      });
      const patchCalls = calls.filter((c) => c.method === "PATCH");
      expect(patchCalls).toHaveLength(1);
      expect(patchCalls[0]?.body).toEqual({ ordine: 2 });
    } finally {
      sqlite.close();
    }
  });

  test("aggiorna mostra versione prima→dopo da /salute e riporta versione cambiata", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
          return jsonResponse(SAMPLE_ADDON_LIST);
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon/salute") {
          return jsonResponse({
            addon: [
              {
                ...SAMPLE_ADDON_LIST.addon[2],
                ok: true,
                versioneRemota: "0.9.1",
                aggiornabile: true,
              },
            ],
          });
        }
        if (
          call.method === "POST" &&
          call.path === "/api/agent/v1/stremio/addon/com.example.streams/aggiorna"
        ) {
          return jsonResponse({
            success: true,
            id: "com.example.streams",
            daVersione: "0.5.0",
            aVersione: "0.9.1",
            snapshot: { id: "snap_upd_1", tipo: "addon", causa: "aggiorna-manifest:com.example.streams" },
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const gestisci = tools.find((t) => t.name === "gestisci_addon_stremio")!;

      const proposed = parseToolData(
        await gestisci.execute(
          "call-1",
          { azione: "aggiorna", id: "com.example.streams" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(proposed.versione).toBe("0.5.0");
      expect(proposed.versioneNuova).toBe("0.9.1");

      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(proposed.createdActionId)))
        .get()!;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: row.id,
          editedPayload: JSON.parse(row.payloadJson),
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        versionePrecedente: "0.5.0",
        versioneNuova: "0.9.1",
        snapshotId: "snap_upd_1",
      });
      expect(String((confirmed.result as { message?: string }).message)).toContain(
        "0.5.0 → 0.9.1",
      );
    } finally {
      sqlite.close();
    }
  });

  test("rimuovi: shrink guard 409 addon_collezione_sospetta esposto, poi force: true riesce", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const twoAddonList = {
        addon: SAMPLE_ADDON_LIST.addon.slice(0, 1),
        yaca: SAMPLE_ADDON_LIST.yaca,
      };
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
          return jsonResponse(twoAddonList);
        }
        if (
          call.method === "DELETE" &&
          call.path === "/api/agent/v1/stremio/addon/com.linvo.cinemeta"
        ) {
          const body = call.body as Record<string, unknown>;
          if (body.force !== true) {
            return jsonResponse(
              {
                error: {
                  code: "addon_collezione_sospetta",
                  message:
                    "La nuova collezione rimuoverebbe troppi addon rispetto all'ultima buona.",
                },
              },
              409,
            );
          }
          return jsonResponse({
            success: true,
            rimosso: "com.linvo.cinemeta",
            totalePrima: 1,
            totaleDopo: 0,
            snapshot: { id: "snap_rm_1", tipo: "addon", causa: "rimuovi-addon:com.linvo.cinemeta" },
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });

      // Tentativo senza force → shrinkGuardRichiesto = true, conferma lancia 409 leggibile.
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const gestisci = tools.find((t) => t.name === "gestisci_addon_stremio")!;
      const proposed = parseToolData(
        await gestisci.execute(
          "call-1",
          { azione: "rimuovi", id: "com.linvo.cinemeta" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(proposed.shrinkGuardRichiesto).toBe(true);

      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(proposed.createdActionId)))
        .get()!;
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: row.id,
            editedPayload: JSON.parse(row.payloadJson),
          },
          { database: db as never, getApp },
        ),
      ).rejects.toThrow(/addon_collezione_sospetta/);

      // Tentativo con force: true → passa force al backend e conferma riesce.
      const toolsT2 = createTools(makeCtx({ turnId: "turn-2" }), {
        yaca,
        database: db as never,
      });
      const gestisciT2 = toolsT2.find((t) => t.name === "gestisci_addon_stremio")!;
      const forcedProp = parseToolData(
        await gestisciT2.execute(
          "call-2",
          { azione: "rimuovi", id: "com.linvo.cinemeta", force: true },
          undefined,
          undefined,
          {} as never,
        ),
      );
      const forcedRow = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(forcedProp.createdActionId)))
        .get()!;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: forcedRow.id,
          editedPayload: JSON.parse(forcedRow.payloadJson),
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        rimosso: "com.linvo.cinemeta",
        totalePrima: 1,
        totaleDopo: 0,
        snapshotId: "snap_rm_1",
      });
      const deletes = calls.filter((c) => c.method === "DELETE");
      expect(deletes.map((d) => d.body)).toEqual([{}, { force: true }]);
    } finally {
      sqlite.close();
    }
  });

  test("installa con url esterno: usa dryRun, mai leak URL/token in card o DB, conferma installa via ref", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "POST" && call.path === "/api/agent/v1/stremio/addon/installa") {
          const body = call.body as Record<string, unknown>;
          if (body.dryRun === true) {
            return jsonResponse({
              dryRun: true,
              anteprima: {
                id: "com.example.newaddon",
                nome: "Nuovo Addon",
                versione: "2.1.0",
                giaInstallato: false,
                azione: "installa",
                host: "addon.example.com",
              },
            });
          }
          expect(body.url).toBe(SECRET_INSTALL_URL);
          return jsonResponse({
            success: true,
            anteprima: {
              id: "com.example.newaddon",
              nome: "Nuovo Addon",
              versione: "2.1.0",
              giaInstallato: false,
              azione: "installa",
              host: "addon.example.com",
            },
            snapshot: { id: "snap_inst_1", tipo: "addon", causa: "installa-addon" },
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const gestisci = tools.find((t) => t.name === "gestisci_addon_stremio")!;

      const proposed = parseToolData(
        await gestisci.execute(
          "call-1",
          { azione: "installa", url: SECRET_INSTALL_URL },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(proposed.status).toBe("pending_user_confirmation");
      expect(JSON.stringify(proposed)).not.toContain(SECRET_TOKEN);
      expect(JSON.stringify(proposed)).not.toContain(SECRET_INSTALL_URL);
      expect(JSON.stringify(proposed)).not.toMatch(/https?:\/\//);

      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(proposed.createdActionId)))
        .get()!;
      expect(row.payloadJson).not.toContain(SECRET_TOKEN);
      expect(row.payloadJson).not.toContain(SECRET_INSTALL_URL);
      expect(row.payloadJson).not.toMatch(/https?:\/\//);

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: row.id,
          editedPayload: JSON.parse(row.payloadJson),
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        addonId: "com.example.newaddon",
        nome: "Nuovo Addon",
        versioneNuova: "2.1.0",
        snapshotId: "snap_inst_1",
      });
      expect(JSON.stringify(confirmed.result)).not.toContain(SECRET_TOKEN);
      expect(JSON.stringify(confirmed.result)).not.toMatch(/https?:\/\//);
      expect(calls).toHaveLength(2);
      expect((calls[0]?.body as Record<string, unknown>).dryRun).toBe(true);
      expect((calls[1]?.body as Record<string, unknown>).dryRun).toBeUndefined();
    } finally {
      sqlite.close();
    }
  });

  test("conferma di un'azione addon invalida altre card addon pendenti ma non proposte né voti", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const otherAddon = proposePendingAction(
        {
          userId: "user-1",
          instanceId: "inst-film-1",
          proposedBy: "user-1",
          appId: "film",
          chatId: "chat-1",
          turnId: "turn-1",
          actionType: FILM_STREMIO_ADDON_ACTION_TYPE,
          payload: {
            title: "Disabilita Streams Pro",
            azione: "disabilita",
            addonId: "com.example.streams",
            nome: "Streams Pro",
          },
          dedupeKey: null,
        },
        { database: db as never },
      ).action.id;
      const proposal = proposePendingAction(
        {
          userId: "user-1",
          instanceId: "inst-film-1",
          proposedBy: "user-1",
          appId: "film",
          chatId: "chat-1",
          turnId: "turn-1",
          actionType: FILM_PROPOSAL_ACTION_TYPE,
          payload: {
            title: "Nuova riga",
            tipo: "crea",
            nome: "Thriller",
            semi: [{ tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null }],
          },
          dedupeKey: null,
        },
        { database: db as never },
      ).action.id;
      const votes = proposePendingAction(
        {
          userId: "user-1",
          instanceId: "inst-film-1",
          proposedBy: "user-1",
          appId: "film",
          chatId: "chat-1",
          turnId: "turn-1",
          actionType: FILM_VOTES_ACTION_TYPE,
          payload: {
            title: "Voti",
            items: [{ tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null, choice: "salta" }],
          },
          dedupeKey: null,
        },
        { database: db as never },
      ).action.id;

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "POST" && call.path === "/api/agent/v1/stremio/addon/collezione-ripara") {
          return jsonResponse({
            success: true,
            totale: 0,
            snapshot: { id: "snap_rep_1", tipo: "addon", causa: "ripara-collezione-vuota" },
          });
        }
        return jsonResponse({}, 404);
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);

      const repairPayload = {
        title: "Ripara collezione",
        azione: "collezione-ripara" as const,
        collezioneCorrotta: true,
        totaleAddon: 0,
        totaleDopo: 0,
      };
      const repairId = proposePendingAction(
        {
          userId: "user-1",
          instanceId: "inst-film-1",
          proposedBy: "user-1",
          appId: "film",
          chatId: "chat-1",
          turnId: "turn-2",
          actionType: FILM_STREMIO_ADDON_ACTION_TYPE,
          payload: repairPayload,
          dedupeKey: null,
        },
        { database: db as never },
      ).action.id;

      const confirmed = await confirmAction(
        { userId: "user-1", actionId: repairId, editedPayload: repairPayload },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");

      const statusOf = (id: string) =>
        db
          .select({ status: coreSchema.pendingActions.status })
          .from(coreSchema.pendingActions)
          .where(eq(coreSchema.pendingActions.id, id))
          .get()?.status;

      expect(statusOf(otherAddon)).toBe("expired");
      expect(statusOf(proposal)).toBe("pending");
      expect(statusOf(votes)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("validazioni: addon inesistente, ordine fuori range e stato già uguale non aprono card", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
          return jsonResponse(SAMPLE_ADDON_LIST);
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const gestisci = tools.find((t) => t.name === "gestisci_addon_stremio")!;

      const missing = parseToolData(
        await gestisci.execute(
          "c1",
          { azione: "rimuovi", id: "com.does.not.exist" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(missing.status).toBe("error");
      expect(missing.code).toBe("non_trovato");

      const badOrder = parseToolData(
        await gestisci.execute(
          "c2",
          { azione: "riordina", id: "com.linvo.cinemeta", ordine: 9 },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(badOrder.status).toBe("error");
      expect(badOrder.code).toBe("richiesta_non_valida");

      const alreadyOn = parseToolData(
        await gestisci.execute(
          "c3",
          { azione: "abilita", id: "com.linvo.cinemeta" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(alreadyOn.status).toBe("ok");
      expect(alreadyOn.changed).toBe(false);

      expect(db.select().from(coreSchema.pendingActions).all()).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });
});

describe("plugin film — snapshot_addon_stremio e ripristina_addon_stremio (v6/02)", () => {
  test("snapshot_addon_stremio crea/elenca direttamente e non espone dati/URL/token", async () => {
    const { fetchImpl } = makeFetchRecorder((call) => {
      if (call.method === "POST" && call.path === "/api/agent/v1/stremio/addon/snapshot") {
        return jsonResponse({
          id: "snap_manual_1",
          tipo: "addon",
          scope: null,
          causa: "prima-del-riordino",
          creatoIl: "2026-12-25T15:00:00.000Z",
          riepilogo: { totale: 3, disabilitati: 1 },
          dati: { addons: [{ transportUrl: SECRET_INSTALL_URL }] },
        });
      }
      if (
        call.method === "GET" &&
        call.path === "/api/agent/v1/stremio/addon/snapshot?limit=10"
      ) {
        return jsonResponse([
          {
            id: "snap_manual_1",
            tipo: "addon",
            scope: null,
            causa: "prima-del-riordino",
            creatoIl: "2026-12-25T15:00:00.000Z",
            riepilogo: { totale: 3, disabilitati: 1 },
            dati: { addons: [{ transportUrl: SECRET_INSTALL_URL }] },
          },
        ]);
      }
      return jsonResponse({}, 404);
    });

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      fetchImpl,
      getSecret: () => "tok-addon",
    });
    const tools = createTools(makeCtx(), { yaca });
    const snapshotTool = tools.find((t) => t.name === "snapshot_addon_stremio")!;

    const created = parseToolData(
      await snapshotTool.execute(
        "s1",
        { azione: "crea", causa: "prima-del-riordino" },
        undefined,
        undefined,
        {} as never,
      ),
    );
    expect(created.status).toBe("ok");
    expect(created.snapshot).toMatchObject({
      id: "snap_manual_1",
      causa: "prima-del-riordino",
      riepilogo: { totale: 3, disabilitati: 1 },
    });
    expect(JSON.stringify(created)).not.toContain(SECRET_TOKEN);
    expect(JSON.stringify(created)).not.toContain("dati");

    const listed = parseToolData(
      await snapshotTool.execute(
        "s2",
        { azione: "elenca", limit: 10 },
        undefined,
        undefined,
        {} as never,
      ),
    );
    expect(listed.status).toBe("ok");
    expect(listed.totale).toBe(1);
    expect(JSON.stringify(listed)).not.toContain(SECRET_TOKEN);
    expect(JSON.stringify(listed)).not.toContain("dati");
  });

  test("ripristina_addon_stremio: proposta confirm → conferma ripristina, annulla no, mancante 404", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (
          call.method === "GET" &&
          call.path === "/api/agent/v1/stremio/addon/snapshot?limit=50"
        ) {
          return jsonResponse([
            {
              id: "snap_manual_1",
              tipo: "addon",
              scope: null,
              causa: "backup-manuale",
              creatoIl: "2026-12-25T15:00:00.000Z",
              riepilogo: { totale: 3, disabilitati: 1 },
            },
          ]);
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
          return jsonResponse({
            addon: SAMPLE_ADDON_LIST.addon.slice(0, 2),
            yaca: SAMPLE_ADDON_LIST.yaca,
          });
        }
        if (
          call.method === "POST" &&
          call.path === "/api/agent/v1/stremio/addon/snapshot/snap_manual_1/ripristina"
        ) {
          return jsonResponse({
            success: true,
            ripristinato: "snap_manual_1",
            totale: 3,
            addon: SAMPLE_ADDON_LIST.addon,
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-addon",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-addon",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const ripristina = tools.find((t) => t.name === "ripristina_addon_stremio")!;

      const missing = parseToolData(
        await ripristina.execute(
          "r0",
          { snapshotId: "snap_missing" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(missing.status).toBe("error");
      expect(missing.code).toBe("non_trovato");

      // Prima card → annullata: nessuna POST di ripristino.
      const prop1 = parseToolData(
        await ripristina.execute(
          "r1",
          { snapshotId: "snap_manual_1" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      expect(prop1.status).toBe("pending_user_confirmation");
      const rejected = await rejectAction(
        { userId: "user-1", actionId: String(prop1.createdActionId) },
        { database: db as never, getApp },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);

      // Seconda card → confermata: ripristina.
      const toolsT2 = createTools(makeCtx({ turnId: "turn-2" }), {
        yaca,
        database: db as never,
      });
      const ripristinaT2 = toolsT2.find((t) => t.name === "ripristina_addon_stremio")!;
      const prop2 = parseToolData(
        await ripristinaT2.execute(
          "r2",
          { snapshotId: "snap_manual_1" },
          undefined,
          undefined,
          {} as never,
        ),
      );
      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, String(prop2.createdActionId)))
        .get()!;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: row.id,
          editedPayload: JSON.parse(row.payloadJson),
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        azione: "ripristina",
        ripristinato: "snap_manual_1",
        totalePrima: 2,
        totaleDopo: 3,
      });
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });
});
