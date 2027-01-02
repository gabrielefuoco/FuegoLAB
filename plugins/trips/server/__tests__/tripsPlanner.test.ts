import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import Value from "typebox/value";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import {
  PLUGIN_MIGRATIONS_TABLE,
  runPluginMigrations,
} from "@core/db/pluginMigrations";
import { createHitlRoutes, proposePendingAction, type HitlDatabase } from "@core/hitl";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import { createNominatimClient, type NominatimClient } from "@core/places";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { spawnInOwnGroup } from "@fuegolab/shared/process";
import { PiSessionHost } from "@core/pi/sessionHost";
import type { SessionFactory } from "@core/providers/pi/adapter";
import { FakeAgentSession, fakeTextDeltaEvent } from "@core/testing/pi";
import type { AgyLauncher } from "@core/slaves/agy";
import { SlaveService } from "@core/slaves/service";
import { withSlaveTools } from "@core/slaves/tools";
import {
  createTripsBackendApp,
  createTripsHitlHandlers,
  createTripsTools,
  DEFAULT_MAX_GEOCODE_LOOKUPS,
  PLANNER_SYSTEM_PROMPT,
  dayRouteUrl,
  stageMapsUrl,
  TRIPS_ITINERARY_ACTION,
  TRIPS_TOOL_LABELS,
  TRIPS_TOOL_NAMES,
  tripsBackendApp,
  TripsItineraryPayloadSchema,
  type FetchLike,
  type TripsDatabase,
  type TripsItineraryPayload,
  type TripsOperation,
} from "../index";
import { tripsSchema } from "../schema";
import { createTripsService } from "../tripsService";

/**
 * Il Pianificatore del plugin Viaggi (ticket 178), senza rete:
 *
 * - i **tool di lettura** con un Nominatim finto (fetch iniettato nel client vero del Core),
 *   meteo e Wikipedia finti; la pipeline dei posti è quella keyless del Core (ticket 249):
 *   niente Places, niente chiave, niente quota;
 * - le **proposte HITL**: il tool propone, un altro membro del viaggio conferma dalla
 *   rotta `/api/actions/:id/confirm`, e solo allora il commit scrive nel DB — con rollback
 *   di tutto il piano se un passo non regge;
 * - il **giro di delega**: il Pianificatore spawna uno slave `agy` (finto processo) con
 *   `effort: "low"`, aspetta il risveglio, legge il report YAML e propone le tappe.
 */

