/**
 * Motore geo del Core (ticket 213): Places API (New) con la Maps Demo Key e i link a
 * Google Maps. Generico — nessuna rotta, nessun tool, nessuna logica del plugin Viaggi:
 * le rotte/tappe e i tool `search_places`/`find_nearby_places` stanno nel plugin (178).
 */
export {
  MAX_CACHE_TTL_MS,
  MAX_RESULT_COUNT,
  PLACES_API_BASE_URL,
  PLACES_FIELD_MASK,
  PlacesError,
  buildSearchNearbyBody,
  buildSearchTextBody,
  createPlacesClient,
  createPlacesClientFromEnv,
  type CircleArea,
  type FetchLike,
  type Place,
  type PlacesClient,
  type PlacesClientOptions,
  type PlacesErrorCode,
  type PlacesQuota,
  type SearchNearbyParams,
  type SearchTextParams,
  type ViewportArea,
} from "./client";
export {
  DEFAULT_GEO_DAILY_CAP,
  parsePlacesEnv,
  type PlacesEnvOptions,
  type PlacesEnvParseResult,
} from "./env";
export {
  dayRouteLink,
  formatLatLng,
  placeLink,
  textSearchLink,
  type DayRoute,
  type MapPoint,
} from "./links";
export {
  PHOTOS_CACHE_TTL_MS,
  PHOTOS_DEFAULT_DAILY_CAP,
  PHOTOS_DEFAULT_LIMIT,
  PHOTOS_DEFAULT_MAX_BYTES,
  PHOTOS_DEFAULT_MAX_BYTES_ENTRIES,
  PHOTOS_DEFAULT_MAX_CACHE_ENTRIES,
  PHOTOS_DEFAULT_TIMEOUT_MS,
  PHOTOS_LARGE_SIZE_SUFFIX,
  PHOTOS_MAX_PER_PLACE,
  PHOTOS_SIZE_SUFFIX,
  createPlacePhotosService,
  effectivePhotoQuery,
  extractPhotoUrls,
  photoCacheKey,
  placeDetailsPb,
  sizedPhotoUrl,
  type PlacePhoto,
  type PlacePhotoBytes,
  type PlacePhotoBytesOptions,
  type PlacePhotoInput,
  type PlacePhotosOptions,
  type PlacePhotosService,
  type PlacePhotosStats,
} from "./photos";
export {
  createPlacePhotoRoutes,
  placePhotoProxyUrl,
  type PlacePhotoRoutesDeps,
} from "./routes";
