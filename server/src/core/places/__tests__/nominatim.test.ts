/**
 * Client Nominatim keyless (ticket 245): normalizzazione della query, parsing, cache,
 * retry e rate-limit 1 req/s. Nessuna rete: `fetch` finto, clock e `sleep` iniettati.
 *
 * Cosa deve restare vero:
 * - la query si normalizza: prima parte (via + civico), quartiere e città buttati via,
 *   negli incroci resta la prima via, poi `, <città>` in lingua originale;
 * - nominatim non traslittera: la query resta in greco se l'indirizzo è in greco;
 * - `countrycodes` e `accept-language` coerenti, `User-Agent` identificativo;
 * - 0 risultati, 4xx, 5xx e timeout danno `null` (mai un throw), con 2 tentativi su 5xx/timeout;
 * - la cache distingue positivi (30 g) e negativi (1 h) e non consuma richieste;
 * - il rate-limit è una coda serializzata: 1 richiesta al secondo, anche in parallelo;
 * - nessuna chiave, nessun `places.googleapis.com`.
 */
import { describe, expect, test } from "bun:test";
import { createTtlCache } from "../cache";
import {
  NOMINATIM_SEARCH_URL,
  NOMINATIM_TIMEOUT_MS,
  createNominatimClient,
  defaultNominatimClient,
  geocodeAddress,
  normalizeNominatimQuery,
  type NominatimFetch,
  type NominatimClientOptions,
} from "../index";

const ATHENS = "Αθήνα";
const ROME = "Roma";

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

