/**
 * Tool del Core dei posti senza chiave (ticket 247 e 248): `enrich_places`, `geocode_place`,
 * `google_maps_place`. DB `:memory:` con la migrazione vera, client Nominatim e scraper
 * Maps **finti** (nessuna rete) iniettati dalle dipendenze dei tool.
 *
 * Cosa deve restare vero:
 * - `enrich_places`: batch misto (hit, miss, input senza indirizzo) → risultato per
 *   elemento, nessun fail totale; upsert `source: nominatim`, `approx: true`, `osm_id` se
 *   Nominatim lo dà; il pin è sempre dichiarato approssimativo;
 * - `geocode_place`: singolo indirizzo → coordinate approssimative; miss leggibile;
 * - `google_maps_place`: input flessibile; il pin Google si accetta solo validato contro
 *   Nominatim (nome + via/civico oppure distanza ≤ 200 m; nome diverso ma via+civico e
 *   distanza ≤ 200 m); rifiuto oltre i 200 m con nome sbagliato; «incrocio» (senza civico)
 *   passa per nome + distanza; Maps null → fallback Nominatim approssimativo; upsert
 *   `source: google_maps`, `approx: false` con `place_id`, `osm_id`, indirizzi, orari,
 *   rating/recensioni, URL foto;
 * - nessuna eccezione verso il chiamante: anche gli errori sono JSON leggibili.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  ENRICH_PLACES_TOOL,
  GEOCODE_PLACE_TOOL,
  GOOGLE_MAPS_PLACE_TOOL,
  GOOGLE_MAPS_VALIDATION_MAX_METERS,
  createEnrichPlacesTool,
  createGeocodePlaceTool,
  createGoogleMapsClient,
  createGoogleMapsPlaceTool,
  createNominatimClient,
  createPlaceStore,
  createPlacesTools,
  defaultGoogleMapsClient,
  defaultNominatimClient,
  type GoogleMapsClient,
  type GoogleMapsLookupInput,
  type GoogleMapsPlaceDetails,
  type NominatimClient,
  type NominatimGeocodeInput,
  type NominatimPlace,
  type PlaceStore,
} from "../index";
import type { CustomToolDefinition } from "../../registry/types";

const ATHENS_CENTER = { lat: 37.97772, lng: 23.74076 };
const METERS_PER_DEG_LAT = 111_320;

/** Un punto a `meters` a nord di quello di Atene (solo latitudine: il conto è esatto). */
function offsetLat(lat: number, meters: number): number {
  return lat + meters / METERS_PER_DEG_LAT;
}

let tdb: TempTestDb;
let store: PlaceStore;

beforeEach(() => {
  tdb = createTempTestDb({ prefix: "places-tools-" });
  store = createPlaceStore(tdb.db);
});

afterEach(() => {
  tdb.cleanup();
});

// ─────────────────────────────── fake clients ─────────────────────────────────

interface FakeNominatim extends NominatimClient {
  calls: NominatimGeocodeInput[];
}

function fakeNominatim(
  handler: (input: NominatimGeocodeInput) => NominatimPlace | null,
): FakeNominatim {
  const calls: NominatimGeocodeInput[] = [];
  return {
    calls,
    async geocode(input: NominatimGeocodeInput) {
      calls.push(input);
      return handler(input);
    },
  };
}

interface FakeMaps extends GoogleMapsClient {
  calls: GoogleMapsLookupInput[];
}

function fakeMaps(
  handler: (input: GoogleMapsLookupInput) => GoogleMapsPlaceDetails | null,
): FakeMaps {
  const calls: GoogleMapsLookupInput[] = [];
  return {
    calls,
    async lookup(input: GoogleMapsLookupInput) {
      calls.push(input);
      return handler(input);
    },
  };
}

interface ToolResultShape {
  content: Array<{ type: string; text?: string }>;
}

async function run(
  tool: CustomToolDefinition,
  args: Record<string, unknown> = {},
): Promise<Record<string, any>> {
  const result = (await tool.execute(
    "tc-1",
    args,
    undefined,
    undefined,
    {} as never,
  )) as ToolResultShape;
  const text = result.content[0]?.text ?? "";
  return JSON.parse(text);
}

