import path from "node:path";
import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import type { HitlDatabase } from "@core/hitl/propose";
import {
  createInstanceResolver,
  type InstanceResolver,
} from "@core/instances";
import type { NominatimClient } from "@core/places";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { tripsCapabilities } from "../capabilities";
import { createTripsHitlHandlers } from "./hitlHandlers";
import type { FetchLike } from "./lookups";
import { PLANNER_SYSTEM_PROMPT } from "./prompt";
import { mountTripsRoutes } from "./routes";
import { tripsSchema } from "./schema";
import { createTripsTools, TRIPS_TOOL_LABELS, TRIPS_TOOL_NAMES } from "./tools";
import {
  createTripsService,
  nominatimGeocode,
  type TripsDatabase,
} from "./tripsService";

/**
 * Plugin Viaggi (ticket 177): il dominio di Viaggetto dentro FuegoLAB.
 *
 * Il viaggio **è l'istanza** del Core: nessuna tabella `trips`, nessuna istanza di default
 * (la crea l'utente col «+» dal rail). Qui vive solo ciò che sta dentro un viaggio —
 * giorni, tappe, documenti — con rotte `/api/trips/*` scoped sull'istanza.
 *
 * Come gli altri plugin espone **dichiarazione** (`tripsBackendApp`, senza db) + **factory**
 * (`createTripsBackendApp({ db, resolveInstance })`): il core passa lo scoped db del
 * plugin, che rifiuta letture e scritture fuori dalle tabelle `trips_*`.
 *
 * Ticket 178: il **Pianificatore** ha i suoi tool — letture che eseguono (itinerario,
 * meteo, Wikipedia) e modifiche che diventano **proposte HITL** `trips.itinerary`
 * (handler unico, commit transazionale). I posti passano dalla pipeline keyless del Core
 * (ticket 243/249): `enrich_places`, `geocode_place`, `google_maps_place`. Niente routing
 * né ottimizzatore: l'ordine delle tappe lo propone l'agente leggendo le coordinate, le
 * indicazioni le dà il link a Google Maps che ogni tappa porta con sé.
 * `policy.slaveTools: true`: per «dove mangio in via X» delega a uno slave `agy`.
 */
export interface CreateTripsBackendAppOptions {
  db?: TripsDatabase;
  /** Cartella dati (dove stanno i workspace delle istanze). Default: `DATA_DIR`. */
  dataDir?: string;
  resolveInstance?: InstanceResolver;
  /**
   * Client Nominatim (ticket 245): ancore dei giorni, ricerca luoghi del campo Luogo e
   * `initialize_day_geography`. Assente = quello condiviso del Core (1 req/s globale).
   */
  nominatim?: NominatimClient;
  /** `fetch` per meteo e Wikipedia: nei test è finto, niente rete. */
  fetchImpl?: FetchLike;
  /** Tetto di geocodifiche Nominatim (ancore) per singola proposta (default 25). */
  maxGeocodeLookups?: number;
}

export function createTripsBackendApp(
  options: CreateTripsBackendAppOptions = {},
): RegisteredBackendApp {
  const service = createTripsService({
    db: options.db,
    dataDir: options.dataDir,
    ...(options.nominatim ? { geocode: nominatimGeocode(options.nominatim) } : {}),
  });
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(options.db ?? defaultDb);
  const database = options.db as unknown as HitlDatabase | undefined;

  const plannerAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "planner",
    name: "Pianificatore",
    systemPrompt: PLANNER_SYSTEM_PROMPT,
    thinkingLevel: "low",
    // L'allowlist dei tool del plugin: gli slave si aggiungono qui sotto, con
    // `withSlaveTools` (ticket 216), perché `policy.slaveTools` è dichiarato.
    toolNames: [...TRIPS_TOOL_NAMES],
    // Legge i file del workspace (documenti, biglietti) e le skill, ma non esegue comandi.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // Delegare è un permesso per-agente (ticket 216): il Pianificatore manda uno slave agy
    // a cercare dove si mangia, poi ne cura la scheda con i tool del Core.
    policy: { slaveTools: true },
    toolLabels: TRIPS_TOOL_LABELS,
    createTools: (ctx) =>
      createTripsTools(ctx, {
        service,
        database,
        ...(options.nominatim ? { nominatim: options.nominatim } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.maxGeocodeLookups !== undefined
          ? { maxGeocodeLookups: options.maxGeocodeLookups }
          : {}),
      }),
  };

  return defineBackendApp({
    id: "trips",
    capabilities: tripsCapabilities,
    schema: tripsSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: { planner: plannerAgent },
    hitlHandlers: createTripsHitlHandlers({ service }),
    mountRoutes(api: Hono<AppEnv>) {
      mountTripsRoutes(api, {
        service,
        resolveInstance,
        ...(options.nominatim ? { nominatim: options.nominatim } : {}),
      });
    },
  });
}

export const tripsBackendApp: RegisteredBackendApp = createTripsBackendApp();

export {
  createTripsService,
  DOCUMENT_DIRS,
  nominatimGeocode,
  normalizeDocumentFile,
  splitNominatimAddress,
  type AnchorCoordinates,
  type GeocodeAddress,
  type PlaceLookup,
  type ResolvedDocumentFile,
  type TripsDatabase,
  type TripsService,
  type TripsServiceDeps,
} from "./tripsService";
export { mountTripsRoutes, type TripsRouteDeps } from "./routes";
export { tripsDays, tripsDocuments, tripsSchema, tripsStages } from "./schema";

// --- ticket 178: tool del Pianificatore, proposte HITL, prompt ---
export {
  createTripsHitlHandlers,
  TRIPS_ITINERARY_ACTION,
  TripsItineraryPayloadSchema,
  TripsOperationSchema,
  type TripsHitlHandlersOptions,
} from "./hitlHandlers";
export { tripsItineraryDedupeKey } from "./dedupeKeys";
export {
  applyTripsItinerary,
  clampSummary,
  dayLabel,
  dayRouteUrl,
  groupStagesByDay,
  MAX_PLAN_DAYS,
  MAX_PLAN_OPERATIONS,
  MAX_PLAN_STAGES_PER_DAY,
  stageLabel,
  stageMapsUrl,
} from "./itineraryPlan";
export {
  fetchWeatherForecast,
  fetchWikipediaExtract,
  LookupError,
  MAX_FORECAST_DAYS,
  MAX_WIKIPEDIA_CHARS,
  type FetchLike,
  type WeatherDay,
  type WeatherForecast,
  type WikipediaExtract,
} from "./lookups";
export { PLANNER_SYSTEM_PROMPT } from "./prompt";
export {
  DEFAULT_MAX_GEOCODE_LOOKUPS,
  createTripsTools,
  TRIPS_TOOL_LABELS,
  TRIPS_TOOL_NAMES,
  type TripsToolsDeps,
} from "./tools";

export type {
  CreateTripDayInput,
  CreateTripDocumentInput,
  CreateTripStageInput,
  TripDay,
  TripDocument,
  TripStage,
  TripStagePlace,
  TripsItineraryPayload,
  TripsItineraryResult,
  TripsOperation,
  TripsStageDraft,
  UpdateTripDayInput,
  UpdateTripStageInput,
} from "../types";

export default tripsBackendApp;
