import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { runPluginMigrations } from "@core/db/pluginMigrations";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import { tripsBackendApp, createTripsBackendApp } from "../index";
import { tripsSchema } from "../schema";
import type { TripsDatabase } from "../tripsService";

/**
 * Rotte del plugin Viaggi (ticket 177): `/api/trips/*`, scoped sull'istanza.
 *
 * Si usa il **vero** `createInstanceResolver` (con `instance_members`): così i test
 * coprono anche la regola delle istanze — `?instance=` se si è membri, altrimenti 404 —
 * e l'isolamento fra due viaggi.
 */
const schema = { ...coreSchema, ...tripsSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

const INSTANCE_A = "viaggio-a";
const INSTANCE_B = "viaggio-b";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "purple",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

interface AppHarness {
  app: Hono<AppEnv>;
  dataDir: string;
  putFile: (instanceId: string, relative: string, content?: string) => void;
}

function createApp(): AppHarness {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-trips-routes-"));
  const dataDir = path.join(tempDir, "data");
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  runPluginMigrations(sqlite, [
    {
      id: tripsBackendApp.id,
      tableNames: tripsBackendApp.tableNames,
      migrationsDir: tripsBackendApp.migrationsDir!,
    },
  ]);

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-c",
        name: "Carla",
        email: "carla@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  // Due viaggi, uno per utente. Nessuna istanza di default per Viaggi.
  db.insert(coreSchema.instances)
    .values([
      { id: INSTANCE_A, appId: "trips", name: "Cracovia con Marco", createdAt: now },
      { id: INSTANCE_B, appId: "trips", name: "Lisbona", createdAt: now },
    ])
    .run();
  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: INSTANCE_A, userId: "user-a", role: "owner" },
      { instanceId: INSTANCE_B, userId: "user-b", role: "owner" },
    ])
    .run();

  cleanups.push(() => {
    try {
      sqlite.close(false);
    } catch {
      // ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const tripsApp = createTripsBackendApp({
    db: db as unknown as TripsDatabase,
    dataDir,
    resolveInstance: createInstanceResolver(db),
  });

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) {
      return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    }
    c.set("user", makeFakeUser(userId));
    return next();
  });
  tripsApp.mountRoutes(api);
  api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
  app.route("/api", api);

  const putFile = (instanceId: string, relative: string, content = "contenuto") => {
    const absolute = path.join(dataDir, "workspaces", instanceId, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, "utf8");
  };

  return { app, dataDir, putFile };
}

const A = { "x-test-user": "user-a" };
const B = { "x-test-user": "user-b" };
const C = { "x-test-user": "user-c" };
const JSON_A = { ...A, "Content-Type": "application/json" };
const JSON_B = { ...B, "Content-Type": "application/json" };

interface ErrorBody {
  code: string;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

describe("rotte Viaggi: istanza", () => {
  test("senza ?instance= → 404 (Viaggi non ha istanza di default)", async () => {
    const { app } = createApp();
    const res = await app.request("/api/trips/days", { headers: A });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorBody).code).toBe("NOT_FOUND");
  });

  test("senza autenticazione → 401", async () => {
    const { app } = createApp();
    const res = await app.request(`/api/trips/days?instance=${INSTANCE_A}`);
    expect(res.status).toBe(401);
  });

  test("un non-membro riceve 404, non 403", async () => {
    const { app } = createApp();
    const res = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      headers: B,
    });
    expect(res.status).toBe(404);
    const anon = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      headers: C,
    });
    expect(anon.status).toBe(404);
  });
});