const SKOUFA: NominatimPlace = {
  lat: ATHENS_CENTER.lat,
  lon: ATHENS_CENTER.lng,
  displayName: "Σκουφά 4, Αθήνα, Δήμος Αθηναίων, Περιφέρεια Αττικής, Ελλάς",
  osmId: "N240109189",
  addressParts: {
    house_number: "4",
    road: "Σκουφά",
    suburb: "Κολωνάκι",
    city: "Αθήνα",
    country_code: "gr",
  },
};

function googleDetails(
  overrides: Partial<GoogleMapsPlaceDetails> = {},
): GoogleMapsPlaceDetails {
  return {
    fid: "0x14a1bda0327d5bd1:0x49470109e86c69fb",
    placeId: "ChIJ0Vt9MqC9oRQR-2ls6AkBR0k",
    name: "Kora Bakery",
    addressLocal: "Σκουφά 4, Αθήνα 106 73",
    addressEn: "Skoufa 4, Athina 106 73, Greece",
    lat: SKOUFA.lat,
    lng: SKOUFA.lon,
    hours: ["lun 08:00–18:00", "mar 08:00–18:00"],
    rating: 4.7,
    reviews: 512,
    photos: [
      "https://lh3.googleusercontent.com/p/AF1QipPhoto1=w1600-h1200-k-no",
      "https://lh3.googleusercontent.com/p/AF1QipPhoto2=w1600-h1200-k-no",
    ],
    website: "https://korabakery.gr/",
    phone: "+30 21 0324 5900",
    ...overrides,
  };
}

// ─────────────────────────────── enrich_places ────────────────────────────────

describe("enrich_places (ticket 247)", () => {
  test("batch misto: hit, miss e input senza indirizzo; upsert Nominatim approx nel DB", async () => {
    const nominatim = fakeNominatim((input) =>
      input.address === "Σκουφά 4" ? SKOUFA : null,
    );
    const tool = createEnrichPlacesTool({ store, nominatim });

    const out = await run(tool, {
      places: [
        { name: "Kora Bakery", address: "Σκουφά 4", city: "Αθήνα", countryCode: "gr" },
        { name: "Posto Inesistente", address: "Via Nessuna 99", city: "Roma" },
        { name: "Senza Indirizzo" },
      ],
    });

    expect(tool.name).toBe(ENRICH_PLACES_TOOL);
    expect(out.ok).toBe(true);
    expect(out.count).toBe(3);
    expect(out.results).toHaveLength(3);

    const hit = out.results[0];
    expect(hit.ok).toBe(true);
    expect(hit.lat).toBeCloseTo(SKOUFA.lat, 6);
    expect(hit.lng).toBeCloseTo(SKOUFA.lon, 6);
    expect(hit.osmId).toBe("N240109189");
    expect(hit.approx).toBe(true);
    expect(hit.displayName).toContain("Αθήνα");
    expect(hit.addressNormalized).toBe("Σκουφά 4, Αθήνα");

    const miss = out.results[1];
    expect(miss.ok).toBe(false);
    expect(miss.reason).toContain("non trovato");
    expect(miss.address).toBe("Via Nessuna 99");

    const invalid = out.results[2];
    expect(invalid.ok).toBe(false);
    expect(invalid.reason).toContain("indirizzo mancante");

    // Le chiamate arrivano al client con città e countryCode, senza quartiere.
    expect(nominatim.calls).toHaveLength(2);
    expect(nominatim.calls[0]).toMatchObject({
      address: "Σκουφά 4",
      city: "Αθήνα",
      countryCode: "gr",
    });

    // Upsert verificato: un solo POI (il miss non salva niente).
    const saved = store.byOsmId("N240109189");
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({
      osmId: "N240109189",
      name: "Kora Bakery",
      addressLocal: "Σκουφά 4, Αθήνα",
      source: "nominatim",
      approx: true,
      placeId: null,
    });
    expect(saved!.lat).toBeCloseTo(SKOUFA.lat, 6);
    expect(saved!.lng).toBeCloseTo(SKOUFA.lon, 6);
  });

  test("senza osm_id il POI nasce lo stesso (source nominatim, approx)", async () => {
    const noOsm: NominatimPlace = { ...SKOUFA, osmId: null, addressParts: {} };
    const nominatim = fakeNominatim(() => noOsm);
    const tool = createEnrichPlacesTool({ store, nominatim });

    const out = await run(tool, { places: [{ address: "Via dei Giubbonari 21", city: "Roma" }] });
    expect(out.results[0].ok).toBe(true);
    expect(out.results[0].osmId).toBeUndefined();
    expect(out.results[0].approx).toBe(true);

    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM places").get() as { n: number };
    expect(rows.n).toBe(1);
    const row = tdb.sqlite.query("SELECT source, approx, osm_id FROM places").get() as {
      source: string;
      approx: number;
      osm_id: string | null;
    };
    expect(row.source).toBe("nominatim");
    expect(row.approx).toBe(1);
    expect(row.osm_id).toBeNull();
  });

  test("input non valido → errore leggibile, nessuna eccezione", async () => {
    const tool = createEnrichPlacesTool({ store, nominatim: fakeNominatim(() => null) });
    const out = await run(tool, { places: [] });
    expect(out.ok).toBe(false);
    expect(out.error).toContain("places");

    const missing = await run(tool, {});
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain("places");
  });

  test("un client che lancia non fa fallire il batch: l'elemento diventa ok:false", async () => {
    const nominatim: NominatimClient = {
      async geocode() {
        throw new Error("rete giù");
      },
    };
    const tool = createEnrichPlacesTool({ store, nominatim });
    const out = await run(tool, {
      places: [
        { address: "Σκουφά 4", city: "Αθήνα" },
        { address: "Via dei Giubbonari 21", city: "Roma" },
      ],
    });
    expect(out.ok).toBe(true);
    expect(out.results).toHaveLength(2);
    for (const item of out.results) {
      expect(item.ok).toBe(false);
      expect(item.reason).toContain("rete giù");
    }
  });
});

