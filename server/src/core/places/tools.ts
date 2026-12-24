/**
 * I tre **tool del Core** della pipeline posti senza chiave (ticket 247 e 248, decisione 243):
 *
 * - `enrich_places`: geocodifica **in blocco** con Nominatim (query normalizzata, 1 req/s) e
 *   **upsert** del POI nello store (`source: nominatim`, `approx: true`). Risultato per
 *   elemento, nessun fail totale.
 * - `geocode_place`: un **singolo indirizzo** → coordinate (ancora del giorno, tappa,
 *   indirizzo libero). Nessun upsert: un indirizzo non è un POI.
 * - `google_maps_place`: **scraping Google Maps** (keyless) + **validazione** contro
 *   Nominatim (nome + via/civico oppure distanza ≤ 200 m, vedi `validate.ts`) + **merge**
 *   nello store (`source: google_maps`, `approx: false`, `place_id`, `osm_id`, indirizzi
 *   locale + EN, orari, rating/recensioni, URL foto). Se Maps non risolve o il pin non si
 *   valida: `ok: false` col motivo e il **fallback** Nominatim approssimativo.
 *
 * La rete passa sempre dai client **condivisi** (`defaultNominatimClient`,
 * `defaultGoogleMapsClient`): il rate-limit 1 req/s e la cache TTL (geocode 30 g, query→fid
 * 7 g, dettagli 30 g, negativi 1 h) sono così globali fra tenant e moduli. Qui non si
 * tocca la rete direttamente e non si lancia mai: ogni errore diventa un oggetto leggibile.
 */

import { Type } from "typebox";
import type { CoreDb } from "../db/client";
import { getDefaultDb } from "../db/client";
import type { CustomToolDefinition } from "../registry/types";
import {
  defaultGoogleMapsClient,
  type GoogleMapsClient,
  type GoogleMapsPlaceDetails,
} from "./googlemaps";
import { defaultNominatimClient, type NominatimClient, type NominatimPlace } from "./nominatim";
import { PHOTOS_MAX_PER_PLACE } from "./photos";
import { createPlaceStore, type PlaceStore } from "./store";
import {
  GOOGLE_MAPS_VALIDATION_MAX_METERS,
  validateGoogleMapsMatch,
  type GoogleMapsValidation,
} from "./validate";

export const ENRICH_PLACES_TOOL = "enrich_places";
export const GEOCODE_PLACE_TOOL = "geocode_place";
export const GOOGLE_MAPS_PLACE_TOOL = "google_maps_place";

/** Etichette per lo streaming (fallback: `CORE_TOOL_LABELS`). */
export const PLACES_TOOL_LABELS: Record<string, string> = {
  [ENRICH_PLACES_TOOL]: "Cerco le coordinate dei posti...",
  [GEOCODE_PLACE_TOOL]: "Cerco le coordinate...",
  [GOOGLE_MAPS_PLACE_TOOL]: "Cerco la scheda su Google Maps...",
};

/** Le dipendenze dei tool: in produzione i client condivisi e il DB del Core. */
export interface PlacesToolsDeps {
  /** Database del Core (tabella `places`). Default: `getDefaultDb()`, letto all'invocazione. */
  database?: CoreDb;
  /** Store già costruito (test): vince su `database`. */
  store?: PlaceStore;
  /** Client Nominatim condiviso (default `defaultNominatimClient`). */
  nominatim?: NominatimClient;
  /** Scraper Google Maps condiviso (default `defaultGoogleMapsClient`). */
  maps?: GoogleMapsClient;
}

const APPROX_NOTE = "pin approssimativo (coordinate Nominatim), non un pin esatto";
const GEOCODE_DEBOUNCE_NOTE =
  "Le richieste a Nominatim sono serializzate a 1 al secondo: 20 luoghi ≈ 20 s (il turno aspetta, non fallisce).";