describe("rotte Viaggi: giorni, tappe, documenti", () => {
  test("CRUD completo e isolamento fra due viaggi", async () => {
    const { app, putFile } = createApp();

    // Giorno
    const createdDay = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({
        title: "Giorno 1 — Centro storico",
        dateStr: "2026-07-12",
        anchorLat: 50.0614,
        anchorLng: 19.9366,
      }),
    });
    expect(createdDay.status).toBe(201);
    const day = (await createdDay.json()) as { id: string; sortOrder: number };
    expect(day.sortOrder).toBe(0);

    const listed = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      headers: A,
    });
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as Array<{ id: string }>).map((d) => d.id)).toEqual([
      day.id,
    ]);

    // L'altro viaggio non lo vede.
    const otherList = await app.request(`/api/trips/days?instance=${INSTANCE_B}`, {
      headers: B,
    });
    expect(await otherList.json()).toEqual([]);
    // E non lo può modificare nemmeno indovinando l'id.
    const crossPatch = await app.request(
      `/api/trips/days/${day.id}?instance=${INSTANCE_B}`,
      { method: "PATCH", headers: JSON_B, body: JSON.stringify({ title: "Rubato" }) },
    );
    expect(crossPatch.status).toBe(404);

    // Tappa
    const createdStage = await app.request(`/api/trips/stages?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({
        dayId: day.id,
        activityTitle: "Wawel",
        timeSlot: "10:00",
        subSteps: ["Cortile", "Cattedrale"],
      }),
    });
    expect(createdStage.status).toBe(201);
    const stage = (await createdStage.json()) as { id: string; subSteps: string[] };
    expect(stage.subSteps).toEqual(["Cortile", "Cattedrale"]);

    const stagesOfDay = await app.request(
      `/api/trips/stages?instance=${INSTANCE_A}&dayId=${day.id}`,
      { headers: A },
    );
    expect(stagesOfDay.status).toBe(200);
    expect(((await stagesOfDay.json()) as Array<{ id: string }>).map((s) => s.id)).toEqual([
      stage.id,
    ]);

    const patchedStage = await app.request(
      `/api/trips/stages/${stage.id}?instance=${INSTANCE_A}`,
      { method: "PATCH", headers: JSON_A, body: JSON.stringify({ timeSlot: "11:30" }) },
    );
    expect(patchedStage.status).toBe(200);
    expect(((await patchedStage.json()) as { timeSlot: string }).timeSlot).toBe("11:30");

    // Documento: il file sta nel workspace dell'istanza (`inbox/`).
    putFile(INSTANCE_A, "inbox/biglietto.pdf", "PDF-VERO");
    const createdDoc = await app.request(
      `/api/trips/documents?instance=${INSTANCE_A}`,
      {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({
          stageId: stage.id,
          file: "inbox/biglietto.pdf",
          fileName: "biglietto.pdf",
          fileType: "application/pdf",
        }),
      },
    );
    expect(createdDoc.status).toBe(201);
    const doc = (await createdDoc.json()) as { id: string; file: string };
    expect(doc.file).toBe("inbox/biglietto.pdf");

    const docsOfStage = await app.request(
      `/api/trips/documents?instance=${INSTANCE_A}&stageId=${stage.id}`,
      { headers: A },
    );
    expect(((await docsOfStage.json()) as Array<{ id: string }>).map((d) => d.id)).toEqual([
      doc.id,
    ]);

    // Il file si scarica dal workspace: byte veri, tipo dichiarato.
    const fileRes = await app.request(
      `/api/trips/documents/${doc.id}/file?instance=${INSTANCE_A}`,
      { headers: A },
    );
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get("content-type")).toBe("application/pdf");
    expect(fileRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await fileRes.text()).toBe("PDF-VERO");

    // Un altro viaggio non vede il documento né il file.
    const crossFile = await app.request(
      `/api/trips/documents/${doc.id}/file?instance=${INSTANCE_B}`,
      { headers: B },
    );
    expect(crossFile.status).toBe(404);

    // Cancellazioni: il documento, la tappa, il giorno.
    const deletedDoc = await app.request(
      `/api/trips/documents/${doc.id}?instance=${INSTANCE_A}`,
      { method: "DELETE", headers: A },
    );
    expect(deletedDoc.status).toBe(200);
    const deletedStage = await app.request(
      `/api/trips/stages/${stage.id}?instance=${INSTANCE_A}`,
      { method: "DELETE", headers: A },
    );
    expect(deletedStage.status).toBe(200);
    const deletedDay = await app.request(
      `/api/trips/days/${day.id}?instance=${INSTANCE_A}`,
      { method: "DELETE", headers: A },
    );
    expect(deletedDay.status).toBe(200);

    // Già cancellato → 404.
    const again = await app.request(
      `/api/trips/days/${day.id}?instance=${INSTANCE_A}`,
      { method: "DELETE", headers: A },
    );
    expect(again.status).toBe(404);
  });

  test("eliminare un giorno porta via le sue tappe (cascade)", async () => {
    const { app } = createApp();
    const day = (await (
      await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({ title: "Giorno 1" }),
      })
    ).json()) as { id: string };

    await app.request(`/api/trips/stages?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({ dayId: day.id, activityTitle: "Wawel" }),
    });

    const deleted = await app.request(
      `/api/trips/days/${day.id}?instance=${INSTANCE_A}`,
      { method: "DELETE", headers: A },
    );
    expect(deleted.status).toBe(200);

    const stages = await app.request(`/api/trips/stages?instance=${INSTANCE_A}`, {
      headers: A,
    });
    expect(await stages.json()).toEqual([]);
  });

  test("documento con path fuori dal workspace → 400 VALIDATION, niente riga", async () => {
    const { app, putFile } = createApp();
    const day = (await (
      await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({ title: "Giorno 1" }),
      })
    ).json()) as { id: string };
    const stage = (await (
      await app.request(`/api/trips/stages?instance=${INSTANCE_A}`, {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({ dayId: day.id, activityTitle: "Wawel" }),
      })
    ).json()) as { id: string };

    putFile(INSTANCE_A, "notes/privato.txt", "roba mia");

    for (const file of [
      "inbox/../../etc/passwd",
      "../segreti.txt",
      "/etc/passwd",
      "notes/privato.txt",
    ]) {
      const res = await app.request(`/api/trips/documents?instance=${INSTANCE_A}`, {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({
          stageId: stage.id,
          file,
          fileName: "x.txt",
          fileType: "text/plain",
        }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrorBody).code).toBe("VALIDATION");
    }

    const docs = await app.request(`/api/trips/documents?instance=${INSTANCE_A}`, {
      headers: A,
    });
    expect(await docs.json()).toEqual([]);
  });
});