// ─────────────────────────────── geocode_place ───────────────────────────────

describe("geocode_place (ticket 247)", () => {
  test("singolo indirizzo → coordinate approssimative", async () => {
    const nominatim = fakeNominatim(() => SKOUFA);
    const tool = createGeocodePlaceTool({ store, nominatim });

    const out = await run(tool, { address: "Σκουφά 4", city: "Αθήνα", countryCode: "gr" });
    expect(tool.name).toBe(GEOCODE_PLACE_TOOL);
    expect(out.ok).toBe(true);
    expect(out.lat).toBeCloseTo(SKOUFA.lat, 6);
    expect(out.lng).toBeCloseTo(SKOUFA.lon, 6);
    expect(out.osmId).toBe("N240109189");
    expect(out.approx).toBe(true);
    expect(out.addressNormalized).toBe("Σκουφά 4, Αθήνα");
    expect(nominatim.calls[0]).toMatchObject({ address: "Σκουφά 4", city: "Αθήνα" });
  });

  test("miss e indirizzo mancante: ok:false con il motivo", async () => {
    const tool = createGeocodePlaceTool({ store, nominatim: fakeNominatim(() => null) });
    const miss = await run(tool, { address: "Via Nessuna 99", city: "Roma" });
    expect(miss.ok).toBe(false);
    expect(miss.reason).toContain("non trovato");

    const empty = await run(tool, {});
    expect(empty.ok).toBe(false);
    expect(empty.reason).toContain("indirizzo mancante");
  });

  test("non tocca lo store: un indirizzo non è un POI", async () => {
    const tool = createGeocodePlaceTool({ store, nominatim: fakeNominatim(() => SKOUFA) });
    await run(tool, { address: "Σκουφά 4", city: "Αθήνα" });
    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM places").get() as { n: number };
    expect(rows.n).toBe(0);
  });
});

