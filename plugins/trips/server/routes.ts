import { Type } from "typebox";
import type { Context, Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { AppError } from "@core/http/errors";
import { defineRoute } from "@core/http/defineRoute";
import { requestInstanceId, type InstanceResolver } from "@core/instances";
import {
  defaultNominatimClient,
  type NominatimClient,
  type NominatimPlace,
} from "@core/places";
import type { UpdateTripStageInput } from "../types";
import { splitNominatimAddress, type TripsService } from "./tripsService";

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
  /**
   * Client Nominatim (ticket 245) per la ricerca luoghi del campo Luogo e l'ancora del
   * giorno. Assente = quello condiviso del Core (stesso rate-limit 1 req/s globale).
   */
  nominatim?: NominatimClient;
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
});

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

/**
 * Un risultato Nominatim → il minimo che serve al campo Luogo (nome, indirizzo,
 * coordinate). Niente `placeId`: quello lo dà solo la scheda Google Maps (`google_maps_place`).
 */
function nominatimSuggestion(place: NominatimPlace) {
  const name = place.displayName.split(",")[0]?.trim() || place.displayName.trim();
  return {
    name,
    address: place.displayName.trim(),
    lat: place.lat,
    lng: place.lon,
    osmId: place.osmId,
  };
}

export function mountTripsRoutes(
  api: Hono<AppEnv>,
  { service, resolveInstance, nominatim }: TripsRouteDeps,
): void {
  const nomi = nominatim ?? defaultNominatimClient;
  const instanceOf = (c: Context<AppEnv>, user: { id: string }) =>
    requestInstanceId(c, user, "trips", resolveInstance);

  // ------------------------------------------------------------------- posti
  // La ricerca del campo Luogo della tappa: **Nominatim** (ticket 249), nessuna chiave e
  // nessun `places.googleapis.com`. L'istanza si risolve come per tutte le altre rotte
  // (senza accesso al viaggio è 404). Un risultato solo (Nominatim, `limit=1`): il campo
  // Luogo è un suggerimento, la scheda completa la dà `google_maps_place`.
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
      const found = await nomi.geocode(splitNominatimAddress(text));
      return { results: found ? [nominatimSuggestion(found)] : [] };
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
      // L'ancora scritta a mano dalla UI si geocodifica con Nominatim (pin approssimativo).
      const coords = await service.geocodeDayAnchor(instanceId, body);
      return service.createDay(
        instanceId,
        coords
          ? { ...body, anchorLat: coords.lat, anchorLng: coords.lng, anchorApprox: coords.approx }
          : body,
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
        ? { ...body, anchorLat: coords.lat, anchorLng: coords.lng, anchorApprox: coords.approx }
        : body.anchorLat !== undefined || body.anchorLng !== undefined
          ? // Coordinate mandate a mano (o dalla scheda Google): non sono stimate da OSM.
            { ...body, anchorApprox: false }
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
      // Nessuna geocodifica server-side delle tappe (ticket 243/249): coordinate e
      // `placeId` arrivano solo dalla scheda `google_maps_place` o da chi compila il form.
      // Senza coordinate la tappa nasce lo stesso, «senza coordinate».
      return service.createStage(instanceId, body);
    },
  });

  defineRoute(api, {
    method: "patch",
    path: "/trips/stages/:id",
    params: IdParams,
    body: UpdateStageBody,
    handler: async ({ c, user, params, body }) => {
      const instanceId = instanceOf(c, user);
      const existing = service.listStages(instanceId).find((stage) => stage.id === params.id);
      const patch: UpdateTripStageInput = { ...body };
      // Indirizzo nuovo senza un `placeId` nuovo: quello salvato è la scheda del posto
      // vecchio e manderebbe il link Google Maps da un'altra parte.
      if (
        patch.placeId === undefined &&
        patch.locationAddress !== undefined &&
        existing &&
        (patch.locationAddress?.trim() || null) !== existing.locationAddress
      ) {
        patch.placeId = null;
      }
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
