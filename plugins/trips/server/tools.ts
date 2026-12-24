import { Type, type Static } from "typebox";
import { proposePendingAction, type HitlDatabase } from "@core/hitl/propose";
import { defaultNominatimClient, type NominatimClient } from "@core/places";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import type {
  TripsItineraryPayload,
  TripsOperation,
  TripDay,
  TripStage,
} from "../types";
import { tripsItineraryDedupeKey } from "./dedupeKeys";
import { TRIPS_ITINERARY_ACTION } from "./hitlHandlers";
import {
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
import {
  fetchWeatherForecast,
  fetchWikipediaExtract,
  MAX_FORECAST_DAYS,
  type FetchLike,
} from "./lookups";
import {
  createTripsService,
  splitNominatimAddress,
  type TripsService,
} from "./tripsService";

/**
 * I tool del **Pianificatore** (ticket 178): i tool di Viaggetto portati nel plugin Viaggi,
 * senza routing.
 *
 * Due famiglie, due destini diversi:
 *
 * - **lettura** — eseguono subito: `get_itinerary`, `get_weather_forecast` (open-meteo,
 *   nessuna chiave), `fetch_place_details` (Wikipedia in italiano). I **posti** non hanno
 *   più tool dedicati qui: la pipeline è quella **keyless del Core** (ticket 243/247/248),
 *   montata per tutti gli agenti — `enrich_places` (Nominatim in blocco), `geocode_place`
 *   (indirizzo singolo), `google_maps_place` (scheda completa da scraping Maps: coordinate
 *   esatte, place_id, indirizzi, orari, rating, foto). L'agente compone lui l'ordine.
 * - **modifica** — non scrivono mai: preparano **una proposta HITL** (`trips.itinerary`) con
 *   il piano leggibile. Sono gli stessi nomi di Viaggetto (`add_trip_stage`,
 *   `update_trip_stage`, `delete_trip_stage`, `move_trip_stage`, `create_day`,
 *   `update_trip_day`, `delete_trip_day`, `initialize_day_geography`,
 *   `fix_geocoding_for_day`, `generate_full_itinerary`) — il modello li conosce già.
 *
 * **Si buttano** `calculate_route` e `optimize_day_route`: erano Mapbox Directions e il TSP
 * su Haversine. L'ordine delle tappe lo propone l'agente leggendo le coordinate; per le
 * indicazioni c'è il link a Google Maps che ogni tappa proposta porta con sé (ticket 213).
 *
 * **Geografia (ticket 243/249)**: le **tappe** non si geocodificano mai qui — o il
 * chiamante passa coordinate/`placeId` presi da `google_maps_place`, o la tappa resta
 * «senza coordinate» e il tool lo dice all'agente. L'**ancora del giorno** (una città,
 * una zona) si geocodifica con **Nominatim** (`@core/places`, nessuna chiave) e porta
 * `anchorApprox: true`: pin approssimativo, «posizione stimata» in UI. Il tetto per
 * chiamata (`maxGeocodeLookups`) limita le ricerche Nominatim di una proposta (1 req/s).
 */

export const TRIPS_TOOL_LABELS: Record<string, string> = {
  get_itinerary: "Leggo l'itinerario...",
  get_weather_forecast: "Controllo il meteo...",
  fetch_place_details: "Cerco notizie sul posto...",
  create_day: "Preparo il nuovo giorno...",
  update_trip_day: "Preparo la modifica del giorno...",
  delete_trip_day: "Preparo l'eliminazione del giorno...",
  add_trip_stage: "Preparo la nuova tappa...",
  update_trip_stage: "Preparo la modifica della tappa...",
  delete_trip_stage: "Preparo l'eliminazione della tappa...",
  move_trip_stage: "Preparo lo spostamento della tappa...",
  initialize_day_geography: "Cerco l'ancora del giorno...",
  fix_geocoding_for_day: "Correggo le coordinate del giorno...",
  generate_full_itinerary: "Preparo l'itinerario completo...",
};

/** Nomi dei tool che il Pianificatore si vede montati (allowlist dichiarata nell'agente). */
export const TRIPS_TOOL_NAMES = Object.keys(TRIPS_TOOL_LABELS);

/**
 * Tetto di geocodifiche Nominatim (ancore dei giorni) per singola proposta: Nominatim
 * vuole 1 req/s, quindi senza un tetto una proposta grande sarebbe una attesa lunga.
 */
export const DEFAULT_MAX_GEOCODE_LOOKUPS = 25;

/** Oltre questa lunghezza una descrizione viene accorciata nel risultato di lettura. */
const MAX_DESCRIPTION_CHARS = 600;

export interface TripsToolsDeps {
  service?: TripsService;
  /**
   * Client Nominatim del Core (ticket 245): ancora dei giorni. Assente = quello condiviso
   * (stesso rate-limit 1 req/s globale fra tenant e moduli).
   */
  nominatim?: NominatimClient;
  /** DB per `proposePendingAction`. Assente = quello di default del Core. */
  database?: HitlDatabase;
  /** `fetch` per meteo e Wikipedia: nei test è finto, niente rete. */
  fetchImpl?: FetchLike;
  /** Tetto di geocodifiche Nominatim per chiamata (default `DEFAULT_MAX_GEOCODE_LOOKUPS`). */
  maxGeocodeLookups?: number;
}

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

/** L'istanza del turno (ticket 171): senza, i tool non hanno un perimetro di dati. */
function requireInstanceId(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error(
      "ToolContext senza instanceId: l'itinerario è di un viaggio (istanza), non di un utente.",
    );
  }
  return ctx.instanceId;
}

function errorResult(err: unknown) {
  return textResult({
    status: "error",
    message: err instanceof Error ? err.message : String(err),
  });
}

/**
 * Cosa deve fare l'agente quando una tappa resta senza coordinate: il server non
 * geocodifica le tappe (decisione 243), la scheda con coordinate esatte e `place_id` la dà
 * `google_maps_place`.
 */
