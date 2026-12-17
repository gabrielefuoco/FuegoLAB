/**
 * Link a Google Maps (ticket 213): **funzioni pure**, nessuna chiamata di rete, nessuna
 * dipendenza dal Core. Sono il motivo per cui non esiste un motore di routing: l'ordine
 * delle tappe lo decide l'agente in chat, le indicazioni stradali le dà Google Maps con
 * un click.
 *
 * Formato degli URL: Maps URLs ufficiali (`https://www.google.com/maps/...?api=1&...`).
 */

/** Un punto sulla mappa: coordinate obbligatorie, `place_id` Google facoltativo. */
export interface MapPoint {
  lat: number;
  lng: number;
  placeId?: string | null;
}

export interface DayRoute {
  origin: MapPoint;
  destination: MapPoint;
  /** Tappe intermedie, nell'ordine deciso dall'agente (nessun ottimizzatore). */
  waypoints?: readonly MapPoint[];
}

const MAPS_BASE = "https://www.google.com/maps";

/**
 * Coordinata in forma decimale stabile per l'URL: fino a 6 decimali (~11 cm), senza zeri
 * finali inutili. `45.5` resta `45.5`, `45.50000000001` diventa `45.5`.
 */
function formatCoordinate(value: number, label: string, limit: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${label}: coordinata non valida (${String(value)})`);
  }
  if (value < -limit || value > limit) {
    throw new RangeError(`${label}: fuori intervallo (${value})`);
  }
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** `"<lat>,<lng>"`, la forma che Google Maps accetta in `query`, `origin`, `waypoints`. */
export function formatLatLng(point: { lat: number; lng: number }): string {
  const lat = formatCoordinate(point.lat, "latitudine", 90);
  const lng = formatCoordinate(point.lng, "longitudine", 180);
  return `${lat},${lng}`;
}

/** Codifica un valore di query tenendo la virgola letterale (`45.5,9.2`, non `%2C`). */
function encodeValue(value: string): string {
  return encodeURIComponent(value).replace(/%2C/g, ",");
}

/**
 * Link a una **tappa**: `…/maps/search/?api=1&query=<lat>,<lng>&query_place_id=<id>`.
 * Con `query_place_id` Google apre la scheda esatta del posto, non una ricerca per testo.
 */
export function placeLink(point: MapPoint): string {
  const query = formatLatLng(point);
  const placeId = point.placeId?.trim();
  const suffix = placeId ? `&query_place_id=${encodeValue(placeId)}` : "";
  return `${MAPS_BASE}/search/?api=1&query=${query}${suffix}`;
}

/**
 * Link a una ricerca testuale (nome, indirizzo): serve quando un posto non ha coordinate
 * — la scheda resta raggiungibile lo stesso.
 */
export function textSearchLink(query: string, placeId?: string | null): string {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new RangeError("ricerca Google Maps: testo vuoto");
  }
  const id = placeId?.trim();
  const suffix = id ? `&query_place_id=${encodeValue(id)}` : "";
  return `${MAPS_BASE}/search/?api=1&query=${encodeValue(trimmed)}${suffix}`;
}

/**
 * Link al **giro del giorno**:
 * `…/maps/dir/?api=1&origin=<…>&destination=<…>&waypoints=<a>|<b>|<c>`.
 *
 * I `place_id` noti viaggiano negli accessori ufficiali (`origin_place_id`,
 * `destination_place_id`, `waypoint_place_ids`): per i waypoint si aggiungono solo se
 * **tutti** li hanno, perché la lista di id è posizionale (uno per waypoint).
 */
export function dayRouteLink(route: DayRoute): string {
  const waypoints = route.waypoints ?? [];
  const params = [
    "api=1",
    `origin=${encodeValue(formatLatLng(route.origin))}`,
    `destination=${encodeValue(formatLatLng(route.destination))}`,
  ];
  if (waypoints.length > 0) {
    params.push(
      `waypoints=${waypoints.map((point) => encodeValue(formatLatLng(point))).join("|")}`,
    );
  }

  const originId = route.origin.placeId?.trim();
  if (originId) params.push(`origin_place_id=${encodeValue(originId)}`);
  const destinationId = route.destination.placeId?.trim();
  if (destinationId) params.push(`destination_place_id=${encodeValue(destinationId)}`);
  if (waypoints.length > 0 && waypoints.every((point) => point.placeId?.trim())) {
    params.push(
      `waypoint_place_ids=${waypoints
        .map((point) => encodeValue(point.placeId!.trim()))
        .join("|")}`,
    );
  }

  return `${MAPS_BASE}/dir/?${params.join("&")}`;
}
