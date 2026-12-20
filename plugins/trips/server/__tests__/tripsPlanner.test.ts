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
import { createPlacesClient, type PlacesClient } from "@core/places";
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
  resetSharedPlacesClient,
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
 * - i **tool di lettura** con un Places finto (fetch iniettato nel client vero del Core),
 *   meteo e Wikipedia finti;
 * - le **proposte HITL**: il tool propone, un altro membro del viaggio conferma dalla
 *   rotta `/api/actions/:id/confirm`, e solo allora il commit scrive nel DB — con rollback
 *   di tutto il piano se un passo non regge;
 * - il **giro di delega**: il Pianificatore spawna uno slave `agy` (finto processo) con
 *   `effort: "low"`, aspetta il risveglio, legge il report YAML, geocodifica i nomi con
 *   `search_places` e propone le tappe.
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
  resetSharedPlacesClient();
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
// Servizi finti: Places, meteo, Wikipedia
// ---------------------------------------------------------------------------

interface FakePlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  /** Sottostringa (minuscola) che fa scattare il match nella query. */
  match: string;
  kind?: string;
  hours?: string[];
}

const PLACES: FakePlace[] = [
  {
    id: "place-colosseo",
    name: "Colosseo",
    address: "Piazza del Colosseo 1, Roma",
    lat: 41.8902,
    lng: 12.4922,
    match: "colosseo",
    kind: "tourist_attraction",
    hours: ["lunedì: 09:00–19:00", "martedì: 09:00–19:00"],
  },
  {
    id: "place-tropea",
    name: "Tropea",
    address: "Tropea, Vibo Valentia",
    lat: 38.6757,
    lng: 15.8997,
    match: "tropea",
    kind: "locality",
  },
  {
    id: "place-trattoria",
    name: "Trattoria da Nino",
    address: "Via Roma 12, Tropea",
    lat: 38.6752,
    lng: 15.8992,
    match: "trattoria da nino",
    kind: "restaurant",
    hours: ["mercoledì: 12:30–15:00, 19:30–23:00"],
  },
  {
    id: "place-osteria",
    name: "Osteria del Pesce",
    address: "Via Marina 3, Tropea",
    lat: 38.6763,
    lng: 15.9001,
    match: "osteria del pesce",
    kind: "restaurant",
  },
  {
    id: "place-porto",
    name: "Porto di Tropea",
    address: "Via Marina 1, Tropea",
    lat: 38.6771,
    lng: 15.9008,
    match: "porto di tropea",
    kind: "parking",
  },
];

interface RecordedCall {
  url: string;
  body: Record<string, unknown> | null;
  mask: string | null;
}

function placePayload(place: FakePlace) {
  return {
    id: place.id,
    displayName: { text: place.name },
    formattedAddress: place.address,
    location: { latitude: place.lat, longitude: place.lng },
    primaryType: place.kind ?? null,
    ...(place.hours ? { regularOpeningHours: { weekdayDescriptions: place.hours } } : {}),
    googleMapsUri: `https://maps.google.com/?cid=${place.id}`,
  };
}

/**
 * Un solo `fetch` finto per tutte le sorgenti esterne (Places, open-meteo, Wikipedia):
 * registra le chiamate e non apre mai un socket.
 */
