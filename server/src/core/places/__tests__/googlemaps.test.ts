/**
 * Scraper Google Maps keyless (ticket 246): parser `parseSearchPairs` e `parseMapsPreview`,
 * matching cross-script, fallback fid grezzi, payload degradati, retry/timeout, pacing
 * ~1 req/s e cache TTL (query→fid 7 g, dettagli 30 g, negativi 1 h).
 *
 * Nessuna rete: `fetch` finto, clock e `sleep` iniettati, nessuna chiave, nessun
 * `places.googleapis.com`.
 */
import { describe, expect, test } from "bun:test";
import { createTtlCache } from "../cache";
import type { FetchLike } from "../fetch";
import {
  GOOGLE_MAPS_BASE_URL,
  GOOGLE_MAPS_TIMEOUT_MS,
  createGoogleMapsClient,
  defaultGoogleMapsClient,
  lookupGoogleMapsPlace,
  parseMapsPreview,
  parseSearchPairs,
  placeNamesMatch,
  type GoogleMapsClientOptions,
} from "../index";

const OVEROLL_FID = "0x14a1bd4a0ac6791d:0xc6b0989d481932d3";
const OVEROLL_PLACE_ID = "ChIJHXnGCkq9oRQR0zIZSJ2YsMY";
const KORA_FID = "0x14a1bda0327d5bd1:0x49470109e86c69fb";
const KORA_PLACE_ID = "ChIJ0Vt9MqC9oRQR-2ls6AkBR0k";
const OTHER_FID = "0x14a1bd1111111111:0x2222222222222222";
const PHOTO_BASE = "https://lh3.googleusercontent.com/p/AF1QipTestPhoto";

interface FakeCall {
  url: URL;
  headers: Record<string, string>;
}

type Responder = (call: FakeCall, index: number) => Promise<Response> | Response;

function headersToObject(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function fakeFetch(responder: Responder) {
  const calls: FakeCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const call: FakeCall = {
      url: new URL(String(input)),
      headers: headersToObject(init?.headers),
    };
    calls.push(call);
    return responder(call, calls.length - 1);
  };
  return { fetchImpl, calls };
}

function fakeClock(start = 1_700_000_000_000) {
  let time = start;
  const sleeps: number[] = [];
  return {
    now: () => time,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      time += ms;
    },
    advance: (ms: number) => {
      time += ms;
    },
    sleeps,
  };
}

function makeClient(
  fetchImpl: FetchLike,
  clock = fakeClock(),
  extra: Partial<GoogleMapsClientOptions> = {},
) {
  return createGoogleMapsClient({
    fetchImpl,
    now: clock.now,
    sleep: clock.sleep,
    ...extra,
  });
}

function makePreviewPayload(opts: {
  fid?: string;
  name?: string;
  lat?: number;
  lng?: number;
  /** Preceding decoy coordinates belonging to a different fid/viewport. */
  decoyCoords?: [number, number];
  placeId?: string;
  addresses?: string[][];
  localAddressString?: string;
  rating?: number;
  reviews?: number;
  hours?: string[];
  photos?: string[];
  website?: string;
  phone?: string;
}): string {
  const fid = opts.fid ?? OVEROLL_FID;
  const name = opts.name ?? "overoll";
  const lat = opts.lat ?? 37.9788624;
  const lng = opts.lng ?? 23.7296885;
  const decoy = opts.decoyCoords
    ? `[null,null,${opts.decoyCoords[0]},${opts.decoyCoords[1]}],"${OTHER_FID}",`
    : "";
  const placeId = opts.placeId ?? OVEROLL_PLACE_ID;
  const addrs = (opts.addresses ?? [["Praxitelous 27", "Athina 105 60", "Greece"]])
    .map((parts) => JSON.stringify(parts))
    .join(",");
  const localStr = opts.localAddressString
    ? `,"${opts.localAddressString}"`
    : "";
  const ratingBlock =
    opts.rating !== undefined && opts.reviews !== undefined
      ? `,[${opts.rating},${opts.reviews}]`
      : "";
  const hoursBlock = opts.hours
    ? `,${JSON.stringify(
        opts.hours.map((line) => {
          const [day, ...rest] = line.split(": ");
          return [day, [rest.join(": ")]];
        }),
      )}`
    : "";
  const photosBlock = opts.photos
    ? `,${JSON.stringify(opts.photos)}`
    : "";
  const websiteBlock = opts.website ? `,"${opts.website}"` : "";
  const phoneBlock = opts.phone ? `,"${opts.phone}"` : "";

  return (
    `)]}'\n[` +
    `${decoy}` +
    `[null,null,${lat},${lng}],"${fid}","${name}",` +
    `"${placeId}",${addrs}${localStr}` +
    `${ratingBlock}${hoursBlock}${photosBlock}${websiteBlock}${phoneBlock}` +
    `]`
  );
}

