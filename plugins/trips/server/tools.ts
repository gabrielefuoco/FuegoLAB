import { Type, type Static } from "typebox";
import { proposePendingAction, type HitlDatabase } from "@core/hitl/propose";
import { PlacesError, type Place, type PlacesClient } from "@core/places";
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
import { resolvePlacesClient } from "./places";
import { createTripsService, type TripsService } from "./tripsService";

/**
 * I tool del **Pianificatore** (ticket 178): i tool di Viaggetto portati nel plugin Viaggi,
 * senza routing.
 *
 * Due famiglie, due destini diversi:
 *
 * - **lettura** — eseguono subito: `get_itinerary`, `search_places`,
 *   `find_nearby_places` (servizio Places del Core, niente voti né foto: la maschera dei
 *   campi è quella di `core/places`), `get_weather_forecast` (open-meteo, nessuna chiave),
 *   `fetch_place_details` (Wikipedia in italiano).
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
 * La geocodifica è un effetto **del tool, prima della proposta**: quando il piano arriva
 * all'utente le coordinate ci sono già (o si dice che non ci sono). Ha un tetto per
 * chiamata (`maxGeocodeLookups`) perché la Maps Demo Key ha 100 richieste al giorno e un
 * giro di tool impazzito non deve bruciarle.
 */

export const TRIPS_TOOL_LABELS: Record<string, string> = {
  get_itinerary: "Leggo l'itinerario...",
  search_places: "Cerco i posti...",
  find_nearby_places: "Guardo cosa c'è vicino...",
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

/** Tetto di ricerche Places per singola proposta (la quota giornaliera è 100). */
export const DEFAULT_MAX_GEOCODE_LOOKUPS = 25;

/** Oltre questa lunghezza una descrizione viene accorciata nel risultato di lettura. */
const MAX_DESCRIPTION_CHARS = 600;

export interface TripsToolsDeps {
  service?: TripsService;
  /** Servizio Places del Core (ticket 213). Assente = quello condiviso da env. */
  places?: PlacesClient;
  /** DB per `proposePendingAction`. Assente = quello di default del Core. */
  database?: HitlDatabase;
  /** `fetch` per meteo e Wikipedia: nei test è finto, niente rete. */
  fetchImpl?: FetchLike;
  /** Tetto di ricerche Places per chiamata (default `DEFAULT_MAX_GEOCODE_LOOKUPS`). */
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

function errorResult(err: unknown, options: { placesFallback?: boolean } = {}) {
  if (err instanceof PlacesError) {
    const quota = isPlacesQuotaError(err);
    return textResult({
      status: "error",
      code: err.code,
      message: err.message,
      ...(options.placesFallback === true && quota
        ? { hint: PLACES_QUOTA_FALLBACK_HINT }
        : {}),
    });
  }
  return textResult({
    status: "error",
    message: err instanceof Error ? err.message : String(err),
  });
}

/** Quota della Maps Demo Key finita o chiave assente: Places non è utilizzabile adesso. */
function isPlacesQuotaError(err: PlacesError): boolean {
  if (err.code === "DAILY_CAP_REACHED" || err.code === "MISSING_API_KEY") return true;
  return err.code === "HTTP_ERROR" && (err.status === 403 || err.status === 429);
}

/**
 * Cosa deve fare l'agente quando Places non risponde per quota: il Pianificatore non
 * deve saltare il carosello (le foto arrivano da nome+indirizzo, senza Places).
 */
const PLACES_QUOTA_FALLBACK_HINT =
  "Quota Google Places non disponibile: ripiega su web_search (o sulla ricerca delegata) e " +
  "costruisci comunque il PlacesCarousel, con lat=0 e lng=0 se non hai le coordinate, " +
  "mettendo nome e indirizzo completo (con città) in ogni PlaceCard; il link a Google Maps " +
  "si dà come https://www.google.com/maps/search/?api=1&query=<nome+indirizzo> (URL-encoded; " +
  "aggiungi &query_place_id=<placeId> se lo conosci) anche senza coordinate. " +
  "Non scrivere che mancano foto/carosello/mappa.";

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

/** Un `Place` del Core → la forma compatta che vede il modello (senza rating: non c'è). */
function placeView(place: Place) {
  return {
    name: place.name,
    address: place.address,
    placeId: place.placeId,
    lat: place.location?.lat ?? null,
    lng: place.location?.lng ?? null,
    primaryType: place.primaryType,
    openingHours: place.openingHours,
    mapsUrl: place.mapsUrl,
  };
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

const SearchPlacesParamsSchema = Type.Object({
  query: Type.String({
    minLength: 1,
    description:
      "Testo libero: «ristoranti a Tropea», il nome di un locale, un indirizzo. Restituisce nome, indirizzo, coordinate, place_id e orari.",
  }),
  maxResults: Type.Optional(Type.Number({ minimum: 1, maximum: 10 })),
  nearLat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })),
  nearLng: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })),
  openNow: Type.Optional(Type.Boolean({ description: "Solo posti aperti adesso" })),
  includedType: Type.Optional(
    Type.String({
      description: 'Un tipo Google Places (es. "restaurant", "museum", "parking").',
    }),
  ),
});

