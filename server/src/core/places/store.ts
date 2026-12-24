import { and, eq, gte, lte } from "drizzle-orm";
import { db as defaultDb, type CoreDb } from "../db/client";
import { places } from "../db/schema";

/**
 * Store dei **luoghi / POI** (ticket 244): la tabella `places` di `app.db`, catalogo
 * globale (dato pubblico, non per istanza) riusabile da qualunque plugin.
 *
 * L'identità di un posto si cerca in quest'ordine: `place_id` (Google) → `osm_id`
 * (Nominatim) → fallback per **nome normalizzato + coordinate entro 50 m** (soglia stretta:
 * due locali vicini non si fondono, e due identificativi diversi non si sposano mai).
 * L'upsert **unisce**: i campi non nulli del nuovo record vincono, quelli già presenti non
 * vengono cancellati se il nuovo è più povero. Un record `nominatim` non declassa un pin
 * `google_maps` già salvato: tiene le coordinate esatte e il suo `source`.
 *
 * Le foto si salvano **solo come URL** (`http`/`https`): nessun byte su disco, e qualunque
 * altra stringa (data URI, base64…) viene scartata in scrittura e in lettura.
 *
 * I timestamp del record pubblico sono epoch ms (numeri), come il resto del Core.
 */

const FALLBACK_RADIUS_M = 50;
const METERS_PER_DEG_LAT = 111_320;

export type PlaceSource = "nominatim" | "google_maps";

export interface PlaceRecord {
  id: string;
  placeId: string | null;
  osmId: string | null;
  name: string;
  nameSecondary: string | null;
  addressLocal: string;
  addressEn: string | null;
  lat: number;
  lng: number;
  /** Orari normalizzati (giorni/ore), `null` se non ci sono. */
  hours: string[] | null;
  rating: number | null;
  reviews: number | null;
  /** Solo URL `http(s)` delle foto. */
  photos: string[] | null;
  source: PlaceSource;
  /** Pin approssimativo (coordinate Nominatim, non un pin esatto). */
  approx: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PlaceUpsertInput {
  placeId?: string | null;
  osmId?: string | null;
  name: string;
  nameSecondary?: string | null;
  addressLocal: string;
  addressEn?: string | null;
  lat: number;
  lng: number;
  hours?: readonly string[] | null;
  rating?: number | null;
  reviews?: number | null;
  /** Solo URL `http(s)`: il resto viene scartato. */
  photos?: readonly string[] | null;
  source: PlaceSource;
  /** Default `false` in inserimento; in merge, `undefined` lascia il valore esistente. */
  approx?: boolean;
}

export interface PlaceStoreOptions {
  /** Orologio iniettabile (ms epoch). Default `Date.now`. */
  now?: () => number;
  /** Generatore di id (default `crypto.randomUUID`). */
  newId?: () => string;
}

export interface PlaceStore {
  /** Inserisce o unisce il posto e ritorna il record salvato. */
  upsert(input: PlaceUpsertInput): PlaceRecord;
  byId(id: string): PlaceRecord | null;
  byPlaceId(placeId: string): PlaceRecord | null;
  byOsmId(osmId: string): PlaceRecord | null;
}

type PlaceRow = typeof places.$inferSelect;

function optionalText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function isHttpUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function cleanHours(value: readonly unknown[] | null | undefined): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return out.length > 0 ? out : null;
}

/** Solo URL `http(s)`, deduplicati, nell'ordine dato. Nessun byte, nessun data URI. */
function cleanPhotos(value: readonly unknown[] | null | undefined): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const url = entry.trim();
    if (!url || !isHttpUrl(url) || out.includes(url)) continue;
    out.push(url);
  }
  return out.length > 0 ? out : null;
}