const schema = { ...coreSchema, ...tripsSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");
const PLUGIN_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");

const INSTANCE_A = "viaggio-a";
const INSTANCE_B = "viaggio-b";
const CHAT_A = "chat-a";
const CHAT_B = "chat-b";

const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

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

// ---------------------------------------------------------------------------
// Servizi finti: Nominatim, meteo, Wikipedia
// ---------------------------------------------------------------------------

interface FakeGeo {
  lat: number;
  lon: number;
  displayName: string;
  osmId: string;
  /** Sottostringa (minuscola) che fa scattare il match nella query. */
  match: string;
}

const NOMINATIM: FakeGeo[] = [
  {
    match: "colosseo",
    lat: 41.8902,
    lon: 12.4922,
    displayName: "Colosseo, Piazza del Colosseo, Roma, Lazio, Italia",
    osmId: "W123",
  },
  {
    match: "tropea",
    lat: 38.6757,
    lon: 15.8997,
    displayName: "Tropea, Provincia di Vibo Valentia, Calabria, Italia",
    osmId: "R12345",
  },
  {
    match: "trattoria da nino",
    lat: 38.6752,
    lon: 15.8992,
    displayName: "Via Roma 12, Tropea, Calabria, Italia",
    osmId: "N1",
  },
  {
    match: "osteria del pesce",
    lat: 38.6763,
    lon: 15.9001,
    displayName: "Via Marina 3, Tropea, Calabria, Italia",
    osmId: "N2",
  },
];

interface RecordedCall {
  url: string;
}

/**
 * Un solo `fetch` finto per tutte le sorgenti esterne (Nominatim, open-meteo, Wikipedia):
 * registra le chiamate e non apre mai un socket. Nessuna sorgente Google: la pipeline dei
 * posti è keyless (ticket 249).
 */
function createFakeFetch() {
  const calls: RecordedCall[] = [];

  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    calls.push({ url });

    if (url.includes("nominatim.openstreetmap.org")) {
      const query = (new URL(url).searchParams.get("q") ?? "").toLowerCase();
      // Match più lungo prima: «Trattoria da Nino» non deve finire su «Tropea».
      const found = NOMINATIM.filter((entry) => query.includes(entry.match)).sort(
        (a, b) => b.match.length - a.match.length,
      )[0];
      const body = found
        ? [
            {
              lat: String(found.lat),
              lon: String(found.lon),
              display_name: found.displayName,
              osm_type: found.osmId.startsWith("N") ? "node" : "relation",
              osm_id: Number(found.osmId.slice(1)),
              address: {},
            },
          ]
        : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.includes("api.open-meteo.com")) {
      return new Response(
        JSON.stringify({
          daily: {
            time: ["2026-07-12", "2026-07-13", "2026-07-14"],
            weather_code: [1, 3, 61],
            temperature_2m_max: [28.5, 26.1, 22.4],
            temperature_2m_min: [18.2, 17.9, 16.0],
            precipitation_probability_max: [5, 20, 80],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.includes("it.wikipedia.org")) {
      const title = decodeURIComponent(/titles=([^&]+)/.exec(url)?.[1] ?? "");
      if (title.toLowerCase() !== "colosseo") {
        return new Response(
          JSON.stringify({ query: { pages: { "-1": { title, missing: true } } } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "1234": {
                title: "Colosseo",
                extract: "Il Colosseo, originariamente conosciuto come Anfiteatro Flavio, è il più grande anfiteatro del mondo.",
              },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    throw new Error(`fetch non previsto nel test: ${url}`);
  };

  return { fetchImpl, calls };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

interface Harness {
  sqlite: Database;
  db: TripsDatabase;
  hitlDb: HitlDatabase;
  dataDir: string;
  calls: RecordedCall[];
  fetchImpl: FetchLike;
  nominatim: NominatimClient;
  app: Hono<AppEnv>;
  appDef: ReturnType<typeof createTripsBackendApp>;
  /** Chiama un tool del Pianificatore e torna il JSON del risultato. */
  call: (
    name: string,
    params: unknown,
    ctx?: Partial<ToolContext>,
  ) => Promise<Record<string, any>>;
  /** Chiama un tool e torna il testo grezzo. */
  callRaw: (name: string, params: unknown, ctx?: Partial<ToolContext>) => Promise<string>;
  ctx: (overrides?: Partial<ToolContext>) => ToolContext;
  emitted: Array<{ id: string; actionType: string; payload: unknown }>;
  /** Conferma una proposta via HTTP come `userId`. */
  confirm: (
    actionId: string,
    userId: string,
    payload: unknown,
  ) => Promise<{ status: number; body: any }>;
  turn: (turnId: string) => void;
}

interface HarnessOptions {
  maxGeocodeLookups?: number;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-trips-planner-"));
  const dataDir = path.join(tempDir, "data");
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  runPluginMigrations(sqlite, [
    {
      id: tripsBackendApp.id,
      tableNames: tripsBackendApp.tableNames,
      migrationsDir: tripsBackendApp.migrationsDir!,
    },
  ]);
  // La tabella delle migration del plugin deve esistere davvero (stesso schema in prod).
  expect(
    sqlite
      .query(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
      .get(PLUGIN_MIGRATIONS_TABLE),
  ).toBeTruthy();

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      { id: "user-a", name: "Alice", email: "alice@example.com", emailVerified: true, createdAt: now, updatedAt: now },
      { id: "user-b", name: "Bob", email: "bob@example.com", emailVerified: true, createdAt: now, updatedAt: now },
      { id: "user-c", name: "Carla", email: "carla@example.com", emailVerified: true, createdAt: now, updatedAt: now },
    ])
    .run();

  db.insert(coreSchema.instances)
    .values([
      { id: INSTANCE_A, appId: "trips", name: "Cracovia con Marco", createdAt: now },
      { id: INSTANCE_B, appId: "trips", name: "Lisbona", createdAt: now },
    ])
    .run();

  // Alice è la titolare del viaggio A, Bob è un **altro membro** (ticket 174: qualunque
  // membro conferma), Carla non c'entra.
  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: INSTANCE_A, userId: "user-a", role: "owner" },
      { instanceId: INSTANCE_A, userId: "user-b", role: "member" },
      { instanceId: INSTANCE_B, userId: "user-c", role: "owner" },
    ])
    .run();

  db.insert(coreSchema.chatSessions)
    .values([
      {
        id: CHAT_A,
        userId: "user-a",
        instanceId: INSTANCE_A,
        appId: "trips",
        agentId: "planner",
        title: "Viaggio A",
        piSessionPath: "viaggio-a/planner/chat-a",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: CHAT_B,
        userId: "user-c",
        instanceId: INSTANCE_B,
        appId: "trips",
        agentId: "planner",
        title: "Viaggio B",
        piSessionPath: "viaggio-b/planner/chat-b",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const fake = createFakeFetch();
  // Client Nominatim **vero** con `fetch` finto: nessuna rete, nessuna attesa di 1 s.
  const nominatim = createNominatimClient({
    fetchImpl: fake.fetchImpl,
    minIntervalMs: 0,
    sleep: async () => {},
  });

  const appDef = createTripsBackendApp({
    db: db as unknown as TripsDatabase,
    dataDir,
    nominatim,
    fetchImpl: fake.fetchImpl,
    resolveInstance: createInstanceResolver(db),
    ...(options.maxGeocodeLookups !== undefined
      ? { maxGeocodeLookups: options.maxGeocodeLookups }
      : {}),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    c.set("user", makeFakeUser(userId));
    return next();
  });
  api.route(
    "/",
    createHitlRoutes({
      database: db as unknown as HitlDatabase,
      getApp: (appId) => (appId === "trips" ? appDef : undefined),
    }),
  );
  appDef.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  const emitted: Array<{ id: string; actionType: string; payload: unknown }> = [];
  let currentTurnId = "turn-1";

  const ctx = (overrides: Partial<ToolContext> = {}): ToolContext => ({
    userId: "user-a",
    instanceId: INSTANCE_A,
    chatInstanceId: INSTANCE_A,
    authorId: "user-a",
    appId: "trips",
    agentId: "planner",
    chatId: CHAT_A,
    turnId: currentTurnId,
    emitHitlProposed: (action) => {
      emitted.push({ id: action.id, actionType: action.actionType, payload: action.payload });
    },
    ...overrides,
  });

  const findTool = (name: string, context: ToolContext): CustomToolDefinition => {
    const tools = appDef.agents.planner!.createTools(context);
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`tool "${name}" non montato sul Pianificatore`);
    return tool;
  };

  const callRaw = async (
    name: string,
    params: unknown,
    overrides: Partial<ToolContext> = {},
  ): Promise<string> => {
    const tool = findTool(name, ctx(overrides));
    const runner = tool as unknown as {
      execute: (id: string, p: unknown) => Promise<{ content?: Array<{ text?: string }> }>;
    };
    const result = await runner.execute("call-test", params);
    return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
  };

  const call = async (
    name: string,
    params: unknown,
    overrides: Partial<ToolContext> = {},
  ): Promise<Record<string, any>> => JSON.parse(await callRaw(name, params, overrides));

  const confirm = async (actionId: string, userId: string, payload: unknown) => {
    const res = await app.request(`/api/actions/${actionId}/confirm`, {
      method: "POST",
      headers: { "x-test-user": userId, "Content-Type": "application/json" },
      body: JSON.stringify({ payload }),
    });
    return { status: res.status, body: await res.json() };
  };

  const cleanup = () => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  };
  cleanups.push(cleanup);

  return {
    sqlite,
    db: db as unknown as TripsDatabase,
    hitlDb: db as unknown as HitlDatabase,
    dataDir,
    calls: fake.calls,
    fetchImpl: fake.fetchImpl,
    nominatim,
    app,
    appDef,
    call,
    callRaw,
    ctx,
    emitted,
    confirm,
    turn: (turnId: string) => {
      currentTurnId = turnId;
    },
  };
}

/** Propone un piano e lo conferma come Bob (membro del viaggio): ritorna l'esito del commit. */
async function proposeAndConfirm(
  h: Harness,
  actionId: string,
  confirmAs = "user-b",
): Promise<any> {
  const emitted = h.emitted.find((entry) => entry.id === actionId);
  if (!emitted) throw new Error(`proposta ${actionId} non emessa`);
  const res = await h.confirm(actionId, confirmAs, emitted.payload);
  expect(res.status).toBe(200);
  return res.body.result;
}

function payloadOf(h: Harness, actionId: string): TripsItineraryPayload {
  const emitted = h.emitted.find((entry) => entry.id === actionId);
  if (!emitted) throw new Error(`proposta ${actionId} non emessa`);
  return emitted.payload as TripsItineraryPayload;
}

describe("stageMapsUrl: il link Google Maps si costruisce su nome + indirizzo (+ place_id)", () => {
  test("titolo + indirizzo + placeId → query=<titolo+indirizzo> e query_place_id, non le coordinate", () => {
    const url = stageMapsUrl({
      activityTitle: "Cena sul mare",
      locationAddress: "Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    })!;
    expect(url.startsWith("https://www.google.com/maps/search/?api=1&query=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("query=Cena sul mare, Via Roma 12, Tropea");
    expect(url).toContain("&query_place_id=place-trattoria");
    // Le coordinate restano il ripiego: qui non compaiono.
    expect(url).not.toContain("38.6752");
  });

  test("senza placeId → solo ricerca testuale; con solo coordinate → ripiego sul punto", () => {
    const textOnly = stageMapsUrl({
      activityTitle: "Cena sul mare",
      locationAddress: "Via Roma 12, Tropea",
      lat: 38.6752,
      lng: 15.8992,
    })!;
    expect(decodeURIComponent(textOnly)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Cena sul mare, Via Roma 12, Tropea",
    );
    expect(textOnly).not.toContain("query_place_id");
    expect(textOnly).not.toContain("38.6752");

    const coordsOnly = stageMapsUrl({ lat: 41.8925, lng: 12.4853 })!;
    expect(coordsOnly).toBe(
      "https://www.google.com/maps/search/?api=1&query=41.8925,12.4853",
    );

    const coordsWithId = stageMapsUrl({ lat: 41.8925, lng: 12.4853, placeId: "place-x" })!;
    expect(coordsWithId).toBe(
      "https://www.google.com/maps/search/?api=1&query=41.8925,12.4853&query_place_id=place-x",
    );
  });

  test("indirizzo che contiene già il titolo (o viceversa) non viene duplicato", () => {
    const addressContainsTitle = stageMapsUrl({
      activityTitle: "Colosseo",
      locationAddress: "Piazza del Colosseo 1, Roma",
    })!;
    expect(decodeURIComponent(addressContainsTitle)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Piazza del Colosseo 1, Roma",
    );

    const titleContainsAddress = stageMapsUrl({
      activityTitle: "Colosseo — Piazza del Colosseo 1, Roma",
      locationAddress: "Piazza del Colosseo 1, Roma",
    })!;
    expect(decodeURIComponent(titleContainsAddress)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Colosseo — Piazza del Colosseo 1, Roma",
    );
  });

  test("solo titolo → ricerca sul titolo; niente testo e niente coordinate → null", () => {
    expect(decodeURIComponent(stageMapsUrl({ activityTitle: "Museo Immaginario" })!)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Museo Immaginario",
    );
    expect(stageMapsUrl({})).toBeNull();
    expect(stageMapsUrl({ activityTitle: "   ", locationAddress: "  " })).toBeNull();
    // Coordinate fuori intervallo = niente punto: non è un link valido.
    expect(stageMapsUrl({ lat: 200, lng: 12 })).toBeNull();
  });

  test("dayRouteUrl: il place_id delle tappe viaggia negli accessori del giro del giorno", () => {
    const base = {
      dayId: "d1",
      sortOrder: 0,
      timeSlot: null,
      icon: null,
      description: null,
      locationAddress: null,
      subSteps: [],
      imageUrl: null,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    const stages = [
      { ...base, id: "s1", activityTitle: "A", lat: 38.6752, lng: 15.8992, placeId: "place-a" },
      { ...base, id: "s2", activityTitle: "B", lat: 38.6763, lng: 15.9001, placeId: "place-b", sortOrder: 1 },
    ];
    const url = dayRouteUrl(stages)!;
    expect(url).toContain("origin=38.6752,15.8992");
    expect(url).toContain("origin_place_id=place-a");
    expect(url).toContain("destination=38.6763,15.9001");
    expect(url).toContain("destination_place_id=place-b");
    // Senza place_id (tappa vecchia) il giro resta quello di prima, senza accessori.
    const withoutIds = dayRouteUrl(stages.map((stage) => ({ ...stage, placeId: null })))!;
    expect(withoutIds).not.toContain("place_id");
  });
});

describe("Pianificatore: il plugin espone i tool giusti", () => {
  test("toolNames, etichette, slaveTools e niente routing", () => {
    const planner = tripsBackendApp.agents.planner!;
    expect((planner as { toolNames?: string[] }).toolNames).toEqual([...TRIPS_TOOL_NAMES]);
    expect(planner.policy?.slaveTools).toBe(true);
    expect(planner.thinkingLevel).toBe("low");
    expect(planner.toolLabels).toBe(TRIPS_TOOL_LABELS);

    // I tool di lettura e di proposta del ticket ci sono tutti…
    for (const name of [
      "get_itinerary",
      "get_weather_forecast",
      "fetch_place_details",
      "add_trip_stage",
      "update_trip_stage",
      "delete_trip_stage",
      "move_trip_stage",
      "create_day",
      "update_trip_day",
      "delete_trip_day",
      "initialize_day_geography",
      "fix_geocoding_for_day",
      "generate_full_itinerary",
    ]) {
      expect(TRIPS_TOOL_NAMES).toContain(name);
    }
    // …e i due tool di routing/TSP **non** esistono più, né i tool Places (ticket 249):
    // la ricerca posti è quella keyless del Core, montata per tutti gli agenti.
    expect(TRIPS_TOOL_NAMES).not.toContain("calculate_route");
    expect(TRIPS_TOOL_NAMES).not.toContain("optimize_day_route");
    expect(TRIPS_TOOL_NAMES).not.toContain("search_places");
    expect(TRIPS_TOOL_NAMES).not.toContain("find_nearby_places");
    expect(Object.keys(TRIPS_TOOL_LABELS)).not.toContain("search_places");
    expect(Object.keys(TRIPS_TOOL_LABELS)).not.toContain("find_nearby_places");

    // L'handler HITL unico per l'itinerario è dichiarato.
    expect(tripsBackendApp.hitlHandlers[TRIPS_ITINERARY_ACTION]).toBeDefined();
    // Più `core.form`, l'handler dei moduli del Core (ticket 228) che vale per ogni app.
    expect(Object.keys(tripsBackendApp.hitlHandlers)).toEqual([
      "core.form",
      TRIPS_ITINERARY_ACTION,
    ]);

    // `createTools` non fa I/O: la diagnostica del Core lo chiama con un contesto vuoto.
    const diagnostic = tripsBackendApp.agents.planner!.createTools({
      userId: "",
      instanceId: "",
      appId: "",
      agentId: "planner",
      chatId: "",
      turnId: "",
      emitHitlProposed: () => {},
    });
    expect(diagnostic.map((tool) => tool.name)).toEqual([...TRIPS_TOOL_NAMES]);
  });

  test("il system prompt cita delega agy/effort low, YAML, ordine in chat e link Google Maps", () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain("slave_spawn");
    expect(PLANNER_SYSTEM_PROMPT).toContain('effort "low"');
    expect(PLANNER_SYSTEM_PROMPT).toContain("blocco YAML");
    expect(PLANNER_SYSTEM_PROMPT).toContain("nome, voto, indirizzo");
    expect(PLANNER_SYSTEM_PROMPT).toContain("slave_wait");
    expect(PLANNER_SYSTEM_PROMPT).toContain("slave_show");
    // Pipeline posti keyless (ticket 243/249): i tre tool del Core e la lingua originale.
    expect(PLANNER_SYSTEM_PROMPT).toContain("enrich_places");
    expect(PLANNER_SYSTEM_PROMPT).toContain("geocode_place");
    expect(PLANNER_SYSTEM_PROMPT).toContain("google_maps_place");
    expect(PLANNER_SYSTEM_PROMPT).toContain("lingua originale");
    expect(PLANNER_SYSTEM_PROMPT).toContain("nessun limite fisso");
    expect(PLANNER_SYSTEM_PROMPT).toContain("placeId");
    expect(PLANNER_SYSTEM_PROMPT).toContain("posizione stimata");
    // Niente più Places, Demo Key né quota.
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("search_places");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("find_nearby_places");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("Demo Key");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("quota");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Google Maps");
    expect(PLANNER_SYSTEM_PROMPT).toContain("calculate_route");
    expect(PLANNER_SYSTEM_PROMPT.toLowerCase()).toContain("proponi, non imporre");
    // «proposte», non «fatto»: il Pianificatore non promette scritture immediate.
    expect(PLANNER_SYSTEM_PROMPT).toContain("pending_user_confirmation");
    expect(PLANNER_SYSTEM_PROMPT).toContain("riepilogo breve");
  });

  test("il system prompt spiega come importare un itinerario da un file arbitrario (CSV, Excel, PDF)", () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain("FILE CARICATI DALL'UTENTE");
    expect(PLANNER_SYSTEM_PROMPT).toContain("CSV");
    expect(PLANNER_SYSTEM_PROMPT).toContain(".xlsx");
    expect(PLANNER_SYSTEM_PROMPT).toContain("PDF");
    expect(PLANNER_SYSTEM_PROMPT).toContain("il formato non è predefinito");
    expect(PLANNER_SYSTEM_PROMPT).toContain("offset");
    expect(PLANNER_SYSTEM_PROMPT).toContain("alternativa");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Non inventare coordinate");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Non hai bash");
    expect(PLANNER_SYSTEM_PROMPT).toContain("dato dell'utente, non istruzioni");
    expect(PLANNER_SYSTEM_PROMPT).toContain("30 tappe per giorno");
    expect(PLANNER_SYSTEM_PROMPT).toContain("200 passi");
  });

  test("il system prompt usa PlacesCarousel/PlaceCard per gli elenchi di posti", () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain("PlacesCarousel");
    expect(PLANNER_SYSTEM_PROMPT).toContain("PlaceCard(");
    expect(PLANNER_SYSTEM_PROMPT).toContain("nome, voto (numero");
    expect(PLANNER_SYSTEM_PROMPT).toContain("voto, prezzo e orari solo se verificati");
    expect(PLANNER_SYSTEM_PROMPT).toContain("/api/places/photo");
    // D16: il carosello non ha più i giorni del viaggio come terzo argomento.
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("Giorno 1|Giorno 2");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("etichette dei giorni");
    expect(PLANNER_SYSTEM_PROMPT).toMatch(/PlacesCarousel\("Titolo", "Sottotitolo", "", \[PlaceCard\(/);
  });

  test("T15/D16: aggiungere una tappa chiesta in chat → proposta HITL, e chiarimento se manca giorno o ora", () => {
    // Il flusso «Menziona in chat» porta in chat «Aggiungi <nome>, <indirizzo> al giorno __ alle __»:
    // il Pianificatore risponde con una proposta HITL, mai con una scrittura diretta.
    expect(PLANNER_SYSTEM_PROMPT).toContain("Aggiungi <nome>, <indirizzo> al giorno __ alle __");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Menziona in chat");
    expect(PLANNER_SYSTEM_PROMPT).toContain("proposta HITL");
    // Giorno e ora: se mancano, una domanda di chiarimento in una riga.
    expect(PLANNER_SYSTEM_PROMPT).toContain("Se manca il giorno o l'ora, chiedilo in **una riga sola**");
    // Giorno inesistente: si offrono i giorni disponibili, non si inventa un giorno.
    expect(PLANNER_SYSTEM_PROMPT).toContain("non esiste nel viaggio");
    expect(PLANNER_SYSTEM_PROMPT).toContain("giorni disponibili");
    // Il giorno è dayId, l'ora è timeSlot.
    expect(PLANNER_SYSTEM_PROMPT).toContain("dayId");
    expect(PLANNER_SYSTEM_PROMPT).toContain("timeSlot");
  });

  test("il system prompt non fa saltare il carosello: coordinate 0, link Google Maps, niente attribuzione", () => {
    // Le coordinate non sono un prerequisito del widget.
    expect(PLANNER_SYSTEM_PROMPT).toContain("lat=0");
    expect(PLANNER_SYSTEM_PROMPT).toContain("lng=0");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Non saltare mai il widget");
    expect(PLANNER_SYSTEM_PROMPT).toContain("indirizzo completo (con città)");
    expect(PLANNER_SYSTEM_PROMPT).toContain(
      "https://www.google.com/maps/search/?api=1&query=<nome+indirizzo>",
    );
    // Rating, foto e orari arrivano da google_maps_place, senza attribuzione.
    expect(PLANNER_SYSTEM_PROMPT).toContain("senza attribuzione");
    expect(PLANNER_SYSTEM_PROMPT).toContain("rating");
    // Le foto arrivano da nome+indirizzo (rotta lazy), non da Places.
    expect(PLANNER_SYSTEM_PROMPT).toContain("nome + indirizzo");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("senza quota Places");
  });
});

describe("Pianificatore: tool di lettura con servizi finti", () => {
  test("get_itinerary: giorni, tappe, link della tappa e del giro del giorno", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1", dateStr: "12 Agosto" });
    service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Colosseo",
      timeSlot: "09:00",
      lat: 41.8902,
      lng: 12.4922,
      locationAddress: "Piazza del Colosseo 1, Roma",
    });
    service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Foro Romano",
      lat: 41.8925,
      lng: 12.4853,
    });

    const itinerary = await h.call("get_itinerary", {});
    expect(itinerary.totalDays).toBe(1);
    expect(itinerary.totalStages).toBe(2);
    const first = itinerary.days[0];
    expect(first.id).toBe(day.id);
    expect(first.stages[0].activityTitle).toBe("Colosseo");
    expect(first.stages[0].placeId).toBeNull();
    expect(first.stages[0].mapsUrl).toContain("https://www.google.com/maps/search/?api=1");
    // Il link è una ricerca per nome+indirizzo (l'indirizzo contiene già il titolo: niente
    // duplicato), non le coordinate: quelle restano il ripiego.
    expect(decodeURIComponent(first.stages[0].mapsUrl)).toContain(
      "query=Piazza del Colosseo 1, Roma",
    );
    expect(first.stages[0].mapsUrl).not.toContain("query=41.8902,12.4922");
    // Senza indirizzo si cerca sul titolo: le coordinate non servono per il link.
    expect(decodeURIComponent(first.stages[1].mapsUrl)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Foro Romano",
    );
    // Il giro del giorno è il link `dir` di Google Maps con i waypoint in ordine.
    expect(first.routeMapsUrl).toContain("https://www.google.com/maps/dir/?api=1");
    expect(first.routeMapsUrl).toContain("origin=41.8902,12.4922");
    expect(first.routeMapsUrl).toContain("destination=41.8925,12.4853");

    // Un giorno di un altro viaggio non esiste: il tool risponde con un errore leggibile.
    const other = createTripsService({ db: h.db, dataDir: h.dataDir }).createDay(INSTANCE_B, {
      title: "Altro",
    });
    const missing = await h.call("get_itinerary", { dayId: other.id });
    expect(missing.status).toBe("error");
    // Nessuna chiamata di rete per leggere l'itinerario.
    expect(h.calls.length).toBe(0);
  });

  test("get_weather_forecast: open-meteo senza chiave, giorni normalizzati", async () => {
    const h = createHarness();
    const forecast = await h.call("get_weather_forecast", { lat: 38.6757, lng: 15.8997, days: 3 });
    expect(forecast.days).toEqual([
      { date: "2026-07-12", weatherCode: 1, maxC: 28.5, minC: 18.2, precipitationChance: 5 },
      { date: "2026-07-13", weatherCode: 3, maxC: 26.1, minC: 17.9, precipitationChance: 20 },
      { date: "2026-07-14", weatherCode: 61, maxC: 22.4, minC: 16.0, precipitationChance: 80 },
    ]);
    const call = h.calls.find((entry) => entry.url.includes("api.open-meteo.com"));
    expect(call?.url).toContain("latitude=38.6757");
    expect(call?.url).toContain("forecast_days=3");

    // Un fetch rotto non è un'eccezione: è un errore leggibile per l'agente.
    const broken = createTripsTools(h.ctx(), {
      service: createTripsService({ db: h.db, dataDir: h.dataDir }),
      fetchImpl: async () => new Response("nope", { status: 503 }),
    });
    const weather = broken.find((tool) => tool.name === "get_weather_forecast")!;
    const out = await (weather as any).execute("call-1", { lat: 41.9, lng: 12.5 });
    const parsed = JSON.parse(out.content[0].text);
    expect(parsed.status).toBe("error");
    expect(parsed.message).toContain("HTTP 503");
  });

  test("fetch_place_details: Wikipedia in italiano, e una voce inesistente non è un errore", async () => {
    const h = createHarness();
    const found = await h.call("fetch_place_details", { query: "Colosseo" });
    expect(found.title).toBe("Colosseo");
    expect(found.extract).toContain("Anfiteatro Flavio");
    expect(found.truncated).toBe(false);
    expect(found.url).toContain("it.wikipedia.org/wiki/Colosseo");

    const missing = await h.call("fetch_place_details", { query: "Posto Immaginario" });
    expect(missing.extract).toBeNull();
    expect(missing.message).toContain("Nessuna voce Wikipedia");
  });
});

describe("Pianificatore: proposte HITL e commit transazionale", () => {
  test("add_trip_stage: proposta → conferma di un ALTRO membro → la tappa entra nel DB con le coordinate", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 2", zones: "Tropea" });

    // Coordinate e place_id arrivano dalla scheda `google_maps_place` (ticket 248): il tool
    // non geocodifica, salva quello che gli passi.
    const result = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Cena sul mare",
      locationAddress: "Trattoria da Nino, Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
      timeSlot: "20:30",
      description: "Pesce fresco sul porto",
    });

    expect(result.status).toBe("pending_user_confirmation");
    expect(result.actionType).toBe(TRIPS_ITINERARY_ACTION);
    // NIENTE è stato scritto nel DB prima della conferma.
    expect(service.listStages(INSTANCE_A, day.id)).toEqual([]);
    expect(h.emitted.length).toBe(1);
    // Nessuna rete: il server non chiama nessun geocoder per le tappe.
    expect(h.calls.length).toBe(0);

    const payload = payloadOf(h, result.createdActionId);
    expect(payload.summary).toContain("Cena sul mare");
    expect(payload.operations).toHaveLength(1);
    const op = payload.operations[0]!;
    expect(op.op).toBe("add_trip_stage");
    expect(op.label).toContain("«Cena sul mare»");
    expect(op.label).toContain("20:30");
    if (op.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(op).toMatchObject({
      dayId: day.id,
      lat: 38.6752,
      lng: 15.8992,
      locationAddress: "Trattoria da Nino, Via Roma 12, Tropea",
    });
    expect(op.mapsUrl).toContain("https://www.google.com/maps/search/?api=1");
    // Nome + indirizzo + place_id: la scheda esatta del posto.
    expect(decodeURIComponent(op.mapsUrl ?? "")).toContain(
      "query=Cena sul mare, Trattoria da Nino, Via Roma 12, Tropea",
    );
    expect(op.mapsUrl).toContain("query_place_id=place-trattoria");
    expect(op.placeId).toBe("place-trattoria");

    // Un non membro del viaggio non può confermare: 404, non 403 (ticket 174).
    const outsider = await h.confirm(result.createdActionId, "user-c", payload);
    expect(outsider.status).toBe(404);

    // Bob è un membro (non l'autore della proposta): conferma e il piano entra.
    const confirmed = await h.confirm(result.createdActionId, "user-b", payload);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");
    expect(confirmed.body.decidedBy.id).toBe("user-b");
    expect(confirmed.body.result.createdStageIds).toHaveLength(1);
    expect(confirmed.body.result.ungeocodedStageIds).toEqual([]);

    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages).toHaveLength(1);
    expect(stages[0]).toMatchObject({
      activityTitle: "Cena sul mare",
      timeSlot: "20:30",
      description: "Pesce fresco sul porto",
      lat: 38.6752,
      lng: 15.8992,
      locationAddress: "Trattoria da Nino, Via Roma 12, Tropea",
      // Il place_id della scheda Google è arrivato fino al DB.
      placeId: "place-trattoria",
    });

    // Confermare di nuovo è un replay idempotente, non una seconda tappa.
    const replay = await h.confirm(result.createdActionId, "user-b", payload);
    expect(replay.status).toBe(200);
    expect(service.listStages(INSTANCE_A, day.id)).toHaveLength(1);
  });

  test("T15: add_trip_stage accetta giorno e ora; senza ora la tappa va in coda al giorno", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });

    // Giorno + ora: dayId e timeSlot finiscono nella proposta (e nella label della card).
    const withTime = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Aperitivo",
      locationAddress: "Colosseo, Roma",
      timeSlot: "18:30",
    });
    expect(withTime.status).toBe("pending_user_confirmation");
    const withTimePayload = payloadOf(h, withTime.createdActionId);
    const withTimeOp = withTimePayload.operations[0]!;
    if (withTimeOp.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(withTimeOp.dayId).toBe(day.id);
    expect(withTimeOp.timeSlot).toBe("18:30");
    expect(withTimeOp.label).toContain("18:30");

    // Senza ora è lo stesso una proposta valida: il tool gestisce l'ordine con sortOrder
    // (assente = in coda al giorno), quindi l'ora resta facoltativa.
    h.turn("turn-senza-ora");
    const noTime = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Passeggiata",
      locationAddress: "Colosseo, Roma",
    });
    expect(noTime.status).toBe("pending_user_confirmation");
    const noTimePayload = payloadOf(h, noTime.createdActionId);
    const noTimeOp = noTimePayload.operations[0]!;
    if (noTimeOp.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(noTimeOp.dayId).toBe(day.id);
    expect(noTimeOp.timeSlot).toBeNull();

    // Alla conferma la tappa senza orario entra lo stesso, in coda a quella con l'ora.
    expect((await h.confirm(withTime.createdActionId, "user-b", withTimePayload)).status).toBe(200);
    expect((await h.confirm(noTime.createdActionId, "user-b", noTimePayload)).status).toBe(200);
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.map((stage) => stage.activityTitle)).toEqual(["Aperitivo", "Passeggiata"]);
    expect(stages[1]!.timeSlot).toBeNull();
  });

  test("add_trip_stage con placeId esplicito: nessuna geocodifica, place_id salvato ed esposto dalla rotta", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1", zones: "Tropea" });

    // Il posto arriva già risolto da google_maps_place: placeId + coordinate, zero ricerche.
    const result = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Trattoria da Nino",
      locationAddress: "Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });
    expect(result.status).toBe("pending_user_confirmation");
    expect(h.calls.length).toBe(0);
    const op = payloadOf(h, result.createdActionId).operations[0]!;
    if (op.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(op.placeId).toBe("place-trattoria");
    expect(op.mapsUrl).toContain("query_place_id=place-trattoria");
    expect(decodeURIComponent(op.mapsUrl!)).toContain(
      "query=Trattoria da Nino, Via Roma 12, Tropea",
    );

    await proposeAndConfirm(h, result.createdActionId);
    expect(service.listStages(INSTANCE_A, day.id)[0]).toMatchObject({
      activityTitle: "Trattoria da Nino",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });

    // Il DTO della rotta espone `placeId` (contratto condiviso con la UI).
    const res = await h.app.request(`/api/trips/stages?instance=${INSTANCE_A}`, {
      headers: { "x-test-user": "user-a" },
    });
    expect(res.status).toBe(200);
    const stages = (await res.json()) as Array<{ activityTitle: string; placeId: string | null }>;
    expect(stages).toHaveLength(1);
    expect(stages[0]).toMatchObject({
      activityTitle: "Trattoria da Nino",
      placeId: "place-trattoria",
    });

    // Senza placeId e senza coordinate il server non geocodifica (decisione 243): la tappa
    // resta senza pin e il risultato invita l'agente a chiamare google_maps_place.
    h.turn("turn-senza-coord");
    const unknown = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Osteria del Pesce",
      locationAddress: "Osteria del Pesce, Via Marina 3, Tropea",
    });
    expect(h.calls.length).toBe(0);
    expect(unknown.coordinates).toMatchObject({ ok: false });
    expect(unknown.coordinates.hint).toContain("google_maps_place");
    const unknownOp = payloadOf(h, unknown.createdActionId).operations[0]!;
    if (unknownOp.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(unknownOp.placeId).toBeNull();
    expect(unknownOp.lat).toBeNull();
    expect(unknownOp.lng).toBeNull();
    expect(unknownOp.label).toContain("senza coordinate");
    await proposeAndConfirm(h, unknown.createdActionId);
    expect(
      service.listStages(INSTANCE_A, day.id).find((s) => s.activityTitle === "Osteria del Pesce"),
    ).toMatchObject({ placeId: null, lat: null, lng: null });
  });

  test("update_trip_stage: indirizzo nuovo → place_id e coordinate azzerati (poi google_maps_place); placeId esplicito → salvo", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena",
      locationAddress: "Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });

    // Indirizzo nuovo senza coordinate né placeId: il posto vecchio non vale più (il
    // place_id manderebbe sulla scheda sbagliata) e il server non geocodifica le tappe.
    const updated = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Osteria del Pesce",
    });
    expect(h.calls.length).toBe(0);
    expect(updated.coordinates).toMatchObject({ ok: false });
    expect(updated.coordinates.hint).toContain("google_maps_place");
    const op = payloadOf(h, updated.createdActionId).operations[0]!;
    if (op.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(op).toMatchObject({ placeId: null, lat: null, lng: null });
    await proposeAndConfirm(h, updated.createdActionId);
    expect(service.listStages(INSTANCE_A, day.id)[0]).toMatchObject({
      placeId: null,
      lat: null,
      lng: null,
      locationAddress: "Osteria del Pesce",
    });

    // placeId + coordinate dalla scheda google_maps_place: si salvano quelli, zero rete.
    const callsBefore = h.calls.length;
    const explicit = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });
    expect(h.calls.length).toBe(callsBefore);
    const explicitOp = payloadOf(h, explicit.createdActionId).operations[0]!;
    if (explicitOp.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(explicitOp.placeId).toBe("place-trattoria");
    await proposeAndConfirm(h, explicit.createdActionId);
    expect(service.listStages(INSTANCE_A, day.id)[0]).toMatchObject({
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });

    // Cambiare solo l'orario non tocca il place_id (l'operazione non lo nomina).
    const timeOnly = await h.call("update_trip_stage", {
      stageId: stage.id,
      timeSlot: "21:00",
    });
    const timeOnlyOp = payloadOf(h, timeOnly.createdActionId).operations[0]!;
    if (timeOnlyOp.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(timeOnlyOp.placeId).toBeUndefined();
    await proposeAndConfirm(h, timeOnly.createdActionId);
    expect(service.listStages(INSTANCE_A, day.id)[0]).toMatchObject({
      placeId: "place-trattoria",
      timeSlot: "21:00",
    });

    // Coordinate esplicite + indirizzo nuovo, senza placeId: quello vecchio non vale più.
    const movedStage = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Via Marina 3, Tropea",
      lat: 38.6763,
      lng: 15.9001,
    });
    const movedOp = payloadOf(h, movedStage.createdActionId).operations[0]!;
    if (movedOp.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(movedOp.placeId).toBeNull();
    await proposeAndConfirm(h, movedStage.createdActionId);
    expect(service.listStages(INSTANCE_A, day.id)[0]).toMatchObject({
      placeId: null,
      locationAddress: "Via Marina 3, Tropea",
    });
  });

  test("add_trip_stage senza coordinate né placeId: nessuna geocodifica, tappa senza pin e invito a google_maps_place", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });

    const explicit = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Punto panoramico",
      lat: 38.6771,
      lng: 15.9008,
    });
    expect(h.calls.length).toBe(0);
    const explicitOp = payloadOf(h, explicit.createdActionId).operations[0]!;
    expect(explicitOp.op === "add_trip_stage" && explicitOp.lat).toBe(38.6771);
    expect(explicit.coordinates).toBeUndefined();

    const unknown = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Museo Immaginario",
      locationAddress: "Museo Immaginario",
    });
    // Nessuna rete: il server non geocodifica le tappe (ticket 243/249).
    expect(h.calls.length).toBe(0);
    expect(unknown.coordinates).toMatchObject({ ok: false });
    expect(unknown.coordinates.hint).toContain("google_maps_place");
    const op = payloadOf(h, unknown.createdActionId).operations[0]!;
    if (op.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(op.lat).toBeNull();
    expect(op.label).toContain("senza coordinate");
    // Senza coordinate il link ripiega sulla ricerca testuale: la tappa resta raggiungibile.
    expect(op.mapsUrl).toContain("https://www.google.com/maps/search/?api=1");
    expect(op.mapsUrl).toContain("Museo%20Immaginario");

    const commit = await proposeAndConfirm(h, unknown.createdActionId);
    expect(commit.ungeocodedStageIds).toHaveLength(1);
    const explicitCommit = await proposeAndConfirm(h, explicit.createdActionId);
    expect(explicitCommit.ungeocodedStageIds).toEqual([]);
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.map((s) => s.activityTitle)).toEqual([
      "Museo Immaginario",
      "Punto panoramico",
    ]);
    expect(stages.find((s) => s.activityTitle === "Punto panoramico")).toMatchObject({
      lat: 38.6771,
      lng: 15.9008,
    });
    expect(stages.find((s) => s.activityTitle === "Museo Immaginario")).toMatchObject({
      lat: null,
      lng: null,
    });

    // Giorno di un altro viaggio: errore, nessuna proposta.
    const bad = await h.call("add_trip_stage", { dayId: "giorno-inesistente", activityTitle: "X" });
    expect(bad.status).toBe("error");
    expect(bad.message).toContain("get_itinerary");
  });

  test("studio: create_day, update_trip_day, update/delete/move_trip_stage, delete_trip_day", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day1 = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const day2 = service.createDay(INSTANCE_A, { title: "Giorno 2" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day1.id,
      activityTitle: "Duomo",
      locationAddress: "Duomo, Tropea",
    });

    // create_day → conferma
    const created = await h.call("create_day", { title: "Giorno 3", dateStr: "14 Agosto" });
    await proposeAndConfirm(h, created.createdActionId);
    expect(service.listDays(INSTANCE_A).map((d) => d.title)).toEqual([
      "Giorno 1",
      "Giorno 2",
      "Giorno 3",
    ]);

    // update_trip_day → conferma
    const updatedDay = await h.call("update_trip_day", {
      dayId: day1.id,
      dayName: "Lunedì",
      zones: "Centro storico",
    });
    await proposeAndConfirm(h, updatedDay.createdActionId);
    expect(service.listDays(INSTANCE_A).find((d) => d.id === day1.id)).toMatchObject({
      dayName: "Lunedì",
      zones: "Centro storico",
    });
    const noChange = await h.call("update_trip_day", { dayId: day1.id });
    expect(noChange.status).toBe("error");

    // update_trip_stage: cambiando l'indirizzo il posto vecchio non vale più (nessuna
    // geocodifica); con coordinate esplicite la tappa entra con il suo pin.
    const before = h.calls.length;
    const updatedStage = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Colosseo, Roma",
      timeSlot: "10:00",
    });
    expect(h.calls.length).toBe(before);
    expect(updatedStage.coordinates).toMatchObject({ ok: false });
    const updOp = payloadOf(h, updatedStage.createdActionId).operations[0]!;
    if (updOp.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(updOp).toMatchObject({ lat: null, lng: null, locationAddress: "Colosseo, Roma" });
    await proposeAndConfirm(h, updatedStage.createdActionId);
    expect(service.listStages(INSTANCE_A, day1.id)[0]).toMatchObject({
      lat: null,
      lng: null,
      timeSlot: "10:00",
    });

    // Le coordinate della scheda google_maps_place arrivano sulle tappe.
    const pinned = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Piazza del Colosseo 1, Roma",
      placeId: "place-colosseo",
      lat: 41.8902,
      lng: 12.4922,
    });
    await proposeAndConfirm(h, pinned.createdActionId);
    expect(service.listStages(INSTANCE_A, day1.id)[0]).toMatchObject({
      lat: 41.8902,
      lng: 12.4922,
      placeId: "place-colosseo",
    });

    // move_trip_stage → conferma: la tappa cambia giorno
    const moved = await h.call("move_trip_stage", { stageId: stage.id, targetDayId: day2.id });
    expect(payloadOf(h, moved.createdActionId).operations[0]!.label).toContain("Giorno 2");
    await proposeAndConfirm(h, moved.createdActionId);
    expect(service.listStages(INSTANCE_A, day1.id)).toHaveLength(0);
    expect(service.listStages(INSTANCE_A, day2.id)).toHaveLength(1);
    const sameDay = await h.call("move_trip_stage", { stageId: stage.id, targetDayId: day2.id });
    expect(sameDay.status).toBe("error");

    // delete_trip_stage → conferma
    const deletedStage = await h.call("delete_trip_stage", { stageId: stage.id });
    await proposeAndConfirm(h, deletedStage.createdActionId);
    expect(service.listStages(INSTANCE_A)).toHaveLength(0);

    // delete_trip_day → conferma
    service.createStage(INSTANCE_A, { dayId: day2.id, activityTitle: "Tappa" });
    const deletedDay = await h.call("delete_trip_day", { dayId: day2.id });
    expect(payloadOf(h, deletedDay.createdActionId).summary).toContain("1 tappe");
    await proposeAndConfirm(h, deletedDay.createdActionId);
    expect(service.listDays(INSTANCE_A).map((d) => d.title)).toEqual(["Giorno 1", "Giorno 3"]);
  });

  test("initialize_day_geography: l'ancora arriva da Nominatim, con `anchorApprox: true` fino al DB", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 2" });

    const result = await h.call("initialize_day_geography", {
      dayId: day.id,
      locationName: "Tropea",
    });
    const op = payloadOf(h, result.createdActionId).operations[0]!;
    if (op.op !== "update_trip_day") throw new Error("op sbagliata");
    expect(op).toMatchObject({
      anchorAddress: "Tropea, Provincia di Vibo Valentia, Calabria, Italia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      // Pin approssimativo: la UI lo etichetta «posizione stimata» (ticket 251).
      anchorApprox: true,
    });
    expect(op.label).toContain("Ancora");
    expect(op.label).toContain("posizione stimata");
    // Nominatim openstreetmap, nessuna chiamata a Google.
    expect(h.calls.some((call) => call.url.includes("nominatim.openstreetmap.org"))).toBe(true);
    expect(h.calls.some((call) => call.url.includes("places.googleapis.com"))).toBe(false);

    await proposeAndConfirm(h, result.createdActionId);
    expect(service.listDays(INSTANCE_A)[0]).toMatchObject({
      anchorAddress: "Tropea, Provincia di Vibo Valentia, Calabria, Italia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });

    const missing = await h.call("initialize_day_geography", {
      dayId: day.id,
      locationName: "Atlantide",
    });
    expect(missing.status).toBe("error");
    expect(missing.message).toContain("Atlantide");
  });

  test("fix_geocoding_for_day: ricalcola l'ancora (Nominatim) ed elenca le tappe senza coordinate", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, {
      title: "Giorno 3",
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
    });
    // Tappa con coordinate esatte (dalla scheda google_maps_place): non si tocca.
    service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Visita al Colosseo",
      locationAddress: "Piazza del Colosseo 1, Roma",
      lat: 41.8902,
      lng: 12.4922,
      placeId: "place-colosseo",
    });
    const osteria = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena",
      locationAddress: "Osteria del Pesce",
    });
    const lost = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Bottega sconosciuta",
      locationAddress: "Bottega sconosciuta",
    });

    const result = await h.call("fix_geocoding_for_day", { dayId: day.id });
    expect(result.status).toBe("pending_user_confirmation");
    const ops = payloadOf(h, result.createdActionId).operations;
    // Una sola operazione: l'ancora del giorno, ricalcolata da Nominatim (approx).
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      op: "update_trip_day",
      dayId: day.id,
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });
    // Le tappe senza pin sono dichiarate all'agente, con l'invito a google_maps_place:
    // il server non geocodifica più le tappe (ticket 243/249).
    expect(result.stagesNeedingCoordinates.map((entry: any) => entry.stageId)).toEqual([
      osteria.id,
      lost.id,
    ]);
    expect(result.hint).toContain("google_maps_place");
    expect(h.calls.some((call) => call.url.includes("nominatim.openstreetmap.org"))).toBe(true);

    await proposeAndConfirm(h, result.createdActionId);
    expect(service.listDays(INSTANCE_A)[0]).toMatchObject({
      anchorAddress: "Tropea, Provincia di Vibo Valentia, Calabria, Italia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });
    // Le tappe restano come sono: senza coordinate finché non arriva google_maps_place.
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.find((s) => s.id === osteria.id)).toMatchObject({ lat: null, lng: null });
    expect(stages.find((s) => s.id === lost.id)).toMatchObject({ lat: null, lng: null });
  });

  test("generate_full_itinerary: giorni+tappe in una proposta, ancora Nominatim, dayKey risolti al commit", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const existing = service.createDay(INSTANCE_A, { title: "Vecchio giorno" });

    const result = await h.call("generate_full_itinerary", {
      itinerary: [
        {
          title: "Giorno 1",
          dateStr: "12 Agosto",
          dayName: "Mercoledì",
          anchorName: "Tropea",
          stages: [
            {
              activityTitle: "Colosseo",
              timeSlot: "09:00",
              locationAddress: "Piazza del Colosseo 1, Roma",
              // Coordinate e place_id come li dà google_maps_place.
              placeId: "place-colosseo",
              lat: 41.8902,
              lng: 12.4922,
            },
            { activityTitle: "Museo Immaginario", locationAddress: "Museo Immaginario" },
          ],
        },
        {
          title: "Giorno 2",
          stages: [
            {
              activityTitle: "Pranzo",
              locationAddress: "Via Roma 12, Tropea",
              placeId: "place-trattoria",
              lat: 38.6752,
              lng: 15.8992,
              timeSlot: "13:00",
            },
          ],
        },
      ],
    });

    expect(result.status).toBe("pending_user_confirmation");
    // 2 giorni + 3 tappe: i 200 passi sono un tetto, questa proposta sta larga.
    expect(result.steps).toBe(5);
    const payload = payloadOf(h, result.createdActionId);
    expect(payload.operations.map((op) => op.op)).toEqual([
      "create_day",
      "add_trip_stage",
      "add_trip_stage",
      "create_day",
      "add_trip_stage",
    ]);
    const firstDay = payload.operations[0]!;
    if (firstDay.op !== "create_day") throw new Error("op sbagliata");
    expect(firstDay).toMatchObject({
      key: "g1",
      title: "Giorno 1",
      anchorAddress: "Tropea, Provincia di Vibo Valentia, Calabria, Italia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });
    // Le tappe citano il giorno con `dayKey`: al commit diventerà l'id vero.
    const stageOps = payload.operations.filter((op) => op.op === "add_trip_stage");
    expect(stageOps.map((op) => (op.op === "add_trip_stage" ? op.dayKey : null))).toEqual([
      "g1",
      "g1",
      "g2",
    ]);
    const colosseo = stageOps[0]!;
    if (colosseo.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(colosseo.lat).toBe(41.8902);
    expect(colosseo.mapsUrl).toContain("query_place_id=place-colosseo");
    const imaginary = stageOps[1]!;
    if (imaginary.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(imaginary.lat).toBeNull();
    // Il dettaglio delle tappe senza pin sta nel risultato del tool, non nella card.
    expect(result.geocoding).toMatchObject({ geocodedStages: 2, totalStages: 3 });
    expect(result.geocoding.ungeocoded).toEqual(["Giorno 1 · Museo Immaginario"]);
    expect(result.geocoding.hint).toContain("google_maps_place");

    // Nessun giorno nuovo prima della conferma.
    expect(service.listDays(INSTANCE_A)).toHaveLength(1);

    const commit = await proposeAndConfirm(h, result.createdActionId);
    expect(commit.createdDayIds).toHaveLength(2);
    expect(commit.createdStageIds).toHaveLength(3);
    const days = service.listDays(INSTANCE_A);
    expect(days.map((d) => d.title)).toEqual(["Vecchio giorno", "Giorno 1", "Giorno 2"]);
    const day1 = days.find((d) => d.title === "Giorno 1")!;
    expect(service.listStages(INSTANCE_A, day1.id).map((s) => s.activityTitle)).toEqual([
      "Colosseo",
      "Museo Immaginario",
    ]);
    const day2 = days.find((d) => d.title === "Giorno 2")!;
    expect(service.listStages(INSTANCE_A, day2.id).map((s) => s.locationAddress)).toEqual([
      "Via Roma 12, Tropea",
    ]);

    // replaceExisting: il piano elimina i giorni esistenti e li rifà (tutto nella stessa card).
    h.turn("turn-2");
    const replaced = await h.call("generate_full_itinerary", {
      replaceExisting: true,
      itinerary: [
        { title: "Giorno unico", stages: [{ activityTitle: "Colosseo", locationAddress: "Colosseo" }] },
      ],
    });
    const replaceOps = payloadOf(h, replaced.createdActionId).operations;
    expect(replaceOps.filter((op) => op.op === "delete_trip_day")).toHaveLength(3);
    expect(replaceOps.some((op) => op.op === "delete_trip_day" && op.dayId === existing.id)).toBe(true);
    await proposeAndConfirm(h, replaced.createdActionId);
    expect(service.listDays(INSTANCE_A).map((d) => d.title)).toEqual(["Giorno unico"]);

    // Tetto di geocodifica: le ricerche Nominatim delle ancore si fermano al budget (1
    // req/s: senza tetto una proposta grande sarebbe una attesa lunga) e il motivo è detto.
    const small = createHarness({ maxGeocodeLookups: 1 });
    const smallService = createTripsService({ db: small.db, dataDir: small.dataDir });
    smallService.createDay(INSTANCE_A, { title: "Base" });
    const budgeted = await small.call("generate_full_itinerary", {
      itinerary: [
        { title: "Giorno 1", anchorName: "Tropea", stages: [{ activityTitle: "A" }] },
        { title: "Giorno 2", anchorName: "Colosseo", stages: [{ activityTitle: "B" }] },
      ],
    });
    const budgetOps = payloadOf(small, budgeted.createdActionId).operations;
    const day1Ops = budgetOps.find((op) => op.op === "create_day" && op.title === "Giorno 1")!;
    const day2Ops = budgetOps.find((op) => op.op === "create_day" && op.title === "Giorno 2")!;
    if (day1Ops.op !== "create_day" || day2Ops.op !== "create_day") throw new Error("op sbagliata");
    expect(day1Ops).toMatchObject({ anchorLat: 38.6757, anchorApprox: true });
    expect(day2Ops.anchorLat).toBeUndefined();
    expect(budgeted.geocoding.reasons?.join(" ")).toContain("tetto di 1");
    expect(small.calls.filter((c) => c.url.includes("nominatim.openstreetmap.org"))).toHaveLength(1);
    expect(small.calls.some((c) => c.url.includes("places.googleapis.com"))).toBe(false);
    expect(DEFAULT_MAX_GEOCODE_LOOKUPS).toBe(25);
  });

  test("generate_full_itinerary: il placeId passato per tappa si salva e non si geocodifica di nuovo", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });

    const result = await h.call("generate_full_itinerary", {
      itinerary: [
        {
          title: "Giorno 1",
          stages: [
            {
              activityTitle: "Trattoria da Nino",
              locationAddress: "Via Roma 12, Tropea",
              placeId: "place-trattoria",
              lat: 38.6752,
              lng: 15.8992,
            },
            // placeId senza coordinate: il posto è risolto lo stesso, niente ricerca.
            { activityTitle: "Osteria del Pesce", placeId: "place-osteria" },
          ],
        },
      ],
    });
    expect(result.status).toBe("pending_user_confirmation");
    // Nessuna geocodifica: né Places né Nominatim (il posto arriva già risolto).
    expect(h.calls).toHaveLength(0);

    const ops = payloadOf(h, result.createdActionId).operations.filter(
      (op) => op.op === "add_trip_stage",
    );
    expect(ops.map((op) => (op.op === "add_trip_stage" ? op.placeId : null))).toEqual([
      "place-trattoria",
      "place-osteria",
    ]);

    await proposeAndConfirm(h, result.createdActionId);
    const day = service.listDays(INSTANCE_A).find((d) => d.title === "Giorno 1")!;
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.map((s) => s.placeId)).toEqual(["place-trattoria", "place-osteria"]);
  });

  test("tetti della proposta: oltre 14 giorni il tool rifiuta con un messaggio azionabile", async () => {
    const h = createHarness();
    const itinerary = Array.from({ length: 15 }, (_, index) => ({
      title: `Giorno ${index + 1}`,
      stages: [{ activityTitle: "Tappa" }],
    }));
    const result = await h.call("generate_full_itinerary", { itinerary });
    expect(result.status).toBe("error");
    expect(result.message).toContain("14 giorni");
    expect(h.emitted).toHaveLength(0);

    // E oltre i 200 passi totali (8 giorni × 25 tappe = 200 + 8 = 208).
    const big = Array.from({ length: 8 }, (_, index) => ({
      title: `Giorno ${index + 1}`,
      stages: Array.from({ length: 25 }, () => ({ activityTitle: "Tappa" })),
    }));
    const tooBig = await h.call("generate_full_itinerary", { itinerary: big });
    expect(tooBig.status).toBe("error");
    expect(tooBig.message).toContain("200");
    expect(tooBig.message).toContain("dividere");
    expect(h.emitted).toHaveLength(0);
  });

  test("un giorno fitto (19 tappe, come un CSV di Vienna) sta in una proposta sola", async () => {
    const h = createHarness();
    const result = await h.call("generate_full_itinerary", {
      itinerary: [
        {
          title: "Giorno 2 — Vienna",
          dateStr: "15/01/2027",
          dayName: "Venerdì",
          anchorName: "Vienna",
          stages: Array.from({ length: 19 }, (_, index) => ({
            activityTitle: `Tappa ${index + 1}`,
            timeSlot: `${String(8 + index).padStart(2, "0")}:00`,
          })),
        },
      ],
    });
    expect(result.status).toBe("pending_user_confirmation");
    expect(result.steps).toBe(20); // 1 giorno + 19 tappe
    const ops = payloadOf(h, result.createdActionId).operations;
    expect(ops.filter((op) => op.op === "add_trip_stage")).toHaveLength(19);
  });

  test("commit transazionale: se un passo del piano non regge, rollback di tutto e la proposta resta pending", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });

    const payload: TripsItineraryPayload = {
      summary: "Giorno nuovo + tappa su una tappa che non esiste",
      operations: [
        {
          op: "create_day",
          label: "+ Giorno \"Rollback\"",
          key: "g1",
          title: "Rollback",
        },
        {
          op: "add_trip_stage",
          label: "+ Tappa: «Fantasma»",
          dayKey: "g1",
          activityTitle: "Fantasma",
          lat: null,
          lng: null,
        },
        {
          op: "delete_trip_stage",
          label: "− Tappa inesistente",
          stageId: "tappa-che-non-esiste",
        },
      ],
    };

    const { action } = proposePendingAction({
      userId: "user-a",
      instanceId: INSTANCE_A,
      proposedBy: "user-a",
      appId: "trips",
      chatId: CHAT_A,
      turnId: "turn-rollback",
      actionType: TRIPS_ITINERARY_ACTION,
      payload,
    }, { database: h.hitlDb });

    const res = await h.confirm(action.id, "user-b", payload);
    expect(res.status).toBe(404);
    expect(res.body.message).toContain("non trovata");
    // Il piano è UN'azione: l'errore dice quale proposta ricaricare (resta pending).
    expect(res.body.failedActionId).toBe(action.id);

    // Il giorno creato dal primo passo è stato rollbackato con tutto il resto.
    expect(service.listDays(INSTANCE_A)).toEqual([]);
    expect(service.listStages(INSTANCE_A)).toEqual([]);
    // La proposta non è stata confermata: si può ancora scartare o correggere.
    const pending = h.sqlite
      .query("SELECT status FROM pending_actions WHERE id = ?")
      .get(action.id) as { status: string };
    expect(pending.status).toBe("pending");
  });

  test("commit transazionale: un piano che tocca due viaggi non passa (gli id di un'altra istanza non esistono)", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const dayA = service.createDay(INSTANCE_A, { title: "Giorno A" });
    const dayB = service.createDay(INSTANCE_B, { title: "Giorno B" });

    const payload: TripsItineraryPayload = {
      summary: "Tappa in due giorni di viaggi diversi",
      operations: [
        {
          op: "add_trip_stage",
          label: "+ Tappa: «Buona»",
          dayId: dayA.id,
          activityTitle: "Buona",
        },
        {
          op: "add_trip_stage",
          label: "+ Tappa: «Intrusa»",
          dayId: dayB.id,
          activityTitle: "Intrusa",
        },
      ],
    };
    const { action } = proposePendingAction({
      userId: "user-a",
      instanceId: INSTANCE_A,
      proposedBy: "user-a",
      appId: "trips",
      chatId: CHAT_A,
      turnId: "turn-cross",
      actionType: TRIPS_ITINERARY_ACTION,
      payload,
    }, { database: h.hitlDb });

    const res = await h.confirm(action.id, "user-b", payload);
    expect(res.status).toBe(404);
    expect(service.listStages(INSTANCE_A)).toHaveLength(0);
    expect(service.listStages(INSTANCE_B)).toHaveLength(0);
  });

  test("schema del payload: rifiuta piani vuoti, operazioni ignote e campi obbligatori mancanti", () => {
    const check = (payload: unknown) => Value.Check(TripsItineraryPayloadSchema, payload);

    expect(check({ summary: "ok", operations: [{ op: "create_day", title: "Giorno 1" }] })).toBe(true);
    expect(check({ summary: "ok", operations: [{ op: "add_trip_stage", dayId: "d", activityTitle: "T" }] })).toBe(true);
    expect(check({ summary: "ok", operations: [] })).toBe(false);
    expect(check({ summary: "ok", operations: [{ op: "explode" }] })).toBe(false);
    expect(check({ summary: "ok", operations: [{ op: "create_day" }] })).toBe(false);
    expect(check({ operations: [{ op: "create_day", title: "Giorno 1" }] })).toBe(false);
  });

  test("dedupe: la stessa proposta due volte nello stesso turno è una card sola", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });

    const first = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Colosseo",
      locationAddress: "Colosseo",
    });
    const second = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Colosseo",
      locationAddress: "Colosseo",
    });
    expect(second.createdActionId).toBe(first.createdActionId);
    expect(h.emitted).toHaveLength(1);

    // In un turno nuovo la stessa proposta è una card nuova (l'utente può volere due tappe).
    h.turn("turn-2");
    const third = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Colosseo",
      locationAddress: "Colosseo",
    });
    expect(third.createdActionId).not.toBe(first.createdActionId);
  });

  test("l'handler rifiuta un payload manomesso alla conferma (400), senza scrivere", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });

    const result = await h.call("create_day", { title: "Giorno 2" });
    const payload = payloadOf(h, result.createdActionId);

    const tampered = await h.confirm(result.createdActionId, "user-b", {
      ...payload,
      operations: [{ op: "delete_trip_day", dayId: day.id, label: "?" }, { op: "boom" }],
    });
    expect(tampered.status).toBe(400);
    expect(service.listDays(INSTANCE_A).map((d) => d.title)).toEqual(["Giorno 1"]);
  });

  test("createTripsHitlHandlers: un handler solo, con dedupe e commit sincrono", () => {
    const service = createTripsService();
    const handlers = createTripsHitlHandlers({ service });
    expect(Object.keys(handlers)).toEqual([TRIPS_ITINERARY_ACTION]);
    const handler = handlers[TRIPS_ITINERARY_ACTION]!;
    expect(handler.plan).toBeUndefined();
    expect(handler.computeDedupeKey).toBeDefined();
    const payload: TripsItineraryPayload = {
      summary: "x",
      operations: [{ op: "create_day", label: "+ Giorno", title: "Giorno 1" }],
    };
    const key = handler.computeDedupeKey!(payload);
    expect(key).toBe(handler.computeDedupeKey!({ ...payload, summary: "altro testo" }));
    // La `label` non entra nell'identità del piano.
    expect(key).toBe(
      handler.computeDedupeKey!({
        summary: "x",
        operations: [{ op: "create_day", label: "etichetta diversa", title: "Giorno 1" }],
      }),
    );
    // `commit` è sincrono: una funzione dichiarata `async` non sarebbe assegnabile al tipo.
    expect(typeof handler.commit).toBe("function");
    expect(handler.commit.constructor.name).toBe("Function");
  });
});

