import type { TripDay, TripStage } from "../types";
import { sortStages } from "./tripUtils";

/**
 * Regole pure della **mappa** del viaggio (ticket 214): link a Google Maps, colori dei
 * giorni, marker numerati, bounds, giri del giorno. Niente React, niente Google, niente
 * rete: qui sta tutto ciò che si può sbagliare senza vederlo, e che quindi un test prende
 * senza montare un browser.
 *
 * I costruttori dei link sono la **copia identica** di `server/src/core/places/links.ts`
 * (ticket 213): il web non importa dal server, e la stringa dev'essere la stessa
 * (`placeLink`, `textSearchLink`, `dayRouteLink`). Se cambia un formato, si cambiano
 * entrambi — i test di `mapUtils` fissano le stesse stringhe di `places.test.ts`.
 */

// ── link a Google Maps (parità con il server, ticket 213) ─────────────────────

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

// ── coordinate, colori, marker ───────────────────────────────────────────────

/** Una tappa che ha davvero le coordinate: l'unica che diventa un marker. */
export type GeocodedStage = TripStage & { lat: number; lng: number };

/** Coordinate valide (numeri finiti): senza, la tappa resta nella timeline. */
export function hasCoordinates(stage: TripStage): stage is GeocodedStage {
  return (
    typeof stage.lat === "number" &&
    Number.isFinite(stage.lat) &&
    typeof stage.lng === "number" &&
    Number.isFinite(stage.lng)
  );
}

/** Le tappe **senza coordinate** di un giorno: non sono marker, sono «da sistemare». */
export function stagesWithoutCoordinates(
  stages: readonly TripStage[],
): TripStage[] {
  return sortStages(stages).filter((stage) => !hasCoordinates(stage));
}

/**
 * I colori dei giorni, in ordine: il primo giorno il primo colore, e dopo l'ottavo si
 * ricomincia. Tinte piene leggibili col numero bianco sopra, distinte anche vicine.
 */
export const DAY_COLORS = [
  "#2563eb",
  "#dc2626",
  "#059669",
  "#b45309",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#4d7c0f",
] as const;

