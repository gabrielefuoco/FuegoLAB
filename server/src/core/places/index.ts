/**
 * Motore geo del Core, **keyless** (ticket 243, 249): link a Google Maps, **store dei POI**
 * + cache TTL (244), **Nominatim** (245), **scraper Google Maps** (246) e i tre tool
 * `enrich_places`/`geocode_place`/`google_maps_place` (247, 248). Nessuna chiave Google,
 * nessun `places.googleapis.com`. Generico — nessuna logica del plugin Viaggi.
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
export type { FetchLike } from "./fetch";
export {
  GOOGLE_MAPS_BASE_URL,
  GOOGLE_MAPS_MAX_ATTEMPTS,
  GOOGLE_MAPS_MIN_INTERVAL_MS,
  GOOGLE_MAPS_RETRY_BACKOFF_MS,
  GOOGLE_MAPS_TIMEOUT_MS,
  createGoogleMapsClient,
  defaultGoogleMapsClient,
  lookupGoogleMapsPlace,
  parseMapsPreview,
  parseSearchPairs,
  placeNamesMatch,
  type GoogleMapsClient,
  type GoogleMapsClientOptions,
  type GoogleMapsLookupInput,
  type GoogleMapsPlaceDetails,
  type GoogleMapsSearchPair,
} from "./googlemaps";
export {
  normalizePlaceText,
  placeNameTokens,
  placeTextTokens,
} from "./text";
export {
  GOOGLE_MAPS_SANITY_MAX_METERS,
  GOOGLE_MAPS_VALIDATION_MAX_METERS,
  distanceMeters,
  validateGoogleMapsMatch,
  type GoogleMapsValidation,
  type GoogleMapsValidationCandidate,
  type GoogleMapsValidationInput,
} from "./validate";
export {
  ENRICH_PLACES_TOOL,
  GEOCODE_PLACE_TOOL,
  GOOGLE_MAPS_PLACE_TOOL,
  PLACES_TOOL_LABELS,
  PLACES_TOOL_NAMES,
  createEnrichPlacesTool,
  createGeocodePlaceTool,
  createGoogleMapsPlaceTool,
  createPlacesTools,
  type PlacesToolsDeps,
} from "./tools";
export {
  createPlaceStore,
  defaultPlaceStore,
  findStoredPlaceByPlaceId,
  type PlaceRecord,
  type PlaceSource,
  type PlaceStore,
  type PlaceStoreOptions,
  type PlaceUpsertInput,
} from "./store";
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
  type PlacePhotosLookup,
  type PlacePhotosOptions,
  type PlacePhotosService,
  type PlacePhotosStats,
  type StoredPlacePhotos,
} from "./photos";
export {
  createPlacePhotoRoutes,
  placePhotoProxyUrl,
  type PlacePhotoRoutesDeps,
} from "./routes";
