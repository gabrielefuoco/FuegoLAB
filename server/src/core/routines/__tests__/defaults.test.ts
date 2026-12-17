/**
 * La routine di default di un'istanza (ticket 186).
 *
 * Cosa deve restare vero:
 *
 * - il plugin **dichiara** la sua routine (`defaultRoutine` nel contratto backend) e il
 *   contratto si valida all'avvio: agente sconosciuto, cron illeggibile o fuso inventato
 *   sono errori di dichiarazione;
 * - alla nascita dell'istanza — di default (`ensureDefaultInstance`) o creata a mano
 *   (`POST /api/v1/instances`) — la routine nasce con i parametri dichiarati e l'id
 *   deterministico `rt-default-<instanceId>`;
 * - l'ensure è **idempotente**: due giri, una routine; e non riscrive l'orario che
 *   l'utente ha cambiato dalla UI;
 * - `ensure` alla lettura: un'istanza nata prima della routine la ritrova al primo
 *   `GET /routines`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { instanceAgents, instanceMembers, instances, routines } from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { createInstanceRoutes } from "../../instances/routes";
import { ensureDefaultInstance } from "../../instances/store";
import { defaultInstanceForApp } from "../../instances/defaults";
import type { BackendAppDefinition } from "../../registry/types";
import { defineBackendApp } from "../../registry/defineBackendApp";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defaultRoutineId, ensureDefaultRoutine } from "../defaults";
import { createRoutineRoutes } from "../routes";
import { findRoutine } from "../store";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const DECLARATION = {
  agentId: "curator",
  name: "Riassunto delle 07:30",
  instruction: "Scrivi il riassunto di oggi",
  triggerKind: "schedule" as const,
  cron: "30 7 * * *",
  timezone: "Europe/Rome",
};

function appConfig(overrides: Partial<Parameters<typeof defineBackendApp>[0]> = {}) {
  return {
    id: "digest",
    capabilities: { tablePrefix: "digest_", routePrefix: "/digest" },
    agents: {
      curator: {
        id: "curator",
        name: "Curatore",
        systemPrompt: "Test",
        createTools: () => [],
      },
    },
    defaultRoutine: DECLARATION,
    ...overrides,
  };
}

/** Un'istanza con il suo titolare, seminata a mano (come fanno i test). */
function seedInstance(
  tdb: TempTestDb,
  params: { id: string; appId: string; userId: string },
): void {
  tdb.db
    .insert(instances)
    .values({
      id: params.id,
      appId: params.appId,
      name: "Istanza",
      createdAt: new Date("2026-12-15T10:00:00.000Z"),
    })
    .onConflictDoNothing()
    .run();
  tdb.db
    .insert(instanceMembers)
    .values({ instanceId: params.id, userId: params.userId, role: "owner" })
    .onConflictDoNothing()
    .run();
}

function routineRows(tdb: TempTestDb) {
  return tdb.db.select().from(routines).all();
}

describe("ticket 186 — contratto `defaultRoutine`", () => {
  test("defineBackendApp accetta una dichiarazione valida e la porta sull'app", () => {
    const app = defineBackendApp(appConfig());
    expect(app.defaultRoutine).toEqual(DECLARATION);
    // Assente = nessuna routine di default (le app che non ne dichiarano una restano com'erano).
    const plain = defineBackendApp(appConfig({ defaultRoutine: undefined }));
    expect(plain.defaultRoutine).toBeUndefined();
  });

  test("dichiarazione non valida: agente, cron, fuso o trigger sono errori all'avvio", () => {
    expect(() =>
      defineBackendApp(appConfig({ defaultRoutine: { ...DECLARATION, agentId: "ghost" } })),
    ).toThrow(/agente "ghost" non dichiarato/);
    expect(() =>
      defineBackendApp(appConfig({ defaultRoutine: { ...DECLARATION, cron: "ogni mattina" } })),
    ).toThrow(/cron non valido/);
    expect(() =>
      defineBackendApp(
        appConfig({ defaultRoutine: { ...DECLARATION, timezone: "Mars/Olympus" } }),
      ),
    ).toThrow(/fuso orario sconosciuto/);
    expect(() =>
      defineBackendApp(
        appConfig({
          defaultRoutine: {
            ...DECLARATION,
            triggerKind: "webhook" as unknown as "schedule",
          },
        }),
      ),
    ).toThrow(/triggerKind deve essere "schedule"/);
  });
});

