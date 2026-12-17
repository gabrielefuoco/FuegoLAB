import { describe, expect, test } from "bun:test";
import { parseEnv } from "../../env";
import {
  MAX_CACHE_TTL_MS,
  MAX_RESULT_COUNT,
  PLACES_API_BASE_URL,
  PLACES_FIELD_MASK,
  PlacesError,
  buildSearchNearbyBody,
  buildSearchTextBody,
  createPlacesClient,
  createPlacesClientFromEnv,
  dayRouteLink,
  formatLatLng,
  parsePlacesEnv,
  placeLink,
  textSearchLink,
  type PlacesClientOptions,
  type SearchTextParams,
} from "../index";

const KEY = "AIza-super-segreta-demo-key-1234567890";
const DAY_MS = 24 * 60 * 60 * 1000;

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

type Responder = (call: RecordedCall, index: number) => Promise<Response> | Response;

function headersToObject(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

/** `fetch` finto: registra ogni chiamata e risponde con `responder` (nessuna rete). */
function fakeFetch(responder: Responder = () => jsonResponse({ places: [] })) {
  const calls: RecordedCall[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: headersToObject(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : {},
    };
    calls.push(call);
    return responder(call, calls.length - 1);
  };
  return { calls, fetchImpl };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeClient(
  overrides: Partial<PlacesClientOptions> = {},
  responder?: Responder,
) {
  const fake = fakeFetch(responder);
  const client = createPlacesClient({
    apiKey: KEY,
    fetchImpl: fake.fetchImpl,
    now: () => 1_700_000_000_000,
    ...overrides,
  });
  return { client, calls: fake.calls };
}

function rawPlace(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "ChIJ-tropea-centro",
    displayName: { text: "Trattoria del Centro", languageCode: "it" },
    formattedAddress: "Via Roma 1, 89861 Tropea VV, Italia",
    location: { latitude: 38.6755, longitude: 15.8991 },
    primaryType: "restaurant",
    regularOpeningHours: {
      weekdayDescriptions: [
        "lunedì: 12:00–15:00, 19:00–23:00",
        "martedì: Chiuso",
      ],
    },
    googleMapsUri: "https://maps.google.com/?cid=123456789",
    // Campi che NON chiediamo (UGC escluso dalla Demo Key): se arrivassero, si ignorano.
    rating: 4.7,
    userRatingCount: 1234,
    photos: [{ name: "places/x/photos/y" }],
    ...overrides,
  };
}

const TROPEA_QUERY: SearchTextParams = { query: "trattoria a Tropea" };

describe("places: link a Google Maps (funzioni pure)", () => {
  test("formatLatLng arrotonda a 6 decimali e rifiuta coordinate impossibili", () => {
    expect(formatLatLng({ lat: 45.5, lng: 9.2000000001 })).toBe("45.5,9.2");
    expect(formatLatLng({ lat: 45.1234567, lng: 9.8765432 })).toBe(
      "45.123457,9.876543",
    );
    expect(formatLatLng({ lat: -0.0000001, lng: 0 })).toBe("0,0");
    expect(() => formatLatLng({ lat: 91, lng: 0 })).toThrow(RangeError);
    expect(() => formatLatLng({ lat: 0, lng: 181 })).toThrow(RangeError);
    expect(() => formatLatLng({ lat: Number.NaN, lng: 0 })).toThrow(RangeError);
  });

  test("link della tappa: query=<lat>,<lng> più query_place_id", () => {
    expect(
      placeLink({ lat: 38.6755, lng: 15.8991, placeId: "ChIJ-abc" }),
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.6755,15.8991&query_place_id=ChIJ-abc",
    );
    expect(placeLink({ lat: 38.6755, lng: 15.8991 })).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.6755,15.8991",
    );
    // La virgola resta letterale; l'id però viene codificato.
    expect(placeLink({ lat: 0, lng: 0, placeId: "a/b+c" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=0,0&query_place_id=a%2Fb%2Bc",
    );
  });

  test("link di ricerca testuale (per i posti senza coordinate)", () => {
    // La virgola resta letterale (come in `query=<lat>,<lng>`), gli spazi no.
    expect(textSearchLink("Trattoria del Centro, Tropea")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Trattoria%20del%20Centro,%20Tropea",
    );
    expect(textSearchLink("Pizzeria da Gino", "ChIJ-1")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Pizzeria%20da%20Gino&query_place_id=ChIJ-1",
    );
    expect(() => textSearchLink("   ")).toThrow(RangeError);
  });

  test("giro del giorno: origin, destination e waypoints separati da |", () => {
    const url = new URL(
      dayRouteLink({
        origin: { lat: 38.6755, lng: 15.8991 },
        destination: { lat: 38.68, lng: 15.91 },
        waypoints: [
          { lat: 38.676, lng: 15.9 },
          { lat: 38.677, lng: 15.901 },
          { lat: 38.678, lng: 15.902 },
        ],
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://www.google.com/maps/dir/",
    );
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("origin")).toBe("38.6755,15.8991");
    expect(url.searchParams.get("destination")).toBe("38.68,15.91");
    expect(url.searchParams.get("waypoints")).toBe(
      "38.676,15.9|38.677,15.901|38.678,15.902",
    );
    // Nessun id → nessun parametro accessorio.
    expect(url.searchParams.get("origin_place_id")).toBeNull();
    expect(url.searchParams.get("waypoint_place_ids")).toBeNull();
    // E la stringa grezza resta leggibile, come la vuole Google Maps.
    expect(dayRouteLink({
      origin: { lat: 38.6755, lng: 15.8991 },
      destination: { lat: 38.68, lng: 15.91 },
      waypoints: [{ lat: 38.676, lng: 15.9 }],
    })).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=38.6755,15.8991&destination=38.68,15.91&waypoints=38.676,15.9",
    );
  });

  test("giro del giorno senza tappe intermedie: niente waypoints", () => {
    const link = dayRouteLink({
      origin: { lat: 45.5, lng: 9.2 },
      destination: { lat: 45.6, lng: 9.3 },
    });
    expect(link).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=45.5,9.2&destination=45.6,9.3",
    );
  });

  test("giro del giorno: i place_id viaggiano negli accessori ufficiali", () => {
    const link = dayRouteLink({
      origin: { lat: 45.5, lng: 9.2, placeId: "ChIJ-origin" },
      destination: { lat: 45.6, lng: 9.3, placeId: "ChIJ-dest" },
      waypoints: [
        { lat: 45.55, lng: 9.25, placeId: "ChIJ-a" },
        { lat: 45.57, lng: 9.27, placeId: "ChIJ-b" },
      ],
    });
    const url = new URL(link);
    expect(url.searchParams.get("origin_place_id")).toBe("ChIJ-origin");
    expect(url.searchParams.get("destination_place_id")).toBe("ChIJ-dest");
    expect(url.searchParams.get("waypoint_place_ids")).toBe("ChIJ-a|ChIJ-b");
  });

  test("giro del giorno: waypoint_place_ids solo se TUTTI i waypoint hanno l'id", () => {
    const url = new URL(
      dayRouteLink({
        origin: { lat: 45.5, lng: 9.2 },
        destination: { lat: 45.6, lng: 9.3 },
        waypoints: [
          { lat: 45.55, lng: 9.25, placeId: "ChIJ-a" },
          { lat: 45.57, lng: 9.27 },
        ],
      }),
    );
    expect(url.searchParams.get("waypoint_place_ids")).toBeNull();
    expect(url.searchParams.get("waypoints")).toBe("45.55,9.25|45.57,9.27");
  });
});

describe("places: maschera dei campi e corpi delle richieste", () => {
  test("la maschera chiede solo i campi della Demo Key: niente voti né foto", () => {
    const fields = PLACES_FIELD_MASK.split(",").sort();
    expect(fields).toEqual(
      [
        "places.displayName",
        "places.formattedAddress",
        "places.googleMapsUri",
        "places.id",
        "places.location",
        "places.primaryType",
        "places.regularOpeningHours",
      ].sort(),
    );
    expect(PLACES_FIELD_MASK).not.toContain("rating");
    expect(PLACES_FIELD_MASK).not.toContain("userRatingCount");
    expect(PLACES_FIELD_MASK).not.toContain("photo");
    expect(MAX_RESULT_COUNT).toBe(20);
  });

  test("searchText: POST su places:searchText, chiave nell'header (mai nell'URL), maschera nell'header", async () => {
    const { client, calls } = makeClient();
    await client.searchText(TROPEA_QUERY);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${PLACES_API_BASE_URL}/places:searchText`);
    expect(call.url).not.toContain(KEY);
    expect(call.method).toBe("POST");
    expect(call.headers["x-goog-api-key"]).toBe(KEY);
    expect(call.headers["x-goog-fieldmask"]).toBe(PLACES_FIELD_MASK);
    expect(call.headers["content-type"]).toBe("application/json");
    // `pageSize` (non il deprecato `maxResultCount`) e nessun campo di voto.
    expect(call.body).toEqual({
      textQuery: "trattoria a Tropea",
      pageSize: 20,
    });
  });

  test("searchText: openNow, includedType, locationBias a cerchio e locationRestriction", async () => {
    const { client, calls } = makeClient();
    await client.searchText({
      query: "  ristoranti  ",
      maxResults: 5,
      languageCode: "it",
      regionCode: "IT",
      openNow: true,
      includedType: "restaurant",
      locationBias: { circle: { lat: 38.6755, lng: 15.8991, radiusMeters: 1500 } },
    });
    await client.searchText({
      query: "hotel",
      openNow: false,
      locationRestriction: {
        rectangle: {
          low: { lat: 38.6, lng: 15.8 },
          high: { lat: 38.7, lng: 15.95 },
        },
      },
    });

    expect(calls[0]!.body).toEqual({
      textQuery: "ristoranti",
      pageSize: 5,
      languageCode: "it",
      regionCode: "IT",
      openNow: true,
      includedType: "restaurant",
      locationBias: {
        circle: { center: { latitude: 38.6755, longitude: 15.8991 }, radius: 1500 },
      },
    });
    // `openNow: false` è il default di Google: non si manda.
    expect(calls[1]!.body.openNow).toBeUndefined();
    expect(calls[1]!.body.locationRestriction).toEqual({
      rectangle: {
        low: { latitude: 38.6, longitude: 15.8 },
        high: { latitude: 38.7, longitude: 15.95 },
      },
    });
  });

  test("il numero di risultati è troncato in 1..20 e le richieste assurde non partono", () => {
    expect(buildSearchTextBody({ query: "x", maxResults: 100 }).pageSize).toBe(20);
    expect(buildSearchTextBody({ query: "x", maxResults: 0 }).pageSize).toBe(1);
    expect(buildSearchTextBody({ query: "x", maxResults: 7 }).pageSize).toBe(7);
    expect(buildSearchTextBody({ query: "x" }).maxResultCount).toBeUndefined();
    expect(() => buildSearchTextBody({ query: "   " })).toThrow(PlacesError);
    expect(() => buildSearchTextBody({ query: "x", maxResults: Number.NaN })).toThrow(
      PlacesError,
    );
    expect(() =>
      buildSearchTextBody({
        query: "x",
        locationBias: { circle: { lat: 0, lng: 0, radiusMeters: 100 } },
        locationRestriction: {
          rectangle: { low: { lat: 0, lng: 0 }, high: { lat: 1, lng: 1 } },
        },
      }),
    ).toThrow(/non si possono passare insieme/);
    expect(() =>
      buildSearchTextBody({
        query: "x",
        locationBias: {
          circle: { lat: 0, lng: 0, radiusMeters: 100 },
          rectangle: { low: { lat: 0, lng: 0 }, high: { lat: 1, lng: 1 } },
        },
      }),
    ).toThrow(/non entrambi/);
    expect(() =>
      buildSearchTextBody({
        query: "x",
        locationRestriction: {
          rectangle: { low: { lat: 2, lng: 0 }, high: { lat: 1, lng: 1 } },
        },
      }),
    ).toThrow(/rovesciato/);
  });

  test("searchNearby: POST su places:searchNearby con cerchio, tipi inclusi e nessun openNow", async () => {
    const { client, calls } = makeClient();
    await client.searchNearby({
      center: { lat: 38.6755, lng: 15.8991 },
      radiusMeters: 800,
      includedTypes: ["restaurant", " ", "cafe"],
      maxResults: 50,
      languageCode: "it",
    });

    const call = calls[0]!;
    expect(call.url).toBe(`${PLACES_API_BASE_URL}/places:searchNearby`);
    expect(call.headers["x-goog-fieldmask"]).toBe(PLACES_FIELD_MASK);
    expect(call.body).toEqual({
      maxResultCount: 20,
      includedTypes: ["restaurant", "cafe"],
      languageCode: "it",
      locationRestriction: {
        circle: { center: { latitude: 38.6755, longitude: 15.8991 }, radius: 800 },
      },
    });
    expect(call.body.openNow).toBeUndefined();
  });

  test("searchNearby: raggio e centro vengono validati prima di chiamare", async () => {
    const { client, calls } = makeClient();
    await expect(
      client.searchNearby({ center: { lat: 0, lng: 0 }, radiusMeters: 0 }),
    ).rejects.toThrow(/radiusMeters/);
    await expect(
      client.searchNearby({ center: { lat: 0, lng: 0 }, radiusMeters: 60_000 }),
    ).rejects.toThrow(PlacesError);
    await expect(
      client.searchNearby({ center: { lat: 999, lng: 0 }, radiusMeters: 500 }),
    ).rejects.toThrow(/centro/);
    expect(calls).toHaveLength(0);
    expect(buildSearchNearbyBody({ center: { lat: 0, lng: 0 }, radiusMeters: 1 }).includedTypes).toBeUndefined();
  });
});

describe("places: parsing della risposta", () => {
  test("un posto diventa nome, indirizzo, coordinate, place_id, orari e link", async () => {
    const { client } = makeClient(undefined, () =>
      jsonResponse({ places: [rawPlace()] }),
    );
    const places = await client.searchText(TROPEA_QUERY);
    expect(places).toEqual([
      {
        placeId: "ChIJ-tropea-centro",
        name: "Trattoria del Centro",
        address: "Via Roma 1, 89861 Tropea VV, Italia",
        location: {
          lat: 38.6755,
          lng: 15.8991,
          placeId: "ChIJ-tropea-centro",
        },
        primaryType: "restaurant",
        openingHours: [
          "lunedì: 12:00–15:00, 19:00–23:00",
          "martedì: Chiuso",
        ],
        googleMapsUri: "https://maps.google.com/?cid=123456789",
        mapsUrl:
          "https://www.google.com/maps/search/?api=1&query=38.6755,15.8991&query_place_id=ChIJ-tropea-centro",
      },
    ]);
    // I campi UGC non esistono proprio nel risultato, anche se Google li mandasse.
    const place = places[0]! as unknown as Record<string, unknown>;
    expect(place.rating).toBeUndefined();
    expect(place.userRatingCount).toBeUndefined();
    expect(place.photos).toBeUndefined();
  });

  test("campi opzionali assenti: niente errori, valori null e link di ripiego", async () => {
    const { client } = makeClient(undefined, () =>
      jsonResponse({
        places: [
          {
            id: "ChIJ-senza-coordinate",
            displayName: { text: "Bar del Corso" },
            formattedAddress: "Corso Umberto I, Tropea",
          },
          { id: "ChIJ-solo-id" },
        ],
      }),
    );
    const places = await client.searchText(TROPEA_QUERY);
    expect(places[0]).toEqual({
      placeId: "ChIJ-senza-coordinate",
      name: "Bar del Corso",
      address: "Corso Umberto I, Tropea",
      location: null,
      primaryType: null,
      openingHours: null,
      googleMapsUri: null,
      mapsUrl:
        "https://www.google.com/maps/search/?api=1&query=Bar%20del%20Corso,%20Corso%20Umberto%20I,%20Tropea&query_place_id=ChIJ-senza-coordinate",
    });
    expect(places[1]!.mapsUrl).toBe(
      "https://www.google.com/maps/search/?api=1&query=ChIJ-solo-id&query_place_id=ChIJ-solo-id",
    );
  });

  test("risposta senza `places` = nessun risultato; con coordinate non valide il posto resta senza mappa", async () => {
    const empty = makeClient(undefined, () => jsonResponse({}));
    expect(await empty.client.searchText(TROPEA_QUERY)).toEqual([]);

    const noLocation = makeClient(undefined, () =>
      jsonResponse({
        places: [rawPlace({ location: { latitude: "boh", longitude: 15 } })],
      }),
    );
    const [place] = await noLocation.client.searchText(TROPEA_QUERY);
    expect(place!.location).toBeNull();
    expect(place!.mapsUrl).toBe("https://maps.google.com/?cid=123456789");
  });

  test("risultato senza place_id o risposta malformata → INVALID_RESPONSE", async () => {
    const noId = makeClient(undefined, () =>
      jsonResponse({ places: [{ displayName: { text: "X" } }] }),
    );
    await expect(noId.client.searchText(TROPEA_QUERY)).rejects.toMatchObject({
      name: "PlacesError",
      code: "INVALID_RESPONSE",
    });

    const notArray = makeClient(undefined, () => jsonResponse({ places: "tanti" }));
    await expect(notArray.client.searchText(TROPEA_QUERY)).rejects.toThrow(
      /"places" non è una lista/,
    );

    const notObject = makeClient(undefined, () => jsonResponse(["che", "strano"]));
    await expect(notObject.client.searchText(TROPEA_QUERY)).rejects.toThrow(
      /malformata/,
    );
  });

  test("JSON malformato o corpo vuoto → INVALID_RESPONSE leggibile", async () => {
    const badJson = makeClient(
      undefined,
      () =>
        new Response("{\"places\": [", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    await expect(badJson.client.searchText(TROPEA_QUERY)).rejects.toThrow(
      /risposta non JSON/,
    );

    const emptyBody = makeClient(undefined, () => new Response("", { status: 200 }));
    await expect(emptyBody.client.searchText(TROPEA_QUERY)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  test("il risultato è una copia: mutarlo non avvelena la cache", async () => {
    const { client, calls } = makeClient(undefined, () =>
      jsonResponse({ places: [rawPlace()] }),
    );
    const first = await client.searchText(TROPEA_QUERY);
    first[0]!.name = "Manomesso";
    first[0]!.openingHours!.push("sabato: gratis");
    first[0]!.location!.lat = 0;

    const second = await client.searchText(TROPEA_QUERY);
    expect(second[0]!.name).toBe("Trattoria del Centro");
    expect(second[0]!.openingHours).toHaveLength(2);
    expect(second[0]!.location!.lat).toBe(38.6755);
    expect(calls).toHaveLength(1);
  });
});

describe("places: freno giornaliero GEO_DAILY_CAP", () => {
  test("oltre il tetto risponde DAILY_CAP_REACHED e NON chiama Google", async () => {
    const { client, calls } = makeClient({ dailyCap: 2 });
    await client.searchText({ query: "primo" });
    await client.searchText({ query: "secondo" });
    expect(client.quota()).toMatchObject({ used: 2, cap: 2, remaining: 0 });

    const err = await client.searchText({ query: "terzo" }).catch((e) => e);
    expect(err).toBeInstanceOf(PlacesError);
    expect(err.code).toBe("DAILY_CAP_REACHED");
    expect(err.message).toContain("limite giornaliero raggiunto (2/2");
    expect(err.message).toContain("GEO_DAILY_CAP");
    expect(err.message).not.toContain(KEY);
    expect(calls).toHaveLength(2);
    expect(client.quota()).toMatchObject({ used: 2, cap: 2, remaining: 0 });
  });

  test("default 100/giorno e `searchNearby` consuma lo stesso tetto", async () => {
    const { client, calls } = makeClient();
    expect(client.quota()).toMatchObject({ used: 0, cap: 100, remaining: 100 });
    await client.searchNearby({ center: { lat: 38.6755, lng: 15.8991 }, radiusMeters: 500 });
    await client.searchText({ query: "cena" });
    expect(client.quota()).toMatchObject({ used: 2, cap: 100, remaining: 98 });
    expect(calls).toHaveLength(2);
  });

  test("la cache non consuma quota: due giri identici = una richiesta", async () => {
    const { client, calls } = makeClient({ dailyCap: 1 });
    await client.searchText(TROPEA_QUERY);
    await client.searchText(TROPEA_QUERY);
    expect(calls).toHaveLength(1);
    expect(client.quota().used).toBe(1);
  });

  test("il contatore si azzera al cambio di giorno locale", async () => {
    let nowMs = new Date(2026, 11, 17, 23, 59, 0).getTime();
    const { client, calls } = makeClient({ dailyCap: 1, now: () => nowMs });
    await client.searchText({ query: "oggi" });
    expect(client.quota().day).toBe("2026-12-17");
    await expect(client.searchText({ query: "ancora oggi" })).rejects.toMatchObject({
      code: "DAILY_CAP_REACHED",
    });

    nowMs = new Date(2026, 11, 18, 0, 0, 30).getTime();
    expect(client.quota()).toMatchObject({ day: "2026-12-18", used: 0, remaining: 1 });
    await client.searchText({ query: "domani" });
    expect(client.quota().used).toBe(1);
    expect(calls).toHaveLength(2);
  });

  test("una richiesta fallita consuma comunque la quota (è già partita)", async () => {
    const { client, calls } = makeClient({ dailyCap: 1 }, () =>
      jsonResponse({ error: { message: "boom" } }, 500),
    );
    await expect(client.searchText({ query: "x" })).rejects.toMatchObject({
      code: "HTTP_ERROR",
    });
    expect(client.quota().used).toBe(1);
    await expect(client.searchText({ query: "y" })).rejects.toMatchObject({
      code: "DAILY_CAP_REACHED",
    });
    expect(calls).toHaveLength(1);
  });

  test("senza chiave risponde MISSING_API_KEY senza chiamare né consumare quota", async () => {
    const { client, calls } = makeClient({ apiKey: "" });
    const err = await client.searchText(TROPEA_QUERY).catch((e) => e);
    expect(err).toBeInstanceOf(PlacesError);
    expect(err.code).toBe("MISSING_API_KEY");
    expect(err.message).toContain("GOOGLE_MAPS_API_KEY");
    expect(calls).toHaveLength(0);
    expect(client.quota().used).toBe(0);
  });
});

describe("places: cache e TTL (ToS Google: massimo 30 giorni)", () => {
  test("due chiamate identiche = una richiesta di rete; parametri diversi = due", async () => {
    const { client, calls } = makeClient();
    await client.searchText(TROPEA_QUERY);
    await client.searchText(TROPEA_QUERY);
    await client.searchText({ query: "trattoria a Tropea", openNow: true });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body.openNow).toBe(true);
  });

  test("scaduto il TTL si richiama Google", async () => {
    let nowMs = 1_000_000;
    const { client, calls } = makeClient({ cacheTtlMs: 1_000, now: () => nowMs });
    await client.searchText(TROPEA_QUERY);
    nowMs += 999;
    await client.searchText(TROPEA_QUERY);
    expect(calls).toHaveLength(1);
    nowMs += 2;
    await client.searchText(TROPEA_QUERY);
    expect(calls).toHaveLength(2);
  });

  test("il TTL di default è 30 giorni e un TTL più lungo viene troncato a 30 giorni", async () => {
    expect(MAX_CACHE_TTL_MS).toBe(30 * DAY_MS);
    let nowMs = 1_000_000;
    const { client, calls } = makeClient({
      cacheTtlMs: 365 * DAY_MS,
      dailyCap: 10,
      now: () => nowMs,
    });
    await client.searchText(TROPEA_QUERY);
    // 29 giorni, 23 ore e 59 minuti dopo: ancora in cache.
    nowMs += MAX_CACHE_TTL_MS - 60_000;
    await client.searchText(TROPEA_QUERY);
    expect(calls).toHaveLength(1);
    // Oltre i 30 giorni il TTL troncato è scaduto: si richiama Google.
    nowMs += 60_000;
    await client.searchText(TROPEA_QUERY);
    expect(calls).toHaveLength(2);
  });

  test("un errore non entra in cache: la chiamata dopo rifà la richiesta", async () => {
    const { client, calls } = makeClient({}, (_call, index) =>
      index === 0
        ? jsonResponse({ error: { message: "quota" } }, 429)
        : jsonResponse({ places: [rawPlace()] }),
    );
    await expect(client.searchText(TROPEA_QUERY)).rejects.toMatchObject({
      code: "HTTP_ERROR",
    });
    const places = await client.searchText(TROPEA_QUERY);
    expect(places).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  test("cacheMaxEntries limita la memoria", async () => {
    const { client, calls } = makeClient({ cacheMaxEntries: 2 });
    await client.searchText({ query: "a" });
    await client.searchText({ query: "b" });
    await client.searchText({ query: "c" });
    expect(calls).toHaveLength(3);
    await client.searchText({ query: "c" });
    expect(calls).toHaveLength(3);
    await client.searchText({ query: "a" });
    expect(calls).toHaveLength(4);
  });
});

describe("places: errori HTTP, di rete e redazione della chiave", () => {
  test("HTTP 403 con messaggio di Google che contiene la chiave: errore leggibile e chiave redatta", async () => {
    const { client } = makeClient(undefined, () =>
      jsonResponse(
        {
          error: {
            code: 403,
            status: "PERMISSION_DENIED",
            message: `Requests from this API key ${KEY} are blocked.`,
          },
        },
        403,
      ),
    );
    const err = await client.searchText(TROPEA_QUERY).catch((e) => e);
    expect(err).toBeInstanceOf(PlacesError);
    expect(err.code).toBe("HTTP_ERROR");
    expect(err.status).toBe(403);
    expect(err.message).toContain("403");
    expect(err.message).toContain("***");
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain("AIza-super-segreta");
  });

  test("HTTP 500 con corpo non JSON: errore leggibile col testo del corpo", async () => {
    const { client } = makeClient(
      undefined,
      () => new Response("Internal Server Error", { status: 500 }),
    );
    const err = await client.searchText(TROPEA_QUERY).catch((e) => e);
    expect(err.code).toBe("HTTP_ERROR");
    expect(err.status).toBe(500);
    expect(err.message).toContain("Internal Server Error");
  });

  test("errore di rete → NETWORK_ERROR; timeout → NETWORK_ERROR con il limite in ms", async () => {
    const { client } = makeClient({}, () => {
      throw new Error(`fetch failed (X-Goog-Api-Key: ${KEY})`);
    });
    const err = await client.searchText(TROPEA_QUERY).catch((e) => e);
    expect(err).toBeInstanceOf(PlacesError);
    expect(err.code).toBe("NETWORK_ERROR");
    expect(err.message).not.toContain(KEY);

    const timeoutClient = makeClient({ timeoutMs: 5_000 }, () => {
      const error = new Error("The operation timed out.");
      error.name = "TimeoutError";
      throw error;
    });
    const timeoutErr = await timeoutClient.client
      .searchText(TROPEA_QUERY)
      .catch((e) => e);
    expect(timeoutErr.code).toBe("NETWORK_ERROR");
    expect(timeoutErr.message).toContain("5000 ms");
  });

  test("createPlacesClientFromEnv passa chiave e tetto, con override per i test", async () => {
    const fake = fakeFetch();
    const client = createPlacesClientFromEnv(
      { apiKey: KEY, dailyCap: 3 },
      { fetchImpl: fake.fetchImpl, now: () => 1_700_000_000_000, baseUrl: "https://example.test/v1/" },
    );
    await client.searchText(TROPEA_QUERY);
    expect(fake.calls[0]!.url).toBe("https://example.test/v1/places:searchText");
    expect(fake.calls[0]!.headers["x-goog-api-key"]).toBe(KEY);
    expect(client.quota().cap).toBe(3);
  });
});

describe("places: configurazione da env", () => {
  test("parsePlacesEnv: default, alias e precedenza della chiave", () => {
    expect(parsePlacesEnv({})).toEqual({
      ok: true,
      value: { apiKey: "", dailyCap: 100 },
    });
    expect(
      parsePlacesEnv({ GOOGLE_MAPS_API_KEY: "  abc  ", GEO_DAILY_CAP: "25" }),
    ).toEqual({ ok: true, value: { apiKey: "abc", dailyCap: 25 } });
    expect(parsePlacesEnv({ GOOGLE_MAPS_DEMO_KEY: "demo" })).toEqual({
      ok: true,
      value: { apiKey: "demo", dailyCap: 100 },
    });
    expect(
      parsePlacesEnv({ GOOGLE_MAPS_API_KEY: "vero", GOOGLE_MAPS_DEMO_KEY: "alias" }),
    ).toEqual({ ok: true, value: { apiKey: "vero", dailyCap: 100 } });
  });

  test("parsePlacesEnv: GEO_DAILY_CAP non valido è un errore che nomina la variabile, non il valore segreto", () => {
    const parsed = parsePlacesEnv({ GEO_DAILY_CAP: "-5", GOOGLE_MAPS_API_KEY: KEY });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.join(" ")).toContain("GEO_DAILY_CAP");
    expect(parsed.errors.join(" ")).not.toContain(KEY);
    expect(parsePlacesEnv({ GEO_DAILY_CAP: "1.5" }).ok).toBe(false);
  });

  test("parseEnv espone env.places (chiave, alias, tetto) senza renderlo obbligatorio", () => {
    const base: Record<string, string | undefined> = {
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test-key",
    };
    const withKey = parseEnv({
      ...base,
      GOOGLE_MAPS_API_KEY: KEY,
      GEO_DAILY_CAP: "40",
    });
    expect(withKey.ok).toBe(true);
    if (!withKey.ok) return;
    expect(withKey.value.places).toEqual({ apiKey: KEY, dailyCap: 40 });

    const withoutKey = parseEnv({ ...base, GOOGLE_MAPS_DEMO_KEY: "demo-alias" });
    expect(withoutKey.ok).toBe(true);
    if (!withoutKey.ok) return;
    expect(withoutKey.value.places).toEqual({
      apiKey: "demo-alias",
      dailyCap: 100,
    });

    const empty = parseEnv(base);
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    expect(empty.value.places.apiKey).toBe("");

    const badCap = parseEnv({ ...base, GEO_DAILY_CAP: "tanti", GOOGLE_MAPS_API_KEY: KEY });
    expect(badCap.ok).toBe(false);
    if (badCap.ok) return;
    expect(badCap.errors.join(" | ")).toContain("GEO_DAILY_CAP");
    expect(badCap.errors.join(" | ")).not.toContain(KEY);
  });
});