const FindNearbyPlacesParamsSchema = Type.Object({
  lat: Type.Number({ minimum: -90, maximum: 90 }),
  lng: Type.Number({ minimum: -180, maximum: 180 }),
  query: Type.Optional(
    Type.String({ description: 'Cosa cercare intorno al punto (es. "ristorante pesce")' }),
  ),
  includedTypes: Type.Optional(
    Type.Array(Type.String(), {
      maxItems: 5,
      description: 'Tipi Google Places (es. ["restaurant","cafe"]). Alternativo o aggiuntivo a query.',
    }),
  ),
  radiusMeters: Type.Optional(
    Type.Number({ minimum: 1, maximum: 50000, description: "Raggio in metri (default 1500)" }),
  ),
  maxResults: Type.Optional(Type.Number({ minimum: 1, maximum: 10 })),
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
        "place_id Google del posto (quello che dà search_places/find_nearby_places): si salva sulla tappa e finisce nel link Google Maps. Se lo passi non si geocodifica di nuovo.",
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
        "place_id Google del nuovo posto (da search_places): aggiorna quello salvato sulla tappa. Se lo passi non si geocodifica di nuovo.",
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
            "place_id Google del posto (da search_places): si salva sulla tappa e finisce nel link Google Maps. Se lo passi non si geocodifica di nuovo.",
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
  const client = () => resolvePlacesClient(deps.places);

  // Il tetto di geocodifica vale per la singola chiamata di tool (questo `createTripsTools`
  // nasce a ogni sessione/turno), non per il processo: la quota giornaliera la difende il
  // freno del client Places.
  const geocodeBudget = {
    left: deps.maxGeocodeLookups ?? DEFAULT_MAX_GEOCODE_LOOKUPS,
  };

  function findDay(instanceId: string, dayId: string): TripDay | null {
    return service.listDays(instanceId).find((day) => day.id === dayId) ?? null;
  }

  function findStage(instanceId: string, stageId: string): TripStage | null {
    return service.listStages(instanceId).find((stage) => stage.id === stageId) ?? null;
  }

  /**
   * Geocodifica un nome/indirizzo con Places (Text Search, 1 risultato). Non lancia mai:
   * un buco di geocodifica non deve far fallire una proposta — si propone senza coordinate
   * e si dice all'agente perché.
   */
  async function geocode(
    query: string,
    near?: { lat: number; lng: number } | null,
  ): Promise<{ place: Place | null; reason?: string }> {
    const trimmed = cleanGeocodeQuery(query);
    if (!trimmed) return { place: null, reason: "testo vuoto da geocodificare" };
    if (geocodeBudget.left <= 0) {
      return {
        place: null,
        reason: `tetto di ${deps.maxGeocodeLookups ?? DEFAULT_MAX_GEOCODE_LOOKUPS} geocodifiche per proposta raggiunto`,
      };
    }
    geocodeBudget.left -= 1;
    try {
      const results = await client().searchText({
        query: trimmed,
        maxResults: 1,
        languageCode: "it",
        ...(near
          ? {
              locationBias: {
                circle: { lat: near.lat, lng: near.lng, radiusMeters: 30000 },
              },
            }
          : {}),
      });
      const place = results[0] ?? null;
      return place ? { place } : { place: null, reason: "nessun risultato" };
    } catch (err) {
      return {
        place: null,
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
      name: "search_places",
      label: TRIPS_TOOL_LABELS.search_places!,
      description:
        "Cerca posti con Google Places (Places API New): restituisce nome, indirizzo, coordinate, place_id, orari e link Google Maps. Nessun voto né recensione (quelli arrivano dalla ricerca delegata).",
      parameters: SearchPlacesParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SearchPlacesParamsSchema>) {
        const near =
          params.nearLat !== undefined &&
          params.nearLng !== undefined &&
          validCoords(params.nearLat, params.nearLng)
            ? { lat: params.nearLat, lng: params.nearLng }
            : null;

        try {
          const results = await client().searchText({
            query: params.query,
            maxResults: params.maxResults ?? 5,
            languageCode: "it",
            ...(params.openNow === true ? { openNow: true } : {}),
            ...(params.includedType ? { includedType: params.includedType } : {}),
            ...(near
              ? {
                  locationBias: {
                    circle: { lat: near.lat, lng: near.lng, radiusMeters: 30000 },
                  },
                }
              : {}),
          });
          return textResult({
            query: params.query,
            count: results.length,
            results: results.map(placeView),
            // La quota della Maps Demo Key è condivisa (server + browser): si mostra qui,
            // così l'agente (e chi legge il risultato) sa quando fermarsi.
            quota: client().quota(),
          });
        } catch (err) {
          return errorResult(err, { placesFallback: true });
        }
      },
    },

    {
      name: "find_nearby_places",
      label: TRIPS_TOOL_LABELS.find_nearby_places!,
      description:
        "Cerca punti di interesse intorno a coordinate (es. ristoranti, parcheggi, farmacie): con `query` fa una ricerca testuale nella zona, con `includedTypes` usa la ricerca per tipo di Places. Restituisce nome, indirizzo, coordinate, place_id, orari e link Google Maps.",
      parameters: FindNearbyPlacesParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof FindNearbyPlacesParamsSchema>,
      ) {
        const radiusMeters = params.radiusMeters ?? 1500;
        const maxResults = params.maxResults ?? 5;
        const types = (params.includedTypes ?? []).map((type) => type.trim()).filter(Boolean);
        const query = params.query?.trim();

        if (!query && types.length === 0) {
          return textResult({
            status: "error",
            message: "Serve `query` (testo) oppure `includedTypes` (tipi Google Places).",
          });
        }

        try {
          // Con un testo libero la ricerca giusta è searchText con la zona preferita; la
          // ricerca per solo tipo è searchNearby (che l'API New non fa a parole).
          const results = query
            ? await client().searchText({
                query,
                maxResults,
                languageCode: "it",
                ...(types[0] ? { includedType: types[0] } : {}),
                locationBias: {
                  circle: { lat: params.lat, lng: params.lng, radiusMeters },
                },
              })
            : await client().searchNearby({
                center: { lat: params.lat, lng: params.lng },
                radiusMeters,
                includedTypes: types,
                maxResults,
                languageCode: "it",
              });
          return textResult({
            center: { lat: params.lat, lng: params.lng },
            radiusMeters,
            count: results.length,
            results: results.map(placeView),
            quota: client().quota(),
          });
        } catch (err) {
          return errorResult(err, { placesFallback: true });
        }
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
        "Propone di aggiungere una tappa a un giorno (dayId da get_itinerary) e, se indicato, a un orario (timeSlot). Se hai già il posto da search_places/find_nearby_places passa placeId (e lat/lng): niente nuova geocodifica. Altrimenti l'indirizzo o il nome viene geocodificato con Places e il place_id che ne esce si salva sulla tappa. La proposta porta il link a Google Maps (nome+indirizzo+place_id). Non scrive: prepara una card da confermare.",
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

        let lat = params.lat ?? null;
        let lng = params.lng ?? null;
        let locationAddress = params.locationAddress ?? null;
        let placeId: string | null = params.placeId?.trim() || null;
        let geocoding: { ok: boolean; reason?: string } | null = null;

        const hasExplicitCoords =
          typeof params.lat === "number" || typeof params.lng === "number";
        if (hasExplicitCoords && !validCoords(params.lat ?? undefined, params.lng ?? undefined)) {
          return textResult({
            status: "error",
            message: "lat e lng vanno passate insieme, con valori validi (-90..90, -180..180).",
          });
        }

        // Con un placeId già noto (da search_places) il posto è risolto: non si geocodifica.
        if (!hasExplicitCoords && placeId === null) {
          const query = (params.locationAddress ?? params.activityTitle ?? "").trim();
          if (query) {
            const near =
              typeof day.anchorLat === "number" && typeof day.anchorLng === "number"
                ? { lat: day.anchorLat, lng: day.anchorLng }
                : null;
            const found = await geocode(query, near);
            if (found.place) {
              lat = found.place.location?.lat ?? null;
              lng = found.place.location?.lng ?? null;
              locationAddress = found.place.address ?? locationAddress ?? found.place.name;
              placeId = found.place.placeId;
              geocoding = { ok: lat !== null && lng !== null };
            } else {
              geocoding = { ok: false, ...(found.reason ? { reason: found.reason } : {}) };
            }
          }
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

        return proposePlan({
          summary: `Nuova tappa in ${dayLabel(day)}: «${title}»`,
          operations: [operation],
        });
      },
    },

    {
      name: "update_trip_stage",
      label: TRIPS_TOOL_LABELS.update_trip_stage!,
      description:
        "Propone di aggiornare una tappa esistente (titolo, descrizione, orario, icona, indirizzo, placeId, sottopassi, ordine). Se cambi indirizzo o titolo senza passare le coordinate né un placeId, la nuova posizione viene geocodificata con Places (e il place_id che ne esce si salva sulla tappa). Non scrive: prepara una card da confermare.",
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

        const day = findDay(instanceId, stage.dayId);
        const title = params.activityTitle?.trim();
        const nextTitle = title ?? stage.activityTitle;
        const nextAddress =
          params.locationAddress !== undefined ? params.locationAddress : stage.locationAddress;

        let lat: number | null | undefined = hasExplicitCoords ? (params.lat ?? null) : undefined;
        let lng: number | null | undefined = hasExplicitCoords ? (params.lng ?? null) : undefined;
        let locationAddress = params.locationAddress;
        let mapsUrl: string | null | undefined;
        // `undefined` = non toccare il place_id salvato; `null` = azzerarlo.
        let placeId: string | null | undefined =
          params.placeId !== undefined ? params.placeId?.trim() || null : undefined;

        const addressChanged =
          params.locationAddress !== undefined ||
          (title !== undefined && title !== stage.activityTitle);
        // L'indirizzo è davvero un altro (la PATCH della UI rimanda spesso lo stesso).
        const addressValueChanged =
          params.locationAddress !== undefined &&
          (params.locationAddress?.trim() || null) !== stage.locationAddress;

        // Con un placeId esplicito il posto è già risolto: niente geocodifica.
        if (!hasExplicitCoords && addressChanged && placeId === undefined) {
          const query = (nextAddress ?? nextTitle).trim();
          if (query) {
            const near =
              day && typeof day.anchorLat === "number" && typeof day.anchorLng === "number"
                ? { lat: day.anchorLat, lng: day.anchorLng }
                : null;
            const found = await geocode(query, near);
            if (found.place) {
              lat = found.place.location?.lat ?? null;
              lng = found.place.location?.lng ?? null;
              locationAddress = found.place.address ?? nextAddress;
              placeId = found.place.placeId;
              mapsUrl = stageMapsUrl({
                lat: lat ?? null,
                lng: lng ?? null,
                placeId: placeId ?? null,
                locationAddress,
                activityTitle: nextTitle,
              });
            } else {
              // L'indirizzo è cambiato e il nuovo posto non si trova: il place_id vecchio
              // non vale più (manderebbe il link sulla scheda sbagliata).
              placeId = null;
            }
          }
        } else if (placeId === undefined && addressValueChanged) {
          // Indirizzo nuovo ma nessun place_id nuovo (coordinate esplicite): quello salvato
          // è la scheda del posto vecchio.
          placeId = null;
        } else if (!hasExplicitCoords && addressValueChanged && placeId) {
          // placeId esplicito (da search_places) e indirizzo nuovo, senza coordinate: il
          // posto è risolto, ma le coordinate del vecchio indirizzo non valgono più.
          lat = null;
          lng = null;
        }

        if (mapsUrl === undefined) {
          mapsUrl = stageMapsUrl({
            lat: lat !== undefined ? lat : stage.lat,
            lng: lng !== undefined ? lng : stage.lng,
            placeId: placeId !== undefined ? placeId : stage.placeId,
            locationAddress: locationAddress !== undefined ? locationAddress : stage.locationAddress,
            activityTitle: nextTitle,
          });
        }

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

        return proposePlan({
          summary: `Aggiorno la tappa «${stage.activityTitle}»`,
          operations: [operation],
        });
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
        "Propone di impostare l'ancora geografica di un giorno (una città o località): cerca il nome con Places e propone indirizzo e coordinate. Da usare prima di aggiungere tappe a un giorno che si svolge altrove rispetto al titolo del viaggio. Non scrive: prepara una card da confermare.",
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
        if (!found.place) {
          return textResult({
            status: "error",
            message: `Non ho trovato la località "${params.locationName}" (${found.reason ?? "nessun risultato"}). Chiedi un nome o un indirizzo più preciso.`,
          });
        }
        const place = found.place;
        const lat = place.location?.lat ?? null;
        const lng = place.location?.lng ?? null;
        const address = place.address ?? place.name ?? params.locationName;
        if (lat === null || lng === null) {
          return textResult({
            status: "error",
            message: `Places non ha dato coordinate per "${params.locationName}".`,
          });
        }

        return proposePlan({
          summary: `Ancora di ${dayLabel(day)}: ${address}`,
          operations: [
            {
              op: "update_trip_day",
              label: `⚓ Ancora di ${dayLabel(day)}: ${address} (${lat}, ${lng})`,
              dayId: day.id,
              anchorAddress: address,
              anchorLat: lat,
              anchorLng: lng,
            },
          ],
        });
      },
    },

    {
      name: "fix_geocoding_for_day",
      label: TRIPS_TOOL_LABELS.fix_geocoding_for_day!,
      description:
        "Propone di correggere le coordinate di tutte le tappe di un giorno, geocodificando indirizzo e titolo con Places (usando l'ancora del giorno come preferenza). Usalo quando l'utente dice che le posizioni sulla mappa sono sbagliate. Non scrive: prepara una card da confermare.",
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

        const stages = service.listStages(instanceId, day.id);
        if (stages.length === 0) {
          return textResult({
            status: "no_changes",
            message: `Il giorno "${day.title}" non ha tappe da geocodificare.`,
            updated: 0,
            failures: [],
          });
        }

        const near =
          typeof day.anchorLat === "number" && typeof day.anchorLng === "number"
            ? { lat: day.anchorLat, lng: day.anchorLng }
            : null;
        const anchorLabel = day.anchorAddress ?? null;

        const operations: TripsOperation[] = [];
        const failures: Array<{ stageId: string; title: string; reason: string }> = [];

        for (const stage of stages) {
          const raw = (stage.locationAddress ?? stage.activityTitle ?? "").trim();
          if (!raw) {
            failures.push({ stageId: stage.id, title: stage.activityTitle, reason: "nessun testo" });
            continue;
          }
          const cleaned = cleanGeocodeQuery(raw);
          const query =
            near && anchorLabel && cleaned.length >= 30 ? `${cleaned}, ${anchorLabel}` : cleaned;

          const found = await geocode(query, near);
          const place = found.place;
          const lat = place?.location?.lat ?? null;
          const lng = place?.location?.lng ?? null;
          if (!place || lat === null || lng === null) {
            failures.push({
              stageId: stage.id,
              title: stage.activityTitle,
              reason: found.reason ?? "nessun risultato",
            });
            continue;
          }

          const address = place.address ?? stage.locationAddress ?? place.name;
          operations.push({
            op: "update_trip_stage",
            label: `📍 Coordinate: ${stageLabel({
              activityTitle: stage.activityTitle,
              timeSlot: stage.timeSlot,
              locationAddress: address,
            })} (${lat}, ${lng})`,
            stageId: stage.id,
            lat,
            lng,
            locationAddress: address,
            placeId: place.placeId,
            mapsUrl: stageMapsUrl({
              lat,
              lng,
              placeId: place.placeId,
              locationAddress: address,
              activityTitle: stage.activityTitle,
            }),
          });
        }

        if (operations.length === 0) {
          return textResult({
            status: "no_changes",
            message: `Non sono riuscito a geocodificare nessuna tappa di "${day.title}".`,
            updated: 0,
            failures,
          });
        }

        const result = proposePlan({
          summary: `Correggo le coordinate di ${operations.length} tappe di ${dayLabel(day)}${failures.length > 0 ? ` (${failures.length} non trovate)` : ""}`,
          operations,
        });
        return result;
      },
    },

    {
      name: "generate_full_itinerary",
      label: TRIPS_TOOL_LABELS.generate_full_itinerary!,
      description:
        "Propone un itinerario intero in blocco: giorni con le loro tappe, geocodificando i nomi con Places (ogni tappa porta il link Google Maps). Con replaceExisting i giorni già presenti vengono eliminati nella stessa proposta. Non scrive: prepara una card da confermare. Limiti: 14 giorni, 15 tappe per giorno, 120 passi.",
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
            const found = await geocode(dayInput.anchorName, null);
            if (found.place) {
              anchorAddress = found.place.address ?? found.place.name ?? dayInput.anchorName.trim();
              anchorLat = found.place.location?.lat ?? null;
              anchorLng = found.place.location?.lng ?? null;
            } else if (found.reason) {
              geocodeReasons.push(`ancora "${dayInput.anchorName}": ${found.reason}`);
            }
          }
          const near =
            anchorLat !== null && anchorLng !== null
              ? { lat: anchorLat, lng: anchorLng }
              : null;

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
              ? { anchorAddress, anchorLat, anchorLng }
              : {}),
          });

          for (const stageInput of dayInput.stages) {
            const stageTitle = stageInput.activityTitle.trim();
            let lat = stageInput.lat ?? null;
            let lng = stageInput.lng ?? null;
            let locationAddress = stageInput.locationAddress ?? null;
            let placeId: string | null = stageInput.placeId?.trim() || null;

            const hasExplicitCoords =
              typeof stageInput.lat === "number" && typeof stageInput.lng === "number";
            // Un placeId già noto (da search_places) risolve il posto: niente geocodifica.
            if (!hasExplicitCoords && placeId === null) {
              const query = (stageInput.locationAddress ?? stageTitle).trim();
              const found = await geocode(query, near);
              if (found.place) {
                lat = found.place.location?.lat ?? null;
                lng = found.place.location?.lng ?? null;
                locationAddress = found.place.address ?? locationAddress ?? found.place.name;
                placeId = found.place.placeId;
              } else if (found.reason) {
                geocodeReasons.push(`«${stageTitle}»: ${found.reason}`);
              }
            }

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
        const parsed = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
        return textResult({
          ...parsed,
          geocoding: {
            geocodedStages,
            totalStages: requestedStages,
            ungeocoded,
            ...(geocodeReasons.length > 0 ? { reasons: geocodeReasons.slice(0, 10) } : {}),
          },
        });
      },
    },
  ] as CustomToolDefinition[];
}