describe("rotte Viaggi: validazione", () => {
  test("corpo con campo estraneo (es. instanceId) → 400 con details", async () => {
    const { app } = createApp();
    const res = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({ title: "Giorno 1", instanceId: INSTANCE_B }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as ErrorBody;
    expect(body.code).toBe("VALIDATION");
    expect(body.details?.length).toBeGreaterThan(0);
  });

  test("JSON malformato → 400 con il messaggio storico", async () => {
    const { app } = createApp();
    const res = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: "{ nope",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).message).toBe("Corpo JSON non valido");
  });

  test("titolo mancante e coordinate fuori range → 400 VALIDATION", async () => {
    const { app } = createApp();

    const noTitle = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({ subtitle: "senza titolo" }),
    });
    expect(noTitle.status).toBe(400);

    const badLat = await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
      method: "POST",
      headers: JSON_A,
      body: JSON.stringify({ title: "Giorno 1", anchorLat: 123 }),
    });
    expect(badLat.status).toBe(400);
    const body = (await badLat.json()) as ErrorBody;
    expect(body.details?.[0]?.path).toBe("/anchorLat");
  });

  test("tappa in un giorno di un'altra istanza → 404", async () => {
    const { app } = createApp();
    const day = (await (
      await app.request(`/api/trips/days?instance=${INSTANCE_A}`, {
        method: "POST",
        headers: JSON_A,
        body: JSON.stringify({ title: "Giorno 1" }),
      })
    ).json()) as { id: string };

    const res = await app.request(`/api/trips/stages?instance=${INSTANCE_B}`, {
      method: "POST",
      headers: JSON_B,
      body: JSON.stringify({ dayId: day.id, activityTitle: "Intrusa" }),
    });
    expect(res.status).toBe(404);
  });
});
