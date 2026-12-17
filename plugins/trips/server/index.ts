import path from "node:path";
import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import {
  createInstanceResolver,
  type InstanceResolver,
} from "@core/instances";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { tripsCapabilities } from "../capabilities";
import { mountTripsRoutes } from "./routes";
import { tripsSchema } from "./schema";
import { createTripsService, type TripsDatabase } from "./tripsService";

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
 * I tool del Pianificatore (e le proposte HITL) sono il ticket 178; la vista Viaggio è il
 * 179. Qui l'agente è dichiarato con i suoi metadati e nessun tool.
 */
const PLANNER_SYSTEM_PROMPT = `Sei il Pianificatore di viaggio.

Aiuti l'utente a costruire l'itinerario del viaggio: giorni, tappe, documenti.
Proponi, non imponi: rispondi in italiano, conciso, e chiedi prima di stravolgere
un piano che l'utente ha già approvato.`;

export interface CreateTripsBackendAppOptions {
  db?: TripsDatabase;
  /** Cartella dati (dove stanno i workspace delle istanze). Default: `DATA_DIR`. */
  dataDir?: string;
  resolveInstance?: InstanceResolver;
}

export function createTripsBackendApp(
  options: CreateTripsBackendAppOptions = {},
): RegisteredBackendApp {
  const service = createTripsService({
    db: options.db,
    dataDir: options.dataDir,
  });
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(options.db ?? defaultDb);

  const plannerAgent: BackendAgentDefinition = {
    id: "planner",
    name: "Pianificatore",
    systemPrompt: PLANNER_SYSTEM_PROMPT,
    thinkingLevel: "low",
    // Legge i file del workspace (documenti, biglietti) e le skill, ma non esegue comandi.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // I tool arrivano col ticket 178 (letture + proposte HITL).
    createTools: () => [],
  };

  return defineBackendApp({
    id: "trips",
    capabilities: tripsCapabilities,
    schema: tripsSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: { planner: plannerAgent },
    hitlHandlers: {},
    mountRoutes(api: Hono<AppEnv>) {
      mountTripsRoutes(api, { service, resolveInstance });
    },
  });
}

export const tripsBackendApp: RegisteredBackendApp = createTripsBackendApp();

export {
  createTripsService,
  DOCUMENT_DIRS,
  normalizeDocumentFile,
  type ResolvedDocumentFile,
  type TripsDatabase,
  type TripsService,
  type TripsServiceDeps,
} from "./tripsService";
export { mountTripsRoutes, type TripsRouteDeps } from "./routes";
export { tripsDays, tripsDocuments, tripsSchema, tripsStages } from "./schema";
export type {
  CreateTripDayInput,
  CreateTripDocumentInput,
  CreateTripStageInput,
  TripDay,
  TripDocument,
  TripStage,
  UpdateTripDayInput,
  UpdateTripStageInput,
} from "../types";

export default tripsBackendApp;
