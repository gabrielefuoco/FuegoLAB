import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import {
  createPlacePhotosService,
  createPlacePhotoRoutes,
  effectivePhotoQuery,
  extractPhotoUrls,
  photoCacheKey,
  placeDetailsPb,
  placePhotoProxyUrl,
  sizedPhotoUrl,
  type PlacePhotoInput,
  type PlacePhotosOptions,
} from "../index";

const FEATURE_ID = "0x132f6083c19d1c3d:0xa35724562e82334a";
const PHOTO_BASE = "https://lh3.googleusercontent.com/grass-cs/AL4_8WtestPhotoId";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);

interface FakeCall {
  url: string;
  method: string;
  headers: Record<string, string>;
}

function headersObject(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function previewPayload(urls: string[]): string {
  const doc: unknown[] = [];
  const six: unknown[] = [];
  const fiftyOne: unknown[] = [];
  const entries = urls.map((url) => {
    const entry: unknown[] = [];
    entry[6] = [url, "", [2000, 1500], [203, 100]];
    entry[20] = "Photo";
    return entry;
  });
  fiftyOne[0] = entries;
  six[51] = fiftyOne;
  doc[6] = six;
  return `)]}'\n${JSON.stringify(doc)}`;
}

interface Harness {
  calls: FakeCall[];
  options: PlacePhotosOptions;
  service: ReturnType<typeof createPlacePhotosService>;
}

function makeHarness(
  opts: {
    photos?: string[];
    placeHtml?: string;
    placeStatus?: number;
    previewStatus?: number;
    imageStatus?: number;
    imageType?: string;
    /** Feature id restituiti da `search?tbm=map` (vuoto = nessun risultato). */
    searchFeatureIds?: string[];
    /** Status della ricerca `tbm=map` (default 200). */
    searchStatus?: number;
    /** Preview senza foto per alcuni feature id (mappa featureId → foto). */
    photosByFeatureId?: Record<string, string[]>;
    /** La variante large (`w1200-h900-k-no`) fallisce (per il fallback alla 480). */
    largeBroken?: boolean;
    extra?: Partial<PlacePhotosOptions>;
  } = {},
): Harness {
  const calls: FakeCall[] = [];
  const photos = opts.photos ?? [
    `${PHOTO_BASE}1=w2000-h1500-k-no`,
    `${PHOTO_BASE}2=w1920-h1080-k-no`,
    `${PHOTO_BASE}3=w4032-h3024-k-no`,
  ];
  const searchBody = opts.searchFeatureIds
    ? `)]}'\n${JSON.stringify({ results: opts.searchFeatureIds })}\n`
    : "<html><body>nessun risultato</body></html>";
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: headersObject(init?.headers),
    });
    if (url.includes("/search?tbm=map")) {
      return new Response(searchBody, {
        status: opts.searchStatus ?? 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("/maps/place/")) {
      return new Response(
        opts.placeHtml ?? `<html><body>"${FEATURE_ID}"</body></html>`,
        { status: opts.placeStatus ?? 200, headers: { "content-type": "text/html" } },
      );
    }
    if (url.includes("/maps/preview/place")) {
      let payloadPhotos = photos;
      if (opts.photosByFeatureId) {
        const pb = decodeURIComponent(url.split("pb=")[1] ?? "");
        const matched = Object.keys(opts.photosByFeatureId).find((fid) => pb.includes(fid));
        payloadPhotos = matched ? opts.photosByFeatureId[matched]! : [];
      }
      return new Response(
        opts.previewStatus && opts.previewStatus !== 200
          ? "nope"
          : previewPayload(payloadPhotos),
        { status: opts.previewStatus ?? 200 },
      );
    }
    if (url.startsWith("https://cdn.example.com/")) {
      return new Response(JPEG, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    if (url.startsWith("https://lh3.googleusercontent.com/")) {
      const broken = opts.largeBroken === true && url.endsWith("w1200-h900-k-no");
      return new Response(
        opts.imageStatus && opts.imageStatus !== 200 ? "nope" : JPEG,
        {
          status: broken ? 404 : (opts.imageStatus ?? 200),
          headers: { "content-type": opts.imageType ?? "image/jpeg" },
        },
      );
    }
    return new Response("unexpected " + url, { status: 500 });
  };
  const options: PlacePhotosOptions = {
    fetchImpl,
    now: () => 1_700_000_000_000,
    ...opts.extra,
  };
  const service = createPlacePhotosService(options);
  return { calls, options, service };
}

describe("places photos: funzioni pure", () => {
  test("sizedPhotoUrl sostituisce la coda =w… mantenendo l'id", () => {
    expect(sizedPhotoUrl(`${PHOTO_BASE}=w2000-h1500-k-no`)).toBe(
      `${PHOTO_BASE}=w480-h360-k-no`,
    );
    expect(sizedPhotoUrl(`${PHOTO_BASE}`)).toBe(`${PHOTO_BASE}=w480-h360-k-no`);
  });

  test("photoCacheKey: placeId, altrimenti la query normalizzata (nome + indirizzo)", () => {
    expect(photoCacheKey({ placeId: " ChIJ-abc ", name: "Bar" })).toBe("p:ChIJ-abc");
    expect(
      photoCacheKey({ name: " Bar  Centrale ", lat: 48.2086, lng: 16.3757 }),
    ).toBe("q:bar centrale");
    expect(
      photoCacheKey({ name: "Café Central", address: "Herrengasse 14, 1010 Wien" }),
    ).toBe("q:café central, herrengasse 14, 1010 wien");
    expect(photoCacheKey({ query: "  Bäckerei   Grimm  " })).toBe("q:bäckerei grimm");
    expect(photoCacheKey({ name: "", address: "", query: "  " })).toBeNull();
    expect(photoCacheKey({ lat: 48.2, lng: 16.3 })).toBeNull();
    // La query esplicita ha la precedenza su nome+indirizzo.
    expect(
      effectivePhotoQuery({ query: "Posto X", name: "Nome", address: "Via 1" }),
    ).toBe("posto x");
  });

  test("extractPhotoUrls legge doc[6][51][0], scarta avatar e deduplica", () => {
    const payload = previewPayload([
      `${PHOTO_BASE}1=w2000-h1500-k-no`,
      "https://lh3.googleusercontent.com/a-/avatar=s40",
      `${PHOTO_BASE}1=w320-h240-k-no`,
      `${PHOTO_BASE}2=w100-h100-k-no`,
    ]);
    expect(extractPhotoUrls(payload)).toEqual([
      `${PHOTO_BASE}1=w480-h360-k-no`,
      `${PHOTO_BASE}2=w480-h360-k-no`,
    ]);
    expect(extractPhotoUrls("non-json")).toEqual([]);
  });

  test("placeDetailsPb include il feature id", () => {
    expect(placeDetailsPb(FEATURE_ID)).toContain(`!1s${FEATURE_ID}`);
  });
});

describe("places photos: servizio scraping + cache", () => {
  test("placeId → feature id → preview → foto normalizzate, con cache e limit", async () => {
    const h = makeHarness();
    const first = await h.service.photos({ placeId: "ChIJ-abc" }, 2);
    expect(first).toEqual([
      { url: `${PHOTO_BASE}1=w480-h360-k-no` },
      { url: `${PHOTO_BASE}2=w480-h360-k-no` },
    ]);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[0]!.url).toContain("/maps/place/?q=place_id:ChIJ-abc");
    expect(h.calls[0]!.headers.cookie).toContain("SOCS=");
    expect(h.calls[1]!.url).toContain("/maps/preview/place?");
    expect(h.calls[1]!.url).toContain(encodeURIComponent(FEATURE_ID).slice(0, 20));

    const second = await h.service.photos({ placeId: "ChIJ-abc" }, 2);
    expect(second).toEqual(first);
    expect(h.calls).toHaveLength(2);
  });

  test("senza placeId: query (nome+indirizzo) → tbm=map → preview, senza mai chiamare Places", async () => {
    const h = makeHarness({
      searchFeatureIds: [FEATURE_ID, "0x1234567890abcdef:0xabcdef1234567890"],
    });
    const input: PlacePhotoInput = {
      name: "Caffè Centrale",
      address: "Herrengasse 14, 1010 Wien",
      lat: 48.2086,
      lng: 16.3757,
    };
    const photos = await h.service.photos(input, 3);
    expect(photos).toHaveLength(3);
    expect(h.service.stats().used).toBe(1);
    expect(h.calls.map((c) => c.url)).toHaveLength(2);
    expect(h.calls[0]!.url).toContain("/search?tbm=map&q=");
    expect(h.calls[0]!.url).toContain(
      encodeURIComponent("caffè centrale, herrengasse 14, 1010 wien"),
    );
    expect(h.calls[0]!.url).toContain("hl=en&gl=us");
    expect(h.calls[0]!.headers.cookie).toContain("SOCS=");
    expect(h.calls[1]!.url).toContain("/maps/preview/place?");
    expect(h.calls[1]!.url).toContain(encodeURIComponent(FEATURE_ID).slice(0, 20));
    expect(h.calls.some((c) => c.url.includes("/maps/place/"))).toBe(false);

    // Cache per query: la seconda richiesta non tocca la rete.
    const again = await h.service.photos(input, 3);
    expect(again).toEqual(photos);
    expect(h.calls).toHaveLength(2);

    // …e la stessa query scritta in modo diverso (ma normalizzata uguale) è la stessa voce.
    await h.service.photos({ name: "  CAFFÈ   centrale " }, 1);
    expect(h.calls.filter((c) => c.url.includes("/search?tbm=map"))).toHaveLength(2);
  });

  test("query come primo nome: se il primo feature id non dà foto si prova il successivo", async () => {
    const h = makeHarness({
      searchFeatureIds: ["0xaaa111111111111:0xbbb222222222222", FEATURE_ID],
      photosByFeatureId: {
        "0xaaa111111111111:0xbbb222222222222": [],
        [FEATURE_ID]: [`${PHOTO_BASE}9=w2000-h1500-k-no`],
      },
    });
    const photos = await h.service.photos({ query: "Café Central Vienna" }, 3);
    expect(photos).toEqual([{ url: `${PHOTO_BASE}9=w480-h360-k-no` }]);
    expect(h.calls.filter((c) => c.url.includes("/maps/preview/place"))).toHaveLength(2);
    expect(h.service.stats().used).toBe(1);
  });

  test("ticket 249: la query senza foto non ripiega più su Places (nessun place_id, lista vuota)", async () => {
    const h = makeHarness({ searchStatus: 200 });
    const input: PlacePhotoInput = {
      name: "Caffè Centrale",
      lat: 48.2086,
      lng: 16.3757,
    };
    expect(await h.service.photos(input, 3)).toEqual([]);
    expect(h.calls).toHaveLength(1); // solo /search?tbm=map
    expect(h.calls[0]!.url).toContain("/search?tbm=map");
    expect(h.calls.some((c) => c.url.includes("/maps/place/"))).toBe(false);
  });

  test("query senza coordinate che non trova nulla: lista vuota", async () => {
    const h = makeHarness();
    expect(await h.service.photos({ name: "Posto Inesistente" }, 3)).toEqual([]);
    expect(h.calls.map((c) => c.url)).toHaveLength(1);
    expect(h.calls[0]!.url).toContain("/search?tbm=map");
    // cache negativa: non ritenta a raffica
    expect(await h.service.photos({ name: "Posto Inesistente" }, 3)).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  test("fallback pulito: errore HTTP → lista vuota, cache negativa evita di ritentare", async () => {
    const h = makeHarness({ placeStatus: 500 });
    expect(await h.service.photos({ placeId: "ChIJ-rotto" })).toEqual([]);
    expect(h.calls).toHaveLength(1);
    expect(await h.service.photos({ placeId: "ChIJ-rotto" })).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  test("preview malformata o senza foto → lista vuota", async () => {
    const h = makeHarness({ previewStatus: 500 });
    expect(await h.service.photos({ placeId: "ChIJ-x" })).toEqual([]);
    const empty = makeHarness({ photos: [] });
    expect(await empty.service.photos({ placeId: "ChIJ-y" })).toEqual([]);
  });

  test("tetto giornaliero: dopo il cap non chiama più la rete", async () => {
    const h = makeHarness({ extra: { dailyCap: 1 } });
    expect(await h.service.photos({ placeId: "ChIJ-uno" })).toHaveLength(3);
    const callsAfterFirst = h.calls.length;
    expect(await h.service.photos({ placeId: "ChIJ-due" })).toEqual([]);
    expect(h.calls).toHaveLength(callsAfterFirst);
    expect(h.service.stats()).toMatchObject({ used: 1, cap: 1 });
  });

  test("input senza placeId né nome/query → nessuna chiamata", async () => {
    const h = makeHarness();
    expect(await h.service.photos({}, 3)).toEqual([]);
    expect(await h.service.photos({ lat: 200, lng: 16.3 })).toEqual([]);
    expect(h.calls).toHaveLength(0);
  });

  test("photoBytes scarica, verifica il content-type e mette in cache i bytes", async () => {
    const h = makeHarness();
    const input = { placeId: "ChIJ-foto" };
    const bytes = await h.service.photoBytes(input, 0);
    expect(bytes?.contentType).toBe("image/jpeg");
    expect(Array.from(bytes?.bytes ?? [])).toEqual(Array.from(JPEG));
    const callsAfter = h.calls.length;
    expect(callsAfter).toBe(3); // place + preview + immagine
    const again = await h.service.photoBytes(input, 0);
    expect(Array.from(again?.bytes ?? [])).toEqual(Array.from(JPEG));
    expect(h.calls).toHaveLength(callsAfter);

    expect(await h.service.photoBytes(input, -1)).toBeNull();
    expect(await h.service.photoBytes(input, 99)).toBeNull();
    expect(await h.service.photoBytes(input, 5)).toBeNull();
  });

  test("photoBytes rifiuta risposte non-immagine o errore HTTP", async () => {
    const html = makeHarness({ imageType: "text/html" });
    expect(await html.service.photoBytes({ placeId: "ChIJ-h" }, 0)).toBeNull();
    const broken = makeHarness({ imageStatus: 404 });
    expect(await broken.service.photoBytes({ placeId: "ChIJ-b" }, 0)).toBeNull();
  });

  test("photoBytes con large=1 chiede la misura grande, con cache distinta; fallback alla 480 se rotta", async () => {
    const h = makeHarness({ searchFeatureIds: [FEATURE_ID] });
    const input = { name: "Caffè Centrale", address: "Herrengasse 14, 1010 Wien" };
    const large = await h.service.photoBytes(input, 0, { large: true });
    expect(large?.contentType).toBe("image/jpeg");
    const imageCalls = h.calls.filter((c) => c.url.startsWith("https://lh3.googleusercontent.com/"));
    expect(imageCalls).toHaveLength(1);
    expect(imageCalls[0]!.url).toBe(`${PHOTO_BASE}1=w1200-h900-k-no`);
    const callsAfter = h.calls.length;
    // cache distinta: la variante large non riusa i bytes della 480 (e viceversa)
    await h.service.photoBytes(input, 0, { large: true });
    expect(h.calls).toHaveLength(callsAfter);
    await h.service.photoBytes(input, 0);
    expect(h.calls).toHaveLength(callsAfter + 1);
    expect(h.calls.at(-1)!.url).toBe(`${PHOTO_BASE}1=w480-h360-k-no`);

    // Se Google non serve la misura grande, il proxy ripiega sulla 480.
    const broken = makeHarness({ largeBroken: true });
    const fallback = await broken.service.photoBytes({ placeId: "ChIJ-l" }, 0, { large: true });
    expect(fallback?.contentType).toBe("image/jpeg");
    expect(Array.from(fallback?.bytes ?? [])).toEqual(Array.from(JPEG));
    const urls = broken.calls.map((c) => c.url);
    expect(urls.some((u) => u.endsWith("w1200-h900-k-no"))).toBe(true);
    expect(urls.some((u) => u.endsWith("w480-h360-k-no"))).toBe(true);
  });

  test("TTL: scaduta la cache, il posto viene riscaricato", async () => {
    let nowMs = 1_700_000_000_000;
    const h = makeHarness({ extra: { now: () => nowMs, cacheTtlMs: 1_000 } });
    await h.service.photos({ placeId: "ChIJ-ttl" });
    expect(h.calls).toHaveLength(2);
    nowMs += 1_001;
    await h.service.photos({ placeId: "ChIJ-ttl" });
    expect(h.calls).toHaveLength(4);
  });

  test("richieste concorrenti per lo stesso posto condividono un solo scrape", async () => {
    const h = makeHarness();
    const [a, b, c] = await Promise.all([
      h.service.photos({ placeId: "ChIJ-conc" }, 3),
      h.service.photos({ placeId: "ChIJ-conc" }, 3),
      h.service.photos({ placeId: "ChIJ-conc" }, 3),
    ]);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(h.calls).toHaveLength(2);
    expect(h.service.stats().used).toBe(1);
  });
});

describe("places photos: URL persistiti dallo store prima dello scraping (ticket 251)", () => {
  const STORED = [
    "https://lh3.googleusercontent.com/p/AF1QipOne=w480-h360-k-no",
    "https://lh3.googleusercontent.com/p/AF1QipTwo=w480-h360-k-no",
    "https://lh3.googleusercontent.com/p/AF1QipThree=w480-h360-k-no",
    "https://lh3.googleusercontent.com/p/AF1QipFour=w480-h360-k-no",
  ];

  test("store hit: le foto sono quelle dello store, nessuna rete, nessun `used`, limit rispettato", async () => {
    const seen: string[] = [];
    const h = makeHarness({
      extra: {
        findPlace: (placeId) => {
          seen.push(placeId);
          return { photos: STORED };
        },
      },
    });
    const photos = await h.service.photos({ placeId: " ChIJ-store " }, 2);
    expect(photos).toEqual([{ url: STORED[0] }, { url: STORED[1] }]);
    expect(seen).toEqual(["ChIJ-store"]);
    expect(h.calls).toHaveLength(0);
    expect(h.service.stats().used).toBe(0);
    // Limite oltre le foto salvate: quelle sono, e niente scraping per riempire.
    expect(await h.service.photos({ placeId: "ChIJ-store" }, 10)).toEqual(
      STORED.map((url) => ({ url })),
    );
    expect(await h.service.photos({ placeId: "ChIJ-store" }, 1)).toEqual([{ url: STORED[0] }]);
    expect(h.calls).toHaveLength(0);
    expect(h.service.stats().used).toBe(0);
  });

  test("store miss: placeId sconosciuto → si raschia come prima", async () => {
    const h = makeHarness({ extra: { findPlace: () => null } });
    const photos = await h.service.photos({ placeId: "ChIJ-nuovo" }, 2);
    expect(photos).toEqual([
      { url: `${PHOTO_BASE}1=w480-h360-k-no` },
      { url: `${PHOTO_BASE}2=w480-h360-k-no` },
    ]);
    expect(h.calls[0]!.url).toContain("/maps/place/?q=place_id:ChIJ-nuovo");
    expect(h.service.stats().used).toBe(1);
  });

  test("store con `photos` vuoto o null, o lookup che lancia → si raschia", async () => {
    for (const findPlace of [
      () => ({ photos: [] }),
      () => ({ photos: null }),
      () => {
        throw new Error("store giù");
      },
    ]) {
      const h = makeHarness({ extra: { findPlace } });
      const photos = await h.service.photos({ placeId: "ChIJ-vuoto" }, 1);
      expect(photos).toEqual([{ url: `${PHOTO_BASE}1=w480-h360-k-no` }]);
      expect(h.calls.length).toBeGreaterThan(0);
      expect(h.service.stats().used).toBe(1);
    }
  });

  test("senza placeId lo store non si consulta (solo nome/indirizzo → scraping)", async () => {
    let calls = 0;
    const h = makeHarness({
      searchFeatureIds: [FEATURE_ID],
      extra: {
        findPlace: () => {
          calls += 1;
          return { photos: STORED };
        },
      },
    });
    const photos = await h.service.photos({ name: "Caffè Centrale" }, 1);
    expect(photos).toEqual([{ url: `${PHOTO_BASE}1=w480-h360-k-no` }]);
    expect(calls).toBe(0);
    expect(h.calls[0]!.url).toContain("/search?tbm=map");
  });

  test("photoBytes con foto dallo store: scarica l'URL persistito, senza scraping", async () => {
    const h = makeHarness({ extra: { findPlace: () => ({ photos: STORED }) } });
    const bytes = await h.service.photoBytes({ placeId: "ChIJ-store" }, 1);
    expect(bytes?.contentType).toBe("image/jpeg");
    expect(Array.from(bytes?.bytes ?? [])).toEqual(Array.from(JPEG));
    expect(h.calls.map((c) => c.url)).toEqual([STORED[1]]);
    expect(h.service.stats().used).toBe(0);

    // La variante large riscrive la misura solo sugli URL Google; uno di un altro host
    // si scarica com'è (niente `=w1200…` appiccicato a caso).
    const large = makeHarness({ extra: { findPlace: () => ({ photos: STORED }) } });
    await large.service.photoBytes({ placeId: "ChIJ-store" }, 0, { large: true });
    expect(large.calls.map((c) => c.url)).toEqual([
      "https://lh3.googleusercontent.com/p/AF1QipOne=w1200-h900-k-no",
    ]);

    const other = "https://cdn.example.com/foto/1.jpg?w=100";
    const plain = makeHarness({ extra: { findPlace: () => ({ photos: [other] }) } });
    const found = await plain.service.photoBytes({ placeId: "ChIJ-altro" }, 0, { large: true });
    expect(found?.contentType).toBe("image/jpeg");
    expect(plain.calls.map((c) => c.url)).toEqual([other]);
  });
});

describe("places photos: rotte /api/places/photos e /api/places/photo", () => {
  function makeApp(service: ReturnType<typeof createPlacePhotosService>) {
    const app = new Hono<AppEnv>();
    app.route("/api", createPlacePhotoRoutes({ service }));
    return app;
  }

  test("GET /places/photos restituisce URL proxy (url + largeUrl) e rispetta limit", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const res = await app.request(
      "/api/places/photos?name=Caff%C3%A8%20Centrale&lat=48.2086&lng=16.3757&placeId=ChIJ-abc&limit=2",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      photos: Array<{ url: string; largeUrl: string }>;
    };
    expect(body.photos).toHaveLength(2);
    const first = new URL(body.photos[0]!.url, "http://localhost");
    expect(first.pathname).toBe("/api/places/photo");
    expect(first.searchParams.get("name")).toBe("Caffè Centrale");
    expect(first.searchParams.get("lat")).toBe("48.2086");
    expect(first.searchParams.get("lng")).toBe("16.3757");
    expect(first.searchParams.get("placeId")).toBe("ChIJ-abc");
    expect(first.searchParams.get("i")).toBe("0");
    expect(first.searchParams.get("large")).toBeNull();
    expect(body.photos[1]!.url).toContain("i=1");
    // largeUrl è lo stesso proxy con large=1 (visore fullscreen).
    expect(body.photos[0]!.largeUrl).toBe(`${body.photos[0]!.url}&large=1`);
  });

  test("GET /places/photos con solo q, o con nome+indirizzo senza coordinate → foto", async () => {
    const h = makeHarness({ searchFeatureIds: [FEATURE_ID] });
    const app = makeApp(h.service);

    const byQuery = await app.request("/api/places/photos?q=Caf%C3%A9%20Central%20Vienna&limit=3");
    expect(byQuery.status).toBe(200);
    const bodyQuery = (await byQuery.json()) as {
      photos: Array<{ url: string; largeUrl: string }>;
    };
    expect(bodyQuery.photos).toHaveLength(3);
    const proxy = new URL(bodyQuery.photos[0]!.url, "http://localhost");
    expect(proxy.searchParams.get("q")).toBe("Café Central Vienna");
    expect(proxy.searchParams.get("lat")).toBeNull();
    expect(h.calls[0]!.url).toContain("/search?tbm=map");
    expect(h.calls[0]!.url).toContain(encodeURIComponent("café central vienna"));

    const byName = await app.request(
      "/api/places/photos?name=Pastelaria%20Santo%20Ant%C3%B3nio&address=Rua%20do%20Bacalhoeiros%2018%2C%20Lisboa&limit=1",
    );
    expect(byName.status).toBe(200);
    expect(((await byName.json()) as { photos: unknown[] }).photos).toHaveLength(1);
    const searchUrl = h.calls.find((c) => c.url.includes("pastelaria"))!.url;
    expect(decodeURIComponent(searchUrl)).toContain(
      "pastelaria santo antónio, rua do bacalhoeiros 18, lisboa",
    );
  });

  test("GET /places/photos: validazioni (lat/lng fuori range, parametri troppo lunghi) → 400", async () => {
    const h = makeHarness({ searchFeatureIds: [FEATURE_ID] });
    const app = makeApp(h.service);

    const badLat = await app.request("/api/places/photos?name=Bar&lat=999&lng=16.3");
    expect(badLat.status).toBe(400);
    const badLatBody = (await badLat.json()) as { code: string };
    expect(badLatBody.code).toBe("VALIDATION");

    const tooLong = await app.request(
      `/api/places/photos?name=${"x".repeat(241)}`,
    );
    expect(tooLong.status).toBe(400);
    const longQuery = await app.request(`/api/places/photos?q=${"y".repeat(301)}`);
    expect(longQuery.status).toBe(400);
    const badLimit = await app.request("/api/places/photos?q=Bar&limit=11");
    expect(badLimit.status).toBe(400);
    expect(h.calls).toHaveLength(0);
  });

  test("GET /places/photos senza risultati → { photos: [] } 200 (nessun errore)", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const res = await app.request("/api/places/photos?name=Posto%20Inesistente");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photos: [] });
    expect(h.calls.map((c) => c.url)).toHaveLength(1);
  });

  test("GET /places/photos con placeId: gli URL dello store evitano lo scraping", async () => {
    const h = makeHarness({
      extra: { findPlace: (id) => (id === "ChIJ-store" ? { photos: [
        "https://lh3.googleusercontent.com/p/AF1QipOne=w480-h360-k-no",
      ] } : null) },
    });
    const app = makeApp(h.service);
    const res = await app.request("/api/places/photos?placeId=ChIJ-store&limit=3");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { photos: Array<{ url: string }> };
    expect(body.photos).toHaveLength(1);
    const url = new URL(body.photos[0]!.url, "http://localhost");
    expect(url.pathname).toBe("/api/places/photo");
    expect(url.searchParams.get("placeId")).toBe("ChIJ-store");
    expect(h.calls).toHaveLength(0);
    expect(h.service.stats().used).toBe(0);
    // Le foto escono comunque dal proxy bytes: la sorgente dell'URL non cambia il contratto.
    const img = await app.request(body.photos[0]!.url);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(h.calls).toHaveLength(1);
  });

  test("GET /places/photos senza parametri → { photos: [] }", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const res = await app.request("/api/places/photos");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photos: [] });
    expect(h.calls).toHaveLength(0);
  });

  test("GET /places/photo serve image/jpeg con Cache-Control privato", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const proxy = placePhotoProxyUrl({ placeId: "ChIJ-abc" }, 0);
    expect(proxy).toBe("/api/places/photo?placeId=ChIJ-abc&i=0");
    const res = await app.request(proxy);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toContain("private");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  test("GET /places/photo con large=1 serve la variante grande; con q/name+address funziona senza coordinate", async () => {
    const h = makeHarness({ searchFeatureIds: [FEATURE_ID] });
    const app = makeApp(h.service);
    const res = await app.request(
      "/api/places/photo?name=Caff%C3%A8%20Centrale&address=Herrengasse%2014%2C%20Wien&i=0&large=1",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    const imageCall = h.calls.find((c) => c.url.startsWith("https://lh3.googleusercontent.com/"));
    expect(imageCall?.url).toContain("w1200-h900-k-no");

    const plain = await app.request(
      placePhotoProxyUrl({ q: "Café Central Vienna" }, 1),
    );
    expect(plain.status).toBe(200);
    const plainImage = h.calls
      .filter((c) => c.url.startsWith("https://lh3.googleusercontent.com/"))
      .at(-1)!;
    expect(plainImage.url).toContain("w480-h360-k-no");

    const badLarge = await app.request("/api/places/photo?q=Bar&i=0&large=7");
    expect(badLarge.status).toBe(400);
  });

  test("GET /places/photo: 404 generico se la foto manca, 400 se i non è valido", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const missing = await app.request("/api/places/photo?placeId=ChIJ-abc&i=5");
    expect(missing.status).toBe(404);
    const body = (await missing.json()) as { code: string; message: string };
    expect(body.code).toBe("NOT_FOUND");
    expect(body.message).toBe("Foto non disponibile");
    expect(JSON.stringify(body)).not.toContain("googleusercontent");

    const invalid = await app.request("/api/places/photo?placeId=ChIJ-abc&i=99");
    expect(invalid.status).toBe(400);
    const invalidBody = (await invalid.json()) as { code: string };
    expect(invalidBody.code).toBe("VALIDATION");
  });
});