function createFakeFetch() {
  const calls: RecordedCall[] = [];

  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const mask =
      init?.headers instanceof Headers
        ? init.headers.get("X-Goog-FieldMask")
        : ((init?.headers as Record<string, string> | undefined)?.["X-Goog-FieldMask"] ?? null);
    calls.push({ url, body, mask });

    if (url.includes("places.googleapis.com")) {
      const method = url.endsWith(":searchNearby") ? "searchNearby" : "searchText";
      const query = String(body?.textQuery ?? "").toLowerCase();
      let found: FakePlace[];
      if (method === "searchNearby") {
        const types = Array.isArray(body?.includedTypes) ? (body!.includedTypes as string[]) : [];
        found = PLACES.filter((place) => place.kind && types.includes(place.kind));
      } else {
        // Match più lungo prima: «Trattoria da Nino» non deve finire su «Tropea».
        const matched = PLACES.filter((place) => query.includes(place.match)).sort(
          (a, b) => b.match.length - a.match.length,
        );
        found = matched.slice(0, 1);
      }
      return new Response(JSON.stringify({ places: found.map(placePayload) }), {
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
  places: PlacesClient;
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
  apiKey?: string;
  maxGeocodeLookups?: number;
  dailyCap?: number;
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
  const places = createPlacesClient({
    apiKey: options.apiKey ?? "test-maps-demo-key",
    dailyCap: options.dailyCap ?? 100,
    fetchImpl: fake.fetchImpl,
  });

  const appDef = createTripsBackendApp({
    db: db as unknown as TripsDatabase,
    dataDir,
    places,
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
    places,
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
      "search_places",
      "find_nearby_places",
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
    // …e i due tool di routing/TSP **non** esistono più.
    expect(TRIPS_TOOL_NAMES).not.toContain("calculate_route");
    expect(TRIPS_TOOL_NAMES).not.toContain("optimize_day_route");

    // L'handler HITL unico per l'itinerario è dichiarato.
    expect(tripsBackendApp.hitlHandlers[TRIPS_ITINERARY_ACTION]).toBeDefined();
    expect(Object.keys(tripsBackendApp.hitlHandlers)).toEqual([TRIPS_ITINERARY_ACTION]);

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
    expect(PLANNER_SYSTEM_PROMPT).toContain("search_places");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Google Maps");
    expect(PLANNER_SYSTEM_PROMPT).toContain("calculate_route");
    expect(PLANNER_SYSTEM_PROMPT.toLowerCase()).toContain("proponi, non imporre");
    // «proposte», non «fatto»: il Pianificatore non promette scritture immediate.
    expect(PLANNER_SYSTEM_PROMPT).toContain("pending_user_confirmation");
    expect(PLANNER_SYSTEM_PROMPT).toContain("riepilogo breve");
  });

  test("il system prompt usa PlacesCarousel/PlaceCard per gli elenchi di posti", () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain("PlacesCarousel");
    expect(PLANNER_SYSTEM_PROMPT).toContain("PlaceCard(");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Giorno 1|Giorno 2");
    expect(PLANNER_SYSTEM_PROMPT).toContain("nome, voto (numero");
    expect(PLANNER_SYSTEM_PROMPT).toContain("voto, prezzo e orari solo se verificati");
    expect(PLANNER_SYSTEM_PROMPT).toContain("/api/places/photo");
  });

  test("il system prompt non fa saltare il carosello: coordinate 0, ripiego web e link Google Maps", () => {
    // Le coordinate non sono un prerequisito del widget.
    expect(PLANNER_SYSTEM_PROMPT).toContain("lat=0");
    expect(PLANNER_SYSTEM_PROMPT).toContain("lng=0");
    expect(PLANNER_SYSTEM_PROMPT).toContain("Non saltare mai il widget");
    expect(PLANNER_SYSTEM_PROMPT).toContain("indirizzo completo (con città)");
    // Se Places è a secco: ricerca web e carosello lo stesso.
    expect(PLANNER_SYSTEM_PROMPT).toContain("web_search");
    expect(PLANNER_SYSTEM_PROMPT).toContain(
      "https://www.google.com/maps/search/?api=1&query=<nome+indirizzo>",
    );
    // Le foto arrivano da nome+indirizzo, non da Places.
    expect(PLANNER_SYSTEM_PROMPT).toContain("nome + indirizzo");
    expect(PLANNER_SYSTEM_PROMPT).not.toContain("senza quota Places non ho coordinate");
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
    expect(first.stages[0].mapsUrl).toContain("https://www.google.com/maps/search/?api=1");
    expect(first.stages[0].mapsUrl).toContain("query=41.8902,12.4922");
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

  test("search_places: Places del Core con fetch finto, nomi/indirizzi/coordinate/orari e link Maps", async () => {
    const h = createHarness();
    const result = await h.call("search_places", {
      query: "Trattoria da Nino, Tropea",
      nearLat: 38.6757,
      nearLng: 15.8997,
    });

    expect(result.count).toBe(1);
    const place = result.results[0];
    expect(place).toMatchObject({
      name: "Trattoria da Nino",
      address: "Via Roma 12, Tropea",
      placeId: "place-trattoria",
      lat: 38.6752,
      lng: 15.8992,
    });
    expect(place.openingHours).toEqual(["mercoledì: 12:30–15:00, 19:30–23:00"]);
    expect(place.mapsUrl).toContain("query_place_id=place-trattoria");
    // Niente voto: la maschera dei campi del Core non lo chiede (UGC fuori dalla Demo Key).
    expect(place.rating).toBeUndefined();
    const call = h.calls.find((entry) => entry.url.includes("places.googleapis.com"));
    expect(call?.url).toContain("places:searchText");
    expect(call?.body).toMatchObject({ textQuery: "Trattoria da Nino, Tropea", pageSize: 5, languageCode: "it" });
    expect(call?.mask).not.toContain("rating");
    expect(call?.mask).not.toContain("userRatingCount");
    expect(call?.body?.locationBias).toMatchObject({
      circle: { center: { latitude: 38.6757, longitude: 15.8997 } },
    });
  });

  test("search_places senza chiave Google: errore tipizzato, nessuna rete", async () => {
    const h = createHarness({ apiKey: "" });
    const result = await h.call("search_places", { query: "Colosseo" });
    expect(result.status).toBe("error");
    expect(result.code).toBe("MISSING_API_KEY");
    expect(result.message).toContain("GOOGLE_MAPS_API_KEY");
    // Il messaggio di quota dice all'agente cosa fare: web_search + PlacesCarousel
    // con coordinate 0 e link Google Maps per nome+indirizzo.
    expect(result.hint).toContain("web_search");
    expect(result.hint).toContain("PlacesCarousel");
    expect(result.hint).toContain("lat=0");
    expect(result.hint).toContain("lng=0");
    expect(result.hint).toContain("https://www.google.com/maps/search/?api=1&query=");
    expect(h.calls.length).toBe(0);

    // E il freno giornaliero del Core risponde prima di Google.
    const limited = createHarness({ dailyCap: 2 });
    await limited.call("search_places", { query: "Colosseo" });
    await limited.call("search_places", { query: "Tropea" });
    const capped = await limited.call("search_places", { query: "Porto di Tropea" });
    expect(capped.code).toBe("DAILY_CAP_REACHED");
    expect(capped.hint).toContain("web_search");
    expect(limited.calls.length).toBe(2);

    // Anche find_nearby_places suggerisce il ripiego.
    const nearby = await limited.call("find_nearby_places", {
      lat: 38.6757,
      lng: 15.8997,
      includedTypes: ["restaurant"],
    });
    expect(nearby.code).toBe("DAILY_CAP_REACHED");
    expect(nearby.hint).toContain("PlacesCarousel");
  });

  test("find_nearby_places: con testo usa searchText sulla zona, con i tipi usa searchNearby", async () => {
    const h = createHarness();
    const byText = await h.call("find_nearby_places", {
      lat: 38.6757,
      lng: 15.8997,
      query: "Osteria del Pesce",
      radiusMeters: 800,
    });
    expect(byText.count).toBe(1);
    expect(byText.results[0].name).toBe("Osteria del Pesce");
    expect(byText.radiusMeters).toBe(800);
    const textCall = h.calls.find((entry) => entry.url.includes("places:searchText"));
    expect(textCall?.body).toMatchObject({
      textQuery: "Osteria del Pesce",
      locationBias: { circle: { center: { latitude: 38.6757, longitude: 15.8997 }, radius: 800 } },
    });

    const byType = await h.call("find_nearby_places", {
      lat: 38.6757,
      lng: 15.8997,
      includedTypes: ["restaurant"],
      maxResults: 3,
    });
    expect(byType.count).toBe(2);
    expect(byType.results.map((place: any) => place.name)).toEqual([
      "Trattoria da Nino",
      "Osteria del Pesce",
    ]);
    const nearbyCall = h.calls.find((entry) => entry.url.includes("places:searchNearby"));
    expect(nearbyCall?.body).toMatchObject({
      maxResultCount: 3,
      includedTypes: ["restaurant"],
      locationRestriction: {
        circle: { center: { latitude: 38.6757, longitude: 15.8997 }, radius: 1500 },
      },
    });

    const missing = await h.call("find_nearby_places", { lat: 38.6757, lng: 15.8997 });
    expect(missing.status).toBe("error");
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

    const result = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Cena sul mare",
      locationAddress: "Trattoria da Nino, Tropea",
      timeSlot: "20:30",
      description: "Pesce fresco sul porto",
    });

    expect(result.status).toBe("pending_user_confirmation");
    expect(result.actionType).toBe(TRIPS_ITINERARY_ACTION);
    // NIENTE è stato scritto nel DB prima della conferma.
    expect(service.listStages(INSTANCE_A, day.id)).toEqual([]);
    expect(h.emitted.length).toBe(1);

    const payload = payloadOf(h, result.createdActionId);
    expect(payload.summary).toContain("Cena sul mare");
    expect(payload.operations).toHaveLength(1);
    const op = payload.operations[0]!;
    expect(op.op).toBe("add_trip_stage");
    expect(op.label).toContain("«Cena sul mare»");
    expect(op.label).toContain("20:30");
    if (op.op !== "add_trip_stage") throw new Error("op sbagliata");
    // Geocodificata con Places: coordinate vere, indirizzo dal risultato, link a Google Maps.
    expect(op).toMatchObject({
      dayId: day.id,
      lat: 38.6752,
      lng: 15.8992,
      locationAddress: "Via Roma 12, Tropea",
    });
    expect(op.mapsUrl).toContain("https://www.google.com/maps/search/?api=1");
    expect(op.mapsUrl).toContain("query=38.6752,15.8992");
    expect(op.mapsUrl).toContain("query_place_id=place-trattoria");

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
      locationAddress: "Via Roma 12, Tropea",
    });

    // Confermare di nuovo è un replay idempotente, non una seconda tappa.
    const replay = await h.confirm(result.createdActionId, "user-b", payload);
    expect(replay.status).toBe(200);
    expect(service.listStages(INSTANCE_A, day.id)).toHaveLength(1);
  });

  test("add_trip_stage con coordinate esplicite non chiama Places; senza risultati propone senza coordinate", async () => {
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

    const unknown = await h.call("add_trip_stage", {
      dayId: day.id,
      activityTitle: "Museo Immaginario",
      locationAddress: "Museo Immaginario",
    });
    expect(h.calls.length).toBe(1);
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

    // update_trip_stage: cambiando l'indirizzo si ri-geocodifica
    const before = h.calls.length;
    const updatedStage = await h.call("update_trip_stage", {
      stageId: stage.id,
      locationAddress: "Colosseo, Roma",
      timeSlot: "10:00",
    });
    expect(h.calls.length).toBe(before + 1);
    const updOp = payloadOf(h, updatedStage.createdActionId).operations[0]!;
    if (updOp.op !== "update_trip_stage") throw new Error("op sbagliata");
    expect(updOp).toMatchObject({ lat: 41.8902, lng: 12.4922, locationAddress: "Piazza del Colosseo 1, Roma" });
    await proposeAndConfirm(h, updatedStage.createdActionId);
    expect(service.listStages(INSTANCE_A, day1.id)[0]).toMatchObject({
      lat: 41.8902,
      lng: 12.4922,
      timeSlot: "10:00",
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

  test("initialize_day_geography: l'ancora del giorno arriva da Places e finisce nel DB alla conferma", async () => {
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
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
    });
    expect(op.label).toContain("Ancora");
    await proposeAndConfirm(h, result.createdActionId);
    expect(service.listDays(INSTANCE_A)[0]).toMatchObject({
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
    });

    const missing = await h.call("initialize_day_geography", {
      dayId: day.id,
      locationName: "Atlantide",
    });
    expect(missing.status).toBe("error");
    expect(missing.message).toContain("Atlantide");
  });

  test("fix_geocoding_for_day: corregge le tappe del giorno, dichiara quelle che non trova", async () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, {
      title: "Giorno 3",
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
    });
    const wrong = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Visita al Colosseo",
      locationAddress: "Colosseo",
      lat: 5.1, // coordinate sbagliate (equatore)
      lng: 5.1,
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
    expect(result.geocoding).toBeUndefined();
    const ops = payloadOf(h, result.createdActionId).operations;
    expect(ops).toHaveLength(2);
    for (const op of ops) expect(op.op).toBe("update_trip_stage");
    const fixColosseo = ops.find((op) => op.op === "update_trip_stage" && op.stageId === wrong.id);
    expect(fixColosseo).toMatchObject({ lat: 41.8902, lng: 12.4922 });
    const fixOsteria = ops.find((op) => op.op === "update_trip_stage" && op.stageId === osteria.id);
    expect(fixOsteria).toMatchObject({ lat: 38.6763, lng: 15.9001 });
    if (fixOsteria && fixOsteria.op === "update_trip_stage") {
      expect(fixOsteria.mapsUrl).toContain("query_place_id=place-osteria");
    }
    // La tappa introvabile resta com'era.
    expect(ops.some((op) => op.op === "update_trip_stage" && op.stageId === lost.id)).toBe(false);

    await proposeAndConfirm(h, result.createdActionId);
    const stages = service.listStages(INSTANCE_A, day.id);
    expect(stages.find((s) => s.id === wrong.id)).toMatchObject({ lat: 41.8902, lng: 12.4922 });
    expect(stages.find((s) => s.id === lost.id)).toMatchObject({ lat: null, lng: null });
  });

  test("generate_full_itinerary: giorni+tappe in una proposta, dayKey risolti al commit, tetto di geocodifica", async () => {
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
            { activityTitle: "Colosseo", timeSlot: "09:00", locationAddress: "Colosseo, Roma" },
            { activityTitle: "Museo Immaginario", locationAddress: "Museo Immaginario" },
          ],
        },
        {
          title: "Giorno 2",
          stages: [
            { activityTitle: "Pranzo", locationAddress: "Trattoria da Nino, Tropea", timeSlot: "13:00" },
          ],
        },
      ],
    });

    expect(result.status).toBe("pending_user_confirmation");
    // 2 giorni + 3 tappe: i 120 passi sono un tetto, questa proposta sta larga.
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
    expect(firstDay).toMatchObject({ key: "g1", title: "Giorno 1", anchorAddress: "Tropea, Vibo Valentia" });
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
    // Il dettaglio della geocodifica mancata sta nel risultato del tool, non nella card.
    expect(result.geocoding).toMatchObject({ geocodedStages: 2, totalStages: 3 });
    expect(result.geocoding.ungeocoded).toEqual(["Giorno 1 · Museo Immaginario"]);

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

    // Tetto di geocodifica: con 2 ricerche disponibili, il resto resta senza coordinate
    // (e lo si dice), invece di bruciare la quota giornaliera della Demo Key.
    const small = createHarness({ maxGeocodeLookups: 2 });
    const smallService = createTripsService({ db: small.db, dataDir: small.dataDir });
    smallService.createDay(INSTANCE_A, { title: "Base" });
    const budgeted = await small.call("generate_full_itinerary", {
      itinerary: [
        {
          title: "Giorno 1",
          stages: [
            { activityTitle: "A", locationAddress: "Colosseo" },
            { activityTitle: "B", locationAddress: "Tropea" },
            { activityTitle: "C", locationAddress: "Osteria del Pesce" },
            { activityTitle: "D", locationAddress: "Trattoria da Nino" },
          ],
        },
      ],
    });
    expect(budgeted.geocoding.geocodedStages).toBe(2);
    expect(budgeted.geocoding.ungeocoded).toHaveLength(2);
    expect(small.calls.filter((c) => c.url.includes("places.googleapis.com"))).toHaveLength(2);
    expect(DEFAULT_MAX_GEOCODE_LOOKUPS).toBe(25);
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

    // E oltre i 120 passi totali (7 giorni × 15 tappe = 112 + 7 = 119 passa; 8 × 15 = 128 no).
    const big = Array.from({ length: 9 }, (_, index) => ({
      title: `Giorno ${index + 1}`,
      stages: Array.from({ length: 14 }, () => ({ activityTitle: "Tappa" })),
    }));
    const tooBig = await h.call("generate_full_itinerary", { itinerary: big });
    expect(tooBig.status).toBe("error");
    expect(tooBig.message).toContain("120");
    expect(tooBig.message).toContain("dividere");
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
    // I tool del plugin restano dove sono.
    expect((planner as { toolNames?: string[] }).toolNames).toContain("search_places");
    expect((planner as { toolNames?: string[] }).toolNames).toContain("add_trip_stage");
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

  test("spawn agy effort low → attesa → report YAML → search_places → proposte → conferma", async () => {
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

    // 4. Dal report il Pianificatore prende i nomi e li geocodifica con search_places.
    const recommendations = parseReportYaml(show);
    expect(recommendations).toEqual([
      { nome: "Trattoria da Nino", voto: 4.6, indirizzo: "Via Roma 12, Tropea" },
      { nome: "Osteria del Pesce", voto: 4.3, indirizzo: "Via Marina 3, Tropea" },
    ]);

    const actionIds: string[] = [];
    for (const recommendation of recommendations) {
      const found = await h.call("search_places", {
        query: `${recommendation.nome}, Tropea`,
        nearLat: 38.6757,
        nearLng: 15.8997,
      });
      expect(found.count).toBe(1);
      const place = found.results[0];
      expect(place.name).toBe(recommendation.nome);

      const proposed = await h.call("add_trip_stage", {
        dayId: day.id,
        activityTitle: recommendation.nome,
        // Il nome del report, non l'indirizzo: la geocodifica (e il place_id) la dà Places.
        locationAddress: recommendation.nome,
        timeSlot: "20:00",
        description: `Consigliato dallo slave: voto ${recommendation.voto}.`,
      });
      expect(proposed.status).toBe("pending_user_confirmation");
      actionIds.push(proposed.createdActionId);
    }
    expect(actionIds).toHaveLength(2);

    // 5. Ogni tappa proposta porta il link a Google Maps e le coordinate di Places.
    const firstPayload = payloadOf(h, actionIds[0]!);
    const firstOp = firstPayload.operations[0]!;
    if (firstOp.op !== "add_trip_stage") throw new Error("op sbagliata");
    expect(firstOp).toMatchObject({ lat: 38.6752, lng: 15.8992, locationAddress: "Via Roma 12, Tropea" });
    expect(firstOp.mapsUrl).toContain("query_place_id=place-trattoria");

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