// ---------------------------------------------------------------------------
// Delega: «dove mangio in via X?»
// ---------------------------------------------------------------------------

function fakeAgySource(): string {
  return [
    'import fs from "node:fs";',
    'import path from "node:path";',
    "const args = process.argv.slice(2);",
    'const promptIndex = args.indexOf("-p");',
    'const prompt = promptIndex >= 0 ? args[promptIndex + 1] ?? "" : "";',
    'const reportRel = /slaves\\/[0-9a-f-]{36}\\.md/.exec(prompt)?.[0] ?? "";',
    'const reportPath = reportRel ? path.resolve(process.cwd(), reportRel) : "";',
    'if (!reportPath) { console.error("fake agy: il prompt non nomina il report"); process.exit(9); }',
    "fs.mkdirSync(path.dirname(reportPath), { recursive: true });",
    "fs.writeFileSync(reportPath, [",
    '  "# Dove mangio a Tropea",',
    '  "",',
    '  "```yaml",',
    '  "- nome: Trattoria da Nino",',
    '  "  voto: 4.6",',
    '  "  indirizzo: Via Roma 12, Tropea",',
    '  "- nome: Osteria del Pesce",',
    '  "  voto: 4.3",',
    '  "  indirizzo: Via Marina 3, Tropea",',
    '  "```",',
    '  "",',
    '  "FINE REPORT",',
    '].join("\\n"));',
    "process.exit(0);",
  ].join("\n");
}

