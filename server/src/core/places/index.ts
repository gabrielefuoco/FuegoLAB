/**
 * Motore geo del Core: Places API (New) con la Maps Demo Key (ticket 213, da smontare) e i
 * link a Google Maps; **store dei POI** + cache TTL (ticket 244) e **Nominatim keyless**
 * (ticket 245), che sono la pipeline senza chiave. Generico — nessuna rotta, nessun tool,
 * nessuna logica del plugin Viaggi: le rotte/tappe e i tool stanno nel plugin (178).
 */
export {
  DEFAULT_TTL_CACHE_MAX_ENTRIES,
  GEOCODE_TTL_MS,
  NEGATIVE_TTL_MS,
  PHOTO_TTL_MS,
  PLACE_DETAILS_TTL_MS,
  QUERY_FID_TTL_MS,
  createTtlCache,
  type TtlCache,
  type TtlCacheOptions,
} from "./cache";
export {
  NOMINATIM_MAX_ATTEMPTS,
  NOMINATIM_MIN_INTERVAL_MS,
  NOMINATIM_RETRY_BACKOFF_MS,
  NOMINATIM_SEARCH_URL,
  NOMINATIM_TIMEOUT_MS,
  NOMINATIM_USER_AGENT,
  createNominatimClient,
  defaultNominatimClient,
  geocodeAddress,
  normalizeNominatimQuery,
  type NominatimAddressParts,
  type NominatimClient,
  type NominatimClientOptions,
  type NominatimFetch,
  type NominatimGeocodeInput,
  type NominatimPlace,
  type NominatimQueryInput,
} from "./nominatim";
export {
  createPlaceStore,
  type PlaceRecord,
  type PlaceSource,
  type PlaceStore,
  type PlaceStoreOptions,
  type PlaceUpsertInput,
} from "./store";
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