describe("ticket 186 — ensureDefaultRoutine", () => {
  test("crea la routine con id deterministico, i parametri dichiarati e la prossima occorrenza", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedInstance(tdb, { id: "inst-digest-u1", appId: "digest", userId: "u1" });

    // 15 dicembre 2026, 11:00 a Roma: la prossima le 07:30 è il 16 (06:30Z).
    const now = new Date("2026-12-15T10:00:00.000Z");
    const created = ensureDefaultRoutine(tdb.db, {
      instanceId: "inst-digest-u1",
      appId: "digest",
      declaration: DECLARATION,
      now,
    });

    expect(created?.id).toBe(defaultRoutineId("inst-digest-u1"));
    expect(created).toMatchObject({
      userId: "u1",
      instanceId: "inst-digest-u1",
      appId: "digest",
      agentId: "curator",
      name: DECLARATION.name,
      instruction: DECLARATION.instruction,
      triggerKind: "schedule",
      cron: DECLARATION.cron,
      timezone: "Europe/Rome",
      paused: false,
      limitPolicy: "wait",
    });
    expect(created?.nextRunAt?.toISOString()).toBe("2026-12-16T06:30:00.000Z");
  });

  test("idempotente: due giri, una routine — e non tocca l'orario cambiato dalla UI", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedInstance(tdb, { id: "inst-digest-u1", appId: "digest", userId: "u1" });

    ensureDefaultRoutine(tdb.db, {
      instanceId: "inst-digest-u1",
      appId: "digest",
      declaration: DECLARATION,
    });
    // L'utente sposta la routine alle 08:00 dalla UI.
    tdb.db
      .update(routines)
      .set({ cron: "0 8 * * *" })
      .where(eq(routines.id, defaultRoutineId("inst-digest-u1")))
      .run();

    const again = ensureDefaultRoutine(tdb.db, {
      instanceId: "inst-digest-u1",
      appId: "digest",
      declaration: DECLARATION,
    });

    expect(routineRows(tdb)).toHaveLength(1);
    expect(again?.cron).toBe("0 8 * * *");
  });

  test("senza dichiarazione non crea niente", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedInstance(tdb, { id: "inst-digest-u1", appId: "digest", userId: "u1" });

    expect(
      ensureDefaultRoutine(tdb.db, {
        instanceId: "inst-digest-u1",
        appId: "digest",
        declaration: null,
      }),
    ).toBeNull();
    expect(routineRows(tdb)).toHaveLength(0);
  });
});