const STAGE_COORDS_HINT =
  "Nessuna geocodifica automatica delle tappe: se non hai passato lat/lng e placeId, la " +
  "tappa resta senza coordinate (nessun pin). Chiama google_maps_place (o enrich_places / " +
  "geocode_place per un indirizzo) e ripeti con lat/lng e placeId: la scheda di Google " +
  "Maps porta coordinate esatte, place_id, orari, rating e foto.";

/** Aggiunge campi al JSON di un risultato già costruito (senza toccarne il testo). */
function withExtra(
  result: { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> },
  extra: Record<string, unknown>,
) {
  const parsed = JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
  return textResult({ ...parsed, ...extra });
}

function clip(value: string | null, max = MAX_DESCRIPTION_CHARS): string | null {
  if (value === null) return null;
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function validCoords(lat: number | undefined, lng: number | undefined): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

// ---------------------------------------------------------------------------
// Schemi dei parametri
// ---------------------------------------------------------------------------

const GetItineraryParamsSchema = Type.Object({
  dayId: Type.Optional(
    Type.String({ description: "Un solo giorno (ometti per tutto il viaggio)" }),
  ),
  includeDocuments: Type.Optional(
    Type.Boolean({ description: "Aggiungi i documenti agganciati alle tappe (default false)" }),
  ),
});

const GetWeatherForecastParamsSchema = Type.Object({
  lat: Type.Number({ minimum: -90, maximum: 90 }),
  lng: Type.Number({ minimum: -180, maximum: 180 }),
  days: Type.Optional(
    Type.Number({ minimum: 1, maximum: MAX_FORECAST_DAYS, description: "Giorni (default 7)" }),
  ),
});

const FetchPlaceDetailsParamsSchema = Type.Object({
  query: Type.String({
    minLength: 1,
    description: "Nome del luogo o monumento (es. «Colosseo», «Castello di Cracovia»)",
  }),
});

const CreateDayParamsSchema = Type.Object({
  title: Type.String({ minLength: 1, description: 'Titolo del giorno (es. "Giorno 1")' }),
  subtitle: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  zones: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  dateStr: Type.Optional(
    Type.Union([Type.String(), Type.Null()], { description: 'Data, es. "12 Agosto"' }),
  ),
  dayName: Type.Optional(
    Type.Union([Type.String(), Type.Null()], { description: 'Giorno della settimana, es. "Lunedì"' }),
  ),
  anchorAddress: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const UpdateTripDayParamsSchema = Type.Object({
  dayId: Type.String({ minLength: 1 }),
  title: Type.Optional(Type.String({ minLength: 1 })),
  subtitle: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  zones: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  dateStr: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  dayName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  anchorAddress: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
});

const DeleteTripDayParamsSchema = Type.Object({
  dayId: Type.String({ minLength: 1 }),
});

const AddTripStageParamsSchema = Type.Object({
  dayId: Type.String({ minLength: 1 }),
  activityTitle: Type.String({ minLength: 1, description: "Titolo della tappa" }),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  timeSlot: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        'Orario della tappa, es. "21:00" o "14:00 - 16:00". Facoltativo: senza orario la tappa va in coda al giorno (vedi sortOrder) e l\'ordine lo propone l\'agente in chat.',
    }),
  ),
  icon: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  locationAddress: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description: "Indirizzo o nome del posto: è quello che viene geocodificato",
    }),
  ),
  placeId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "place_id Google del posto (quello che dà google_maps_place): si salva sulla tappa e finisce nel link Google Maps. Senza coordinate né placeId la tappa resta senza pin.",
    }),
  ),
  lat: Type.Optional(Type.Union([Type.Number({ minimum: -90, maximum: 90 }), Type.Null()])),
  lng: Type.Optional(Type.Union([Type.Number({ minimum: -180, maximum: 180 }), Type.Null()])),
  subSteps: Type.Optional(Type.Array(Type.String())),
  sortOrder: Type.Optional(Type.Number({ minimum: 0, description: "Assente = in coda al giorno" })),
});

const UpdateTripStageParamsSchema = Type.Object({
  stageId: Type.String({ minLength: 1 }),
  activityTitle: Type.Optional(Type.String({ minLength: 1 })),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  timeSlot: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  icon: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  locationAddress: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  placeId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "place_id Google del nuovo posto (da google_maps_place): aggiorna quello salvato sulla tappa.",
    }),
  ),
  lat: Type.Optional(Type.Union([Type.Number({ minimum: -90, maximum: 90 }), Type.Null()])),
  lng: Type.Optional(Type.Union([Type.Number({ minimum: -180, maximum: 180 }), Type.Null()])),
  subSteps: Type.Optional(Type.Array(Type.String())),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
});

const DeleteTripStageParamsSchema = Type.Object({
  stageId: Type.String({ minLength: 1 }),
});

const MoveTripStageParamsSchema = Type.Object({
  stageId: Type.String({ minLength: 1 }),
  targetDayId: Type.String({ minLength: 1 }),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
});

const InitializeDayGeographyParamsSchema = Type.Object({
  dayId: Type.String({ minLength: 1 }),
  locationName: Type.String({
    minLength: 1,
    description: 'La città o località base del giorno (es. "Tropea", "Delfi")',
  }),
});

const FixGeocodingForDayParamsSchema = Type.Object({
  dayId: Type.String({ minLength: 1 }),
});