// ───────────────────────────── google_maps_place ──────────────────────────────

describe("google_maps_place (ticket 248)", () => {
  const addressAndCity = { address: "Σκουφά 4", city: "Αθήνα" };

  test("match perfetto (≤ 10 m): accetta, upsert google_maps completo, place_id e osm_id", async () => {
    const maps = fakeMaps(() =>
      googleDetails({ lat: offsetLat(SKOUFA.lat, 9) }),
    );
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps,
    });

    const out = await run(tool, { name: "Κόρα / Kora Bakery", ...addressAndCity });

    expect(tool.name).toBe(GOOGLE_MAPS_PLACE_TOOL);
    expect(out.ok).toBe(true);
    expect(out.approx).toBe(false);
    expect(out.source).toBe("google_maps");
    expect(out.placeId).toBe("ChIJ0Vt9MqC9oRQR-2ls6AkBR0k");
    expect(out.osmId).toBe("N240109189");
    expect(out.addressLocal).toBe("Σκουφά 4, Αθήνα 106 73");
    expect(out.addressEn).toBe("Skoufa 4, Athina 106 73, Greece");
    expect(out.hours).toEqual(["lun 08:00–18:00", "mar 08:00–18:00"]);
    expect(out.rating).toBe(4.7);
    expect(out.reviews).toBe(512);
    expect(out.photos).toHaveLength(2);
    expect(out.validation.nameMatched).toBe(true);
    expect(out.validation.addressMatched).toBe(true);
    expect(out.validation.distanceMeters).toBe(9);

    const saved = store.byPlaceId("ChIJ0Vt9MqC9oRQR-2ls6AkBR0k");
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({
      placeId: "ChIJ0Vt9MqC9oRQR-2ls6AkBR0k",
      osmId: "N240109189",
      name: "Kora Bakery",
      addressLocal: "Σκουφά 4, Αθήνα 106 73",
      addressEn: "Skoufa 4, Athina 106 73, Greece",
      source: "google_maps",
      approx: false,
      rating: 4.7,
      reviews: 512,
    });
    expect(saved!.hours).toEqual(["lun 08:00–18:00", "mar 08:00–18:00"]);
    expect(saved!.photos).toHaveLength(2);
    expect(saved!.lat).toBeCloseTo(offsetLat(SKOUFA.lat, 9), 6);
    expect(maps.calls[0]).toMatchObject({
      name: "Κόρα / Kora Bakery",
      address: "Σκουφά 4",
      city: "Αθήνα",
    });
  });

  test("match al limite (~145 m, nome che combacia): accetta per nome + distanza", async () => {
    const google = googleDetails({
      lat: offsetLat(SKOUFA.lat, 145),
      // via/civico Google non combaciano (traslitterati e senza civico): resta la distanza
      addressLocal: "Skoufa, Athina 106 73",
      addressEn: "Skoufa, Athina 106 73, Greece",
    });
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(true);
    expect(out.approx).toBe(false);
    expect(out.validation.nameMatched).toBe(true);
    expect(out.validation.addressMatched).toBe(false);
    expect(out.validation.distanceMeters).toBe(145);
    expect(store.byPlaceId("ChIJ0Vt9MqC9oRQR-2ls6AkBR0k")).not.toBeNull();
  });

  test("rifiuto a 248 m con nome sbagliato: nessun pin Google, fallback Nominatim approx", async () => {
    const google = googleDetails({
      name: "Altro Locale",
      lat: offsetLat(SKOUFA.lat, 248),
    });
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("rifiutato");
    expect(out.reason).toContain("oltre i 200 m");
    expect(out.validation.nameMatched).toBe(false);
    expect(out.validation.distanceMeters).toBe(248);

    // Fallback: il dato Nominatim, dichiarato approssimativo.
    expect(out.fallback).toBeDefined();
    expect(out.fallback.lat).toBeCloseTo(SKOUFA.lat, 6);
    expect(out.fallback.lng).toBeCloseTo(SKOUFA.lon, 6);
    expect(out.fallback.approx).toBe(true);
    expect(out.fallback.osmId).toBe("N240109189");

    // Niente record google_maps: il pin rifiutato non entra nello store.
    expect(store.byPlaceId("ChIJ0Vt9MqC9oRQR-2ls6AkBR0k")).toBeNull();
    const rows = tdb.sqlite.query("SELECT source, approx FROM places").all() as Array<{
      source: string;
      approx: number;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ source: "nominatim", approx: 1 });
  });

  test("incrocio: Nominatim senza civico → accetta per nome + distanza", async () => {
    const nominatimPlace: NominatimPlace = {
      ...SKOUFA,
      osmId: "W123456",
      displayName: "Σκουφά, Αθήνα, Ελλάς",
      addressParts: { road: "Σκουφά", city: "Αθήνα", country_code: "gr" },
    };
    const google = googleDetails({
      name: "Kora Bakery",
      addressLocal: "Σκουφά 12, Αθήνα 106 73",
      lat: offsetLat(nominatimPlace.lat, 40),
    });
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => nominatimPlace),
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, {
      name: "Kora Bakery",
      address: "Σκουφά & Σόλωνος",
      city: "Αθήνα",
    });
    expect(out.ok).toBe(true);
    expect(out.validation.nameMatched).toBe(true);
    expect(out.validation.addressMatched).toBe(false);
    expect(out.validation.distanceMeters).toBe(40);
    expect(out.osmId).toBe("W123456");
  });

  test("nome Google diverso ma via + civico giusti entro 200 m: accetta", async () => {
    const google = googleDetails({
      name: "Kora — Bakery & Coffee",
      lat: offsetLat(SKOUFA.lat, 30),
    });
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, { name: "Φούρνος Κόρα", ...addressAndCity });
    expect(out.ok).toBe(true);
    expect(out.validation.nameMatched).toBe(false);
    expect(out.validation.addressMatched).toBe(true);
    expect(out.validation.distanceMeters).toBe(30);
    expect(out.nameSecondary).toBe("Φούρνος Κόρα");
    expect(out.approx).toBe(false);
  });

  test("nome diverso, via/civico diversi e oltre 200 m: rifiuta", async () => {
    const google = googleDetails({
      name: "Posto Qualunque",
      addressLocal: "Via Nazionale 100, Roma",
      addressEn: "Via Nazionale 100, Rome, Italy",
      lat: offsetLat(SKOUFA.lat, 300),
    });
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.validation.nameMatched).toBe(false);
    expect(out.validation.addressMatched).toBe(false);
    expect(out.fallback.approx).toBe(true);
  });

  test("degrado: Maps non risolve (null) → fallback Nominatim approx, poi il dato resta nello store", async () => {
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => null),
    });

    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Google Maps non ha risolto");
    expect(out.fallback).toMatchObject({
      lat: SKOUFA.lat,
      approx: true,
      osmId: "N240109189",
      name: "Kora Bakery",
    });
    expect(out.fallback.lng).toBeCloseTo(SKOUFA.lon, 6);

    const saved = store.byOsmId("N240109189");
    expect(saved).not.toBeNull();
    expect(saved!.source).toBe("nominatim");
    expect(saved!.approx).toBe(true);
  });

  test("degrado totale: Maps null e Nominatim null → ok:false, nessun fallback inventato", async () => {
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => null),
      maps: fakeMaps(() => null),
    });
    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.fallback).toBeUndefined();
    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM places").get() as { n: number };
    expect(rows.n).toBe(0);
  });

  test("upsert verificato anche partendo da una scheda già salvata: unisce senza declassare", async () => {
    // 1. enrich_places salva il pin approssimativo (stesso nome, stesse coordinate).
    const enrich = createEnrichPlacesTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
    });
    await run(enrich, {
      places: [{ name: "Kora Bakery", address: "Σκουφά 4", city: "Αθήνα" }],
    });
    expect(store.byOsmId("N240109189")?.approx).toBe(true);

    // 2. google_maps_place completa lo stesso POI: place_id, orari, rating, foto, approx false.
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => googleDetails()),
    });
    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(true);

    const rows = tdb.sqlite.query("SELECT * FROM places").all() as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.source).toBe("google_maps");
    expect(rows[0]!.approx).toBe(0);
    expect(rows[0]!.place_id).toBe("ChIJ0Vt9MqC9oRQR-2ls6AkBR0k");
    expect(rows[0]!.osm_id).toBe("N240109189");
    expect(rows[0]!.rating).toBe(4.7);
    expect(rows[0]!.reviews).toBe(512);
    expect(String(rows[0]!.hours_json)).toContain("lun 08:00–18:00");
    expect(String(rows[0]!.photos_json)).toContain("googleusercontent.com");
  });

  test("input solo fid/placeId: valida contro l'indirizzo che Google stesso dichiara", async () => {
    const nominatim = fakeNominatim((input) =>
      input.address === "Σκουφά 4, Αθήνα 106 73" ? SKOUFA : null,
    );
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim,
      maps: fakeMaps(() => googleDetails()),
    });

    const out = await run(tool, { placeId: "ChIJ0Vt9MqC9oRQR-2ls6AkBR0k" });
    expect(out.ok).toBe(true);
    expect(out.validation.addressMatched).toBe(true);
    expect(out.validation.distanceMeters).toBe(0);
    expect(nominatim.calls[0]).toMatchObject({ address: "Σκουφά 4, Αθήνα 106 73" });
  });

  test("solo coords: la distanza dal punto dato è il controllo (nome + ≤ 200 m)", async () => {
    const coords = { lat: offsetLat(SKOUFA.lat, 60), lng: SKOUFA.lon };
    const google: GoogleMapsPlaceDetails = {
      ...googleDetails({
        addressLocal: "Indirizzo Senza Civico, Athina",
        lat: coords.lat,
        lng: coords.lng,
      }),
    };
    delete google.addressEn;
    const nominatim = fakeNominatim(() => null);
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim,
      maps: fakeMaps(() => google),
    });

    const out = await run(tool, { name: "Kora Bakery", coords });
    expect(out.ok).toBe(true);
    expect(out.validation.nameMatched).toBe(true);
    expect(out.validation.distanceMeters).toBe(0);
    expect(out.approx).toBe(false);
  });

  test("coords del chiamante usate come riferimento anche con address (non ignorate)", async () => {
    const coords = { lat: offsetLat(SKOUFA.lat, 500), lng: SKOUFA.lon };
    const google = googleDetails({
      name: "Kora Bakery",
      addressLocal: "Indirizzo senza civico, Athina",
      addressEn: "Indirizzo senza civico, Athina",
      lat: coords.lat,
      lng: coords.lng,
    });
    const maps = fakeMaps(() => google);
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => SKOUFA),
      maps,
    });

    const out = await run(tool, {
      name: "Kora Bakery",
      address: "Σκουφά 4",
      city: "Αθήνα",
      coords,
    });
    expect(out.ok).toBe(true);
    expect(out.validation.nameMatched).toBe(true);
    expect(out.validation.addressMatched).toBe(false);
    expect(out.validation.distanceMeters).toBe(0);
    expect(maps.calls[0]?.coords).toEqual(coords);
  });

  test("Maps non risolve con sole coords: fallback approx:false (non sono stimate)", async () => {
    const coords = { lat: SKOUFA.lat, lng: SKOUFA.lon };
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: fakeNominatim(() => null),
      maps: fakeMaps(() => null),
    });

    const out = await run(tool, { name: "Kora Bakery", coords });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Google Maps non ha risolto");
    expect(out.fallback).toMatchObject({
      lat: coords.lat,
      lng: coords.lng,
      approx: false,
    });
  });

  test("store.upsert che lancia → errore leggibile, mai eccezione dal tool", async () => {
    const failingStore: PlaceStore = {
      upsert() {
        throw new Error("UNIQUE constraint failed");
      },
      byId: () => null,
      byPlaceId: () => null,
      byOsmId: () => null,
    };
    const tool = createGoogleMapsPlaceTool({
      store: failingStore,
      nominatim: fakeNominatim(() => SKOUFA),
      maps: fakeMaps(() => googleDetails()),
    });

    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("salvataggio");
    expect(out.reason).toContain("UNIQUE constraint failed");
  });

  test("input insufficiente → ok:false con il motivo, nessuna chiamata", async () => {
    const nominatim = fakeNominatim(() => SKOUFA);
    const maps = fakeMaps(() => googleDetails());
    const tool = createGoogleMapsPlaceTool({ store, nominatim, maps });

    const out = await run(tool, {});
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("input insufficiente");
    expect(nominatim.calls).toHaveLength(0);
    expect(maps.calls).toHaveLength(0);
  });

  test("non lancia mai: client che lanciano diventano degrado pulito", async () => {
    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: {
        async geocode() {
          throw new Error("nominatim giù");
        },
      },
      maps: {
        async lookup() {
          throw new Error("maps giù");
        },
      },
    });
    const out = await run(tool, { name: "Kora Bakery", ...addressAndCity });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Google Maps non ha risolto");
    expect(out.fallback).toBeUndefined();
  });

  test("la soglia di validazione è 200 m ed è esportata", () => {
    expect(GOOGLE_MAPS_VALIDATION_MAX_METERS).toBe(200);
  });
});