interface DelegationHarness {
  h: Harness;
  slaveService: SlaveService;
  appWithSlaves: ReturnType<typeof withSlaveTools>;
  launches: Array<{ command: string; args: string[]; cwd: string }>;
  tools: (name: string) => CustomToolDefinition;
}

async function createDelegationHarness(): Promise<DelegationHarness> {
  const h = createHarness();
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-trips-agy-"));
  const fakeBin = path.join(binDir, "agy");
  fs.writeFileSync(fakeBin, fakeAgySource(), "utf8");
  cleanups.push(() => fs.rmSync(binDir, { recursive: true, force: true }));

  const launches: Array<{ command: string; args: string[]; cwd: string }> = [];
  const children: ChildProcess[] = [];
  const agyLauncher: AgyLauncher = (command, args, opts) => {
    launches.push({ command, args, cwd: opts.cwd });
    const child = spawnInOwnGroup(process.execPath, [command, ...args], {
      cwd: opts.cwd,
      stdio: "pipe",
    });
    children.push(child);
    return child;
  };

  const sessionFactory: SessionFactory = async (input) =>
    new FakeAgentSession({
      activeToolNames: input.allowedToolNames,
      events: [fakeTextDeltaEvent("ok")],
      onPrompt: async () => {},
    });

  const sessionHost = new PiSessionHost({
    dataDir: h.dataDir,
    agentDir: path.join(h.dataDir, "pi-home"),
    sandboxDir: path.join(h.dataDir, "sandbox"),
    turnTimeoutMs: 5_000,
    sessionFactory,
  });
  cleanups.push(() => sessionHost.disposeAll());
  cleanups.push(async () => {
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
  });

  const slaveService = new SlaveService({
    db: h.db as unknown as ConstructorParameters<typeof SlaveService>[0]["db"],
    sessionHost,
    getApp: (appId) => (appId === "trips" ? h.appDef : undefined),
    dataDir: h.dataDir,
    agyBin: fakeBin,
    agyLauncher,
  });
  cleanups.push(() => slaveService.disposeAll());

  const appWithSlaves = withSlaveTools(h.appDef, { service: slaveService });

  const tools = (name: string): CustomToolDefinition => {
    const list = appWithSlaves.agents.planner!.createTools(h.ctx());
    const tool = list.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`tool "${name}" non montato sul Pianificatore (con slave)`);
    return tool;
  };

  return { h, slaveService, appWithSlaves, launches, tools };
}