function textResult(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

function jsonResult(value: unknown) {
  return textResult(JSON.stringify(value, null, 2));
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function resolveStore(deps: PlacesToolsDeps): PlaceStore {
  if (deps.store) return deps.store;
  return createPlaceStore(deps.database ?? getDefaultDb());
}

function resolveNominatim(deps: PlacesToolsDeps): NominatimClient {
  return deps.nominatim ?? defaultNominatimClient;
}

function resolveMaps(deps: PlacesToolsDeps): GoogleMapsClient {
  return deps.maps ?? defaultGoogleMapsClient;
}

/**
 * Indirizzo «locale» del POI a partire dai pezzi di Nominatim (`road` + `house_number`,
 * città): è quello che finisce in `addressLocal`; se Nominatim non dà la via si ripiega sul
 * `display_name` e, per ultimo, sull'indirizzo chiesto.
 */
function nominatimAddressLocal(
  place: NominatimPlace,
  fallbackAddress: string,
  city?: string | null,
): string {
  const parts = place.addressParts;
  const road = clean(parts.road) || clean(parts.pedestrian) || clean(parts.footway);
  const number = clean(parts.house_number);
  const street = [road, number].filter(Boolean).join(" ").trim();
  const locality =
    clean(parts.city) ||
    clean(parts.town) ||
    clean(parts.village) ||
    clean(parts.municipality) ||
    clean(parts.state) ||
    clean(city);
  if (street && locality) return `${street}, ${locality}`;
  if (street) return street;
  if (place.displayName.trim()) return place.displayName.trim();
  return [fallbackAddress, locality].filter(Boolean).join(", ");
}

function nominatimName(
  place: NominatimPlace,
  wantedName: string,
  fallbackAddress: string,
): string {
  if (wantedName) return wantedName;
  const first = place.displayName.split(",")[0]?.trim() ?? "";
  return first || fallbackAddress;
}

/** Upsert del POI Nominatim: `source: nominatim`, `approx: true`, `osm_id` se Nominatim lo dà. */
function upsertNominatimPlace(
  store: PlaceStore,
  params: {
    place: NominatimPlace;
    name?: string | null;
    address: string;
    city?: string | null;
  },
): { name: string; addressLocal: string } {
  const addressLocal = nominatimAddressLocal(params.place, params.address, params.city);
  const name = nominatimName(params.place, clean(params.name), params.address);
  store.upsert({
    osmId: params.place.osmId,
    name,
    addressLocal,
    lat: params.place.lat,
    lng: params.place.lon,
    source: "nominatim",
    approx: true,
  });
  return { name, addressLocal };
}

/** Ciò che il chiamante riceve per un pin Nominatim (approssimativo, mai spacciato per esatto). */
function approxPin(
  place: NominatimPlace,
  name: string,
  addressLocal: string,
): Record<string, unknown> {
  return {
    name,
    lat: place.lat,
    lng: place.lon,
    addressNormalized: addressLocal,
    ...(place.displayName ? { displayName: place.displayName } : {}),
    ...(place.osmId ? { osmId: place.osmId } : {}),
    approx: true,
  };
}

// ─────────────────────────────── enrich_places ────────────────────────────────

export const ENRICH_PLACES_MAX_ITEMS_NOTE =
  "Nessun limite fisso di elementi: il batch è serializzato (1 req/s verso Nominatim), quindi 20 luoghi ≈ 20 s.";

const EnrichPlacesParams = Type.Object({
  places: Type.Array(
    Type.Object({
      name: Type.Optional(
        Type.String({
          description:
            "Nome del luogo come l'ha trovato la ricerca (lingua originale). Serve a salvare il POI con il nome giusto.",
        }),
      ),
      address: Type.String({
        minLength: 1,
        description:
          "Indirizzo in lingua originale: via + civico, senza quartiere (es. «Σκουφά 4», «Via dei Giubbonari 21»). Negli incroci vale la prima via.",
      }),
      city: Type.Optional(
        Type.String({
          description: "Città in lingua originale (es. «Αθήνα», «Roma»): Nominatim non traslittera.",
        }),
      ),
      zone: Type.Optional(
        Type.String({
          description:
            "Quartiere/zona, se la ricerca lo dà: accettato ma non usato nella query (Nominatim vuole via + civico + città).",
        }),
      ),
      countryCode: Type.Optional(
        Type.String({
          description: "ISO 3166-1 alpha-2 (es. «gr», «it»): restringe la ricerca a quel paese.",
        }),
      ),
    }),
    {
      minItems: 1,
      description:
        "I luoghi da geocodificare, così come escono dalla ricerca (agy): nome + indirizzo in lingua originale.",
    },
  ),
  language: Type.Optional(
    Type.String({
      description:
        "Lingua preferita delle risposte (`accept-language`), es. «el», «it». Default «it,en».",
    }),
  ),
});

/**
 * `enrich_places` (ticket 247): batch Nominatim + upsert nello store.
 */
export function createEnrichPlacesTool(
  deps: PlacesToolsDeps = {},
): CustomToolDefinition {
  return {
    name: ENRICH_PLACES_TOOL,
    label: PLACES_TOOL_LABELS[ENRICH_PLACES_TOOL]!,
    description:
      "Geocodifica in blocco i luoghi trovati dalla ricerca (di solito l'elenco uscito da agy): per ognuno dà coordinate, `osmId` e salva/aggiorna il POI nello store. Nessuna chiave: usa Nominatim. " +
      "Usalo dopo la discovery per tutti i posti in un colpo solo; per un singolo indirizzo (ancora del giorno, una tappa) usa `geocode_place`; poi, per la scheda completa (place_id, orari, rating, foto, pin esatto) chiama `google_maps_place`. " +
      "Il pin è sempre approssimativo (`approx: true`): non spacciarlo per esatto. " +
      `${GEOCODE_DEBOUNCE_NOTE} ${ENRICH_PLACES_MAX_ITEMS_NOTE} ` +
      "Risultato per elemento (`ok: true` con le coordinate, oppure `ok: false` con il motivo): un luogo non trovato non fa fallire gli altri.",
    parameters: EnrichPlacesParams,
    async execute(_toolCallId: string, input: { places?: unknown; language?: unknown }) {
      const rawPlaces = input?.places;
      if (!Array.isArray(rawPlaces) || rawPlaces.length === 0) {
        return jsonResult({
          ok: false,
          error:
            "«places» deve essere un elenco non vuoto di { address, name?, city?, zone?, countryCode? }.",
        });
      }

      const language = clean(input?.language) || undefined;
      const nominatim = resolveNominatim(deps);
      let store: PlaceStore;
      try {
        store = resolveStore(deps);
      } catch {
        return jsonResult({
          ok: false,
          error: "store dei luoghi non disponibile (database del Core non inizializzato).",
        });
      }

      const results: Record<string, unknown>[] = [];
      for (const raw of rawPlaces) {
        const item =
          typeof raw === "object" && raw !== null
            ? (raw as Record<string, unknown>)
            : {};
        const address = clean(item.address);
        const name = clean(item.name);
        const city = clean(item.city);
        const countryCode = clean(item.countryCode);
        if (!address) {
          results.push({
            ok: false,
            ...(name ? { name } : {}),
            reason: "indirizzo mancante: serve almeno `address` (via + civico).",
          });
          continue;
        }
        try {
          const place = await nominatim.geocode({
            address,
            ...(city ? { city } : {}),
            ...(countryCode ? { countryCode } : {}),
            ...(language ? { language } : {}),
          });
          if (!place) {
            results.push({
              ok: false,
              ...(name ? { name } : {}),
              address,
              reason:
                "non trovato su Nominatim (nessun risultato per l'indirizzo normalizzato).",
            });
            continue;
          }
          const saved = upsertNominatimPlace(store, {
            place,
            name,
            address,
            city,
          });
          results.push({ ok: true, ...approxPin(place, saved.name, saved.addressLocal) });
        } catch (error) {
          results.push({
            ok: false,
            ...(name ? { name } : {}),
            address,
            reason: `errore interno durante la geocodifica: ${
              error instanceof Error ? error.message : String(error)
            }`,
          });
        }
      }

      return jsonResult({ ok: true, count: results.length, results });
    },
  };
}

// ─────────────────────────────── geocode_place ────────────────────────────────

const GeocodePlaceParams = Type.Object({
  address: Type.String({
    minLength: 1,
    description:
      "Indirizzo in lingua originale: via + civico, senza quartiere (es. «Σκουφά 4», «Via dei Giubbonari 21»). Per un incrocio vale la prima via.",
  }),
  city: Type.Optional(
    Type.String({
      description: "Città in lingua originale (es. «Αθήνα», «Roma»).",
    }),
  ),
  countryCode: Type.Optional(
    Type.String({
      description: "ISO 3166-1 alpha-2 (es. «gr», «it»): restringe la ricerca a quel paese.",
    }),
  ),
  language: Type.Optional(
    Type.String({ description: "Lingua preferita delle risposte (`accept-language`)." }),
  ),
});

/**
 * `geocode_place` (ticket 247): singolo indirizzo → coordinate Nominatim approssimative.
 * Nessun upsert: un indirizzo (ancora del giorno, tappa, indirizzo libero) non è un POI.
 */
export function createGeocodePlaceTool(
  deps: PlacesToolsDeps = {},
): CustomToolDefinition {
  return {
    name: GEOCODE_PLACE_TOOL,
    label: PLACES_TOOL_LABELS[GEOCODE_PLACE_TOOL]!,
    description:
      "Geocodifica un singolo indirizzo (via + civico, città in lingua originale) e restituisce le coordinate: usalo per l'ancora del giorno, la geocodifica di una tappa o un indirizzo libero. " +
      "Nessuna chiave (Nominatim), 1 richiesta al secondo. Per un elenco di luoghi trovati dalla ricerca usa `enrich_places` (batch, con upsert nello store). " +
      `Il pin è approssimativo (\`approx: true\`, ${APPROX_NOTE}): non usarlo come pin esatto di una tappa.`,
    parameters: GeocodePlaceParams,
    async execute(
      _toolCallId: string,
      input: { address?: unknown; city?: unknown; countryCode?: unknown; language?: unknown },
    ) {
      const address = clean(input?.address);
      if (!address) {
        return jsonResult({
          ok: false,
          reason: "indirizzo mancante: serve `address` (via + civico).",
        });
      }
      const city = clean(input?.city);
      const countryCode = clean(input?.countryCode);
      const language = clean(input?.language);
      try {
        const place = await resolveNominatim(deps).geocode({
          address,
          ...(city ? { city } : {}),
          ...(countryCode ? { countryCode } : {}),
          ...(language ? { language } : {}),
        });
        if (!place) {
          return jsonResult({
            ok: false,
            address,
            reason:
              "non trovato su Nominatim (nessun risultato per l'indirizzo normalizzato).",
          });
        }
        return jsonResult({
          ok: true,
          address,
          lat: place.lat,
          lng: place.lon,
          addressNormalized: nominatimAddressLocal(place, address, city),
          ...(place.displayName ? { displayName: place.displayName } : {}),
          ...(place.osmId ? { osmId: place.osmId } : {}),
          approx: true,
        });
      } catch (error) {
        return jsonResult({
          ok: false,
          address,
          reason: `errore durante la geocodifica: ${
            error instanceof Error ? error.message : String(error)
          }`,
        });
      }
    },
  };
}

// ───────────────────────────── google_maps_place ──────────────────────────────

const GoogleMapsPlaceParams = Type.Object({
  name: Type.Optional(
    Type.String({
      description:
        "Nome del luogo in lingua originale (es. «Κόρα / Kora Bakery»): serve alla validazione del pin.",
    }),
  ),
  address: Type.Optional(
    Type.String({
      description:
        "Indirizzo in lingua originale, via + civico (es. «Σκουφά 4»): serve alla validazione e all'upsert.",
    }),
  ),
  city: Type.Optional(
    Type.String({ description: "Città in lingua originale (es. «Αθήνα», «Roma»)." }),
  ),
  zone: Type.Optional(
    Type.String({ description: "Quartiere/zona, se noto (informativo)." }),
  ),
  countryCode: Type.Optional(
    Type.String({ description: "ISO 3166-1 alpha-2 (es. «gr», «it») per la validazione Nominatim." }),
  ),
  coords: Type.Optional(
    Type.Object(
      {
        lat: Type.Number({ description: "Latitudine del punto di riferimento." }),
        lng: Type.Number({ description: "Longitudine del punto di riferimento." }),
      },
      {
        description:
          "Punto di riferimento (es. coordinate già note o il pin Nominatim): usato per la distanza ≤ 200 m.",
      },
    ),
  ),
  fid: Type.Optional(
    Type.String({
      description: "Feature id Google Maps (`0x…:0x…`) se lo hai già: salta la ricerca.",
    }),
  ),
  placeId: Type.Optional(
    Type.String({ description: "`place_id` Google (`ChIJ…`) se lo hai già." }),
  ),
  language: Type.Optional(
    Type.String({ description: "Lingua preferita per lo scraping (`hl`), es. «el», «it»." }),
  ),
});

/**
 * `google_maps_place` (ticket 248): scraping Maps + validazione 200 m + merge/upsert.
 */
export function createGoogleMapsPlaceTool(
  deps: PlacesToolsDeps = {},
): CustomToolDefinition {
  return {
    name: GOOGLE_MAPS_PLACE_TOOL,
    label: PLACES_TOOL_LABELS[GOOGLE_MAPS_PLACE_TOOL]!,
    description:
      "Completa un posto con la scheda di Google Maps (scraping senza chiave): `placeId`, `osmId`, indirizzo in lingua locale + EN, coordinate esatte, orari normalizzati, rating/recensioni, URL delle foto. Salva/aggiorna il POI nello store (`source: google_maps`, `approx: false`). " +
      "Serve almeno uno fra: `name` + `address`/`city` (consigliato), `coords`, `fid`, `placeId`. " +
      `Il pin Google viene accettato solo se validato contro Nominatim: nome che combacia e almeno uno fra via/civico combacianti e distanza ≤ ${GOOGLE_MAPS_VALIDATION_MAX_METERS} m (oppure via/civico combacianti e distanza ≤ ${GOOGLE_MAPS_VALIDATION_MAX_METERS} m con un nome diverso). ` +
      "Usalo dopo `enrich_places`/`geocode_place`, con nome e indirizzo in lingua originale. " +
      "Se Google Maps non risolve (bloccato, payload degradato) o il pin non si valida, risponde `ok: false` con il motivo e un `fallback` Nominatim approssimativo (`approx: true`): in quel caso il pin esatto non c'è, non inventarlo.",
    parameters: GoogleMapsPlaceParams,
    async execute(_toolCallId: string, rawInput: Record<string, unknown>) {
      const input = rawInput ?? {};
      const name = clean(input.name);
      const address = clean(input.address);
      const city = clean(input.city);
      const countryCode = clean(input.countryCode);
      const language = clean(input.language);
      const fid = clean(input.fid);
      const placeId = clean(input.placeId);
      const coords = parseCoords(input.coords);

      const hasAnchor =
        Boolean(address || city || name) || Boolean(fid) || Boolean(placeId) || Boolean(coords);
      if (!hasAnchor) {
        return jsonResult({
          ok: false,
          reason:
            "input insufficiente: serve almeno uno fra `name` + `address`/`city`, `coords`, `fid`, `placeId`.",
        });
      }

      const nominatim = resolveNominatim(deps);
      const maps = resolveMaps(deps);
      let store: PlaceStore;
      try {
        store = resolveStore(deps);
      } catch {
        return jsonResult({
          ok: false,
          error: "store dei luoghi non disponibile (database del Core non inizializzato).",
        });
      }

      // 1. Il punto di riferimento Nominatim (se abbiamo un indirizzo o un nome + città).
      const nominatimQuery = address || (name && city ? name : "");
      let nominatimPlace: NominatimPlace | null = null;
      if (nominatimQuery) {
        try {
          nominatimPlace = await nominatim.geocode({
            address: nominatimQuery,
            ...(city ? { city } : {}),
            ...(countryCode ? { countryCode } : {}),
            ...(language ? { language } : {}),
          });
        } catch {
          nominatimPlace = null;
        }
      }

      // 2. Lo scraping Google Maps (client condiviso: cache TTL e pacing ~1 req/s).
      let google: GoogleMapsPlaceDetails | null = null;
      try {
        google = await maps.lookup({
          ...(name ? { name } : {}),
          ...(address ? { address } : {}),
          ...(city ? { city } : {}),
          ...(coords ? { coords } : {}),
          ...(fid ? { fid } : {}),
          ...(placeId ? { placeId } : {}),
          ...(language ? { language } : {}),
        });
      } catch {
        google = null;
      }

      // 3. Degrado pulito: Maps non risolve → resta il dato Nominatim, approssimativo.
      if (!google) {
        const fallback = degradedFallback({
          store,
          nominatimPlace,
          coords,
          name,
          address,
          city,
        });
        return jsonResult({
          ok: false,
          reason:
            "Google Maps non ha risolto il posto (scraping fallito, bloccato o payload degradato): nessun pin esatto.",
          ...(fallback ? { fallback } : {}),
        });
      }

      // 4. Punto di riferimento per la distanza: le `coords` del chiamante (se date)
      //    vincono — sono il riferimento esplicito — altrimenti il geocode Nominatim. Senza
      //    nessuno dei due si valida l'indirizzo che Google stesso dichiara (una geocodifica
      //    Nominatim in più, in cache 30 g): nome + coerenza indirizzo.
      let reference: { lat: number; lng: number } | null =
        coords ??
        (nominatimPlace ? { lat: nominatimPlace.lat, lng: nominatimPlace.lon } : null);
      if (!reference && clean(google.addressLocal)) {
        try {
          const validated = await nominatim.geocode({
            address: google.addressLocal,
            ...(city ? { city } : {}),
            ...(countryCode ? { countryCode } : {}),
            ...(language ? { language } : {}),
          });
          if (validated) {
            nominatimPlace = validated;
            reference = { lat: validated.lat, lng: validated.lon };
          }
        } catch {
          /* nessun punto di riferimento: la validazione lo dirà */
        }
      }

      // 5. Validazione: nome (token, entrambi gli script) + via/civico o distanza ≤ 200 m.
      const validation: GoogleMapsValidation = validateGoogleMapsMatch({
        google,
        wantedName: name || null,
        reference,
        addressParts: nominatimPlace?.addressParts ?? null,
      });

      const validationSummary = {
        nameMatched: validation.nameMatched,
        addressMatched: validation.addressMatched,
        distanceMeters:
          validation.distanceMeters === null
            ? null
            : Math.round(validation.distanceMeters),
      };

      if (!validation.accepted) {
        const fallback = degradedFallback({
          store,
          nominatimPlace,
          coords,
          name,
          address: address || google.addressLocal,
          city,
        });
        return jsonResult({
          ok: false,
          reason: validation.reason,
          ...(google.name ? { googleName: google.name } : {}),
          ...(google.placeId ? { placeId: google.placeId } : {}),
          validation: validationSummary,
          ...(fallback ? { fallback } : {}),
        });
      }

      // 6. Merge + upsert: `source: google_maps`, `approx: false`, con place_id e osm_id.
      //    Un errore dello store (vincoli, DB) diventa un risultato leggibile, mai un throw.
      const addressLocal =
        clean(google.addressLocal) ||
        (address ? [address, city].filter(Boolean).join(", ") : "") ||
        addressLocalOf(nominatimPlace);
      const poiName = clean(google.name) || name || addressLocal || address;
      try {
        const existing = google.placeId ? store.byPlaceId(google.placeId) : null;
        const nameSecondary =
          name && name !== poiName ? name : (existing?.nameSecondary ?? null);
        const saved = store.upsert({
          placeId: google.placeId ?? null,
          osmId: nominatimPlace?.osmId ?? existing?.osmId ?? null,
          name: poiName,
          nameSecondary,
          addressLocal: addressLocal || poiName,
          addressEn: google.addressEn ?? null,
          lat: google.lat,
          lng: google.lng,
          hours: google.hours ?? null,
          rating: google.rating ?? null,
          reviews: google.reviews ?? null,
          photos: (google.photos ?? []).slice(0, PHOTOS_MAX_PER_PLACE),
          source: "google_maps",
          approx: false,
        });

        return jsonResult({
          ok: true,
          placeId: saved.placeId,
          osmId: saved.osmId,
          name: saved.name,
          nameSecondary: saved.nameSecondary,
          addressLocal: saved.addressLocal,
          addressEn: saved.addressEn,
          lat: saved.lat,
          lng: saved.lng,
          hours: saved.hours,
          rating: saved.rating,
          reviews: saved.reviews,
          photos: saved.photos,
          source: saved.source,
          approx: saved.approx,
          validation: validationSummary,
        });
      } catch (error) {
        return jsonResult({
          ok: false,
          reason: `errore durante il salvataggio del POI nello store: ${
            error instanceof Error ? error.message : String(error)
          }`,
          ...(google.name ? { googleName: google.name } : {}),
          ...(google.placeId ? { placeId: google.placeId } : {}),
          validation: validationSummary,
        });
      }
    },
  };
}

function addressLocalOf(place: NominatimPlace | null): string {
  if (!place) return "";
  return nominatimAddressLocal(place, place.displayName ?? "", null);
}

function parseCoords(
  raw: unknown,
): { lat: number; lng: number } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const lat = typeof obj.lat === "number" ? obj.lat : Number.NaN;
  const lng = typeof obj.lng === "number" ? obj.lng : Number.NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/**
 * Fallback quando il pin Google non c'è o non si valida: il dato Nominatim (approssimativo)
 * — e viene salvato come POI `nominatim`/`approx: true`, così il chiamante lo ritrova.
 */
function degradedFallback(params: {
  store: PlaceStore;
  nominatimPlace: NominatimPlace | null;
  coords: { lat: number; lng: number } | null;
  name: string;
  address: string;
  city: string;
}): Record<string, unknown> | null {
  const { store, nominatimPlace, coords, name, address, city } = params;
  if (nominatimPlace && (address || name)) {
    const fallbackAddress = address || nominatimPlace.displayName || name;
    try {
      const saved = upsertNominatimPlace(store, {
        place: nominatimPlace,
        name,
        address: fallbackAddress,
        city,
      });
      return {
        ...approxPin(nominatimPlace, saved.name, saved.addressLocal),
        reason: APPROX_NOTE,
      };
    } catch (error) {
      const addressLocal = nominatimAddressLocal(nominatimPlace, fallbackAddress, city);
      const fallbackName = nominatimName(nominatimPlace, clean(name), fallbackAddress);
      return {
        ...approxPin(nominatimPlace, fallbackName, addressLocal),
        reason: `${APPROX_NOTE}; salvataggio nello store fallito: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  }
  if (nominatimPlace) {
    const displayName = clean(nominatimPlace.displayName);
    const addressLocal =
      nominatimAddressLocal(nominatimPlace, "", city) || displayName || name || address;
    return {
      ...approxPin(nominatimPlace, displayName || addressLocal, addressLocal),
      reason: APPROX_NOTE,
    };
  }
  if (coords) {
    // Coordinate date dal chiamante: non sono stimate, quindi `approx: false`.
    return {
      lat: coords.lat,
      lng: coords.lng,
      approx: false,
      reason: "coordinate fornite dal chiamante (nessun dato Nominatim)",
    };
  }
  return null;
}

/** I tre tool dei posti, nell'ordine della pipeline (adapter e diagnostica). */
export function createPlacesTools(deps: PlacesToolsDeps = {}): CustomToolDefinition[] {
  return [
    createEnrichPlacesTool(deps),
    createGeocodePlaceTool(deps),
    createGoogleMapsPlaceTool(deps),
  ];
}

/** I nomi dei tool dei posti, nell'ordine di {@link createPlacesTools}. */
export const PLACES_TOOL_NAMES: readonly string[] = [
  ENRICH_PLACES_TOOL,
  GEOCODE_PLACE_TOOL,
  GOOGLE_MAPS_PLACE_TOOL,
];

export { GOOGLE_MAPS_VALIDATION_MAX_METERS };