const ItineraryDaySchema = Type.Object({
  title: Type.String({ minLength: 1, description: 'Titolo del giorno (es. "Giorno 1")' }),
  subtitle: Type.Optional(Type.String()),
  dateStr: Type.Optional(Type.String({ description: 'Data, es. "12 Agosto"' })),
  dayName: Type.Optional(Type.String({ description: 'Giorno della settimana, es. "Lunedì"' })),
  zones: Type.Optional(Type.String({ description: "Zone o quartieri della giornata" })),
  anchorName: Type.Optional(
    Type.String({ description: 'Località base del giorno da geocodificare (es. "Trapani")' }),
  ),
  stages: Type.Array(
    Type.Object({
      activityTitle: Type.String({ minLength: 1 }),
      timeSlot: Type.Optional(Type.String()),
      description: Type.Optional(Type.String()),
      locationAddress: Type.Optional(
        Type.String({ description: "Indirizzo o nome del posto: è quello che viene geocodificato" }),
      ),
      placeId: Type.Optional(
        Type.String({
          description:
            "place_id Google del posto (da google_maps_place): si salva sulla tappa e finisce nel link Google Maps.",
        }),
      ),
      icon: Type.Optional(Type.String({ description: "Una singola emoji (es. \"🏛️\", \"🍽️\"): NON il nome di un'icona" })),
      lat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })),
      lng: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })),
      subSteps: Type.Optional(Type.Array(Type.String())),
    }),
    { minItems: 1, maxItems: MAX_PLAN_STAGES_PER_DAY },
  ),
});

const GenerateFullItineraryParamsSchema = Type.Object({
  itinerary: Type.Array(ItineraryDaySchema, {
    minItems: 1,
    maxItems: MAX_PLAN_DAYS,
    description: "Giorni del viaggio, in ordine, ciascuno con le sue tappe",
  }),
  replaceExisting: Type.Optional(
    Type.Boolean({
      description:
        "true = i giorni già presenti vengono eliminati nella stessa proposta (sovrascrive il viaggio)",
    }),
  ),
});

/** Prefissi verbali che Viaggetto toglieva prima di geocodificare («Gita a …»). */
const ADDRESS_PREFIX =
  /^(Gita a|Visita a|Andiamo a|Visita|Escursione a|Tour di|Passeggiata a|Cena a|Pranzo a|Colazione a|Aperitivo a)\s+/i;

function cleanGeocodeQuery(raw: string): string {
  const stripped = raw.trim().replace(ADDRESS_PREFIX, "").trim();
  return stripped.length > 0 ? stripped : raw.trim();
}

// ---------------------------------------------------------------------------
// Tool
// ---------------------------------------------------------------------------