// ─────────────────────────────── registrazione ────────────────────────────────

describe("i tre tool del Core", () => {
  test("createPlacesTools espone i tre nomi, ognuno con descrizione in italiano", () => {
    const tools = createPlacesTools({ store });
    expect(tools.map((tool) => tool.name)).toEqual([
      ENRICH_PLACES_TOOL,
      GEOCODE_PLACE_TOOL,
      GOOGLE_MAPS_PLACE_TOOL,
    ]);
    for (const tool of tools) {
      expect(typeof tool.description).toBe("string");
      expect(tool.description!.length).toBeGreaterThan(40);
      expect(tool.parameters).toBeDefined();
    }
    const enrich = tools[0]!.description ?? "";
    expect(enrich).toContain("google_maps_place");
    expect(enrich).toContain("geocode_place");
    expect(enrich).toContain("1 al secondo");
    expect(enrich).toContain("approx");
    const maps = tools[2]!.description ?? "";
    expect(maps).toContain("200");
    expect(maps).toContain("fallback");
    expect(maps).toContain("enrich_places");
  });

  test("i client condivisi del Core esistono (seam di default dei tool)", () => {
    expect(typeof defaultNominatimClient.geocode).toBe("function");
    expect(typeof defaultGoogleMapsClient.lookup).toBe("function");
  });
});