/** Payload protobuf-over-JSON con struttura `doc[6]` realistica per orari, rating, foto, sito, telefono. */
function makeStructuredPreviewPayload(): string {
  const six: unknown[] = [];
  six[4] = [null, null, null, null, null, null, null, 4.6, 3655];
  six[7] = ["https://overoll.gr/", "overoll.gr"];
  six[11] = "overoll";
  six[34] = [
    null,
    [
      ["Monday", 1, [2026, 12, 28], [["8 AM–6 PM", [[8], [18]]]], 0, 1],
      ["Tuesday", 2, [2026, 12, 29], [["8 AM–6 PM", [[8], [18]]]], 0, 1],
      ["Sunday", 7, [2027, 1, 3], [["Closed"]], 0, 1],
    ],
  ];
  six[51] = [
    [
      [null, null, null, null, null, null, [`${PHOTO_BASE}1=w2000-h1500-k-no`]],
      [null, null, null, null, null, null, [`https://lh3.googleusercontent.com/a-/avatar=s40`]],
      [null, null, null, null, null, null, [`${PHOTO_BASE}2=w1920-h1080-k-no`]],
      [null, null, null, null, null, null, [`${PHOTO_BASE}1=w320-h240-k-no`]],
    ],
  ];
  six[178] = [["+30 21 0324 5900", [["+30 21 0324 5900"]]]];

  const doc: unknown[] = [
    [null, null, 37.9788624, 23.7296885],
    OVEROLL_FID,
    "overoll",
    OVEROLL_PLACE_ID,
    ["Praxitelous 27", "Athina 105 60", "Greece"],
    "Πραξιτέλους 27, Αθήνα 105 60",
    six,
  ];
  return `)]}'\n${JSON.stringify(doc)}`;
}

describe("googlemaps: placeNamesMatch", () => {
  test("confronta anche le forme senza spazi (Do Beco Estefânia vs doBeco)", () => {
    expect(placeNamesMatch("Do Beco Estefânia", "doBeco")).toBe(true);
    expect(placeNamesMatch("doBeco", "Do Beco Estefânia")).toBe(true);
    expect(placeNamesMatch("Kora Bakery", "Κόρα / Kora Bakery")).toBe(true);
    expect(placeNamesMatch("Kora Bakery", "Altro Locale")).toBe(false);
  });
});

describe("googlemaps: parseSearchPairs", () => {
  test("estrae coppie uniche (fid, nome) anche con unicode escaped", () => {
    const raw =
      `)]}'\n[["${OVEROLL_FID}","overoll"],` +
      `["${KORA_FID}","KORA \\u039a\\u03bf\\u03bb\\u03c9\\u03bd\\u03ac\\u03ba\\u03b9"],` +
      `["${OVEROLL_FID}","duplicate"]]`;
    expect(parseSearchPairs(raw)).toEqual([
      { fid: OVEROLL_FID, name: "overoll" },
      { fid: KORA_FID, name: "KORA Κολωνάκι" },
    ]);
  });

  test("payload compatto senza coppie o degradato → array vuoto", () => {
    expect(parseSearchPairs(`)]}'\n["${OVEROLL_FID}"]`)).toEqual([]);
    expect(parseSearchPairs(`)]}'\n["${OTHER_FID}","${OVEROLL_FID}"]`)).toEqual([]);
    expect(parseSearchPairs("x".repeat(4000))).toEqual([]);
  });
});