/** Il colore del giorno alla posizione `index` (0-based), ciclico. */
export function dayColor(index: number): string {
  const slot = ((Math.trunc(index) % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length;
  return DAY_COLORS[slot]!;
}

/** `dayId → colore`, nell'ordine dei giorni passati (già ordinati con `sortDays`). */
export function dayColors(days: readonly TripDay[]): Record<string, string> {
  const map: Record<string, string> = {};
  days.forEach((day, index) => {
    map[day.id] = dayColor(index);
  });
  return map;
}

/** Un marker della mappa: la tappa con coordinate, il suo numero e il colore del giorno. */
export interface MapMarker {
  stage: GeocodedStage;
  dayId: string;
  /**
   * Posizione 1-based nella timeline del giorno (la stessa numerazione della scheda):
   * una tappa senza coordinate occupa il suo posto ma non ha un marker, così il numero
   * del marker e quello della timeline restano gli stessi.
   */
  number: number;
  color: string;
  lat: number;
  lng: number;
}

/** I marker di un giorno, in ordine; le tappe senza coordinate non compaiono. */
export function dayMarkers(
  day: TripDay,
  stages: readonly TripStage[],
  color: string,
): MapMarker[] {
  const markers: MapMarker[] = [];
  sortStages(stages).forEach((stage, index) => {
    if (!hasCoordinates(stage)) return;
    markers.push({
      stage,
      dayId: day.id,
      number: index + 1,
      color,
      lat: stage.lat,
      lng: stage.lng,
    });
  });
  return markers;
}

/** I marker di tutti i giorni, ciascuno col colore del proprio giorno. */
export function tripMarkers(
  days: readonly TripDay[],
  stagesByDay: Record<string, readonly TripStage[]>,
): MapMarker[] {
  const markers: MapMarker[] = [];
  days.forEach((day, index) => {
    markers.push(
      ...dayMarkers(day, stagesByDay[day.id] ?? [], dayColor(index)),
    );
  });
  return markers;
}

// ── bounds e ambito (giorno / tutto il viaggio) ──────────────────────────────

export type MapScope = "day" | "trip";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** Il rettangolo che contiene tutti i punti; `null` se non ce n'è nessuno. */
export function boundsOf(points: readonly GeoPoint[]): MapBounds | null {
  if (points.length === 0) return null;
  let north = points[0]!.lat;
  let south = points[0]!.lat;
  let east = points[0]!.lng;
  let west = points[0]!.lng;
  for (const point of points) {
    if (point.lat > north) north = point.lat;
    if (point.lat < south) south = point.lat;
    if (point.lng > east) east = point.lng;
    if (point.lng < west) west = point.lng;
  }
  return { north, south, east, west };
}

/** Le coordinate delle tappe di un giorno, in ordine (solo quelle geocodificate). */
export function dayRoutePoints(
  stages: readonly TripStage[],
): GeoPoint[] {
  return sortStages(stages)
    .filter(hasCoordinates)
    .map((stage) => ({ lat: stage.lat, lng: stage.lng }));
}

/** I marker visibili nell'ambito scelto: solo il giorno selezionato, o tutto il viaggio. */
export function visibleMarkers(
  scope: MapScope,
  days: readonly TripDay[],
  stagesByDay: Record<string, readonly TripStage[]>,
  selectedDayId: string | null,
): MapMarker[] {
  if (scope === "trip") return tripMarkers(days, stagesByDay);
  const index = days.findIndex((day) => day.id === selectedDayId);
  if (index < 0) return [];
  const day = days[index]!;
  return dayMarkers(day, stagesByDay[day.id] ?? [], dayColor(index));
}

/** I punti su cui fare **fit-bounds**: il giorno selezionato, o tutti i giorni del viaggio. */
export function fitPoints(
  scope: MapScope,
  days: readonly TripDay[],
  stagesByDay: Record<string, readonly TripStage[]>,
  selectedDayId: string | null,
): GeoPoint[] {
  if (scope === "trip") {
    return days.flatMap((day) => dayRoutePoints(stagesByDay[day.id] ?? []));
  }
  const day = days.find((entry) => entry.id === selectedDayId);
  return day ? dayRoutePoints(stagesByDay[day.id] ?? []) : [];
}

// ── giri del giorno (segmenti dritti con freccia) ─────────────────────────────

/**
 * Oltre questo numero di tappe con coordinate, in «tutto il viaggio» il giro di un giorno
 * si disegna **solo se quel giorno è selezionato**: una ragnatela di frecce su tutto il
 * viaggio non si legge.
 */
export const TRIP_ROUTE_MAX_STAGES = 8;

export interface DayRouteLine {
  dayId: string;
  color: string;
  /** Le tappe con coordinate in ordine: la polilinea le unisce con segmenti dritti. */
  points: GeoPoint[];
}

/**
 * Le polilinee da disegnare nell'ambito scelto:
 * - «giorno»: solo il giro del giorno selezionato (se ha almeno due tappe con coordinate);
 * - «tutto il viaggio»: il giro di ogni giorno con almeno due tappe, ma un giorno con
 *   **molte** tappe (`> TRIP_ROUTE_MAX_STAGES`) compare solo se è quello selezionato.
 */
export function routeLines(
  scope: MapScope,
  days: readonly TripDay[],
  stagesByDay: Record<string, readonly TripStage[]>,
  selectedDayId: string | null,
): DayRouteLine[] {
  const lines: DayRouteLine[] = [];
  days.forEach((day, index) => {
    const selected = day.id === selectedDayId;
    if (scope === "day" && !selected) return;
    const points = dayRoutePoints(stagesByDay[day.id] ?? []);
    if (points.length < 2) return;
    if (scope === "trip" && !selected && points.length > TRIP_ROUTE_MAX_STAGES) return;
    lines.push({ dayId: day.id, color: dayColor(index), points });
  });
  return lines;
}

/**
 * Il link «Percorso del giorno» per le tappe (già ordinate o da ordinare): `null` se meno
 * di due tappe hanno coordinate. I waypoint sono le tappe intermedie nell'ordine del giorno.
 */
export function dayRouteLinkForStages(stages: readonly TripStage[]): string | null {
  const points: MapPoint[] = dayRoutePoints(stages);
  if (points.length < 2) return null;
  const origin = points[0]!;
  const destination = points[points.length - 1]!;
  const waypoints = points.slice(1, -1);
  return dayRouteLink({ origin, destination, waypoints });
}

/**
 * «Apri in Google Maps» di una tappa: coordinate (come `placeLink` del 213) se ci sono,
 * altrimenti ricerca testuale dell'indirizzo; `null` se non c'è nessun luogo.
 */
export function stageMapLink(
  stage: Pick<TripStage, "lat" | "lng" | "locationAddress">,
): string | null {
  if (
    typeof stage.lat === "number" &&
    Number.isFinite(stage.lat) &&
    typeof stage.lng === "number" &&
    Number.isFinite(stage.lng)
  ) {
    return placeLink({ lat: stage.lat, lng: stage.lng });
  }
  const address = stage.locationAddress?.trim() ?? "";
  return address.length > 0 ? textSearchLink(address) : null;
}