// ────────────────────── giro completo con fetch finto ─────────────────────────

describe("pipeline completa con fetch finto (client veri, nessuna rete)", () => {
  const FID = "0x14a1bda0327d5bd1:0x49470109e86c69fb";
  const PLACE_ID = "ChIJ0Vt9MqC9oRQR-2ls6AkBR0k";

  test("google_maps_place: Nominatim + scraping Maps veri, validazione e upsert", async () => {
    const lat = offsetLat(ATHENS_CENTER.lat, 12);
    const lng = ATHENS_CENTER.lng;
    const calls: string[] = [];
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const sleep = async (ms: number) => {
      clock += ms;
    };

    const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      calls.push(url.toString());
      if (url.hostname.includes("nominatim")) {
        return new Response(
          JSON.stringify([
            {
              osm_type: "node",
              osm_id: 240_109_189,
              lat: String(ATHENS_CENTER.lat),
              lon: String(ATHENS_CENTER.lng),
              display_name: "Πραξιτέλους 27, Αθήνα, Ελλάς",
              address: {
                house_number: "27",
                road: "Πραξιτέλους",
                city: "Αθήνα",
                country_code: "gr",
              },
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/search") {
        return new Response(`)]}'\n[["${FID}","Kora Bakery"]]`, {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url.pathname === "/maps/preview/place") {
        const payload =
          `)]}'\n[` +
          `[null,null,${lat},${lng}],"${FID}","Kora Bakery",` +
          `"${PLACE_ID}",` +
          `${JSON.stringify(["Praxitelous 27", "Athina 105 60", "Greece"])},` +
          `"Πραξιτέλους 27, Αθήνα 105 60"` +
          `,[4.6,3655]` +
          `,${JSON.stringify([["Monday", ["8 AM–6 PM"]]])}` +
          `,${JSON.stringify(["https://lh3.googleusercontent.com/p/AF1QipTestPhoto1=w1600-h1200-k-no"])}` +
          `]`;
        return new Response(payload, {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const tool = createGoogleMapsPlaceTool({
      store,
      nominatim: createNominatimClient({ fetchImpl, now, sleep, minIntervalMs: 0 }),
      maps: createGoogleMapsClient({ fetchImpl, now, sleep, minIntervalMs: 0 }),
    });

    const out = await run(tool, {
      name: "Kora Bakery",
      address: "Πραξιτέλους 27",
      city: "Αθήνα",
      countryCode: "gr",
    });

    expect(out.ok).toBe(true);
    expect(out.placeId).toBe(PLACE_ID);
    expect(out.osmId).toBe("N240109189");
    expect(out.source).toBe("google_maps");
    expect(out.approx).toBe(false);
    expect(out.validation.distanceMeters).toBe(12);
    expect(out.validation.addressMatched).toBe(true);
    expect(out.hours?.[0]).toContain("Monday");
    expect(out.rating).toBe(4.6);
    expect(out.reviews).toBe(3655);
    expect(out.photos).toHaveLength(1);

    // La query Nominatim è quella normalizzata (via + civico, città, niente quartiere).
    const nominatimCall = calls.find((url) => url.includes("nominatim"))!;
    expect(new URL(nominatimCall).searchParams.get("q")).toBe("Πραξιτέλους 27, Αθήνα");
    expect(new URL(nominatimCall).searchParams.get("countrycodes")).toBe("gr");
    // Lo scraping è passato da search?tbm=map e preview/place.
    expect(calls.some((url) => url.includes("/search?tbm=map"))).toBe(true);
    expect(calls.some((url) => url.includes("/maps/preview/place"))).toBe(true);

    const saved = store.byPlaceId(PLACE_ID);
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({
      placeId: PLACE_ID,
      osmId: "N240109189",
      source: "google_maps",
      approx: false,
      rating: 4.6,
      reviews: 3655,
    });
    expect(saved!.lat).toBeCloseTo(lat, 6);
  });

  test("enrich_places con il client Nominatim vero: una fetch per luogo, upsert approx", async () => {
    const calls: string[] = [];
    let clock = 1_700_000_000_000;
    const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      calls.push(url.toString());
      return new Response(
        JSON.stringify([
          {
            osm_type: "way",
            osm_id: 987_654,
            lat: String(ATHENS_CENTER.lat),
            lon: String(ATHENS_CENTER.lng),
            display_name: "Σκουφά 4, Αθήνα, Ελλάς",
            address: { house_number: "4", road: "Σκουφά", city: "Αθήνα" },
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const tool = createEnrichPlacesTool({
      store,
      nominatim: createNominatimClient({
        fetchImpl,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        minIntervalMs: 0,
      }),
    });

    const out = await run(tool, {
      places: [
        { name: "Kora Bakery", address: "Σκουφά 4", city: "Αθήνα" },
        { name: "Roscioli", address: "Via dei Giubbonari 21", city: "Roma" },
      ],
    });
    expect(out.ok).toBe(true);
    expect(out.results).toHaveLength(2);
    expect(out.results[0]).toMatchObject({ ok: true, osmId: "W987654", approx: true });
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]!).searchParams.get("q")).toBe("Σκουφά 4, Αθήνα");
    const saved = store.byOsmId("W987654");
    expect(saved).not.toBeNull();
    expect(saved!.approx).toBe(true);
    expect(saved!.source).toBe("nominatim");
  });
});