describe("ticket 186 — la routine nasce con l'istanza", () => {
  test("istanza di default (briefing): nasce con la routine delle 06:00, e non si duplica", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);

    const now = new Date("2026-12-15T10:00:00.000Z");
    const instance = ensureDefaultInstance(tdb.db, {
      userId: "u1",
      appId: "briefing",
      now,
    })!;
    expect(instance.id).toBe("inst-briefing-u1");

    const rows = routineRows(tdb);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: defaultRoutineId("inst-briefing-u1"),
      instanceId: "inst-briefing-u1",
      appId: "briefing",
      agentId: "curator",
      instruction: "Scrivi il briefing di oggi",
      triggerKind: "schedule",
      cron: "0 6 * * *",
      timezone: "Europe/Rome",
    });
    // 06:00 a Roma del 16 dicembre = 05:00Z.
    expect(rows[0]?.nextRunAt?.toISOString()).toBe("2026-12-16T05:00:00.000Z");

    // Un secondo giro (l'ensure è chiamato a ogni uso dell'istanza) non duplica.
    ensureDefaultInstance(tdb.db, { userId: "u1", appId: "briefing", now });
    ensureDefaultInstance(tdb.db, { userId: "u1", appId: "briefing", now });
    expect(routineRows(tdb)).toHaveLength(1);
    expect(defaultInstanceForApp("briefing")?.routine?.cron).toBe("0 6 * * *");
  });

  test("backfill: un'istanza di default nata prima della routine la ritrova all'ensure", () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    // Istanza seminata a mano, senza routine (com'era prima del 186).
    tdb.db
      .insert(instances)
      .values({
        id: "inst-briefing-u1",
        appId: "briefing",
        name: "Il mio briefing",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
      })
      .run();
    tdb.db
      .insert(instanceMembers)
      .values({ instanceId: "inst-briefing-u1", userId: "u1", role: "owner" })
      .run();
    tdb.db
      .insert(instanceAgents)
      .values({ instanceId: "inst-briefing-u1", agentId: "curator", name: null, sort: 0 })
      .run();
    expect(routineRows(tdb)).toHaveLength(0);

    ensureDefaultInstance(tdb.db, {
      userId: "u1",
      appId: "briefing",
      now: new Date("2026-12-15T10:00:00.000Z"),
    });

    expect(routineRows(tdb)).toHaveLength(1);
    expect(routineRows(tdb)[0]?.id).toBe(defaultRoutineId("inst-briefing-u1"));
  });

  test("istanza creata a mano (POST /api/v1/instances): la routine nasce con lei", async () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    const app = defineBackendApp(appConfig()) as BackendAppDefinition;

    const api = new Hono<AppEnv>();
    api.onError(errorHandler);
    api.use("/api/*", async (c, next) => {
      c.set("user", makeFakeSessionUser("u1"));
      await next();
    });
    api.route(
      "/api",
      createInstanceRoutes({
        db: tdb.db,
        getApp: (appId) => (appId === app.id ? app : undefined),
        now: () => new Date("2026-12-15T10:00:00.000Z"),
      }),
    );

    const res = await api.request("/api/v1/instances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appId: "digest", name: "Il mio digest" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };

    const rows = routineRows(tdb);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: defaultRoutineId(body.id),
      instanceId: body.id,
      appId: "digest",
      agentId: "curator",
      cron: "30 7 * * *",
      timezone: "Europe/Rome",
    });
  });

  test("ensure alla lettura: GET /routines crea la routine di un'istanza che non l'aveva", async () => {
    const tdb = track(createTempTestDb());
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedInstance(tdb, { id: "inst-digest-u1", appId: "digest", userId: "u1" });
    const app = defineBackendApp(appConfig()) as BackendAppDefinition;

    const api = new Hono<AppEnv>();
    api.onError(errorHandler);
    api.use("/api/*", async (c, next) => {
      c.set("user", makeFakeSessionUser("u1"));
      await next();
    });
    api.route(
      "/api",
      createRoutineRoutes({
        db: tdb.db,
        sessionHost: {} as never,
        getApp: (appId) => (appId === app.id ? app : undefined),
        now: () => new Date("2026-12-15T10:00:00.000Z"),
      }),
    );

    const first = await api.request("/api/routines?appId=digest");
    expect(first.status).toBe(200);
    const list = (await first.json()) as {
      routines: Array<{ id: string; cron: string; name: string }>;
    };
    expect(list.routines).toHaveLength(1);
    expect(list.routines[0]).toMatchObject({
      id: defaultRoutineId("inst-digest-u1"),
      cron: "30 7 * * *",
      name: DECLARATION.name,
    });
    // E il secondo giro non duplica.
    await api.request("/api/routines?appId=digest");
    expect(routineRows(tdb)).toHaveLength(1);
    expect(findRoutine(tdb.db, defaultRoutineId("inst-digest-u1"))).not.toBeNull();
  });
});
