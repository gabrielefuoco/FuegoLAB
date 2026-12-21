/**
 * Le app fissate in Home (D11 / T09). Cosa deve restare vero:
 *
 * - `GET /api/me/pins` parte vuota e ritorna gli id **ordinati per `created_at`**;
 * - `PUT /api/me/pins/:appId` fissa (idempotente: un secondo PUT non sposta l'ordine né
 *   duplica la riga) e risponde la lista aggiornata;
 * - `DELETE /api/me/pins/:appId` toglie (idempotente);
 * - `appId` deve essere un plugin registrato: uno sconosciuto è `404` e non tocca la lista;
 * - il pin è **per utente**: quello di Alice non è di Bob.
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createHeaderAuthHono, makeFakeSessionUser } from "../../testing/fakeApp";
import { createPinRoutes } from "../routes";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const REGISTERED = new Set(["books", "fitness", "briefing"]);

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  /** Orologio del server: ogni pin ha un `created_at` distinto e crescente. */
  tick: () => Date;
  get: (userId: string, path: string) => Promise<Response>;
  put: (userId: string, path: string) => Promise<Response>;
  del: (userId: string, path: string) => Promise<Response>;
}

function createHarness(): Harness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);

  let clock = new Date(2026, 0, 1, 9, 0, 0).getTime();
  const tick = () => {
    clock += 1_000;
    return new Date(clock);
  };

  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route(
    "/api",
    createPinRoutes({
      db: tdb.db,
      getApp: (appId) => (REGISTERED.has(appId) ? { id: appId } : undefined),
      now: tick,
    }),
  );

  const headers = (userId: string) => ({ "x-test-user": userId });

  return {
    tdb,
    app,
    tick,
    get: async (userId, path) =>
      await app.request(path, { headers: headers(userId) }),
    put: async (userId, path) =>
      await app.request(path, { method: "PUT", headers: headers(userId) }),
    del: async (userId, path) =>
      await app.request(path, { method: "DELETE", headers: headers(userId) }),
  };
}

describe("GET/PUT/DELETE /api/me/pins", () => {
  test("parte vuota, fissa in ordine, toglie; tutto idempotente", async () => {
    const h = createHarness();

    const empty = await h.get("user-a", "/api/me/pins");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);

    // Fissa fitness, poi books: l'ordine è quello di created_at, non alfabetico.
    const first = await h.put("user-a", "/api/me/pins/fitness");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual(["fitness"]);

    const second = await h.put("user-a", "/api/me/pins/books");
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(["fitness", "books"]);

    // Idempotente: un secondo PUT non duplica e non sposta.
    const again = await h.put("user-a", "/api/me/pins/fitness");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(["fitness", "books"]);

    const list = await h.get("user-a", "/api/me/pins");
    expect(await list.json()).toEqual(["fitness", "books"]);

    // Unpin: sparisce, il resto resta nell'ordine.
    const removed = await h.del("user-a", "/api/me/pins/fitness");
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual(["books"]);

    // Idempotente: togliere un pin che non c'è è la stessa lista.
    const removedAgain = await h.del("user-a", "/api/me/pins/fitness");
    expect(removedAgain.status).toBe(200);
    expect(await removedAgain.json()).toEqual(["books"]);
  });

  test("appId deve essere un plugin registrato: 404 e lista intatta", async () => {
    const h = createHarness();
    await h.put("user-a", "/api/me/pins/books");

    const badPin = await h.put("user-a", "/api/me/pins/nonesiste");
    expect(badPin.status).toBe(404);

    const badUnpin = await h.del("user-a", "/api/me/pins/nonesiste");
    expect(badUnpin.status).toBe(404);

    expect(await (await h.get("user-a", "/api/me/pins")).json()).toEqual(["books"]);
  });

  test("il pin è per utente: Alice e Bob non si vedono", async () => {
    const h = createHarness();
    await h.put("user-a", "/api/me/pins/books");
    expect(await (await h.get("user-b", "/api/me/pins")).json()).toEqual([]);

    await h.put("user-b", "/api/me/pins/briefing");
    expect(await (await h.get("user-a", "/api/me/pins")).json()).toEqual(["books"]);
    expect(await (await h.get("user-b", "/api/me/pins")).json()).toEqual(["briefing"]);

    // Bob non può togliere il pin di Alice (lo scope è la sessione).
    await h.del("user-b", "/api/me/pins/books");
    expect(await (await h.get("user-a", "/api/me/pins")).json()).toEqual(["books"]);
  });
});