export function createTripsTools(
  ctx: ToolContext,
  deps: TripsToolsDeps = {},
): CustomToolDefinition[] {
  const service = deps.service ?? createTripsService();
  const database = deps.database;
  const nomi = deps.nominatim ?? defaultNominatimClient;

  // Il tetto di geocodifica vale per la singola chiamata di tool (questo `createTripsTools`
  // nasce a ogni sessione/turno), non per il processo: Nominatim vuole 1 req/s, quindi una
  // proposta con troppe ancore diventerebbe una attesa lunga.
  const geocodeBudget = {
    left: deps.maxGeocodeLookups ?? DEFAULT_MAX_GEOCODE_LOOKUPS,
  };

  function findDay(instanceId: string, dayId: string): TripDay | null {
    return service.listDays(instanceId).find((day) => day.id === dayId) ?? null;
  }

  function findStage(instanceId: string, stageId: string): TripStage | null {
    return service.listStages(instanceId).find((stage) => stage.id === stageId) ?? null;
  }

  interface GeocodeOutcome {
    lat: number | null;
    lng: number | null;
    /** Indirizzo completo come lo dà Nominatim (`display_name`). */
    address: string | null;
    reason?: string;
  }

  /**
   * Geocodifica un nome/indirizzo con **Nominatim** (ticket 245: keyless, 1 req/s). Serve
   * solo per l'**ancora del giorno**: le tappe non si geocodificano qui. Non lancia mai:
   * un buco di geocodifica non deve far fallire una proposta — si propone senza pin e si
   * dice all'agente perché.
   */
  async function geocode(query: string): Promise<GeocodeOutcome> {
    const trimmed = cleanGeocodeQuery(query);
    if (!trimmed) {
      return { lat: null, lng: null, address: null, reason: "testo vuoto da geocodificare" };
    }
    if (geocodeBudget.left <= 0) {
      return {
        lat: null,
        lng: null,
        address: null,
        reason: `tetto di ${deps.maxGeocodeLookups ?? DEFAULT_MAX_GEOCODE_LOOKUPS} geocodifiche per proposta raggiunto`,
      };
    }
    geocodeBudget.left -= 1;
    try {
      const place = await nomi.geocode(splitNominatimAddress(trimmed));
      if (!place) return { lat: null, lng: null, address: null, reason: "nessun risultato" };
      return {
        lat: place.lat,
        lng: place.lon,
        address: place.displayName.trim() || trimmed,
      };
    } catch (err) {
      return {
        lat: null,
        lng: null,
        address: null,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Mette in attesa la proposta `trips.itinerary` e annuncia la card. */
  function proposePlan(input: { summary: string; operations: TripsOperation[] }) {
    const payload: TripsItineraryPayload = {
      summary: clampSummary(input.summary),
      operations: input.operations,
    };

    const { action, deduplicated } = proposePendingAction(
      {
        userId: ctx.userId,
        // Ticket 174: la proposta nasce dell'istanza della chat e con l'autore del turno.
        instanceId: ctx.chatInstanceId ?? null,
        proposedBy: ctx.authorId ?? ctx.userId,
        appId: ctx.appId,
        chatId: ctx.chatId,
        turnId: ctx.turnId,
        actionType: TRIPS_ITINERARY_ACTION,
        payload,
        dedupeKey: tripsItineraryDedupeKey(payload),
      },
      { database },
    );

    if (!deduplicated) ctx.emitHitlProposed(action);

    return textResult({
      status: "pending_user_confirmation",
      createdActionId: action.id,
      actionType: action.actionType,
      summary: payload.summary,
      steps: payload.operations.length,
      plan: payload.operations.map((operation) => operation.label),
      note: "Nessuna modifica è stata scritta: il piano attende la conferma di una persona dalla card.",
    });
  }

  return [
    // ------------------------------------------------------------------ lettura
    {
      name: "get_itinerary",
      label: TRIPS_TOOL_LABELS.get_itinerary!,
      description:
        "Legge l'itinerario del viaggio: giorni, tappe con id, orari, indirizzi, coordinate, il link Google Maps di ogni tappa e quello del giro del giorno. Usalo prima di ogni modifica e per rispondere su cosa c'è in programma.",
      parameters: GetItineraryParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof GetItineraryParamsSchema>) {
        const instanceId = requireInstanceId(ctx);
        const days = service.listDays(instanceId);
        const stages = service.listStages(instanceId);
        const documents = params.includeDocuments
          ? service.listDocuments(instanceId)
          : null;
        const grouped = groupStagesByDay(days, stages);
        const selected = params.dayId
          ? grouped.filter((entry) => entry.day.id === params.dayId)
          : grouped;

        if (params.dayId && selected.length === 0) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio.`,
          });
        }

        return textResult({
          totalDays: days.length,
          totalStages: stages.length,
          days: selected.map(({ day, stages: dayStages }) => {
            const anchor =
              day.anchorAddress !== null || (day.anchorLat !== null && day.anchorLng !== null)
                ? {
                    address: day.anchorAddress,
                    lat: day.anchorLat,
                    lng: day.anchorLng,
                    mapsUrl: stageMapsUrl({
                      lat: day.anchorLat,
                      lng: day.anchorLng,
                      locationAddress: day.anchorAddress,
                    }),
                  }
                : null;
            return {
              id: day.id,
              sortOrder: day.sortOrder,
              title: day.title,
              subtitle: day.subtitle,
              zones: day.zones,
              dateStr: day.dateStr,
              dayName: day.dayName,
              anchor,
              routeMapsUrl: dayRouteUrl(dayStages),
              stages: dayStages.map((stage) => ({
                id: stage.id,
                sortOrder: stage.sortOrder,
                timeSlot: stage.timeSlot,
                icon: stage.icon,
                activityTitle: stage.activityTitle,
                description: clip(stage.description),
                locationAddress: stage.locationAddress,
                placeId: stage.placeId,
                lat: stage.lat,
                lng: stage.lng,
                mapsUrl: stageMapsUrl(stage),
                subSteps: stage.subSteps,
                ...(documents
                  ? {
                      documents: documents
                        .filter((document) => document.stageId === stage.id)
                        .map((document) => ({
                          id: document.id,
                          fileName: document.fileName,
                          file: document.file,
                          fileType: document.fileType,
                        })),
                    }
                  : {}),
              })),
            };
          }),
        });
      },
    },

    {
      name: "get_weather_forecast",
      label: TRIPS_TOOL_LABELS.get_weather_forecast!,
      description:
        "Previsioni meteo giornaliere (fino a 7 giorni) per delle coordinate, da open-meteo (nessuna chiave): codice meteo, massima e minima in °C, probabilità di pioggia.",
      parameters: GetWeatherForecastParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GetWeatherForecastParamsSchema>,
      ) {
        try {
          const forecast = await fetchWeatherForecast({
            lat: params.lat,
            lng: params.lng,
            days: params.days,
            fetchImpl: deps.fetchImpl,
          });
          return textResult(forecast);
        } catch (err) {
          return errorResult(err);
        }
      },
    },

    {
      name: "fetch_place_details",
      label: TRIPS_TOOL_LABELS.fetch_place_details!,
      description:
        "Estratto enciclopedico (Wikipedia in italiano) su un luogo o monumento: storia, cosa è, perché vale la pena. Utile per arricchire la descrizione di una tappa.",
      parameters: FetchPlaceDetailsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof FetchPlaceDetailsParamsSchema>,
      ) {
        try {
          const result = await fetchWikipediaExtract({
            query: params.query,
            fetchImpl: deps.fetchImpl,
          });
          if (!result.extract) {
            return textResult({
              query: params.query,
              title: null,
              extract: null,
              message: "Nessuna voce Wikipedia trovata per questa ricerca.",
            });
          }
          return textResult({ query: params.query, ...result });
        } catch (err) {
          return errorResult(err);
        }
      },
    },

    // ------------------------------------------------------------------ proposte
    {
      name: "create_day",
      label: TRIPS_TOOL_LABELS.create_day!,
      description:
        "Propone di creare un nuovo giorno nel viaggio. Non scrive: prepara una card da confermare. Per l'ancora geografica del giorno usa initialize_day_geography.",
      parameters: CreateDayParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CreateDayParamsSchema>) {
        const operation: TripsOperation = {
          op: "create_day",
          label: `+ ${dayLabel({ title: params.title, zones: params.zones ?? null, dateStr: params.dateStr ?? null })}`,
          title: params.title.trim(),
          ...(params.subtitle !== undefined ? { subtitle: params.subtitle } : {}),
          ...(params.zones !== undefined ? { zones: params.zones } : {}),
          ...(params.dateStr !== undefined ? { dateStr: params.dateStr } : {}),
          ...(params.dayName !== undefined ? { dayName: params.dayName } : {}),
          ...(params.anchorAddress !== undefined ? { anchorAddress: params.anchorAddress } : {}),
        };
        return proposePlan({
          summary: `Nuovo giorno "${params.title.trim()}"`,
          operations: [operation],
        });
      },
    },

    {
      name: "update_trip_day",
      label: TRIPS_TOOL_LABELS.update_trip_day!,
      description:
        "Propone di aggiornare i metadati di un giorno (titolo, data, nome del giorno, zone, sottotitolo, ordine). Non scrive: prepara una card da confermare. I campi che non passi restano come sono.",
      parameters: UpdateTripDayParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof UpdateTripDayParamsSchema>) {
        const instanceId = requireInstanceId(ctx);
        const day = findDay(instanceId, params.dayId);
        if (!day) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio: leggi get_itinerary per gli id.`,
          });
        }

        const operation: TripsOperation = {
          op: "update_trip_day",
          label: `~ ${dayLabel({
            title: params.title ?? day.title,
            zones: params.zones !== undefined ? params.zones : day.zones,
            dateStr: params.dateStr !== undefined ? params.dateStr : day.dateStr,
          })}`,
          dayId: day.id,
          ...(params.title !== undefined ? { title: params.title.trim() } : {}),
          ...(params.subtitle !== undefined ? { subtitle: params.subtitle } : {}),
          ...(params.zones !== undefined ? { zones: params.zones } : {}),
          ...(params.dateStr !== undefined ? { dateStr: params.dateStr } : {}),
          ...(params.dayName !== undefined ? { dayName: params.dayName } : {}),
          ...(params.anchorAddress !== undefined ? { anchorAddress: params.anchorAddress } : {}),
          ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
        };

        const hasChange = Object.keys(operation).some(
          (key) => !["op", "label", "dayId"].includes(key),
        );
        if (!hasChange) {
          return textResult({
            status: "error",
            message: "Nessun campo da aggiornare: passa almeno uno tra title, subtitle, zones, dateStr, dayName, anchorAddress, sortOrder.",
          });
        }

        return proposePlan({
          summary: `Aggiorno ${dayLabel(day)}`,
          operations: [operation],
        });
      },
    },

    {
      name: "delete_trip_day",
      label: TRIPS_TOOL_LABELS.delete_trip_day!,
      description:
        "Propone di eliminare un giorno intero del viaggio (con le sue tappe e i suoi documenti). Non scrive: prepara una card da confermare.",
      parameters: DeleteTripDayParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DeleteTripDayParamsSchema>) {
        const instanceId = requireInstanceId(ctx);
        const day = findDay(instanceId, params.dayId);
        if (!day) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio.`,
          });
        }
        const stageCount = service.listStages(instanceId, day.id).length;
        const withStages = stageCount > 0 ? ` e le sue ${stageCount} tappe` : "";
        return proposePlan({
          summary: `Elimino ${dayLabel(day)}${withStages}`,
          operations: [
            {
              op: "delete_trip_day",
              label: `− ${dayLabel(day)}${withStages}`,
              dayId: day.id,
              title: day.title,
            },
          ],
        });
      },
    },

    {
      name: "add_trip_stage",
      label: TRIPS_TOOL_LABELS.add_trip_stage!,
      description:
        "Propone di aggiungere una tappa a un giorno (dayId da get_itinerary) e, se indicato, a un orario (timeSlot). Le coordinate NON si inventano e il server non geocodifica le tappe: passa lat/lng e placeId presi da google_maps_place (coordinate esatte, place_id, orari). Senza coordinate né placeId la tappa resta senza pin (il risultato te lo dice). La proposta porta il link a Google Maps (nome+indirizzo+place_id). Non scrive: prepara una card da confermare.",
      parameters: AddTripStageParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof AddTripStageParamsSchema>) {
        const instanceId = requireInstanceId(ctx);
        const day = findDay(instanceId, params.dayId);
        if (!day) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio: leggi get_itinerary per gli id.`,
          });
        }

        const lat = params.lat ?? null;
        const lng = params.lng ?? null;
        const locationAddress = params.locationAddress ?? null;
        const placeId: string | null = params.placeId?.trim() || null;

        const hasExplicitCoords =
          typeof params.lat === "number" || typeof params.lng === "number";
        if (hasExplicitCoords && !validCoords(params.lat ?? undefined, params.lng ?? undefined)) {
          return textResult({
            status: "error",
            message: "lat e lng vanno passate insieme, con valori validi (-90..90, -180..180).",
          });
        }

        const title = params.activityTitle.trim();
        const mapsUrl = stageMapsUrl({
          lat,
          lng,
          placeId,
          locationAddress,
          activityTitle: title,
        });

        const operation: TripsOperation = {
          op: "add_trip_stage",
          label: `+ Tappa: ${stageLabel({ activityTitle: title, timeSlot: params.timeSlot, locationAddress })}${lat === null ? " (senza coordinate)" : ""}`,
          dayId: day.id,
          activityTitle: title,
          description: params.description ?? null,
          timeSlot: params.timeSlot ?? null,
          icon: params.icon ?? "📍",
          lat,
          lng,
          locationAddress,
          placeId,
          subSteps: params.subSteps ?? [],
          imageUrl: null,
          mapsUrl,
          ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
        };

        const proposed = proposePlan({
          summary: `Nuova tappa in ${dayLabel(day)}: «${title}»`,
          operations: [operation],
        });
        if (lat !== null && lng !== null) return proposed;
        // Tappa senza coordinate: il server non geocodifica (decisione 243) — si dice
        // all'agente quale tool chiamare per la scheda esatta del posto.
        return withExtra(proposed, { coordinates: { ok: false, hint: STAGE_COORDS_HINT } });
      },
    },

    {
      name: "update_trip_stage",
      label: TRIPS_TOOL_LABELS.update_trip_stage!,
      description:
        "Propone di aggiornare una tappa esistente (titolo, descrizione, orario, icona, indirizzo, placeId, sottopassi, ordine). Se cambi l'indirizzo senza passare coordinate né placeId, il posto vecchio non vale più (place_id e coordinate si azzerano) e la tappa resta senza pin finché non chiami google_maps_place e ripassi lat/lng e placeId. Non scrive: prepara una card da confermare.",
      parameters: UpdateTripStageParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof UpdateTripStageParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const stage = findStage(instanceId, params.stageId);
        if (!stage) {
          return textResult({
            status: "error",
            message: `Tappa "${params.stageId}" non trovata in questo viaggio: leggi get_itinerary per gli id.`,
          });
        }

        const hasExplicitCoords =
          typeof params.lat === "number" || typeof params.lng === "number";
        if (hasExplicitCoords && !validCoords(params.lat ?? undefined, params.lng ?? undefined)) {
          return textResult({
            status: "error",
            message: "lat e lng vanno passate insieme, con valori validi (-90..90, -180..180).",
          });
        }

        const title = params.activityTitle?.trim();
        const nextTitle = title ?? stage.activityTitle;

        let lat: number | null | undefined = hasExplicitCoords ? (params.lat ?? null) : undefined;
        let lng: number | null | undefined = hasExplicitCoords ? (params.lng ?? null) : undefined;
        const locationAddress = params.locationAddress;
        // `undefined` = non toccare il place_id salvato; `null` = azzerarlo.
        let placeId: string | null | undefined =
          params.placeId !== undefined ? params.placeId?.trim() || null : undefined;

        // L'indirizzo è davvero un altro (la PATCH della UI rimanda spesso lo stesso).
        const addressValueChanged =
          params.locationAddress !== undefined &&
          (params.locationAddress?.trim() || null) !== stage.locationAddress;
        let needsCoordinates = false;

        if (addressValueChanged && !hasExplicitCoords) {
          // Il server non geocodifica le tappe (decisione 243): il posto vecchio non vale
          // più, quindi via il place_id salvato e le sue coordinate.
          if (placeId === undefined) placeId = null;
          lat = null;
          lng = null;
          needsCoordinates = placeId === null;
        } else if (placeId === undefined && addressValueChanged) {
          // Indirizzo nuovo ma nessun place_id nuovo (coordinate esplicite): quello salvato
          // è la scheda del posto vecchio.
          placeId = null;
        }

        const mapsUrl = stageMapsUrl({
          lat: lat !== undefined ? lat : stage.lat,
          lng: lng !== undefined ? lng : stage.lng,
          placeId: placeId !== undefined ? placeId : stage.placeId,
          locationAddress: locationAddress !== undefined ? locationAddress : stage.locationAddress,
          activityTitle: nextTitle,
        });

        const operation: TripsOperation = {
          op: "update_trip_stage",
          label: `~ Tappa: ${stageLabel({
            activityTitle: nextTitle,
            timeSlot: params.timeSlot !== undefined ? params.timeSlot : stage.timeSlot,
            locationAddress:
              locationAddress !== undefined ? locationAddress : stage.locationAddress,
          })}`,
          stageId: stage.id,
          ...(title !== undefined ? { activityTitle: title } : {}),
          ...(params.description !== undefined ? { description: params.description } : {}),
          ...(params.timeSlot !== undefined ? { timeSlot: params.timeSlot } : {}),
          ...(params.icon !== undefined ? { icon: params.icon } : {}),
          ...(locationAddress !== undefined ? { locationAddress } : {}),
          ...(placeId !== undefined ? { placeId } : {}),
          ...(lat !== undefined ? { lat } : {}),
          ...(lng !== undefined ? { lng } : {}),
          ...(params.subSteps !== undefined ? { subSteps: params.subSteps } : {}),
          ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
          mapsUrl,
        };

        const hasChange = Object.keys(operation).some(
          (key) => !["op", "label", "stageId", "mapsUrl"].includes(key),
        );
        if (!hasChange) {
          return textResult({
            status: "error",
            message:
              "Nessun campo da aggiornare: passa almeno uno tra activityTitle, description, timeSlot, icon, locationAddress, placeId, lat/lng, subSteps, sortOrder.",
          });
        }

        const proposed = proposePlan({
          summary: `Aggiorno la tappa «${stage.activityTitle}»`,
          operations: [operation],
        });
        if (!needsCoordinates) return proposed;
        return withExtra(proposed, { coordinates: { ok: false, hint: STAGE_COORDS_HINT } });
      },
    },

    {
      name: "delete_trip_stage",
      label: TRIPS_TOOL_LABELS.delete_trip_stage!,
      description:
        "Propone di eliminare una tappa del viaggio. Non scrive: prepara una card da confermare.",
      parameters: DeleteTripStageParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DeleteTripStageParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const stage = findStage(instanceId, params.stageId);
        if (!stage) {
          return textResult({
            status: "error",
            message: `Tappa "${params.stageId}" non trovata in questo viaggio.`,
          });
        }
        const day = findDay(instanceId, stage.dayId);
        return proposePlan({
          summary: `Elimino la tappa «${stage.activityTitle}»${day ? ` da ${dayLabel(day)}` : ""}`,
          operations: [
            {
              op: "delete_trip_stage",
              label: `− Tappa: ${stageLabel(stage)}${day ? ` — ${dayLabel(day)}` : ""}`,
              stageId: stage.id,
              activityTitle: stage.activityTitle,
            },
          ],
        });
      },
    },

    {
      name: "move_trip_stage",
      label: TRIPS_TOOL_LABELS.move_trip_stage!,
      description:
        "Propone di spostare una tappa in un altro giorno del viaggio (o di riordinarla nel giorno di destinazione con sortOrder). Non scrive: prepara una card da confermare.",
      parameters: MoveTripStageParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof MoveTripStageParamsSchema>) {
        const instanceId = requireInstanceId(ctx);
        const stage = findStage(instanceId, params.stageId);
        if (!stage) {
          return textResult({
            status: "error",
            message: `Tappa "${params.stageId}" non trovata in questo viaggio.`,
          });
        }
        const targetDay = findDay(instanceId, params.targetDayId);
        if (!targetDay) {
          return textResult({
            status: "error",
            message: `Giorno di destinazione "${params.targetDayId}" non trovato in questo viaggio.`,
          });
        }
        if (targetDay.id === stage.dayId) {
          return textResult({
            status: "error",
            message:
              "La tappa è già in quel giorno: per cambiarne l'ordine usa update_trip_stage con sortOrder.",
          });
        }
        const fromDay = findDay(instanceId, stage.dayId);
        return proposePlan({
          summary: `Sposto «${stage.activityTitle}»${fromDay ? ` da ${dayLabel(fromDay)}` : ""} a ${dayLabel(targetDay)}`,
          operations: [
            {
              op: "move_trip_stage",
              label: `→ Tappa: ${stageLabel(stage)}${fromDay ? ` — da ${dayLabel(fromDay)}` : ""} a ${dayLabel(targetDay)}`,
              stageId: stage.id,
              targetDayId: targetDay.id,
              ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
            },
          ],
        });
      },
    },

    {
      name: "initialize_day_geography",
      label: TRIPS_TOOL_LABELS.initialize_day_geography!,
      description:
        "Propone di impostare l'ancora geografica di un giorno (una città o località): la cerca con Nominatim (keyless) e propone indirizzo e coordinate **approssimative** (pin stimato). Da usare prima di aggiungere tappe a un giorno che si svolge altrove rispetto al titolo del viaggio. Non scrive: prepara una card da confermare.",
      parameters: InitializeDayGeographyParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof InitializeDayGeographyParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const day = findDay(instanceId, params.dayId);
        if (!day) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio: leggi get_itinerary per gli id.`,
          });
        }

        const found = await geocode(params.locationName);
        if (found.lat === null || found.lng === null || !found.address) {
          return textResult({
            status: "error",
            message: `Non ho trovato la località "${params.locationName}" (${found.reason ?? "nessun risultato"}). Chiedi un nome o un indirizzo più preciso.`,
          });
        }
        const address = found.address;

        return proposePlan({
          summary: `Ancora di ${dayLabel(day)}: ${address}`,
          operations: [
            {
              op: "update_trip_day",
              label: `⚓ Ancora di ${dayLabel(day)}: ${address} (${found.lat}, ${found.lng}) — posizione stimata`,
              dayId: day.id,
              anchorAddress: address,
              anchorLat: found.lat,
              anchorLng: found.lng,
              anchorApprox: true,
            },
          ],
        });
      },
    },

    {
      name: "fix_geocoding_for_day",
      label: TRIPS_TOOL_LABELS.fix_geocoding_for_day!,
      description:
        "Propone di rifare l'ancora geografica del giorno con Nominatim (pin approssimativo) e ti elenca le tappe ancora senza coordinate: per quelle chiama google_maps_place e poi update_trip_stage con lat/lng e placeId (il server non geocodifica le tappe). Usalo quando l'utente dice che le posizioni sulla mappa sono sbagliate. Non scrive: prepara una card da confermare.",
      parameters: FixGeocodingForDayParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof FixGeocodingForDayParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const day = findDay(instanceId, params.dayId);
        if (!day) {
          return textResult({
            status: "error",
            message: `Giorno "${params.dayId}" non trovato in questo viaggio: leggi get_itinerary per gli id.`,
          });
        }

        const operations: TripsOperation[] = [];
        const stagesNeedingCoordinates: Array<{ stageId: string; title: string; address: string | null }> = [];

        // 1. L'ancora del giorno: l'unica cosa che Nominatim può ancora risolvere.
        const anchorQuery = (day.anchorAddress ?? "").trim();
        let anchorReason: string | null = null;
        if (anchorQuery) {
          const found = await geocode(anchorQuery);
          if (found.lat !== null && found.lng !== null && found.address) {
            operations.push({
              op: "update_trip_day",
              label: `⚓ Ancora di ${dayLabel(day)}: ${found.address} (${found.lat}, ${found.lng}) — posizione stimata`,
              dayId: day.id,
              anchorAddress: found.address,
              anchorLat: found.lat,
              anchorLng: found.lng,
              anchorApprox: true,
            });
          } else {
            anchorReason = found.reason ?? "nessun risultato";
          }
        }

        // 2. Le tappe: il server non le geocodifica più (ticket 243/249). Si dice
        // all'agente quali restano senza pin, così chiama `google_maps_place` per ognuna.
        for (const stage of service.listStages(instanceId, day.id)) {
          if (stage.lat !== null && stage.lng !== null) continue;
          stagesNeedingCoordinates.push({
            stageId: stage.id,
            title: stage.activityTitle,
            address: stage.locationAddress,
          });
        }

        const stagesNote =
          stagesNeedingCoordinates.length > 0
            ? ` ${stagesNeedingCoordinates.length} tappe restano senza coordinate: usa google_maps_place e poi update_trip_stage.`
            : "";
        if (operations.length === 0) {
          return textResult({
            status: "no_changes",
            message:
              `Nessuna ancora da correggere in "${day.title}"` +
              (anchorReason ? ` (ancora: ${anchorReason})` : "") +
              "." +
              stagesNote,
            updated: 0,
            stagesNeedingCoordinates,
            ...(stagesNeedingCoordinates.length > 0 ? { hint: STAGE_COORDS_HINT } : {}),
          });
        }

        const proposed = proposePlan({
          summary: `Ricalcolo l'ancora di ${dayLabel(day)}`,
          operations,
        });
        return withExtra(proposed, {
          stagesNeedingCoordinates,
          ...(stagesNeedingCoordinates.length > 0 ? { hint: STAGE_COORDS_HINT } : {}),
        });
      },
    },

    {
      name: "generate_full_itinerary",
      label: TRIPS_TOOL_LABELS.generate_full_itinerary!,
      description:
        "Propone un itinerario intero in blocco: giorni con le loro tappe. L'ancora di ogni giorno (anchorName) si geocodifica con Nominatim (pin approssimativo); le tappe NON si geocodificano: passa lat/lng e placeId presi da google_maps_place per ogni tappa che vuoi sulla mappa, altrimenti resta senza coordinate (e il risultato te lo dice). Con replaceExisting i giorni già presenti vengono eliminati nella stessa proposta. Non scrive: prepara una card da confermare. Limiti: 14 giorni, 15 tappe per giorno, 120 passi.",
      parameters: GenerateFullItineraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GenerateFullItineraryParamsSchema>,
      ) {
        const instanceId = requireInstanceId(ctx);
        const requestedDays = params.itinerary.length;
        if (requestedDays > MAX_PLAN_DAYS) {
          return textResult({
            status: "error",
            message: `Troppi giorni in una proposta: ${requestedDays} (al massimo ${MAX_PLAN_DAYS} giorni). Dividi la richiesta in più proposte.`,
          });
        }
        for (const day of params.itinerary) {
          if (day.stages.length > MAX_PLAN_STAGES_PER_DAY) {
            return textResult({
              status: "error",
              message: `Giorno "${day.title}": ${day.stages.length} tappe (al massimo ${MAX_PLAN_STAGES_PER_DAY} per giorno). Dividi la giornata in due.`,
            });
          }
        }
        const requestedStages = params.itinerary.reduce(
          (total, day) => total + day.stages.length,
          0,
        );

        const existingDays = params.replaceExisting === true ? service.listDays(instanceId) : [];
        const totalSteps = existingDays.length + requestedDays + requestedStages;
        if (totalSteps > MAX_PLAN_OPERATIONS) {
          return textResult({
            status: "error",
            message: `Piano troppo grande: ${totalSteps} passi (massimo ${MAX_PLAN_OPERATIONS}). Chiedi di dividere l'itinerario in due proposte (es. giorni 1-7 e 8-14).`,
          });
        }

        const operations: TripsOperation[] = [];
        const ungeocoded: string[] = [];
        const geocodeReasons: string[] = [];

        for (const existing of existingDays) {
          const stageCount = service.listStages(instanceId, existing.id).length;
          operations.push({
            op: "delete_trip_day",
            label: `− ${dayLabel(existing)}${stageCount > 0 ? ` e le sue ${stageCount} tappe` : ""}`,
            dayId: existing.id,
            title: existing.title,
          });
        }

        let geocodedStages = 0;
        for (let dayIndex = 0; dayIndex < params.itinerary.length; dayIndex += 1) {
          const dayInput = params.itinerary[dayIndex]!;
          const key = `g${dayIndex + 1}`;
          const title = dayInput.title.trim();

          let anchorAddress: string | null = null;
          let anchorLat: number | null = null;
          let anchorLng: number | null = null;
          if (dayInput.anchorName?.trim()) {
            const found = await geocode(dayInput.anchorName);
            if (found.lat !== null && found.lng !== null && found.address) {
              anchorAddress = found.address;
              anchorLat = found.lat;
              anchorLng = found.lng;
            } else if (found.reason) {
              geocodeReasons.push(`ancora "${dayInput.anchorName}": ${found.reason}`);
            }
          }

          operations.push({
            op: "create_day",
            label: `+ ${dayLabel({ title, zones: dayInput.zones ?? null, dateStr: dayInput.dateStr ?? null })}`,
            key,
            title,
            ...(dayInput.subtitle !== undefined ? { subtitle: dayInput.subtitle } : {}),
            ...(dayInput.dateStr !== undefined ? { dateStr: dayInput.dateStr } : {}),
            ...(dayInput.dayName !== undefined ? { dayName: dayInput.dayName } : {}),
            ...(dayInput.zones !== undefined ? { zones: dayInput.zones } : {}),
            ...(anchorAddress !== null
              ? { anchorAddress, anchorLat, anchorLng, anchorApprox: true }
              : {}),
          });

          for (const stageInput of dayInput.stages) {
            const stageTitle = stageInput.activityTitle.trim();
            const lat = stageInput.lat ?? null;
            const lng = stageInput.lng ?? null;
            const locationAddress = stageInput.locationAddress ?? null;
            const placeId: string | null = stageInput.placeId?.trim() || null;

            // Le tappe non si geocodificano (decisione 243): coordinate e place_id
            // arrivano solo da google_maps_place, oppure la tappa resta senza pin.
            const geocoded = lat !== null && lng !== null;
            if (geocoded) geocodedStages += 1;
            else ungeocoded.push(`${title} · ${stageTitle}`);

            operations.push({
              op: "add_trip_stage",
              label: `+ Tappa (${title}): ${stageLabel({
                activityTitle: stageTitle,
                timeSlot: stageInput.timeSlot,
                locationAddress,
              })}${geocoded ? "" : " (senza coordinate)"}`,
              dayKey: key,
              activityTitle: stageTitle,
              description: stageInput.description ?? null,
              timeSlot: stageInput.timeSlot ?? null,
              icon: stageInput.icon ?? "📍",
              lat,
              lng,
              locationAddress,
              placeId,
              subSteps: stageInput.subSteps ?? [],
              imageUrl: null,
              mapsUrl: stageMapsUrl({
                lat,
                lng,
                placeId,
                locationAddress,
                activityTitle: stageTitle,
              }),
            });
          }
        }

        const deletedNote =
          existingDays.length > 0
            ? ` Elimino i ${existingDays.length} giorni già presenti.`
            : "";
        const geocodedNote =
          requestedStages > 0
            ? ` ${geocodedStages}/${requestedStages} tappe geocodificate${ungeocoded.length > 0 ? `, ${ungeocoded.length} senza coordinate` : ""}.`
            : "";

        const result = proposePlan({
          summary: `Nuovo itinerario: ${requestedDays} giorni, ${requestedStages} tappe.${deletedNote}${geocodedNote}`,
          operations,
        });

        // Il dettaglio della geocodifica mancata non sta nella card (è rumore per chi
        // conferma): sta nel risultato del tool, dove serve all'agente.
        if (ungeocoded.length === 0 && geocodeReasons.length === 0) return result;
        return withExtra(result, {
          geocoding: {
            geocodedStages,
            totalStages: requestedStages,
            ungeocoded,
            ...(geocodeReasons.length > 0 ? { reasons: geocodeReasons.slice(0, 10) } : {}),
            ...(ungeocoded.length > 0 ? { hint: STAGE_COORDS_HINT } : {}),
          },
        });
      },
    },
  ] as CustomToolDefinition[];
}
