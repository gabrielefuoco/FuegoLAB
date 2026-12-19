import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import {
  createPlacePhotosService,
  createPlacePhotoRoutes,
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
    resolvePlaceId?: PlacePhotosOptions["resolvePlaceId"];
    extra?: Partial<PlacePhotosOptions>;
  } = {},
): Harness {
  const calls: FakeCall[] = [];
  const photos = opts.photos ?? [
    `${PHOTO_BASE}1=w2000-h1500-k-no`,
    `${PHOTO_BASE}2=w1920-h1080-k-no`,
    `${PHOTO_BASE}3=w4032-h3024-k-no`,
  ];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: headersObject(init?.headers),
    });
    if (url.includes("/maps/place/")) {
      return new Response(
        opts.placeHtml ?? `<html><body>"${FEATURE_ID}"</body></html>`,
        { status: opts.placeStatus ?? 200, headers: { "content-type": "text/html" } },
      );
    }
    if (url.includes("/maps/preview/place")) {
      return new Response(
        opts.previewStatus && opts.previewStatus !== 200
          ? "nope"
          : previewPayload(photos),
        { status: opts.previewStatus ?? 200 },
      );
    }
    if (url.startsWith("https://lh3.googleusercontent.com/")) {
      return new Response(
        opts.imageStatus && opts.imageStatus !== 200 ? "nope" : JPEG,
        {
          status: opts.imageStatus ?? 200,
          headers: { "content-type": opts.imageType ?? "image/jpeg" },
        },
      );
    }
    return new Response("unexpected " + url, { status: 500 });
  };
  const options: PlacePhotosOptions = {
    fetchImpl,
    now: () => 1_700_000_000_000,
    resolvePlaceId: opts.resolvePlaceId,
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

  test("photoCacheKey preferisce placeId, altrimenti nome+coordinate", () => {
    expect(photoCacheKey({ placeId: " ChIJ-abc ", name: "Bar" })).toBe("p:ChIJ-abc");
    expect(
      photoCacheKey({ name: " Bar Centrale ", lat: 48.2086, lng: 16.3757 }),
    ).toBe("n:bar centrale|48.20860,16.37570");
    expect(photoCacheKey({ name: "", lat: 48.2, lng: 16.3 })).toBeNull();
    expect(photoCacheKey({ name: "Bar", lat: 200, lng: 16.3 })).toBeNull();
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

  test("senza placeId risolve con resolvePlaceId (una volta) e mette in cache per nome+coordinate", async () => {
    const seen: Array<{ name: string; lat: number; lng: number }> = [];
    const h = makeHarness({
      resolvePlaceId: async (input) => {
        seen.push(input);
        return "ChIJ-risolto";
      },
    });
    const input: PlacePhotoInput = {
      name: "Caffè Centrale",
      lat: 48.2086,
      lng: 16.3757,
    };
    const photos = await h.service.photos(input, 3);
    expect(photos).toHaveLength(3);
    expect(seen).toEqual([{ name: "Caffè Centrale", lat: 48.2086, lng: 16.3757 }]);
    expect(h.calls[0]!.url).toContain("place_id:ChIJ-risolto");
    await h.service.photos(input, 3);
    expect(seen).toHaveLength(1);
    expect(h.calls).toHaveLength(2);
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

  test("input senza placeId né coordinate valide → nessuna chiamata", async () => {
    const h = makeHarness();
    expect(await h.service.photos({ name: "Solo nome" })).toEqual([]);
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

describe("places photos: rotte /api/places/photos e /api/places/photo", () => {
  function makeApp(service: ReturnType<typeof createPlacePhotosService>) {
    const app = new Hono<AppEnv>();
    app.route("/api", createPlacePhotoRoutes({ service }));
    return app;
  }

  test("GET /places/photos restituisce URL proxy e rispetta limit", async () => {
    const h = makeHarness();
    const app = makeApp(h.service);
    const res = await app.request(
      "/api/places/photos?name=Caff%C3%A8%20Centrale&lat=48.2086&lng=16.3757&placeId=ChIJ-abc&limit=2",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { photos: Array<{ url: string }> };
    expect(body.photos).toHaveLength(2);
    const first = new URL(body.photos[0]!.url, "http://localhost");
    expect(first.pathname).toBe("/api/places/photo");
    expect(first.searchParams.get("name")).toBe("Caffè Centrale");
    expect(first.searchParams.get("lat")).toBe("48.2086");
    expect(first.searchParams.get("lng")).toBe("16.3757");
    expect(first.searchParams.get("placeId")).toBe("ChIJ-abc");
    expect(first.searchParams.get("i")).toBe("0");
    expect(body.photos[1]!.url).toContain("i=1");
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
