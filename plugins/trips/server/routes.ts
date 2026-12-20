import { Type } from "typebox";
import type { Context, Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { AppError } from "@core/http/errors";
import { defineRoute } from "@core/http/defineRoute";
import { requestInstanceId, type InstanceResolver } from "@core/instances";
import { PlacesError, type Place, type PlacesClient } from "@core/places";
import { resolvePlacesClient } from "./places";
import type { TripsService } from "./tripsService";

/**
 * Rotte del plugin Viaggi (ticket 177), montate dal core sotto `/api`: tutto vive in
 * `/api/trips/*`, dentro il `routePrefix` dichiarato in `capabilities.ts`.
 *
 * Ogni rotta risolve l'istanza con `requestInstanceId`: `?instance=<id>` (se si è membri)
 * oppure l'istanza di default dell'utente. Viaggi **non** dichiara un'istanza di default —
 * il viaggio lo crea l'utente col «+» — quindi senza `?instance=` si usa l'**unica**
 * istanza visibile dell'app (convenzione unica di `instances/request.ts`), e con zero o
 * più di una si risponde 404: non si inventa un contenitore. Il servizio, poi, filtra
 * sempre per `instanceId`: un id di un altro viaggio non esiste (404), non è "vietato" (403).
 */
export interface TripsRouteDeps {
  service: TripsService;
  resolveInstance: InstanceResolver;
  /** Servizio Places del Core (ricerca posti del campo Luogo). Assente = quello condiviso. */
  places?: PlacesClient;
}

const IdParams = Type.Object({ id: Type.String({ minLength: 1 }) });

const NullableText = Type.Union([Type.String(), Type.Null()]);
const NullableLat = Type.Union([Type.Number({ minimum: -90, maximum: 90 }), Type.Null()]);
const NullableLng = Type.Union([
  Type.Number({ minimum: -180, maximum: 180 }),
  Type.Null(),
]);

const CreateDayBody = Type.Object(
  {
    title: Type.String({ minLength: 1 }),
    subtitle: Type.Optional(NullableText),
    zones: Type.Optional(NullableText),
    dateStr: Type.Optional(NullableText),
    dayName: Type.Optional(NullableText),
    anchorAddress: Type.Optional(NullableText),
    anchorLat: Type.Optional(NullableLat),
    anchorLng: Type.Optional(NullableLng),
    sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
  },
  { additionalProperties: false },
);

const UpdateDayBody = Type.Object(
  {
    title: Type.Optional(Type.String({ minLength: 1 })),
    subtitle: Type.Optional(NullableText),
    zones: Type.Optional(NullableText),
    dateStr: Type.Optional(NullableText),
    dayName: Type.Optional(NullableText),
    anchorAddress: Type.Optional(NullableText),
    anchorLat: Type.Optional(NullableLat),
    anchorLng: Type.Optional(NullableLng),
    sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
  },
  { additionalProperties: false },
);

const StagesQuery = Type.Object({
  dayId: Type.Optional(Type.String({ minLength: 1 })),
});

const CreateStageBody = Type.Object(
  {
    dayId: Type.String({ minLength: 1 }),
    activityTitle: Type.String({ minLength: 1 }),
    description: Type.Optional(NullableText),
    timeSlot: Type.Optional(NullableText),
    icon: Type.Optional(NullableText),
    lat: Type.Optional(NullableLat),
    lng: Type.Optional(NullableLng),
    locationAddress: Type.Optional(NullableText),
    placeId: Type.Optional(NullableText),
    subSteps: Type.Optional(Type.Array(Type.String())),
    imageUrl: Type.Optional(NullableText),
    sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
  },
  { additionalProperties: false },
);

const UpdateStageBody = Type.Object(
  {
    dayId: Type.Optional(Type.String({ minLength: 1 })),
    sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
    timeSlot: Type.Optional(NullableText),
    icon: Type.Optional(NullableText),
    activityTitle: Type.Optional(Type.String({ minLength: 1 })),
    description: Type.Optional(NullableText),
    lat: Type.Optional(NullableLat),
    lng: Type.Optional(NullableLng),
    locationAddress: Type.Optional(NullableText),
    placeId: Type.Optional(NullableText),
    subSteps: Type.Optional(Type.Array(Type.String())),
    imageUrl: Type.Optional(NullableText),
  },
  { additionalProperties: false },
);

const DocumentsQuery = Type.Object({
  stageId: Type.Optional(Type.String({ minLength: 1 })),
});

/** `GET /api/trips/places/search?instance=<id>&q=<testo>`: il testo del campo Luogo. */
const PlacesSearchQuery = Type.Object({
  q: Type.String({ minLength: 2, maxLength: 120 }),
  nearLat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })),
  nearLng: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })),
});