function fakeFetch(responder: Responder = () => jsonResponse([])) {
  const calls: FakeCall[] = [];
  const fetchImpl: NominatimFetch = async (input, init) => {
    const call: FakeCall = {
      url: new URL(String(input)),
      headers: headersToObject(init?.headers),
    };
    calls.push(call);
    return responder(call, calls.length - 1);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Clock finto: `sleep` avanza il tempo invece di aspettare davvero. */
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

/** Client con clock finto condiviso (nessuno sleep reale). */
function makeClient(
  fetchImpl: NominatimFetch,
  clock = fakeClock(),
  extra: Partial<NominatimClientOptions> = {},
) {
  return createNominatimClient({
    fetchImpl,
    now: clock.now,
    sleep: clock.sleep,
    ...extra,
  });
}

/** Risposta Nominatim reale (Atene, οδός Σκουφά) in forma `jsonv2` + `addressdetails`. */
function athensResult(): Record<string, unknown> {
  return {
    place_id: 240_109_189,
    osm_type: "node",
    osm_id: 240_109_189,
    lat: "37.9777231",
    lon: "23.7407615",
    display_name: "Σκουφά 4, Αθήνα, Δήμος Αθηναίων, Περιφέρεια Αττικής, Ελλάς",
    address: {
      house_number: "4",
      road: "Σκουφά",
      suburb: "Κολωνάκι",
      city: "Αθήνα",
      postcode: "106 74",
      country: "Ελλάς",
      country_code: "gr",
    },
  };
}

describe("nominatim: normalizzazione della query", () => {
  test("tiene via + civico e butta via il quartiere, poi aggiunge la città", () => {
    expect(
      normalizeNominatimQuery({ address: "Via del Corso 12, Trastevere, Roma", city: ROME }),
    ).toBe("Via del Corso 12, Roma");
  });

  test("in greco resta in greco: niente traslitterazione", () => {
    expect(normalizeNominatimQuery({ address: "Σκουφά 4, Κολωνάκι", city: ATHENS })).toBe(
      "Σκουφά 4, Αθήνα",
    );
  });

  test("incrocio con `&`: tiene la prima via", () => {
    expect(
      normalizeNominatimQuery({
        address: "Λεωφ. Αλεξάνδρας & Κολοκοτρώνη, Αμπελόκηποι",
        city: ATHENS,
      }),
    ).toBe("Λεωφ. Αλεξάνδρας, Αθήνα");
  });

  test("incrocio con `e` e con `/`: tiene la prima via", () => {
    expect(
      normalizeNominatimQuery({ address: "Via Nazionale e Via Quattro Novembre, Roma", city: ROME }),
    ).toBe("Via Nazionale, Roma");
    expect(
      normalizeNominatimQuery({ address: "Via Cavour / Via Annibaldi, Roma", city: ROME }),
    ).toBe("Via Cavour, Roma");
  });

  test("una via che contiene `E` non è un incrocio", () => {
    expect(
      normalizeNominatimQuery({ address: "Corso Vittorio Emanuele II 12, Roma", city: ROME }),
    ).toBe("Corso Vittorio Emanuele II 12, Roma");
  });

  test("spazi, virgole finali e senza città", () => {
    expect(normalizeNominatimQuery({ address: "  Via dei Coronari 8 ,  ", city: "  " })).toBe(
      "Via dei Coronari 8",
    );
    expect(normalizeNominatimQuery({ address: "   ", city: ROME })).toBe("");
  });

  test("senza city ricava l'ultimo segmento dopo la virgola (quartiere in mezzo, greco, incrocio)", () => {
    expect(normalizeNominatimQuery({ address: "Via del Corso 12, Roma" })).toBe(
      "Via del Corso 12, Roma",
    );
    expect(
      normalizeNominatimQuery({ address: "Via del Corso 12, Trastevere, Roma" }),
    ).toBe("Via del Corso 12, Roma");
    expect(
      normalizeNominatimQuery({ address: "Σκουφά 4, Κολωνάκι, Αθήνα" }),
    ).toBe("Σκουφά 4, Αθήνα");
    expect(
      normalizeNominatimQuery({
        address: "Λεωφ. Αλεξάνδρας & Κολοκοτρώνη, Αμπελόκηποι, Αθήνα",
      }),
    ).toBe("Λεωφ. Αλεξάνδρας, Αθήνα");
  });
});

describe("nominatim: geocode", () => {
  test("chiama l'API giusta e parsa il risultato", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([athensResult()]));
    const clock = fakeClock();
    // Signature pubblica esplicita: tutte le opzioni iniettabili.
    const client = createNominatimClient({ fetchImpl, now: clock.now, sleep: clock.sleep });

    const result = await client.geocode({
      address: "Σκουφά 4, Κολωνάκι",
      city: ATHENS,
      countryCode: "GR",
      language: "el",
    });

    expect(result).not.toBeNull();
    expect(result!.lat).toBeCloseTo(37.9777231, 6);
    expect(result!.lon).toBeCloseTo(23.7407615, 6);
    expect(result!.displayName).toContain("Σκουφά 4");
    expect(result!.osmId).toBe("N240109189");
    expect(result!.addressParts.road).toBe("Σκουφά");
    expect(result!.addressParts.city).toBe("Αθήνα");

    expect(calls).toHaveLength(1);
    const { url, headers } = calls[0]!;
    expect(`${url.origin}${url.pathname}`).toBe(NOMINATIM_SEARCH_URL);
    expect(url.searchParams.get("q")).toBe("Σκουφά 4, Αθήνα");
    expect(url.searchParams.get("format")).toBe("jsonv2");
    expect(url.searchParams.get("limit")).toBe("1");
    expect(url.searchParams.get("addressdetails")).toBe("1");
    expect(url.searchParams.get("countrycodes")).toBe("gr");
    expect(headers["accept-language"]).toBe("el");
    expect(headers["user-agent"]).toBeTruthy();
    expect(headers["user-agent"]!.length).toBeGreaterThan(8);
    // Keyless: nessun endpoint Places, nessuna chiave.
    expect(url.toString()).not.toContain("places.googleapis.com");
    expect(url.searchParams.get("key")).toBeNull();
  });

  test("senza countryCode non manda `countrycodes`, e l'accept-language ha un default", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([athensResult()]));
    const client = makeClient(fetchImpl);

    await client.geocode({ address: "Σκουφά 4", city: ATHENS });

    expect(calls[0]!.url.searchParams.get("countrycodes")).toBeNull();
    expect(calls[0]!.headers["accept-language"]).toBeTruthy();
  });

  test("0 risultati → null, e il negativo resta in cache 1 ora", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    expect(await client.geocode({ address: "Via inesistente 1", city: ROME })).toBeNull();
    expect(calls).toHaveLength(1);

    // 30 minuti dopo: negativo ancora in cache, nessuna nuova richiesta.
    clock.advance(30 * 60 * 1000);
    expect(await client.geocode({ address: "Via inesistente 1", city: ROME })).toBeNull();
    expect(calls).toHaveLength(1);

    // Oltre l'ora: si richiama.
    clock.advance(31 * 60 * 1000);
    expect(await client.geocode({ address: "Via inesistente 1", city: ROME })).toBeNull();
    expect(calls).toHaveLength(2);
  });

  test("il positivo resta in cache 30 giorni; chiavi diverse = richieste diverse", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([athensResult()]));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    const first = await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    const second = await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    expect(second).toEqual(first);
    expect(calls).toHaveLength(1);

    await client.geocode({ address: "Σκουφά 4", city: "Πειραιάς" });
    expect(calls).toHaveLength(2);

    // 29 giorni dopo è ancora in cache; 31 giorni dopo no.
    clock.advance(29 * 24 * 60 * 60 * 1000);
    await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    expect(calls).toHaveLength(2);

    clock.advance(2 * 24 * 60 * 60 * 1000);
    await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    expect(calls).toHaveLength(3);
  });

  test("500 → secondo tentativo; se il secondo va, ritorna il risultato", async () => {
    const { fetchImpl, calls } = fakeFetch((_call, index) =>
      index === 0 ? jsonResponse({ error: "boom" }, 503) : jsonResponse([athensResult()]),
    );
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    const result = await client.geocode({ address: "Σκουφά 4", city: ATHENS });

    expect(result?.osmId).toBe("N240109189");
    expect(calls).toHaveLength(2);
    // Il backoff è passato dal clock iniettato, non da un timer vero.
    expect(clock.sleeps.length).toBeGreaterThan(0);
  });

  test("500 due volte → null, mai un throw, e il negativo va in cache", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({ error: "boom" }, 500));
    const client = makeClient(fetchImpl);

    expect(await client.geocode({ address: "Σκουφά 4", city: ATHENS })).toBeNull();
    expect(calls).toHaveLength(2);

    // Negativo in cache: la chiamata dopo non tocca la rete.
    expect(await client.geocode({ address: "Σκουφά 4", city: ATHENS })).toBeNull();
    expect(calls).toHaveLength(2);
  });

  test("4xx → null senza ritentare", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({ error: "bad" }, 400));
    const client = makeClient(fetchImpl);

    expect(await client.geocode({ address: "Via Pincopallino 1", city: ROME })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  test("errore di rete e corpo non JSON → null, mai un throw", async () => {
    const network = makeClient(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await network.geocode({ address: "Via Pincopallino 1", city: ROME })).toBeNull();

    const garbage = makeClient(async () => new Response("<html>nope</html>", { status: 200 }));
    expect(await garbage.geocode({ address: "Via Pincopallino 1", city: ROME })).toBeNull();
  });

  test("timeout → null, con 2 tentativi e nessuno sleep reale", async () => {
    let calls = 0;
    const client = makeClient(
      async () => {
        calls += 1;
        return await new Promise<Response>(() => {});
      },
      fakeClock(),
      { timeoutMs: 15 },
    );

    expect(await client.geocode({ address: "Via Pincopallino 1", city: ROME })).toBeNull();
    expect(calls).toBe(2);
    expect(NOMINATIM_TIMEOUT_MS).toBe(8_000);
  });

  test("indirizzo vuoto → null senza chiamare la rete", async () => {
    const { fetchImpl, calls } = fakeFetch();
    const client = makeClient(fetchImpl);

    expect(await client.geocode({ address: "  " })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("nominatim: rate-limit globale 1 req/s", () => {
  test("due richieste ravvicinate: la seconda aspetta ~1 s (clock iniettato)", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([athensResult()]));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    await client.geocode({ address: "Via del Corso 12", city: ROME });

    expect(calls).toHaveLength(2);
    expect(clock.sleeps).toEqual([1000]);
  });

  test("dopo più di un secondo non si aspetta", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([athensResult()]));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    clock.advance(1500);
    await client.geocode({ address: "Via del Corso 12", city: ROME });

    expect(clock.sleeps).toEqual([]);
  });

  test("richieste in parallelo: coda serializzata, una parte per volta", async () => {
    const order: string[] = [];
    const { fetchImpl, calls } = fakeFetch(async (call) => {
      order.push(`start:${call.url.searchParams.get("q")}`);
      await Promise.resolve();
      order.push(`end:${call.url.searchParams.get("q")}`);
      return jsonResponse([athensResult()]);
    });
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock);

    await Promise.all([
      client.geocode({ address: "Σκουφά 4", city: ATHENS }),
      client.geocode({ address: "Σκουφά 8", city: ATHENS }),
      client.geocode({ address: "Σκουφά 12", city: ATHENS }),
    ]);

    expect(calls).toHaveLength(3);
    expect(order).toEqual([
      "start:Σκουφά 4, Αθήνα",
      "end:Σκουφά 4, Αθήνα",
      "start:Σκουφά 8, Αθήνα",
      "end:Σκουφά 8, Αθήνα",
      "start:Σκουφά 12, Αθήνα",
      "end:Σκουφά 12, Αθήνα",
    ]);
    // Le richieste 2 e 3 hanno aspettato 1 s ciascuna.
    expect(clock.sleeps).toEqual([1000, 1000]);
  });

  test("minIntervalMs è configurabile", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([athensResult()]));
    const clock = fakeClock();
    const client = makeClient(fetchImpl, clock, { minIntervalMs: 250 });

    await client.geocode({ address: "Σκουφά 4", city: ATHENS });
    await client.geocode({ address: "Σκουφά 8", city: ATHENS });

    expect(clock.sleeps).toEqual([250]);
  });

  test("cache iniettata: due client condividono i risultati", async () => {
    const cache = createTtlCache({ now: () => 1_700_000_000_000 });
    const first = fakeFetch(() => jsonResponse([athensResult()]));
    const second = fakeFetch(() => jsonResponse([athensResult()]));

    const a = makeClient(first.fetchImpl, fakeClock(), { cache });
    const b = makeClient(second.fetchImpl, fakeClock(), { cache });

    await a.geocode({ address: "Σκουφά 4", city: ATHENS });
    await b.geocode({ address: "Σκουφά 4", city: ATHENS });

    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
  });
});

describe("nominatim: istanza condivisa del server", () => {
  test("`defaultNominatimClient` e `geocodeAddress` esistono", () => {
    expect(typeof defaultNominatimClient.geocode).toBe("function");
    expect(typeof geocodeAddress).toBe("function");
  });
});