function parseJsonColumn(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function serializeList(value: string[] | null): string | null {
  return value ? JSON.stringify(value) : null;
}

function toRecord(row: PlaceRow): PlaceRecord {
  return {
    id: row.id,
    placeId: row.placeId ?? null,
    osmId: row.osmId ?? null,
    name: row.name,
    nameSecondary: row.nameSecondary ?? null,
    addressLocal: row.addressLocal,
    addressEn: row.addressEn ?? null,
    lat: row.lat,
    lng: row.lng,
    hours: cleanHours(parseJsonColumn(row.hoursJson) as unknown[] | null),
    rating: row.rating ?? null,
    reviews: row.reviews ?? null,
    photos: cleanPhotos(parseJsonColumn(row.photosJson) as unknown[] | null),
    source: row.source === "google_maps" ? "google_maps" : "nominatim",
    approx: Boolean(row.approx),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

/** Distanza haversine in metri (solo per la soglia del fallback). */
function distanceMeters(
  latA: number,
  lngA: number,
  latB: number,
  lngB: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (latB - latA) * rad;
  const dLng = (lngB - lngA) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function assertInput(input: PlaceUpsertInput): void {
  if (typeof input.name !== "string" || !input.name.trim()) {
    throw new Error("places/store: name obbligatorio");
  }
  if (typeof input.addressLocal !== "string" || !input.addressLocal.trim()) {
    throw new Error("places/store: addressLocal obbligatorio");
  }
  if (
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng) ||
    Math.abs(input.lat) > 90 ||
    Math.abs(input.lng) > 180
  ) {
    throw new Error("places/store: coordinate non valide");
  }
  if (input.source !== "nominatim" && input.source !== "google_maps") {
    throw new Error(`places/store: source non valido (${String(input.source)})`);
  }
}

export function createPlaceStore(
  db: CoreDb,
  options: PlaceStoreOptions = {},
): PlaceStore {
  const now = options.now ?? (() => Date.now());
  const newId = options.newId ?? (() => crypto.randomUUID());

  const selectById = (id: string): PlaceRow | null =>
    (db.select().from(places).where(eq(places.id, id)).get() as PlaceRow | undefined) ??
    null;

  /**
   * Fallback: stesso nome normalizzato e coordinate entro 50 m (il più vicino vince).
   * Un candidato che porta un identificativo **diverso** da quello del nuovo record è un
   * altro posto (due `place_id` Google distinte non sono lo stesso locale): si salta.
   */
  const findByProximity = (
    name: string,
    lat: number,
    lng: number,
    placeId: string | null,
    osmId: string | null,
  ): PlaceRow | null => {
    const dLat = FALLBACK_RADIUS_M / METERS_PER_DEG_LAT;
    const cos = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
    const dLng = FALLBACK_RADIUS_M / (METERS_PER_DEG_LAT * cos);
    const candidates = db
      .select()
      .from(places)
      .where(
        and(
          gte(places.lat, lat - dLat),
          lte(places.lat, lat + dLat),
          gte(places.lng, lng - dLng),
          lte(places.lng, lng + dLng),
        ),
      )
      .all() as PlaceRow[];

    const target = normalizeName(name);
    let best: PlaceRow | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      if (normalizeName(candidate.name) !== target) continue;
      if (placeId && candidate.placeId && candidate.placeId !== placeId) continue;
      if (osmId && candidate.osmId && candidate.osmId !== osmId) continue;
      const distance = distanceMeters(lat, lng, candidate.lat, candidate.lng);
      if (distance <= FALLBACK_RADIUS_M && distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best;
  };

  const store: PlaceStore = {
    upsert(input: PlaceUpsertInput): PlaceRecord {
      assertInput(input);

      const name = input.name.trim();
      const addressLocal = input.addressLocal.trim();
      const placeId = optionalText(input.placeId);
      const osmId = optionalText(input.osmId);
      const nameSecondary = optionalText(input.nameSecondary);
      const addressEn = optionalText(input.addressEn);
      const hours = cleanHours(input.hours);
      const photos = cleanPhotos(input.photos);
      const hoursJson = serializeList(hours);
      const photosJson = serializeList(photos);
      const rating =
        typeof input.rating === "number" && Number.isFinite(input.rating)
          ? input.rating
          : null;
      const reviews =
        typeof input.reviews === "number" && Number.isFinite(input.reviews)
          ? Math.trunc(input.reviews)
          : null;

      // Chiave di ricerca: place_id → osm_id → (nome normalizzato + coordinate entro 50 m).
      let existing: PlaceRow | null = null;
      if (placeId) {
        existing =
          (db
            .select()
            .from(places)
            .where(eq(places.placeId, placeId))
            .get() as PlaceRow | undefined) ?? null;
      }
      if (!existing && osmId) {
        existing =
          (db
            .select()
            .from(places)
            .where(eq(places.osmId, osmId))
            .get() as PlaceRow | undefined) ?? null;
      }
      if (!existing) {
        existing = findByProximity(name, input.lat, input.lng, placeId, osmId);
      }

      const currentTime = now();

      if (existing) {
        // Un Nominatim non declassa un pin Google: le sue coordinate sono approssimative.
        const keepGooglePin =
          existing.source === "google_maps" && input.source === "nominatim";
        // Merge: il nuovo che c'è vince, il vecchio che il nuovo non porta resta.
        db.update(places)
          .set({
            placeId: placeId ?? existing.placeId,
            osmId: osmId ?? existing.osmId,
            name,
            nameSecondary: nameSecondary ?? existing.nameSecondary,
            addressLocal,
            addressEn: addressEn ?? existing.addressEn,
            lat: keepGooglePin ? existing.lat : input.lat,
            lng: keepGooglePin ? existing.lng : input.lng,
            hoursJson: hoursJson ?? existing.hoursJson,
            rating: rating ?? existing.rating,
            reviews: reviews ?? existing.reviews,
            photosJson: photosJson ?? existing.photosJson,
            source: keepGooglePin ? existing.source : input.source,
            approx: keepGooglePin ? existing.approx : (input.approx ?? existing.approx),
            updatedAt: new Date(currentTime),
          })
          .where(eq(places.id, existing.id))
          .run();
        const saved = selectById(existing.id);
        if (!saved) throw new Error("places/store: record aggiornato non trovato");
        return toRecord(saved);
      }

      const id = newId();
      const timestamp = new Date(currentTime);
      db.insert(places)
        .values({
          id,
          placeId,
          osmId,
          name,
          nameSecondary,
          addressLocal,
          addressEn,
          lat: input.lat,
          lng: input.lng,
          hoursJson,
          rating,
          reviews,
          photosJson,
          source: input.source,
          approx: input.approx ?? false,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run();
      const inserted = selectById(id);
      if (!inserted) throw new Error("places/store: record inserito non trovato");
      return toRecord(inserted);
    },

    byId(id: string): PlaceRecord | null {
      const key = optionalText(id);
      if (!key) return null;
      const row = selectById(key);
      return row ? toRecord(row) : null;
    },

    byPlaceId(placeId: string): PlaceRecord | null {
      const key = optionalText(placeId);
      if (!key) return null;
      const row = db
        .select()
        .from(places)
        .where(eq(places.placeId, key))
        .get() as PlaceRow | undefined;
      return row ? toRecord(row) : null;
    },

    byOsmId(osmId: string): PlaceRecord | null {
      const key = optionalText(osmId);
      if (!key) return null;
      const row = db
        .select()
        .from(places)
        .where(eq(places.osmId, key))
        .get() as PlaceRow | undefined;
      return row ? toRecord(row) : null;
    },
  };

  return store;
}

/**
 * L'istanza **condivisa** dello store dei POI: chi legge i posti salvati (le foto del
 * proxy, il DTO delle tappe di Viaggi, ticket 251) passa da qui, come per
 * `defaultNominatimClient`. Il DB di default è **lazy** (Proxy di `db/client`): l'accesso
 * avviene alla prima query vera, dopo che `createCore` lo ha installato — nessun file
 * aperto all'import.
 */
export const defaultPlaceStore: PlaceStore = createPlaceStore(defaultDb);

/**
 * Scorciatoia sullo store condiviso per `place_id`: `null` se il posto non c'è — o se il
 * DB di default non è ancora pronto (test, script). Chi legge un DTO non deve mai dare 500
 * perché lo store non risponde: un posto non trovato è solo un posto senza dati POI.
 */
export function findStoredPlaceByPlaceId(placeId: string): PlaceRecord | null {
  try {
    return defaultPlaceStore.byPlaceId(placeId);
  } catch {
    return null;
  }
}