/** Raggio della zona preferita (`locationBias`, non esclude nulla): 50 km intorno al punto. */
const PLACES_NEAR_RADIUS_METERS = 50_000;

const CreateDocumentBody = Type.Object(
  {
    stageId: Type.String({ minLength: 1 }),
    file: Type.String({ minLength: 1 }),
    fileName: Type.String({ minLength: 1 }),
    fileType: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

/** Il `Content-Type` arriva dal client: si serve solo se ha la forma di un mime. */
function safeContentType(raw: string): string {
  return /^[\w.+-]+\/[\w.+-]+$/.test(raw) ? raw : "application/octet-stream";
}

/** Un `Place` del Core → il minimo che serve al campo Luogo (nome, indirizzo, coordinate). */
function placeSuggestion(place: Place) {
  return {
    name: place.name,
    address: place.address,
    lat: place.location?.lat ?? null,
    lng: place.location?.lng ?? null,
    placeId: place.placeId,
  };
}

/**
 * `PlacesError` → risposta HTTP leggibile: 429 se il freno giornaliero è scattato, 503 se
 * manca la chiave. Il messaggio del client è già redatto (nessuna chiave nei log né nel
 * corpo); gli altri errori restano al gestore centrale (500).
 */
function placesError(err: unknown): unknown {
  if (err instanceof PlacesError) {
    if (err.code === "DAILY_CAP_REACHED") {
      return new AppError(
        "RATE_LIMITED",
        "Ricerca posti: limite giornaliero raggiunto, riprova domani",
        429,
      );
    }
    if (err.code === "MISSING_API_KEY") {
      return new AppError(
        "INTERNAL",
        "Ricerca posti non disponibile: manca la chiave Google Places",
        503,
      );
    }
  }
  return err;
}

export function mountTripsRoutes(
  api: Hono<AppEnv>,
  { service, resolveInstance, places }: TripsRouteDeps,
): void {
  const instanceOf = (c: Context<AppEnv>, user: { id: string }) =>
    requestInstanceId(c, user, "trips", resolveInstance);

  // ------------------------------------------------------------------- posti
  // La ricerca del campo Luogo della tappa: un proxy sulla Places API del Core. L'istanza
  // si risolve come per tutte le altre rotte (senza accesso al viaggio è 404) e il client
  // è quello condiviso: la quota giornaliera vive lì e non si azzera a ogni richiesta.
  defineRoute(api, {
    method: "get",
    path: "/trips/places/search",
    query: PlacesSearchQuery,
    handler: async ({ c, user, query }) => {
      instanceOf(c, user);
      const text = query.q.trim();
      if (text.length < 2) {
        throw new AppError("VALIDATION", "Scrivi almeno 2 caratteri per cercare un luogo", 400);
      }
      const near =
        query.nearLat !== undefined && query.nearLng !== undefined
          ? {
              locationBias: {
                circle: {
                  lat: query.nearLat,
                  lng: query.nearLng,
                  radiusMeters: PLACES_NEAR_RADIUS_METERS,
                },
              },
            }
          : {};
      try {
        const found = await resolvePlacesClient(places).searchText({
          query: text,
          maxResults: 5,
          languageCode: "it",
          ...near,
        });
        return { results: found.map(placeSuggestion) };
      } catch (err) {
        throw placesError(err);
      }
    },
  });

  // ------------------------------------------------------------------ giorni
  defineRoute(api, {
    method: "get",
    path: "/trips/days",
    handler: ({ c, user }) => service.listDays(instanceOf(c, user)),
  });

  defineRoute(api, {
    method: "post",
    path: "/trips/days",
    body: CreateDayBody,
    status: 201,
    handler: async ({ c, user, body }) => {
      const instanceId = instanceOf(c, user);
      // L'ancora scritta a mano dalla UI si geocodifica come il luogo di una tappa.
      const coords = await service.geocodeDayAnchor(instanceId, body);
      return service.createDay(
        instanceId,
        coords ? { ...body, anchorLat: coords.lat, anchorLng: coords.lng } : body,
      );
    },
  });

  defineRoute(api, {
    method: "patch",
    path: "/trips/days/:id",
    params: IdParams,
    body: UpdateDayBody,
    handler: async ({ c, user, params, body }) => {
      const instanceId = instanceOf(c, user);
      const coords = await service.geocodeDayAnchor(instanceId, body, params.id);
      const patch = coords
        ? { ...body, anchorLat: coords.lat, anchorLng: coords.lng }
        : body;
      const updated = service.updateDay(instanceId, params.id, patch);
      if (!updated) throw new AppError("NOT_FOUND", "Giorno non trovato", 404);
      return updated;
    },
  });

  defineRoute(api, {
    method: "delete",
    path: "/trips/days/:id",
    params: IdParams,
    handler: ({ c, user, params }) => {
      const removed = service.deleteDay(instanceOf(c, user), params.id);
      if (!removed) throw new AppError("NOT_FOUND", "Giorno non trovato", 404);
      return { ok: true };
    },
  });

  // ------------------------------------------------------------------- tappe
  defineRoute(api, {
    method: "get",
    path: "/trips/stages",
    query: StagesQuery,
    handler: ({ c, user, query }) =>
      service.listStages(instanceOf(c, user), query.dayId),
  });

  defineRoute(api, {
    method: "post",
    path: "/trips/stages",
    body: CreateStageBody,
    status: 201,
    handler: async ({ c, user, body }) => {
      const instanceId = instanceOf(c, user);
      // Senza coordinate esplicite si geocodifica l'indirizzo (se c'è): se Places non
      // risponde, la tappa nasce lo stesso senza coordinate.
      const coords = await service.geocodeStage(instanceId, body);
      // Il `place_id` del posto scelto dalla UI vince; se non c'è, si usa quello della
      // geocodifica (Places lo restituisce insieme alle coordinate).
      const placeId = body.placeId !== undefined ? body.placeId : (coords?.placeId ?? undefined);
      return service.createStage(instanceId, {
        ...body,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        ...(placeId !== undefined ? { placeId } : {}),
      });
    },
  });

  defineRoute(api, {
    method: "patch",
    path: "/trips/stages/:id",
    params: IdParams,
    body: UpdateStageBody,
    handler: async ({ c, user, params, body }) => {
      const instanceId = instanceOf(c, user);
      const coords = await service.geocodeStage(instanceId, body, params.id);
      const placeId = body.placeId !== undefined ? body.placeId : (coords?.placeId ?? undefined);
      const patch = {
        ...body,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        ...(placeId !== undefined ? { placeId } : {}),
      };
      const updated = service.updateStage(instanceId, params.id, patch);
      if (!updated) throw new AppError("NOT_FOUND", "Tappa non trovata", 404);
      return updated;
    },
  });

  defineRoute(api, {
    method: "delete",
    path: "/trips/stages/:id",
    params: IdParams,
    handler: ({ c, user, params }) => {
      const removed = service.deleteStage(instanceOf(c, user), params.id);
      if (!removed) throw new AppError("NOT_FOUND", "Tappa non trovata", 404);
      return { ok: true };
    },
  });

  // -------------------------------------------------------------- documenti
  defineRoute(api, {
    method: "get",
    path: "/trips/documents",
    query: DocumentsQuery,
    handler: ({ c, user, query }) =>
      service.listDocuments(instanceOf(c, user), query.stageId),
  });

  defineRoute(api, {
    method: "post",
    path: "/trips/documents",
    body: CreateDocumentBody,
    status: 201,
    handler: ({ c, user, body }) =>
      service.createDocument(instanceOf(c, user), body),
  });

  // GET /api/trips/documents/:id/file — il file del workspace dell'istanza.
  defineRoute(api, {
    method: "get",
    path: "/trips/documents/:id/file",
    params: IdParams,
    handler: ({ c, user, params }) => {
      const resolved = service.resolveDocumentFile(instanceOf(c, user), params.id);
      if (!resolved) throw new AppError("NOT_FOUND", "Documento non trovato", 404);
      const file = Bun.file(resolved.path);
      return new Response(file, {
        headers: {
          "Content-Type": safeContentType(resolved.fileType),
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(resolved.fileName)}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
  });

  defineRoute(api, {
    method: "delete",
    path: "/trips/documents/:id",
    params: IdParams,
    handler: ({ c, user, params }) => {
      const removed = service.deleteDocument(instanceOf(c, user), params.id);
      if (!removed) throw new AppError("NOT_FOUND", "Documento non trovato", 404);
      return { ok: true };
    },
  });
}
