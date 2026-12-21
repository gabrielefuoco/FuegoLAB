import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../auth/types";
import { defineRoute } from "../http/defineRoute";
import { jsonError } from "../http/errors";
import {
  createPlacePhotosService,
  type PlacePhotoInput,
  type PlacePhotosService,
} from "./photos";

export interface PlacePhotoRoutesDeps {
  /** Servizio foto iniettato (test); assente = uno nuovo con i default. */
  service?: PlacePhotosService;
}

/**
 * Parametri accettati dalle rotte foto. **Le coordinate non servono**: bastano `q`
 * oppure `name` (+ `address`), che il servizio risolve via ricerca Maps senza Places API.
 * `lat`/`lng`, quando ci sono, devono essere validi (400 se fuori range).
 */
const photoFields = {
  name: Type.Optional(Type.String({ maxLength: 240 })),
  address: Type.Optional(Type.String({ maxLength: 300 })),
  q: Type.Optional(Type.String({ maxLength: 300 })),
  lat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })),
  lng: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })),
  placeId: Type.Optional(Type.String({ maxLength: 300 })),
};

const PlacePhotosQuery = Type.Object({
  ...photoFields,
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 10, default: 3 })),
});

const PlacePhotoBytesQuery = Type.Object({
  ...photoFields,
  i: Type.Optional(Type.Integer({ minimum: 0, maximum: 9, default: 0 })),
  large: Type.Optional(
    Type.Union([Type.Integer({ minimum: 0, maximum: 1 }), Type.Boolean()]),
  ),
});

type PhotoQuery = {
  name?: string;
  address?: string;
  q?: string;
  lat?: number;
  lng?: number;
  placeId?: string;
};

function inputOf(query: PhotoQuery): PlacePhotoInput {
  return {
    name: query.name ?? null,
    address: query.address ?? null,
    query: query.q ?? null,
    lat: query.lat ?? null,
    lng: query.lng ?? null,
    placeId: query.placeId ?? null,
  };
}

/** URL del proxy bytes: è quello che la UI mette negli `<img>` (contratto con lo slave UI). */
export function placePhotoProxyUrl(
  query: PhotoQuery,
  index: number,
  options: { large?: boolean } = {},
): string {
  const params = new URLSearchParams();
  if (query.name) params.set("name", query.name);
  if (query.address) params.set("address", query.address);
  if (query.lat !== undefined) params.set("lat", String(query.lat));
  if (query.lng !== undefined) params.set("lng", String(query.lng));
  if (query.placeId) params.set("placeId", query.placeId);
  if (query.q) params.set("q", query.q);
  params.set("i", String(index));
  if (options.large === true) params.set("large", "1");
  return `/api/places/photo?${params.toString()}`;
}

/**
 * Rotte foto dei posti (Core, sotto il router autenticato `/api`):
 *
 * - `GET /api/places/photos?name=&address=&q=&lat=&lng=&placeId=&limit=3` →
 *   `{ photos: [{ url, largeUrl }] }`: `url` è il proxy `/api/places/photo?...&i=<n>`
 *   (480×360), `largeUrl` lo stesso proxy con `&large=1` (1200×900, per il visore
 *   fullscreen). `limit` default 3, massimo 10. Se non ci sono foto: `{ photos: [] }`
 *   (mai errore per lo scraping fallito).
 * - `GET /api/places/photo?name=&address=&q=&lat=&lng=&placeId=&i=0&large=1` → bytes
 *   `image/jpeg` (o il content-type dell'immagine) con `Cache-Control: private`; `404`
 *   generico se la foto non c'è. Nessun dettaglio interno nella risposta.
 *
 * Coordinate non obbligatorie: `q` da solo oppure `name` (+ `address`) bastano — il
 * servizio risolve le foto con la ricerca Maps, senza consumare la quota Places.
 */
export function createPlacePhotoRoutes(
  deps: PlacePhotoRoutesDeps = {},
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const service = deps.service ?? createPlacePhotosService();

  defineRoute(router, {
    method: "get",
    path: "/places/photos",
    query: PlacePhotosQuery,
    handler: async ({ query }) => {
      const input = inputOf(query);
      const photos = await service.photos(input, query.limit ?? 3);
      return {
        photos: photos.map((_, index) => ({
          url: placePhotoProxyUrl(query, index),
          largeUrl: placePhotoProxyUrl(query, index, { large: true }),
        })),
      };
    },
  });

  defineRoute(router, {
    method: "get",
    path: "/places/photo",
    query: PlacePhotoBytesQuery,
    handler: async ({ c, query }) => {
      const input = inputOf(query);
      const large = query.large === true || query.large === 1;
      const found = await service.photoBytes(input, query.i ?? 0, { large });
      if (!found) {
        return jsonError(c, "NOT_FOUND", "Foto non disponibile", 404);
      }
      return new Response(new Uint8Array(found.bytes), {
        status: 200,
        headers: {
          "content-type": found.contentType,
          "cache-control": "private, max-age=3600",
          "x-content-type-options": "nosniff",
        },
      });
    },
  });

  return router;
}
