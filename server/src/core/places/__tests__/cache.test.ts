/**
 * Cache calda con TTL (ticket 244): hit/miss/scadenza, chiavi e TTL decisi il 24 dicembre.
 *
 * Cosa deve restare vero:
 * - i cinque TTL sono quelli decisi (dettagli 30 g · query→fid 7 g · geocode 30 g · foto 7 g ·
 *   negativi 1 h) — se cambiano, cambiano qui e in un posto solo;
 * - `get` di una voce scaduta è un miss e la voce sparisce;
 * - `set` con TTL non positivo non mette nulla in cache (e cancella l'eventuale voce);
 * - `delete` toglie la voce;
 * - `maxEntries` limita la memoria: oltre il tetto esce la voce più vecchia;
 * - l'interfaccia è minima (`get`/`set`/`delete`): è il seam per Redis.
 */
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TTL_CACHE_MAX_ENTRIES,
  GEOCODE_TTL_MS,
  NEGATIVE_TTL_MS,
  PHOTO_TTL_MS,
  PLACE_DETAILS_TTL_MS,
  QUERY_FID_TTL_MS,
  createTtlCache,
} from "../index";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function fakeClock(start = 1_700_000_000_000) {
  let time = start;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("cache TTL: chiavi e TTL decisi", () => {
  test("i cinque TTL sono quelli del questionario", () => {
    expect(PLACE_DETAILS_TTL_MS).toBe(30 * DAY_MS);
    expect(QUERY_FID_TTL_MS).toBe(7 * DAY_MS);
    expect(GEOCODE_TTL_MS).toBe(30 * DAY_MS);
    expect(PHOTO_TTL_MS).toBe(7 * DAY_MS);
    expect(NEGATIVE_TTL_MS).toBe(HOUR_MS);
  });
});

describe("cache TTL: hit, miss, scadenza", () => {
  test("quello che entra esce, finché il TTL non scade", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });

    expect(cache.get("place:ChIJabc")).toBeUndefined();
    cache.set("place:ChIJabc", { name: "Roscioli" }, PLACE_DETAILS_TTL_MS);

    expect(cache.get<{ name: string }>("place:ChIJabc")).toEqual({ name: "Roscioli" });

    clock.advance(PLACE_DETAILS_TTL_MS - 1);
    expect(cache.get("place:ChIJabc")).toEqual({ name: "Roscioli" });

    clock.advance(1);
    expect(cache.get("place:ChIJabc")).toBeUndefined();
  });

  test("una voce scaduta sparisce davvero dalla memoria", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now, maxEntries: 2 });

    cache.set("a", 1, MINUTE_MS);
    clock.advance(MINUTE_MS);
    cache.set("b", 2, MINUTE_MS);
    cache.set("c", 3, MINUTE_MS);

    // "a" era scaduta: non ruba il posto a "b" e "c".
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  test("i negativi si tengono 1 ora, i positivi 30 giorni", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });

    cache.set("geocode:via", null, NEGATIVE_TTL_MS);
    cache.set("geocode:via2", { lat: 41.9 }, GEOCODE_TTL_MS);

    clock.advance(NEGATIVE_TTL_MS);
    expect(cache.get("geocode:via")).toBeUndefined();
    expect(cache.get<{ lat: number }>("geocode:via2")).toEqual({ lat: 41.9 });
  });

  test("`delete` toglie la voce (e non tocca le altre)", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });

    cache.set("photos:ChIJabc", ["https://a/1.jpg"], PHOTO_TTL_MS);
    cache.set("fid:roma", "0x123", QUERY_FID_TTL_MS);

    cache.delete("photos:ChIJabc");

    expect(cache.get("photos:ChIJabc")).toBeUndefined();
    expect(cache.get("fid:roma")).toBe("0x123");
  });

  test("`set` con TTL non positivo non mette in cache e cancella l'esistente", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });

    cache.set("k", "v", 0);
    expect(cache.get("k")).toBeUndefined();

    cache.set("k", "v", 1000);
    cache.set("k", "v", -1);
    expect(cache.get("k")).toBeUndefined();

    cache.set("k", "v", 1000);
    cache.set("k", "v", Number.NaN);
    expect(cache.get("k")).toBeUndefined();
  });

  test("riscrivere una chiave rinnova il TTL e la rimette in coda", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now });

    cache.set("k", "v1", MINUTE_MS);
    clock.advance(30 * 1000);
    cache.set("k", "v2", MINUTE_MS);

    clock.advance(45 * 1000);
    expect(cache.get("k")).toBe("v2");

    clock.advance(15 * 1000);
    expect(cache.get("k")).toBeUndefined();
  });

  test("`maxEntries` limita la memoria: esce la voce più vecchia", () => {
    const clock = fakeClock();
    const cache = createTtlCache({ now: clock.now, maxEntries: 2 });

    cache.set("a", 1, DAY_MS);
    cache.set("b", 2, DAY_MS);
    cache.set("c", 3, DAY_MS);

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  test("il tetto di default è ragionevole (non zero, non infinito)", () => {
    expect(DEFAULT_TTL_CACHE_MAX_ENTRIES).toBeGreaterThan(50);
    expect(Number.isFinite(DEFAULT_TTL_CACHE_MAX_ENTRIES)).toBe(true);
  });

  test("l'interfaccia è minima: get/set/delete", () => {
    const cache = createTtlCache({ now: () => 0 });
    expect(Object.keys(cache).sort()).toEqual(["delete", "get", "set"]);
  });
});
