/**
 * Store dei luoghi / POI (ticket 244): tabella `places` di `app.db`, DB `:memory:` con la
 * migrazione vera (tutto il journal Drizzle, fino alla `0030_places`).
 *
 * Cosa deve restare vero:
 * - upsert per `place_id`, per `osm_id`, e fallback per nome normalizzato + coordinate
 *   entro 50 m (oltre i 50 m, o con un altro nome, nasce un record nuovo);
 * - l'upsert **unisce**: i campi non nulli del nuovo arrivano, il resto non si cancella;
 *   un record più povero non peggiora quello già salvato;
 * - un pin Google non viene declassato da un Nominatim (coordinate approssimative);
 * - lookup per id, `place_id`, `osm_id` (e `null` quando non c'è);
 * - le foto si salvano **solo come URL** `http(s)`: niente data URI né base64;
 * - `source` e `approx` restano distinti: Nominatim non è un pin esatto;
 * - nessuna dipendenza dalla rete.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getDefaultDatabase, setDefaultDb } from "../../db/client";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createPlaceStore,
  defaultPlaceStore,
  findStoredPlaceByPlaceId,
  type PlaceStore,
} from "../index";

let tdb: TempTestDb;
let store: PlaceStore;
let clock: number;

const ROME = {
  name: "Roscioli",
  addressLocal: "Via dei Giubbonari 21, Roma",
  addressEn: "Via dei Giubbonari 21, Rome",
  lat: 41.8945,
  lng: 12.4718,
};

beforeEach(() => {
  tdb = createTempTestDb({ prefix: "places-store-" });
  clock = 1_700_000_000_000;
  store = createPlaceStore(tdb.db, {
    now: () => clock,
    newId: () => "place-1",
  });
});

afterEach(() => {
  tdb.cleanup();
});

function withId(id: string): PlaceStore {
  return createPlaceStore(tdb.db, { now: () => clock, newId: () => id });
}

describe("place store: inserimento e lookup", () => {
  test("salva un POI Google e lo ritrova per id, place_id e osm_id", () => {
    const saved = withId("uuid-1").upsert({
      placeId: "ChIJRoscioli",
      osmId: "N240109189",
      name: "Roscioli",
      nameSecondary: "Roscioli Salumeria",
      addressLocal: ROME.addressLocal,
      addressEn: ROME.addressEn,
      lat: ROME.lat,
      lng: ROME.lng,
      hours: ["lun 12:00–16:00", "mar 12:00–16:00"],
      rating: 4.6,
      reviews: 3120,
      photos: ["https://lh3.googleusercontent.com/p/1.jpg"],
      source: "google_maps",
      approx: false,
    });

    expect(saved.id).toBe("uuid-1");
    expect(saved.placeId).toBe("ChIJRoscioli");
    expect(saved.osmId).toBe("N240109189");
    expect(saved.nameSecondary).toBe("Roscioli Salumeria");
    expect(saved.hours).toEqual(["lun 12:00–16:00", "mar 12:00–16:00"]);
    expect(saved.photos).toEqual(["https://lh3.googleusercontent.com/p/1.jpg"]);
    expect(saved.source).toBe("google_maps");
    expect(saved.approx).toBe(false);
    expect(saved.createdAt).toBe(clock);
    expect(saved.updatedAt).toBe(clock);

    expect(store.byId("uuid-1")).toEqual(saved);
    expect(store.byPlaceId("ChIJRoscioli")).toEqual(saved);
    expect(store.byOsmId("N240109189")).toEqual(saved);
  });

  test("lookup senza corrispondenza (o con chiave vuota) → null", () => {
    expect(store.byId("nope")).toBeNull();
    expect(store.byPlaceId("ChIJnope")).toBeNull();
    expect(store.byOsmId("N1")).toBeNull();
    expect(store.byId("")).toBeNull();
    expect(store.byPlaceId("   ")).toBeNull();
    expect(store.byOsmId("")).toBeNull();
  });

  test("un POI Nominatim: source e approx restano distinti, niente place_id", () => {
    const saved = store.upsert({
      osmId: "N240109189",
      name: "Σκουφά 4",
      addressLocal: "Σκουφά 4, Αθήνα",
      lat: 37.9777,
      lng: 23.7408,
      source: "nominatim",
      approx: true,
    });

    expect(saved.source).toBe("nominatim");
    expect(saved.approx).toBe(true);
    expect(saved.placeId).toBeNull();
    expect(saved.rating).toBeNull();
    expect(saved.reviews).toBeNull();
    expect(saved.hours).toBeNull();
    expect(saved.photos).toBeNull();
  });

  test("senza `approx` esplicito il default è false", () => {
    const saved = store.upsert({
      name: "Roscioli",
      addressLocal: ROME.addressLocal,
      lat: ROME.lat,
      lng: ROME.lng,
      source: "google_maps",
    });

    expect(saved.approx).toBe(false);
  });

  test("due record senza identificativi e lontani restano due record", () => {
    withId("a").upsert({ ...ROME, source: "nominatim" });
    withId("b").upsert({ ...ROME, name: "Altro locale", source: "nominatim" });

    expect(store.byId("a")).not.toBeNull();
    expect(store.byId("b")).not.toBeNull();
  });
});

describe("place store: upsert e merge", () => {
  test("stesso place_id: un solo record, i campi nuovi vincono, createdAt resta", () => {
    withId("uuid-1").upsert({
      placeId: "ChIJRoscioli",
      ...ROME,
      source: "google_maps",
      rating: 4.4,
    });

    clock += 60_000;
    const merged = withId("uuid-2").upsert({
      placeId: "ChIJRoscioli",
      ...ROME,
      name: "Roscioli Salumeria con Cucina",
      photos: ["https://lh3.googleusercontent.com/p/9.jpg"],
      source: "google_maps",
      rating: 4.6,
      reviews: 3120,
    });

    expect(merged.id).toBe("uuid-1");
    expect(merged.name).toBe("Roscioli Salumeria con Cucina");
    expect(merged.rating).toBe(4.6);
    expect(merged.reviews).toBe(3120);
    expect(merged.photos).toEqual(["https://lh3.googleusercontent.com/p/9.jpg"]);
    expect(merged.createdAt).toBe(1_700_000_000_000);
    expect(merged.updatedAt).toBe(clock);
    expect(withId("uuid-2").byPlaceId("ChIJRoscioli")).toEqual(merged);
  });

  test("record più povero: i dati già presenti non si cancellano", () => {
    withId("uuid-1").upsert({
      placeId: "ChIJRoscioli",
      osmId: "N240109189",
      ...ROME,
      nameSecondary: "Roscioli Salumeria",
      hours: ["lun 12:00–16:00"],
      rating: 4.6,
      reviews: 3120,
      photos: ["https://lh3.googleusercontent.com/p/1.jpg"],
      source: "google_maps",
    });

    const poorer = store.upsert({
      placeId: "ChIJRoscioli",
      name: "Roscioli",
      addressLocal: ROME.addressLocal,
      lat: ROME.lat,
      lng: ROME.lng,
      source: "google_maps",
    });

    expect(poorer.id).toBe("uuid-1");
    expect(poorer.osmId).toBe("N240109189");
    expect(poorer.nameSecondary).toBe("Roscioli Salumeria");
    expect(poorer.hours).toEqual(["lun 12:00–16:00"]);
    expect(poorer.rating).toBe(4.6);
    expect(poorer.reviews).toBe(3120);
    expect(poorer.photos).toEqual(["https://lh3.googleusercontent.com/p/1.jpg"]);
    expect(poorer.addressEn).toBe(ROME.addressEn);
  });

  test("stesso osm_id: il record Nominatim si arricchisce con i dati Google", () => {
    withId("uuid-nom").upsert({
      osmId: "N240109189",
      name: "Σκουφά 4",
      addressLocal: "Σκουφά 4, Αθήνα",
      lat: 37.9777,
      lng: 23.7408,
      source: "nominatim",
      approx: true,
    });

    const enriched = withId("uuid-google").upsert({
      placeId: "ChIJathens",
      osmId: "N240109189",
      name: "Σκουφά 4",
      addressLocal: "Σκουφά 4, Αθήνα",
      addressEn: "Skoufa 4, Athens",
      lat: 37.97769,
      lng: 23.74078,
      rating: 4.7,
      reviews: 880,
      photos: ["https://lh3.googleusercontent.com/p/a.jpg"],
      source: "google_maps",
      approx: false,
    });

    expect(enriched.id).toBe("uuid-nom");
    expect(enriched.placeId).toBe("ChIJathens");
    expect(enriched.osmId).toBe("N240109189");
    expect(enriched.addressEn).toBe("Skoufa 4, Athens");
    expect(enriched.source).toBe("google_maps");
    expect(enriched.approx).toBe(false);
    expect(store.byPlaceId("ChIJathens")?.id).toBe("uuid-nom");
  });

  test("un Nominatim non declassa un pin Google già salvato", () => {
    withId("uuid-google").upsert({
      placeId: "ChIJathens",
      osmId: "N240109189",
      name: "Σκουφά 4",
      addressLocal: "Σκουφά 4, Αθήνα",
      lat: 37.97769,
      lng: 23.74078,
      source: "google_maps",
      approx: false,
    });

    const merged = store.upsert({
      osmId: "N240109189",
      name: "Σκουφά 4",
      addressLocal: "Σκουφά 4, Αθήνα",
      lat: 37.9781,
      lng: 23.7411,
      source: "nominatim",
      approx: true,
    });

    expect(merged.id).toBe("uuid-google");
    expect(merged.lat).toBe(37.97769);
    expect(merged.lng).toBe(23.74078);
    expect(merged.source).toBe("google_maps");
    expect(merged.approx).toBe(false);
  });

  test("fallback: stesso nome normalizzato e coordinate entro 50 m → stesso record", () => {
    withId("uuid-1").upsert({ ...ROME, source: "nominatim" });

    // ~20 m a nord, nome con accenti/maiuscole diversi.
    const merged = withId("uuid-2").upsert({
      ...ROME,
      name: "  ROSCIOLI ",
      lat: ROME.lat + 0.0002,
      lng: ROME.lng,
      rating: 4.6,
      source: "google_maps",
    });

    expect(merged.id).toBe("uuid-1");
    expect(merged.rating).toBe(4.6);
    expect(store.byId("uuid-2")).toBeNull();
  });

  test("fallback: oltre i 50 m (o nome diverso) → record nuovo", () => {
    withId("uuid-1").upsert({ ...ROME, source: "nominatim" });

    // ~110 m a nord: fuori soglia.
    const far = withId("uuid-2").upsert({
      ...ROME,
      lat: ROME.lat + 0.001,
      source: "nominatim",
    });
    expect(far.id).toBe("uuid-2");

    // stesso punto ma un altro locale: non si fonde.
    const other = withId("uuid-3").upsert({
      ...ROME,
      name: "Antico Forno Roscioli",
      source: "nominatim",
    });
    expect(other.id).toBe("uuid-3");
  });

  test("con un place_id nuovo, il fallback per prossimità non si applica", () => {
    withId("uuid-1").upsert({ placeId: "ChIJuno", ...ROME, source: "google_maps" });

    const other = withId("uuid-2").upsert({
      placeId: "ChIJdue",
      ...ROME,
      source: "google_maps",
    });

    expect(other.id).toBe("uuid-2");
  });

  test("stesso osm_id con place_id: la chiave osm_id aggancia il record giusto", () => {
    withId("uuid-1").upsert({ osmId: "W123", ...ROME, source: "nominatim" });

    const merged = withId("uuid-2").upsert({
      osmId: "W123",
      ...ROME,
      lat: ROME.lat + 0.01, // anche lontano: l'osm_id basta
      source: "nominatim",
    });

    expect(merged.id).toBe("uuid-1");
    expect(merged.lat).toBe(ROME.lat + 0.01);
  });
});

describe("place store: foto solo URL", () => {
  test("tiene solo gli URL http(s), deduplicati, in ordine", () => {
    const saved = store.upsert({
      ...ROME,
      source: "google_maps",
      photos: [
        "https://lh3.googleusercontent.com/p/1.jpg",
        "data:image/jpeg;base64,AAAA////",
        "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==",
        "http://example.com/2.jpg",
        "https://lh3.googleusercontent.com/p/1.jpg",
        "  https://lh3.googleusercontent.com/p/3.jpg  ",
        "file:///etc/passwd",
      ],
    });

    expect(saved.photos).toEqual([
      "https://lh3.googleusercontent.com/p/1.jpg",
      "http://example.com/2.jpg",
      "https://lh3.googleusercontent.com/p/3.jpg",
    ]);
  });

  test("nessun URL valido → photos null (nessun byte, nessun data URI)", () => {
    const saved = store.upsert({
      ...ROME,
      source: "google_maps",
      photos: ["data:image/png;base64,iVBORw0KGgo=", "non-un-url"],
    });

    expect(saved.photos).toBeNull();
    expect(tdb.sqlite.query("SELECT photos_json FROM places").get()).toEqual({
      photos_json: null,
    });
  });

  test("un array di foto vuoto non cancella quelle già salvate", () => {
    withId("uuid-1").upsert({
      placeId: "ChIJRoscioli",
      ...ROME,
      photos: ["https://lh3.googleusercontent.com/p/1.jpg"],
      source: "google_maps",
    });

    const merged = store.upsert({
      placeId: "ChIJRoscioli",
      ...ROME,
      photos: [],
      source: "google_maps",
    });

    expect(merged.photos).toEqual(["https://lh3.googleusercontent.com/p/1.jpg"]);
  });
});

describe("place store: tabelle e vincoli", () => {
  test("la tabella `places` esiste con indice unico parziale su place_id e osm_id", () => {
    const table = tdb.sqlite
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'places'")
      .get();
    expect(table).toEqual({ name: "places" });

    const indexes = tdb.sqlite
      .query("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'places'")
      .all() as Array<{ name: string; sql: string | null }>;
    const byName = new Map(indexes.map((row) => [row.name, row.sql ?? ""]));

    expect(byName.get("uq_places_place_id")).toContain("UNIQUE");
    expect(byName.get("uq_places_place_id")).toContain("IS NOT NULL");
    expect(byName.get("uq_places_osm_id")).toContain("UNIQUE");
    expect(byName.get("uq_places_osm_id")).toContain("IS NOT NULL");
  });

  test("due record senza place_id né osm_id convivono (indici parziali)", () => {
    withId("a").upsert({ ...ROME, name: "Primo", source: "nominatim" });
    withId("b").upsert({ ...ROME, lat: 45.46, lng: 9.19, name: "Secondo", source: "nominatim" });

    expect(store.byId("a")).not.toBeNull();
    expect(store.byId("b")).not.toBeNull();
  });

  test("un place_id vuoto o fatto di spazi vale come assente", () => {
    const saved = store.upsert({
      placeId: "  ",
      osmId: "",
      ...ROME,
      source: "nominatim",
    });

    expect(saved.placeId).toBeNull();
    expect(saved.osmId).toBeNull();
  });

  test("input non valido → errore chiaro, nessuna riga scritta", () => {
    expect(() => store.upsert({ ...ROME, name: "  ", source: "nominatim" })).toThrow(/name/);
    expect(() => store.upsert({ ...ROME, addressLocal: "", source: "nominatim" })).toThrow(
      /addressLocal/,
    );
    expect(() => store.upsert({ ...ROME, lat: 999, source: "nominatim" })).toThrow(/coordinate/);
    expect(() =>
      store.upsert({ ...ROME, source: "osm" as unknown as "nominatim" }),
    ).toThrow(/source/);

    const count = tdb.sqlite.query("SELECT COUNT(*) AS n FROM places").get() as { n: number };
    expect(count.n).toBe(0);
  });
});

describe("store condiviso del Core (ticket 251)", () => {
  test("defaultPlaceStore / findStoredPlaceByPlaceId leggono dal DB di default, in modo lazy", () => {
    const tdb = createTempTestDb({ prefix: "places-default-" });
    // Salva l'eventuale DB di default del processo e lo ripristina a fine test.
    let previous: ReturnType<typeof getDefaultDatabase> | null = null;
    try {
      previous = getDefaultDatabase();
    } catch {
      previous = null;
    }
    try {
      // Senza DB di default lo store condiviso non esplode: il posto è semplicemente `null`.
      setDefaultDb(null);
      expect(findStoredPlaceByPlaceId("ChIJPrima")).toBeNull();

      setDefaultDb({ db: tdb.db, sqlite: tdb.sqlite, path: tdb.dbPath, close: () => {} });
      createPlaceStore(tdb.db, { now: () => clock, newId: () => "uuid-default" }).upsert({
        placeId: "ChIJDefault",
        ...ROME,
        hours: ["lun 12:00–16:00"],
        rating: 4.5,
        reviews: 120,
        photos: ["https://lh3.googleusercontent.com/p/AF1QipDefault=w480-h360-k-no"],
        source: "google_maps",
      });

      // L'istanza condivisa è stata costruita **all'import**, prima di questo DB: il Proxy
      // lazy la lega al DB di default solo alla prima query.
      const found = findStoredPlaceByPlaceId("ChIJDefault");
      expect(found?.name).toBe("Roscioli");
      expect(found?.photos).toEqual([
        "https://lh3.googleusercontent.com/p/AF1QipDefault=w480-h360-k-no",
      ]);
      expect(defaultPlaceStore.byPlaceId("ChIJDefault")?.placeId).toBe("ChIJDefault");
      expect(defaultPlaceStore.byPlaceId("ChIJSconosciuto")).toBeNull();
    } finally {
      setDefaultDb(previous);
      tdb.cleanup();
    }
  });
});
