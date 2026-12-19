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

const photoFields = {
  name: Type.Optional(Type.String({ maxLength: 240 })),
  lat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })),
  lng: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })),
  placeId: Type.Optional(Type.String({ maxLength: 300 })),
};

const PlacePhotosQuery = Type.Object({
  ...photoFields,
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 6, default: 3 })),
});

const PlacePhotoBytesQuery = Type.Object({
  ...photoFields,
  i: Type.Optional(Type.Integer({ minimum: 0, maximum: 5, default: 0 })),
});

type PhotoQuery = {
  name?: string;
  lat?: number;
  lng?: number;
  placeId?: string;
};

function inputOf(query: PhotoQuery): PlacePhotoInput {
  return {
    name: query.name ?? null,
    lat: query.lat ?? null,
    lng: query.lng ?? null,
    placeId: query.placeId ?? null,
  };
}

/** URL del proxy bytes: è quello che la UI mette negli `<img>` (contratto con lo slave UI). */
export function placePhotoProxyUrl(query: PhotoQuery, index: number): string {
  const params = new URLSearchParams();
  if (query.name) params.set("name", query.name);
  if (query.lat !== undefined) params.set("lat", String(query.lat));
  if (query.lng !== undefined) params.set("lng", String(query.lng));
  if (query.placeId) params.set("placeId", query.placeId);
  params.set("i", String(index));
  return `/api/places/photo?${params.toString()}`;
}

/**
 * Rotte foto dei posti (Core, sotto il router autenticato `/api`):
 *
 * - `GET /api/places/photos?name=&lat=&lng=&placeId=&limit=3` →
 *   `{ photos: [{ url }] }` dove `url` è il proxy `/api/places/photo?...&i=<n>`.
 *   Se non ci sono foto: `{ photos: [] }` (mai errore per lo scraping fallito).
 * - `GET /api/places/photo?name=&lat=&lng=&placeId=&i=0` → bytes `image/jpeg`
 *   (o il content-type dell'immagine) con `Cache-Control: private`; `404` generico
 *   se la foto non c'è. Nessun dettaglio interno nella risposta.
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
      const found = await service.photoBytes(input, query.i ?? 0);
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