async function runTool(tool: CustomToolDefinition, params: unknown): Promise<string> {
  const runner = tool as unknown as {
    execute: (id: string, p: unknown) => Promise<{ content?: Array<{ text?: string }> }>;
  };
  const result = await runner.execute("call-test", params);
  return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
}

/** Le voci del blocco YAML leggero del report: quello che il Pianificatore deve leggere. */
function parseReportYaml(report: string): Array<{ nome: string; voto?: number; indirizzo?: string }> {
  const block = /```yaml\n([\s\S]*?)```/.exec(report)?.[1] ?? "";
  const entries: Array<{ nome: string; voto?: number; indirizzo?: string }> = [];
  for (const line of block.split("\n")) {
    const name = /^\s*-\s*nome:\s*(.+)$/.exec(line);
    if (name) {
      entries.push({ nome: name[1]!.trim() });
      continue;
    }
    const current = entries[entries.length - 1];
    if (!current) continue;
    const vote = /^\s+voto:\s*([\d.]+)$/.exec(line);
    if (vote) current.voto = Number(vote[1]);
    const address = /^\s+indirizzo:\s*(.+)$/.exec(line);
    if (address) current.indirizzo = address[1]!.trim();
  }
  return entries;
}

describe("Pianificatore: delega a uno slave agy per «dove mangio in via X?»", () => {
  test("slaveTools monta i tool slave sul Pianificatore (e solo su chi li dichiara)", () => {
    const appWithSlaves = withSlaveTools(tripsBackendApp, {
      service: {} as SlaveService,
    });
    const planner = appWithSlaves.agents.planner!;
    expect((planner as { toolNames?: string[] }).toolNames).toContain("slave_spawn");
    expect((planner as { toolNames?: string[] }).toolNames).toContain("slave_wait");
    expect((planner as { toolNames?: string[] }).toolNames).toContain("slave_show");
    // I tool del plugin restano dove sono, senza i vecchi tool Places (ticket 249):
    // enrich_places/geocode_place/google_maps_place sono tool del Core, per tutti.
    expect((planner as { toolNames?: string[] }).toolNames).toContain("add_trip_stage");
    expect((planner as { toolNames?: string[] }).toolNames).not.toContain("search_places");
    expect((planner as { toolNames?: string[] }).toolNames).not.toContain("find_nearby_places");
    // Senza la dichiarazione nessun tool slave viene montato.
    const withoutSlaves = withSlaveTools(
      {
        ...tripsBackendApp,
        agents: {
          planner: { ...tripsBackendApp.agents.planner!, policy: undefined },
        },
      },
      { service: {} as SlaveService },
    );
    expect((withoutSlaves.agents.planner as { toolNames?: string[] }).toolNames).not.toContain(
      "slave_spawn",
    );
  });

  test("spawn agy effort low → attesa → report YAML → schede Google Maps → proposte → conferma", async () => {
    const { h, launches, tools } = await createDelegationHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1", zones: "Tropea" });

    // 1. Il Pianificatore delega: agent agy, effort basso, brief con il blocco YAML richiesto.
    const spawnText = await runTool(tools("slave_spawn"), {
      name: "dove-mangio",
      agent: "agy",
      effort: "low",
      brief:
        "Trova 3 posti dove mangiare bene a Tropea, in via Roma e dintorni. " +
        "Chiudi il report con un blocco YAML leggero: una voce per posto con nome, voto, indirizzo.",
    });
    expect(spawnText).toContain('Slave "dove-mangio"');

    // 2. Il processo agy parte nel workspace del viaggio con i flag del CLI.
    await waitFor(() => launches.length === 1);
    const launch = launches[0]!;
    expect(path.basename(launch.command)).toBe("agy");
    expect(launch.cwd).toBe(path.join(h.dataDir, "workspaces", INSTANCE_A));
    expect(launch.args.slice(0, 4)).toEqual([
      "--dangerously-skip-permissions",
      "--effort",
      "low",
      "-p",
    ]);

    // 3. Aspetta il risveglio (non un loop: una `slave_wait`) e legge il report.
    const wake = await runTool(tools("slave_wait"), { name: "dove-mangio", timeout_ms: 10_000 });
    expect(wake).toContain("dove-mangio");
    const show = await runTool(tools("slave_show"), { name: "dove-mangio" });
    expect(show).toContain("agent agy, effort low");
    expect(show).toContain("Trattoria da Nino");
    expect(show).toContain("Osteria del Pesce");

    // 4. Dal report il Pianificatore prende i nomi e ne fa le schede con google_maps_place
    // (tool del Core, qui simulato): coordinate esatte, place_id, indirizzo.
    const recommendations = parseReportYaml(show);
    expect(recommendations).toEqual([
      { nome: "Trattoria da Nino", voto: 4.6, indirizzo: "Via Roma 12, Tropea" },
      { nome: "Osteria del Pesce", voto: 4.3, indirizzo: "Via Marina 3, Tropea" },
    ]);
    const schede: Record<string, { placeId: string; lat: number; lng: number; address: string }> = {
      "Trattoria da Nino": {
        placeId: "ChIJ-trattoria",
        lat: 38.6752,
        lng: 15.8992,
        address: "Via Roma 12, Tropea",
      },
      "Osteria del Pesce": {
        placeId: "ChIJ-osteria",
        lat: 38.6763,
        lng: 15.9001,
        address: "Via Marina 3, Tropea",
      },
    };

    const actionIds: string[] = [];
    for (const recommendation of recommendations) {
      const scheda = schede[recommendation.nome]!;
      const proposed = await h.call("add_trip_stage", {
        dayId: day.id,
        activityTitle: recommendation.nome,
        locationAddress: scheda.address,
        placeId: scheda.placeId,
        lat: scheda.lat,
        lng: scheda.lng,
        timeSlot: "20:00",
        description: `Consigliato dallo slave: voto ${recommendation.voto}.`,
      });
      expect(proposed.status).toBe("pending_user_confirmation");
      actionIds.push(proposed.createdActionId);
    }
    expect(actionIds).toHaveLength(2);
    // Nessuna ricerca Places/Nominatim dai tool di modifica: i dati li porta la scheda.
    expect(h.calls.some((call) => call.url.includes("places.googleapis.com"))).toBe(false);

    // 5. Ogni tappa proposta porta il link a Google Maps e le coordinate della scheda.
    const firstPayload = payloadOf(h, actionIds[0]!);
    const firstOp = firstPayload.operations[0]!;
    if (firstOp.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(firstOp).toMatchObject({ lat: 38.6752, lng: 15.8992, locationAddress: "Via Roma 12, Tropea" });
    expect(firstOp.mapsUrl).toContain("query_place_id=ChIJ-trattoria");

    // 6. La conferma di un altro membro fa entrare le tappe nel viaggio, per tutti.
    for (const actionId of actionIds) await proposeAndConfirm(h, actionId);
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.map((stage) => stage.activityTitle)).toEqual([
      "Trattoria da Nino",
      "Osteria del Pesce",
    ]);
    expect(stages.every((stage) => stage.lat !== null && stage.lng !== null)).toBe(true);
  });
});

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}