describe("googlemaps: parseMapsPreview", () => {
  test("lega coordinate e nome al fid richiesto, ignorando coordinate precedenti di un altro fid", () => {
    const payload = makePreviewPayload({
      decoyCoords: [41.9027835, 12.4963655],
      lat: 37.9788624,
      lng: 23.7296885,
      fid: OVEROLL_FID,
      name: "overoll",
      placeId: OVEROLL_PLACE_ID,
      addresses: [["Praxitelous 27", "Athina 105 60", "Greece"]],
      localAddressString: "Πραξιτέλους 27, Αθήνα 105 60",
      rating: 4.6,
      reviews: 3655,
      photos: [`${PHOTO_BASE}1=w1600-h1200-k-no`],
      website: "https://overoll.gr",
      phone: "+30 21 0324 5900",
    });

    const parsed = parseMapsPreview(payload, OVEROLL_FID);
    expect(parsed).not.toBeNull();
    expect(parsed!.fid).toBe(OVEROLL_FID);
    expect(parsed!.lat).toBeCloseTo(37.9788624, 6);
    expect(parsed!.lng).toBeCloseTo(23.7296885, 6);
    expect(parsed!.name).toBe("overoll");
    expect(parsed!.placeId).toBe(OVEROLL_PLACE_ID);
    expect(parsed!.addressLocal).toBe("Πραξιτέλους 27, Αθήνα 105 60");
    expect(parsed!.addressEn).toBe("Praxitelous 27, Athina 105 60, Greece");
    expect(parsed!.rating).toBe(4.6);
    expect(parsed!.reviews).toBe(3655);
    expect(parsed!.photos).toEqual([`${PHOTO_BASE}1=w480-h360-k-no`]);
    expect(parsed!.website).toBe("https://overoll.gr/");
    expect(parsed!.phone).toBe("+30 21 0324 5900");
  });

  test("supporta indirizzi in 3, 4 e 5 parti senza virgolette spurie", () => {
    const addr3 = parseMapsPreview(
      makePreviewPayload({
        addresses: [["Praxitelous 27", "Athina 105 60", "Greece"]],
      }),
      OVEROLL_FID,
    );
    expect(addr3!.addressEn).toBe("Praxitelous 27, Athina 105 60, Greece");
    expect(addr3!.addressLocal).toBe("Praxitelous 27, Athina 105 60, Greece");

    const addr4a = parseMapsPreview(
      makePreviewPayload({
        addresses: [["10", "Panepistimiou st, 10671", "Athina", "Greece"]],
      }),
      OVEROLL_FID,
    );
    expect(addr4a!.addressEn).toBe("10, Panepistimiou st, 10671, Athina, Greece");

    const addr4b = parseMapsPreview(
      makePreviewPayload({
        addresses: [["Nikis", "Syntagma 23", "Athina 105 57", "Greece"]],
      }),
      OVEROLL_FID,
    );
    expect(addr4b!.addressEn).toBe("Nikis, Syntagma 23, Athina 105 57, Greece");

    const addr5 = parseMapsPreview(
      makePreviewPayload({
        addresses: [["Building A", "Floor 2", "Nikis 23", "Athina 105 57", "Greece"]],
      }),
      OVEROLL_FID,
    );
    expect(addr5!.addressEn).toBe("Building A, Floor 2, Nikis 23, Athina 105 57, Greece");
  });

  test("tiene indirizzo in lingua locale (array greco) e EN quando entrambi sono presenti", () => {
    const payload = makePreviewPayload({
      addresses: [
        ["Praxitelous 27", "Athina 105 60", "Greece"],
        ["Πραξιτέλους 27", "Αθήνα 105 60", "Ελλάδα"],
      ],
    });
    const parsed = parseMapsPreview(payload, OVEROLL_FID);
    expect(parsed!.addressLocal).toBe("Πραξιτέλους 27, Αθήνα 105 60, Ελλάδα");
    expect(parsed!.addressEn).toBe("Praxitelous 27, Athina 105 60, Greece");
  });

  test("estrae orari, rating, foto deduplicate senza avatar, sito e telefono da doc[6]", () => {
    const parsed = parseMapsPreview(makeStructuredPreviewPayload(), OVEROLL_FID);
    expect(parsed).not.toBeNull();
    expect(parsed!.rating).toBe(4.6);
    expect(parsed!.reviews).toBe(3655);
    expect(parsed!.hours).toEqual([
      "Monday: 8 AM–6 PM",
      "Tuesday: 8 AM–6 PM",
      "Sunday: Closed",
    ]);
    expect(parsed!.photos).toEqual([
      `${PHOTO_BASE}1=w480-h360-k-no`,
      `${PHOTO_BASE}2=w480-h360-k-no`,
    ]);
    expect(parsed!.website).toBe("https://overoll.gr/");
    expect(parsed!.phone).toBe("+30 21 0324 5900");
  });

  test("CAP europei: indirizzo portoghese in array e in doc[6][18]/doc[6][39]", () => {
    const fromArray = parseMapsPreview(
      makePreviewPayload({
        addresses: [["R. Passos Manuel 106A", "1150-053 Lisboa", "Portugal"]],
      }),
      OVEROLL_FID,
    );
    expect(fromArray!.addressLocal).toBe("R. Passos Manuel 106A, 1150-053 Lisboa, Portugal");

    const six: unknown[] = [];
    six[11] = "Do Beco Estefânia";
    six[18] = "R. Passos Manuel 106A, 1150-053 Lisboa, Portugal";
    const structured = [
      [null, null, 38.7301406, -9.1367616],
      OVEROLL_FID,
      "Do Beco Estefânia",
      OVEROLL_PLACE_ID,
      null,
      null,
      six,
    ];
    const from18 = parseMapsPreview(`)]}'\n${JSON.stringify(structured)}`, OVEROLL_FID);
    expect(from18).not.toBeNull();
    expect(from18!.addressLocal).toBe("R. Passos Manuel 106A, 1150-053 Lisboa, Portugal");

    const six39: unknown[] = [];
    six39[11] = "Do Beco Estefânia";
    six39[39] = ["R. Passos Manuel 106A", "1150-053 Lisboa", "Portugal"];
    const structured39 = [
      [null, null, 38.7301406, -9.1367616],
      OVEROLL_FID,
      "Do Beco Estefânia",
      OVEROLL_PLACE_ID,
      null,
      null,
      six39,
    ];
    const from39 = parseMapsPreview(`)]}'\n${JSON.stringify(structured39)}`, OVEROLL_FID);
    expect(from39!.addressLocal).toBe("R. Passos Manuel 106A, 1150-053 Lisboa, Portugal");
  });

  test("riconosce anche CAP a 4 cifre + lettere (1012 AB) e 5 cifre (75001, 00100)", () => {
    for (const address of [
      "1012 AB Amsterdam, Netherlands",
      "12 Rue de Rivoli, 75001 Paris, France",
      "Via del Corso 12, 00100 Roma, Italia",
    ]) {
      const parsed = parseMapsPreview(
        makePreviewPayload({ addresses: [[address, "Citta", "Paese"]] }),
        OVEROLL_FID,
      );
      expect(parsed!.addressLocal).toContain(address.split(",")[0]!.trim());
    }
  });

  test("CAP di 4 cifre (AT/CH/BE/DK): Bäckerstraße 10, 1010 Wien, Austria", () => {
    const fromArray = parseMapsPreview(
      makePreviewPayload({
        addresses: [["Bäckerstraße 10", "1010 Wien", "Austria"]],
      }),
      OVEROLL_FID,
    );
    expect(fromArray!.addressLocal).toBe("Bäckerstraße 10, 1010 Wien, Austria");

    // Svizzera / Belgio / Danimarca: stesso formato a 4 cifre.
    for (const [parts, expected] of [
      [["Bahnhofstrasse 1", "8001 Zürich", "Switzerland"], "Bahnhofstrasse 1, 8001 Zürich, Switzerland"],
      [["Rue Neuve 12", "1000 Bruxelles", "Belgique"], "Rue Neuve 12, 1000 Bruxelles, Belgique"],
    ] as const) {
      const parsed = parseMapsPreview(
        makePreviewPayload({ addresses: [[...parts]] }),
        OVEROLL_FID,
      );
      expect(parsed!.addressLocal).toBe(expected);
    }

    // Fallback strutturato: doc[6][18] e doc[6][39] con CAP austriaco.
    const six18: unknown[] = [];
    six18[11] = "PARÉMI";
    six18[18] = "Bäckerstraße 10, 1010 Wien, Austria";
    const structured18 = [
      [null, null, 48.2081743, 16.3738189],
      OVEROLL_FID,
      "PARÉMI",
      OVEROLL_PLACE_ID,
      null,
      null,
      six18,
    ];
    const parsed18 = parseMapsPreview(`)]}'\n${JSON.stringify(structured18)}`, OVEROLL_FID);
    expect(parsed18!.addressLocal).toBe("Bäckerstraße 10, 1010 Wien, Austria");

    const six39: unknown[] = [];
    six39[11] = "PARÉMI";
    six39[39] = ["Bäckerstraße 10", "1010 Wien", "Austria"];
    const structured39 = [
      [null, null, 48.2081743, 16.3738189],
      OVEROLL_FID,
      "PARÉMI",
      OVEROLL_PLACE_ID,
      null,
      null,
      six39,
    ];
    const parsed39 = parseMapsPreview(`)]}'\n${JSON.stringify(structured39)}`, OVEROLL_FID);
    expect(parsed39!.addressLocal).toBe("Bäckerstraße 10, 1010 Wien, Austria");
  });

  test("il CAP a 4 cifre non introduce falsi positivi su array spuri o numeri più lunghi", () => {
    // Array di soli numeri/orari: nessun CAP perché manca il contesto di indirizzo.
    const junk = parseMapsPreview(
      makePreviewPayload({ addresses: [["Monday", "8:00", "1800"]] }),
      OVEROLL_FID,
    );
    expect(junk!.addressLocal).toBe("");

    // 6 cifre non è un CAP a 4: `\b` finale impedisce il match parziale.
    const tooLong = parseMapsPreview(
      makePreviewPayload({
        addresses: [["Bäckerstraße 10", "101019 Wien", "Austria"]],
      }),
      OVEROLL_FID,
    );
    expect(tooLong!.addressLocal).toBe("");
  });

  test("senza orari nel payload → hours è undefined", () => {
    const payload = makePreviewPayload({
      hours: undefined,
      addresses: [["Praxitelous 27", "Athina 105 60", "Greece"]],
    });
    const parsed = parseMapsPreview(payload, OVEROLL_FID);
    expect(parsed).not.toBeNull();
    expect(parsed!.hours).toBeUndefined();
  });

  test("payload degradato (~4 KB senza fid) o fid diverso → null", () => {
    const degraded = `)]}'\n${JSON.stringify({ junk: "a".repeat(4000) })}`;
    expect(parseMapsPreview(degraded, OVEROLL_FID)).toBeNull();

    const wrongFid = makePreviewPayload({ fid: OTHER_FID });
    expect(parseMapsPreview(wrongFid, OVEROLL_FID)).toBeNull();
  });

  test("non confonde coordinate decimali con rating/recensioni", () => {
    const payload =
      `)]}'\n[[null,null,37.9788624,23.7296885],"${OVEROLL_FID}","overoll",` +
      `"${OVEROLL_PLACE_ID}",["Praxitelous 27","Athina 105 60","Greece"]]`;
    const parsed = parseMapsPreview(payload, OVEROLL_FID);
    expect(parsed).not.toBeNull();
    expect(parsed!.rating).toBeUndefined();
    expect(parsed!.reviews).toBeUndefined();
  });
});

