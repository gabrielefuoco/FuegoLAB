/**
 * Caricatore **lazy** di Google Maps JavaScript API (ticket 214).
 *
 * Niente libreria nel bundle: lo script di Google si inietta solo quando la vista Mappa
 * si apre davvero (`TripMap` lo chiede al primo montaggio). La chiave è la **Maps Demo
 * Key** (stessa del server, ristretta per referrer: 100 caricamenti/giorno, nessun
 * addebito possibile), il `mapId` serve agli `AdvancedMarkerElement`.
 *
 * Qui vive anche il sottoinsieme di tipi dell'API che usiamo: sono strutturali e bastano
 * al typecheck senza aggiungere `@types/google.maps` (che trascinerebbe l'intera superficie
 * delle API, e comunque la libreria non è un pacchetto npm).
 */

export interface MapsEnv {
  /** `VITE_GOOGLE_MAPS_DEMO_KEY`, o `null` se vuota. */
  key: string | null;
  /** `VITE_GOOGLE_MAPS_MAP_ID`, o `null` se vuota. */
  mapId: string | null;
}

export interface GoogleMapsConfig {
  key: string;
  mapId: string;
}

/** Un punto come lo vuole l'API JS. */
export interface GoogleLatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleLatLngBounds {
  extend(point: GoogleLatLngLiteral): void;
}

export interface GoogleMap {
  fitBounds(
    bounds: GoogleLatLngBounds,
    padding?: number | { top: number; right: number; bottom: number; left: number },
  ): void;
  setCenter?(center: GoogleLatLngLiteral): void;
  setZoom?(zoom: number): void;
}

export interface GoogleAdvancedMarker {
  map: GoogleMap | null;
  position?: GoogleLatLngLiteral;
  title?: string;
  content?: Node | string | null;
}

export interface GoogleInfoWindow {
  setContent(content: Node | string): void;
  open(options: { map: GoogleMap; anchor?: GoogleAdvancedMarker }): void;
  close(): void;
}

export interface GooglePolyline {
  setMap(map: GoogleMap | null): void;
}

/** Il namespace `google.maps` nella parte che serve alla mappa del viaggio. */
export interface GoogleMapsApi {
  Map: new (
    element: HTMLElement,
    options: Record<string, unknown>,
  ) => GoogleMap;
  marker: {
    AdvancedMarkerElement: new (
      options: Record<string, unknown>,
    ) => GoogleAdvancedMarker;
  };
  InfoWindow: new (options?: Record<string, unknown>) => GoogleInfoWindow;
  Polyline: new (options: Record<string, unknown>) => GooglePolyline;
  LatLngBounds: new () => GoogleLatLngBounds;
  SymbolPath: { FORWARD_CLOSED_ARROW: number };
}

/** Nome della callback globale: Google la chiama quando bootstrap e librerie sono pronti. */
export const MAPS_CALLBACK_NAME = "__fuegolabGoogleMapsReady";

/** Attributo del tag `<script>`: serve a non iniettarne due nella stessa pagina. */
export const MAPS_SCRIPT_ATTRIBUTE = "data-fuegolab-google-maps";

function viteEnv(): Record<string, string | undefined> {
  const env = (import.meta as { env?: Record<string, unknown> }).env;
  return (env ?? {}) as Record<string, string | undefined>;
}

/** Legge le due variabili del web; vuote o assenti diventano `null`. */
export function readMapsEnv(
  env: Record<string, string | undefined> = viteEnv(),
): MapsEnv {
  const key = env.VITE_GOOGLE_MAPS_DEMO_KEY?.trim() ?? "";
  const mapId = env.VITE_GOOGLE_MAPS_MAP_ID?.trim() ?? "";
  return {
    key: key.length > 0 ? key : null,
    mapId: mapId.length > 0 ? mapId : null,
  };
}

/** L'URL dello script: `libraries=marker` per `AdvancedMarkerElement`, `loading=async`. */
export function mapsScriptUrl(key: string): string {
  return (
    "https://maps.googleapis.com/maps/api/js" +
    `?key=${encodeURIComponent(key)}` +
    "&loading=async&libraries=marker&v=weekly" +
    `&callback=${MAPS_CALLBACK_NAME}`
  );
}

interface GoogleWindow {
  google?: { maps?: GoogleMapsApi };
}

let inFlight: { key: string; promise: Promise<GoogleMapsApi> } | null = null;

/**
 * Carica (una volta sola) Google Maps JS. Se `google.maps` c'è già risolve subito; un
 * errore di rete o di script lascia riprovare (nessun `pending` incastrato).
 */
export function loadGoogleMaps(
  config: GoogleMapsConfig,
  doc: Document = document,
  win: Window = window,
): Promise<GoogleMapsApi> {
  const globalWindow = win as unknown as GoogleWindow;
  const existing = globalWindow.google?.maps;
  if (existing) return Promise.resolve(existing);
  if (inFlight && inFlight.key === config.key) return inFlight.promise;

  const promise = new Promise<GoogleMapsApi>((resolve, reject) => {
    const host = win as unknown as Record<string, unknown>;
    const previousCallback = host[MAPS_CALLBACK_NAME] as (() => void) | undefined;
    let settled = false;

    const restoreCallback = () => {
      if (previousCallback === undefined) delete host[MAPS_CALLBACK_NAME];
      else host[MAPS_CALLBACK_NAME] = previousCallback;
    };

    host[MAPS_CALLBACK_NAME] = () => {
      if (settled) return;
      settled = true;
      restoreCallback();
      const maps = globalWindow.google?.maps;
      if (maps) resolve(maps);
      else reject(new Error("Google Maps JavaScript API: namespace google.maps assente"));
    };

    const script = doc.createElement("script");
    script.src = mapsScriptUrl(config.key);
    script.async = true;
    script.setAttribute(MAPS_SCRIPT_ATTRIBUTE, config.key);
    script.onerror = () => {
      if (settled) return;
      settled = true;
      restoreCallback();
      script.remove();
      reject(new Error("Google Maps JavaScript API: caricamento non riuscito"));
    };
    (doc.head ?? doc.body).appendChild(script);
  });

  inFlight = { key: config.key, promise };
  promise.catch(() => {
    if (inFlight?.promise === promise) inFlight = null;
  });
  return promise;
}