describe("googlemaps: client lookup", () => {
  test("due passi tbm=map → preview/place, scelta per match di nome cross-script e header corretti", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.pathname === "/search") {
        return new Response(
          `)]}'\n[["${OTHER_FID}","Random Place"],["${KORA_FID}","KORA Kolonaki"]]`,
          { status: 200 },
        );
      }
      if (call.url.pathname === "/maps/preview/place") {
        expect(decodeURIComponent(call.url.searchParams.get("pb") ?? "")).toContain(
          `!1s${KORA_FID}`,
        );
        return new Response(
          makePreviewPayload({
            fid: KORA_FID,
            name: "KORA Kolonaki",
            lat: 37.9801078,
            lng: 23.7397032,
            placeId: KORA_PLACE_ID,
            addresses: [["Panagiotou Anagnostopoulou 44", "Athina 106 73", "Greece"]],
            localAddressString: "Παναγιώτου Αναγνωστοπούλου 44, Αθήνα 106 73",
            rating: 4.6,
            reviews: 1487,
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const client = makeClient(fetchImpl);
    const result = await client.lookup({
      name: "Κόρα / Kora Bakery",
      address: "Αναγνωστοπούλου 44, Κολωνάκι",
      city: "Αθήνα",
      language: "el",
    });

    expect(result).not.toBeNull();
    expect(result!.fid).toBe(KORA_FID);
    expect(result!.placeId).toBe(KORA_PLACE_ID);
    expect(result!.addressLocal).toBe("Παναγιώτου Αναγνωστοπούλου 44, Αθήνα 106 73");
    expect(result!.addressEn).toBe("Panagiotou Anagnostopoulou 44, Athina 106 73, Greece");

    expect(calls).toHaveLength(2);
    expect(`${calls[0]!.url.origin}${calls[0]!.url.pathname}`).toBe(
      `${GOOGLE_MAPS_BASE_URL}/search`,
    );
    expect(calls[0]!.url.searchParams.get("tbm")).toBe("map");
    expect(calls[0]!.url.searchParams.get("hl")).toBe("en");
    expect(calls[0]!.url.searchParams.get("gl")).toBe("us");
    expect(calls[0]!.headers.cookie).toContain("SOCS=");
    expect(calls[0]!.headers["user-agent"]).toContain("Chrome/");
    expect(calls[0]!.headers["accept-language"]).toContain("el");

    expect(calls[1]!.url.pathname).toBe("/maps/preview/place");
    expect(calls[1]!.url.searchParams.get("authuser")).toBe("0");
    expect(calls[1]!.url.searchParams.get("hl")).toBe("en");
    expect(calls[1]!.url.searchParams.get("gl")).toBe("us");
    expect(calls[1]!.headers.referer).toBe("https://www.google.com/maps/");
    expect(calls[0]!.url.toString()).not.toContain("places.googleapis.com");
  });

  test("fallback ai fid grezzi quando tbm=map compatto non ha coppie (fid, nome)", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.pathname === "/search") {
        // Solo fid grezzi, nessuna coppia `"fid","nome"`.
        return new Response(`)]}'\n["${OTHER_FID}","${OVEROLL_FID}"]`, { status: 200 });
      }
      const pb = decodeURIComponent(call.url.searchParams.get("pb") ?? "");
      if (pb.includes(OTHER_FID)) {
        return new Response(
          makePreviewPayload({
            fid: OTHER_FID,
            name: "Totally Different Shop",
            lat: 37.980123,
            lng: 23.730456,
            placeId: "ChIJOtherPlace000000000000",
          }),
          { status: 200 },
        );
      }
      if (pb.includes(OVEROLL_FID)) {
        return new Response(
          makePreviewPayload({
            fid: OVEROLL_FID,
            name: "overoll",
            lat: 37.9788624,
            lng: 23.7296885,
            placeId: OVEROLL_PLACE_ID,
          }),
          { status: 200 },
        );
      }
      return new Response("nope", { status: 404 });
    });

    const client = makeClient(fetchImpl);
    const result = await client.lookup({
      name: "Overoll Croissanterie",
      address: "Praxitelous 27",
      city: "Athens",
    });

    expect(result).not.toBeNull();
    expect(result!.fid).toBe(OVEROLL_FID);
    expect(result!.name).toBe("overoll");
    expect(calls).toHaveLength(3); // 1 search + 2 previews
  });

  test("fid esplicito salta tbm=map e chiama solo preview/place", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      new Response(makePreviewPayload({ fid: OVEROLL_FID }), { status: 200 }),
    );
    const client = makeClient(fetchImpl);
    const result = await client.lookup({ fid: OVEROLL_FID });
    expect(result?.placeId).toBe(OVEROLL_PLACE_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.pathname).toBe("/maps/preview/place");
  });

  test("payload degradato su tbm=map → ritenta una volta e poi ritorna null", async () => {
    const degraded = `)]}'\n${"x".repeat(4000)}`;
    const { fetchImpl, calls } = fakeFetch(() => new Response(degraded, { status: 200 }));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    expect(
      await client.lookup({ name: "Posto Degradato", city: "Atene" }),
    ).toBeNull();
    expect(calls).toHaveLength(2);
    expect(clock.sleeps.length).toBeGreaterThan(0);
  });

  test("payload degradato su preview/place che guarisce al secondo tentativo", async () => {
    let previewTries = 0;
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.pathname === "/search") {
        return new Response(`)]}'\n[["${OVEROLL_FID}","overoll"]]`, { status: 200 });
      }
      previewTries += 1;
      if (previewTries === 1) {
        return new Response(`)]}'\n${"x".repeat(4000)}`, { status: 200 });
      }
      return new Response(makePreviewPayload({ fid: OVEROLL_FID }), { status: 200 });
    });

    const client = makeClient(fetchImpl);
    const result = await client.lookup({ name: "Overoll", city: "Athens" });
    expect(result?.fid).toBe(OVEROLL_FID);
    expect(previewTries).toBe(2);
    expect(calls).toHaveLength(3);
  });

  test("timeout → 2 tentativi, ritorna null, mai throw", async () => {
    let calls = 0;
    const client = makeClient(
      async () => {
        calls += 1;
        return await new Promise<Response>(() => {});
      },
      fakeClock(),
      { timeoutMs: 15 },
    );
    expect(await client.lookup({ fid: OVEROLL_FID })).toBeNull();
    expect(calls).toBe(2);
    expect(GOOGLE_MAPS_TIMEOUT_MS).toBe(12_000);
  });

  test("pacing ~1 req/s e cache TTL (query→fid 7 g, dettagli 30 g, negativi 1 h)", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.pathname === "/search") {
        return new Response(`)]}'\n[["${OVEROLL_FID}","overoll"]]`, { status: 200 });
      }
      return new Response(
        makePreviewPayload({ fid: OVEROLL_FID, placeId: OVEROLL_PLACE_ID }),
        { status: 200 },
      );
    });
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });
    const client = makeClient(fetchImpl, clock, { cache });

    const first = await client.lookup({ name: "Overoll", city: "Athens" });
    expect(first?.placeId).toBe(OVEROLL_PLACE_ID);
    expect(calls).toHaveLength(2);
    // Seconda chiamata HTTP (preview) ha aspettato 1000 ms dopo /search.
    expect(clock.sleeps).toEqual([1000]);

    // Hit immediato su placeId (cache 30 g) e su query (cache 7 g).
    expect(await client.lookup({ placeId: OVEROLL_PLACE_ID })).toEqual(first);
    expect(await client.lookup({ name: "Overoll", city: "Athens" })).toEqual(first);
    expect(calls).toHaveLength(2);

    // Dopo 8 giorni: query→fid è scaduto (rifà /search), ma i dettagli del fid sono ancora in cache (30 g)!
    clock.advance(8 * 24 * 60 * 60 * 1000);
    expect(await client.lookup({ name: "Overoll", city: "Athens" })).toEqual(first);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.url.pathname).toBe("/search");

    // Negativo in cache per 1 h.
    const negFetch = fakeFetch(() => new Response(`)]}'\n[]`, { status: 200 }));
    const negClock = fakeClock();
    const negClient = makeClient(negFetch.fetchImpl, negClock);
    expect(await negClient.lookup({ name: "Nope", city: "Nowhere" })).toBeNull();
    expect(negFetch.calls).toHaveLength(2); // 1 tentativo + 1 retry su payload senza fid
    negClock.advance(30 * 60 * 1000);
    expect(await negClient.lookup({ name: "Nope", city: "Nowhere" })).toBeNull();
    expect(negFetch.calls).toHaveLength(2);
    negClock.advance(31 * 60 * 1000);
    expect(await negClient.lookup({ name: "Nope", city: "Nowhere" })).toBeNull();
    expect(negFetch.calls).toHaveLength(4);
  });

  test("coords del chiamante → bias `ll` nella ricerca Maps", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.pathname === "/search") {
        return new Response(`)]}'\n[["${OVEROLL_FID}","overoll"]]`, { status: 200 });
      }
      return new Response(makePreviewPayload({ fid: OVEROLL_FID }), { status: 200 });
    });
    const client = makeClient(fetchImpl);
    const result = await client.lookup({
      name: "Overoll",
      city: "Athens",
      coords: { lat: 37.9788624, lng: 23.7296885 },
    });
    expect(result?.fid).toBe(OVEROLL_FID);
    expect(calls[0]!.url.searchParams.get("ll")).toBe("37.9788624,23.7296885");
  });

  test("input vuoto → null senza rete", async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response("", { status: 200 }));
    const client = makeClient(fetchImpl);
    expect(await client.lookup({})).toBeNull();
    expect(await client.lookup({ name: "   ", address: "" })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  test("defaultGoogleMapsClient e lookupGoogleMapsPlace sono esportati", () => {
    expect(typeof defaultGoogleMapsClient.lookup).toBe("function");
    expect(typeof lookupGoogleMapsPlace).toBe("function");
  });
});
