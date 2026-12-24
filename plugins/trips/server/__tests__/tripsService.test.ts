import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import {
  PLUGIN_MIGRATIONS_TABLE,
  runPluginMigrations,
} from "@core/db/pluginMigrations";
import { AppError, type ErrorCode } from "@core/http/errors";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { tripsBackendApp } from "../index";
import {
  tripsDays,
  tripsDocuments,
  tripsSchema,
  tripsStages,
} from "../schema";
import {
  createTripsService,
  normalizeDocumentFile,
  type TripsDatabase,
  type TripsService,
} from "../tripsService";

/**
 * Servizio del plugin Viaggi (ticket 177): giorni, tappe e documenti scoped sull'istanza.
 * Le tabelle nascono dalla **migration del plugin** (`plugins/trips/server/drizzle`), come
 * in produzione: il test verifica anche che quel SQL combaci con lo schema Drizzle.
 */
const schema = { ...coreSchema, ...tripsSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");
const PLUGIN_MIGRATIONS_DIR = path.resolve(import.meta.dir, "../drizzle");

const INSTANCE_A = "viaggio-a";
const INSTANCE_B = "viaggio-b";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

interface Harness {
  dataDir: string;
  sqlite: Database;
  db: TripsDatabase;
  service: TripsService;
  /** Crea un file nel workspace dell'istanza e torna il path relativo (`inbox/…`). */
  putFile: (instanceId: string, relative: string, content?: string) => string;
}

function createHarness(): Harness {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-trips-test-"));
  const dataDir = path.join(tempDir, "data");
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  // Le migration del plugin: lo stesso runner del Core, con la dichiarazione del plugin.
  runPluginMigrations(sqlite, [
    {
      id: tripsBackendApp.id,
      tableNames: tripsBackendApp.tableNames,
      migrationsDir: tripsBackendApp.migrationsDir!,
    },
  ]);

  const now = new Date();
  db.insert(coreSchema.instances)
    .values([
      { id: INSTANCE_A, appId: "trips", name: "Cracovia con Marco", createdAt: now },
      { id: INSTANCE_B, appId: "trips", name: "Lisbona", createdAt: now },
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

  // Orologio che avanza a ogni lettura: `createdAt` distinti anche nello stesso millisecondo
  // (altrimenti l'ordine per `createdAt` dipende dagli uuid e il test è intermittente).
  let tick = Date.parse("2026-12-17T10:00:00.000Z");
  const service = createTripsService({
    db: db as unknown as TripsDatabase,
    dataDir,
    now: () => new Date((tick += 1000)),
  });

  const putFile = (instanceId: string, relative: string, content = "contenuto"): string => {
    const absolute = path.join(dataDir, "workspaces", instanceId, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, "utf8");
    return relative;
  };

  return { dataDir, sqlite, db: db as unknown as TripsDatabase, service, putFile };
}

function expectAppError(
  fn: () => unknown,
  code: ErrorCode,
  status: ContentfulStatusCode,
): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe(code);
  expect((caught as AppError).status).toBe(status);
}

describe("migration del plugin Viaggi", () => {
  test("crea le tre tabelle `trips_*` e la dichiarazione le espone al core", () => {
    const harness = createHarness();

    const tables = (
      harness.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'trips_%' ORDER BY name")
        .all() as Array<{ name: string }>
    ).map((row) => row.name);
    expect(tables).toEqual(["trips_days", "trips_documents", "trips_stages"]);

    // Nessuna tabella `trips`: il viaggio è l'istanza.
    const trips = harness.sqlite
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trips'")
      .get();
    expect(trips).toBeNull();

    expect(tripsBackendApp.id).toBe("trips");
    expect(tripsBackendApp.tableNames).toEqual([
      "trips_days",
      "trips_stages",
      "trips_documents",
    ]);
    for (const name of tripsBackendApp.tableNames) {
      expect(name.startsWith("trips_")).toBe(true);
    }
  });

  test("è registrata come applicata e rieseguirla non fa nulla", () => {
    const harness = createHarness();
    const second = runPluginMigrations(harness.sqlite, [
      {
        id: "trips",
        tableNames: tripsBackendApp.tableNames,
        migrationsDir: PLUGIN_MIGRATIONS_DIR,
      },
    ]);
    expect(second.applied).toEqual([]);
    expect(second.baselined).toEqual([]);

    const rows = harness.sqlite
      .query(`SELECT plugin_id, filename, baseline FROM ${PLUGIN_MIGRATIONS_TABLE}`)
      .all() as Array<{ plugin_id: string; filename: string; baseline: number }>;
    expect(rows).toEqual([
      { plugin_id: "trips", filename: "0000_init_trips.sql", baseline: 0 },
      { plugin_id: "trips", filename: "0001_stage_place_id.sql", baseline: 0 },
      { plugin_id: "trips", filename: "0002_day_anchor_approx.sql", baseline: 0 },
    ]);
  });

  test("DB nuovo: 0000 + 0001 + 0002 in ordine, `place_id` e `anchor_approx` ci sono", () => {
    const harness = createHarness();
    const stageColumns = (
      harness.sqlite.query("PRAGMA table_info('trips_stages')").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(stageColumns).toContain("place_id");
    const dayColumns = (
      harness.sqlite.query("PRAGMA table_info('trips_days')").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(dayColumns).toContain("anchor_approx");
    // I giorni nuovi nascono con `anchorApprox: false`.
    const day = harness.service.createDay(INSTANCE_A, { title: "Giorno 1" });
    expect(day.anchorApprox).toBe(false);
  });

  test("DB esistente con tappe vecchie: la 0001 aggiunge `place_id` null e non tocca i dati", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON;");
    cleanups.push(() => {
      try {
        sqlite.close(false);
      } catch {
        // ignore
      }
    });
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });

    // Il viaggio di prima della 0001: solo `0000_init_trips.sql` nella cartella.
    const oldMigrations = fs.mkdtempSync(path.join(os.tmpdir(), "pos-trips-old-drizzle-"));
    cleanups.push(() => fs.rmSync(oldMigrations, { recursive: true, force: true }));
    fs.copyFileSync(
      path.join(PLUGIN_MIGRATIONS_DIR, "0000_init_trips.sql"),
      path.join(oldMigrations, "0000_init_trips.sql"),
    );
    const source = {
      id: "trips",
      tableNames: tripsBackendApp.tableNames,
      migrationsDir: oldMigrations,
    };
    expect(runPluginMigrations(sqlite, [source]).applied.map((entry) => entry.file)).toEqual([
      "0000_init_trips.sql",
    ]);

    const now = Date.now();
    sqlite.exec(
      `INSERT INTO instances (id, app_id, name, created_at) VALUES ('viaggio-vecchio', 'trips', 'Viaggio vecchio', ${now})`,
    );
    sqlite.exec(
      `INSERT INTO trips_days (id, instance_id, title, sort_order, created_at) VALUES ('giorno-vecchio', 'viaggio-vecchio', 'Giorno 1', 0, ${now})`,
    );
    sqlite.exec(
      `INSERT INTO trips_stages (id, instance_id, day_id, sort_order, activity_title, lat, lng, location_address, sub_steps_json, created_at)
       VALUES ('tappa-vecchia', 'viaggio-vecchio', 'giorno-vecchio', 0, 'Colosseo', 41.8902, 12.4922, 'Piazza del Colosseo 1, Roma', '["Ingresso"]', ${now})`,
    );

    // Ora la cartella vera del plugin: 0001 e 0002 sono i file pendenti, in ordine.
    const report = runPluginMigrations(sqlite, [
      { id: "trips", tableNames: tripsBackendApp.tableNames, migrationsDir: PLUGIN_MIGRATIONS_DIR },
    ]);
    expect(report.applied).toEqual([
      { pluginId: "trips", file: "0001_stage_place_id.sql" },
      { pluginId: "trips", file: "0002_day_anchor_approx.sql" },
    ]);
    expect(report.baselined).toEqual([]);

    const row = sqlite
      .query(
        "SELECT id, activity_title, lat, lng, location_address, sub_steps_json, place_id FROM trips_stages WHERE id = 'tappa-vecchia'",
      )
      .get() as {
      id: string;
      activity_title: string;
      lat: number;
      lng: number;
      location_address: string;
      sub_steps_json: string;
      place_id: string | null;
    };
    expect(row).toEqual({
      id: "tappa-vecchia",
      activity_title: "Colosseo",
      lat: 41.8902,
      lng: 12.4922,
      location_address: "Piazza del Colosseo 1, Roma",
      sub_steps_json: '["Ingresso"]',
      place_id: null,
    });

    // Il giorno di prima nasce con `anchor_approx` a 0 (coordinate non stimate da OSM).
    const dayRow = sqlite
      .query("SELECT anchor_approx FROM trips_days WHERE id = 'giorno-vecchio'")
      .get() as { anchor_approx: number };
    expect(dayRow.anchor_approx).toBe(0);

    // E il servizio la legge senza inciampare: `placeId` è null nel DTO.
    const service = createTripsService({ db: db as unknown as TripsDatabase });
    expect(service.listStages("viaggio-vecchio")[0]).toMatchObject({
      id: "tappa-vecchia",
      activityTitle: "Colosseo",
      placeId: null,
    });
    expect(service.listDays("viaggio-vecchio")[0]).toMatchObject({ anchorApprox: false });
  });
});

describe("giorni", () => {
  test("CRUD: crea, elenca in ordine, aggiorna, elimina", () => {
    const { service } = createHarness();

    const primo = service.createDay(INSTANCE_A, {
      title: "Giorno 1 — Centro storico",
      subtitle: "A piedi",
      zones: "Kazimierz",
      dateStr: "2026-07-12",
      dayName: "Sabato",
      anchorAddress: "Rynek Główny 1, Kraków",
      anchorLat: 50.0614,
      anchorLng: 19.9366,
    });
    expect(primo.sortOrder).toBe(0);
    expect(primo.anchorLat).toBe(50.0614);

    const secondo = service.createDay(INSTANCE_A, { title: "Giorno 2" });
    expect(secondo.sortOrder).toBe(1);

    // Un giorno inserito in mezzo si ordina per sortOrder.
    const zero = service.createDay(INSTANCE_A, { title: "Giorno 0", sortOrder: -1 });
    expect(service.listDays(INSTANCE_A).map((d) => d.id)).toEqual([
      zero.id,
      primo.id,
      secondo.id,
    ]);

    const updated = service.updateDay(INSTANCE_A, primo.id, {
      title: "Giorno 1 — Kazimierz",
      subtitle: null,
      anchorLat: null,
    });
    expect(updated).toMatchObject({
      id: primo.id,
      title: "Giorno 1 — Kazimierz",
      subtitle: null,
      zones: "Kazimierz",
      anchorLat: null,
      sortOrder: 0,
    });

    expect(service.deleteDay(INSTANCE_A, secondo.id)).toBe(true);
    expect(service.deleteDay(INSTANCE_A, secondo.id)).toBe(false);
    expect(service.listDays(INSTANCE_A).map((d) => d.id)).toEqual([zero.id, primo.id]);
  });

  test("titolo vuoto → VALIDATION", () => {
    const { service } = createHarness();
    expectAppError(() => service.createDay(INSTANCE_A, { title: "   " }), "VALIDATION", 400);
  });

  test("eliminare un giorno porta via tappe e documenti (cascade)", () => {
    const { service, putFile } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });
    const file = putFile(INSTANCE_A, "inbox/biglietto.pdf");
    service.createDocument(INSTANCE_A, {
      stageId: stage.id,
      file,
      fileName: "biglietto.pdf",
      fileType: "application/pdf",
    });

    expect(service.deleteDay(INSTANCE_A, day.id)).toBe(true);
    expect(service.listStages(INSTANCE_A)).toEqual([]);
    expect(service.listDocuments(INSTANCE_A)).toEqual([]);
  });
});

describe("tappe", () => {
  test("CRUD, ordine per giorno e sotto-passi in JSON", () => {
    const { service } = createHarness();
    const day1 = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const day2 = service.createDay(INSTANCE_A, { title: "Giorno 2" });

    const stage = service.createStage(INSTANCE_A, {
      dayId: day1.id,
      activityTitle: "Colazione al mercato",
      timeSlot: "09:00",
      icon: "🥐",
      description: "Si parte dal mercato",
      lat: 50.06,
      lng: 19.94,
      locationAddress: "Stary Kleparz",
      subSteps: ["Caffè", "  Cornetto  ", ""],
    });
    expect(stage.sortOrder).toBe(0);
    expect(stage.subSteps).toEqual(["Caffè", "Cornetto"]);

    const second = service.createStage(INSTANCE_A, {
      dayId: day1.id,
      activityTitle: "Wawel",
      timeSlot: "11:00",
    });
    expect(second.sortOrder).toBe(1);

    const inDay2 = service.createStage(INSTANCE_A, {
      dayId: day2.id,
      activityTitle: "Kazimierz",
    });
    expect(inDay2.sortOrder).toBe(0);

    expect(service.listStages(INSTANCE_A, day1.id).map((s) => s.id)).toEqual([
      stage.id,
      second.id,
    ]);
    expect(service.listStages(INSTANCE_A).map((s) => s.id)).toEqual([
      stage.id,
      inDay2.id,
      second.id,
    ]);

    const updated = service.updateStage(INSTANCE_A, second.id, {
      activityTitle: "Castello del Wawel",
      subSteps: ["Cortile", "Cattedrale"],
      dayId: day2.id,
      sortOrder: 5,
      description: null,
    });
    expect(updated).toMatchObject({
      id: second.id,
      dayId: day2.id,
      sortOrder: 5,
      activityTitle: "Castello del Wawel",
      subSteps: ["Cortile", "Cattedrale"],
      description: null,
    });
    // Il campo non toccato resta com'era.
    expect(updated?.timeSlot).toBe("11:00");

    expect(service.deleteStage(INSTANCE_A, second.id)).toBe(true);
    expect(service.deleteStage(INSTANCE_A, second.id)).toBe(false);
    expect(service.listStages(INSTANCE_A, day2.id).map((s) => s.id)).toEqual([
      inDay2.id,
    ]);
  });

  test("sotto-passi illeggibili in tabella → array vuoto, non un errore", () => {
    const { service, db } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    db.insert(tripsStages)
      .values({
        id: "rotta",
        instanceId: INSTANCE_A,
        dayId: day.id,
        sortOrder: 0,
        activityTitle: "Rotta",
        subStepsJson: "{ non-json",
        createdAt: new Date(),
      })
      .run();
    expect(service.listStages(INSTANCE_A)[0]?.subSteps).toEqual([]);
  });

  test("una tappa in un giorno di un'altra istanza non si crea e non si sposta", () => {
    const { service } = createHarness();
    const dayA = service.createDay(INSTANCE_A, { title: "Giorno A" });
    const dayB = service.createDay(INSTANCE_B, { title: "Giorno B" });

    expectAppError(
      () => service.createStage(INSTANCE_B, { dayId: dayA.id, activityTitle: "Intrusa" }),
      "NOT_FOUND",
      404,
    );

    const stageB = service.createStage(INSTANCE_B, {
      dayId: dayB.id,
      activityTitle: "Tappa B",
    });
    expectAppError(
      () => service.updateStage(INSTANCE_B, stageB.id, { dayId: dayA.id }),
      "NOT_FOUND",
      404,
    );
    // La tappa non si è mossa.
    expect(service.listStages(INSTANCE_B, dayB.id).map((s) => s.id)).toEqual([stageB.id]);
  });
});

describe("isolamento fra istanze", () => {
  test("giorni, tappe e documenti di A non esistono per B", () => {
    const { service, putFile } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });
    const doc = service.createDocument(INSTANCE_A, {
      stageId: stage.id,
      file: putFile(INSTANCE_A, "inbox/biglietto.pdf"),
      fileName: "biglietto.pdf",
      fileType: "application/pdf",
    });

    // B non vede nulla di A.
    expect(service.listDays(INSTANCE_B)).toEqual([]);
    expect(service.listStages(INSTANCE_B)).toEqual([]);
    expect(service.listDocuments(INSTANCE_B)).toEqual([]);
    expect(service.listStages(INSTANCE_B, day.id)).toEqual([]);

    // B non può leggere per id, né aggiornare, né cancellare, né servire il file.
    expect(service.updateDay(INSTANCE_B, day.id, { title: "Rubato" })).toBeNull();
    expect(service.updateStage(INSTANCE_B, stage.id, { activityTitle: "Rubata" })).toBeNull();
    expect(service.deleteDay(INSTANCE_B, day.id)).toBe(false);
    expect(service.deleteStage(INSTANCE_B, stage.id)).toBe(false);
    expect(service.deleteDocument(INSTANCE_B, doc.id)).toBe(false);
    expect(service.resolveDocumentFile(INSTANCE_B, doc.id)).toBeNull();

    // Una tappa o un documento non si agganciano agli id di A.
    expectAppError(
      () => service.createDocument(INSTANCE_B, {
        stageId: stage.id,
        file: "inbox/x.pdf",
        fileName: "x.pdf",
        fileType: "application/pdf",
      }),
      "NOT_FOUND",
      404,
    );

    // E i dati di A sono intatti.
    expect(service.listDays(INSTANCE_A)[0]?.title).toBe("Giorno 1");
    expect(service.listStages(INSTANCE_A)[0]?.activityTitle).toBe("Wawel");
    expect(service.listDocuments(INSTANCE_A).map((d) => d.id)).toEqual([doc.id]);
  });
});

describe("documenti nel workspace dell'istanza", () => {
  test("normalizeDocumentFile: solo path relativi dentro inbox/ o out/", () => {
    expect(normalizeDocumentFile("inbox/biglietto.pdf")).toBe("inbox/biglietto.pdf");
    expect(normalizeDocumentFile("out/prenotazione.png")).toBe("out/prenotazione.png");
    expect(normalizeDocumentFile("  inbox/a/b/c.pdf  ")).toBe("inbox/a/b/c.pdf");

    for (const bad of [
      "",
      "   ",
      "biglietto.pdf", // fuori da inbox/ e out/: è la radice del workspace
      "notes/appunti.txt",
      "skills/openui/SKILL.md",
      "scripts/x.sh",
      "../etc/passwd",
      "inbox/../etc/passwd",
      "inbox/../../secret.txt",
      "inbox/./file.pdf",
      "/etc/passwd",
      "C:/Windows/win.ini",
      "inbox\\..\\..\\secret.txt",
      "inbox/file.pdf\0.png",
      "inbox//file.pdf",
      "inbox/",
    ]) {
      expect(normalizeDocumentFile(bad)).toBeNull();
    }
  });

  test("crea il documento solo se il file esiste davvero nel workspace dell'istanza", () => {
    const { service, putFile } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Treno per Cracovia",
    });

    putFile(INSTANCE_A, "inbox/biglietto.pdf", "%PDF-finto");
    const doc = service.createDocument(INSTANCE_A, {
      stageId: stage.id,
      file: "inbox/biglietto.pdf",
      fileName: "Biglietto.pdf",
      fileType: "application/pdf",
    });
    expect(doc).toMatchObject({
      stageId: stage.id,
      file: "inbox/biglietto.pdf",
      fileName: "Biglietto.pdf",
      fileType: "application/pdf",
    });

    // `out/` va bene allo stesso modo.
    putFile(INSTANCE_A, "out/prenotazione.png", "png-finto");
    expect(
      service.createDocument(INSTANCE_A, {
        stageId: stage.id,
        file: "out/prenotazione.png",
        fileName: "prenotazione.png",
        fileType: "image/png",
      }).file,
    ).toBe("out/prenotazione.png");

    expect(service.listDocuments(INSTANCE_A, stage.id)).toHaveLength(2);
    expect(service.listDocuments(INSTANCE_A).map((d) => d.file).sort()).toEqual([
      "inbox/biglietto.pdf",
      "out/prenotazione.png",
    ]);
  });

  test("rifiuta traversal, path assoluti, cartelle di lavoro e file inesistenti", () => {
    const { service, putFile } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });

    // Un file che esiste ma sta fuori da `inbox/`/`out/`: non deve essere raggiungibile.
    putFile(INSTANCE_A, "notes/appunti.txt", "roba privata");

    for (const bad of [
      "inbox/../../secret.txt",
      "../secret.txt",
      "/etc/passwd",
      "notes/appunti.txt",
      "inbox/non-esiste.pdf",
    ]) {
      expectAppError(
        () =>
          service.createDocument(INSTANCE_A, {
            stageId: stage.id,
            file: bad,
            fileName: "x",
            fileType: "application/pdf",
          }),
        "VALIDATION",
        400,
      );
    }
    expect(service.listDocuments(INSTANCE_A)).toEqual([]);
  });

  test("un file di un'altra istanza non si aggancia (stesso path, workspace diverso)", () => {
    const { service, putFile } = createHarness();
    const day = service.createDay(INSTANCE_B, { title: "Giorno B" });
    const stage = service.createStage(INSTANCE_B, {
      dayId: day.id,
      activityTitle: "Tappa B",
    });

    // Il file esiste solo nel workspace di A.
    putFile(INSTANCE_A, "inbox/passaporto.pdf");
    expectAppError(
      () =>
        service.createDocument(INSTANCE_B, {
          stageId: stage.id,
          file: "inbox/passaporto.pdf",
          fileName: "passaporto.pdf",
          fileType: "application/pdf",
        }),
      "VALIDATION",
      400,
    );
  });

  test("serve il file del proprio documento e togliere il documento non cancella il file", () => {
    const { service, putFile, dataDir } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });
    putFile(INSTANCE_A, "inbox/biglietto.pdf", "PDF-VERO");
    const doc = service.createDocument(INSTANCE_A, {
      stageId: stage.id,
      file: "inbox/biglietto.pdf",
      fileName: "biglietto.pdf",
      fileType: "application/pdf",
    });

    const resolved = service.resolveDocumentFile(INSTANCE_A, doc.id);
    expect(resolved).toEqual({
      path: path.join(dataDir, "workspaces", INSTANCE_A, "inbox", "biglietto.pdf"),
      fileName: "biglietto.pdf",
      fileType: "application/pdf",
    });

    expect(service.deleteDocument(INSTANCE_A, doc.id)).toBe(true);
    expect(service.resolveDocumentFile(INSTANCE_A, doc.id)).toBeNull();
    // Il file è dell'utente (e dell'agente): resta dov'è.
    expect(fs.readFileSync(path.join(resolved!.path), "utf8")).toBe("PDF-VERO");
  });

  test("un symlink che esce dal workspace non passa (se il sistema lo consente)", () => {
    const { service, dataDir } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });

    const outside = path.join(dataDir, "segreti.txt");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(outside, "non per l'agente", "utf8");
    const link = path.join(dataDir, "workspaces", INSTANCE_A, "inbox", "scorciatoia.txt");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    try {
      fs.symlinkSync(outside, link, "file");
    } catch {
      return; // sistema senza permessi di symlink: niente da verificare
    }

    expectAppError(
      () =>
        service.createDocument(INSTANCE_A, {
          stageId: stage.id,
          file: "inbox/scorciatoia.txt",
          fileName: "scorciatoia.txt",
          fileType: "text/plain",
        }),
      "VALIDATION",
      400,
    );
  });

  test("un documento manomesso in tabella (path fuori dal workspace) non si serve", () => {
    const { service, db } = createHarness();
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
    });
    db.insert(tripsDocuments)
      .values({
        id: "manomesso",
        instanceId: INSTANCE_A,
        stageId: stage.id,
        file: "inbox/../../segreti.txt",
        fileName: "segreti.txt",
        fileType: "text/plain",
        createdAt: new Date(),
      })
      .run();
    expect(service.resolveDocumentFile(INSTANCE_A, "manomesso")).toBeNull();
  });
});

describe("geocodifica dell'ancora del giorno (Nominatim, ticket 249)", () => {
  test("anchorAddress senza coordinate → Nominatim iniettato, coordinate `approx`", async () => {
    const h = createHarness();
    const calls: string[] = [];
    const service = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      geocode: async (query) => {
        calls.push(query);
        return { lat: 38.6757, lng: 15.8997 };
      },
    });

    const coords = await service.geocodeDayAnchor(INSTANCE_A, {
      anchorAddress: "Tropea, Vibo Valentia",
    });
    expect(coords).toEqual({ lat: 38.6757, lng: 15.8997, approx: true });
    expect(calls).toEqual(["Tropea, Vibo Valentia"]);

    // Con le coordinate risolte il giorno si salva con l'ancora approssimativa (come fa la rotta).
    const day = service.createDay(INSTANCE_A, {
      title: "Giorno 1",
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: coords!.lat,
      anchorLng: coords!.lng,
      anchorApprox: coords!.approx,
    });
    expect(day).toMatchObject({
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });
  });

  test("il geocoder fallisce (o non trova niente) → nessuna coordinata, nessuna eccezione", async () => {
    const h = createHarness();
    const offline = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      geocode: async () => {
        throw new Error("rete giù");
      },
    });
    expect(
      await offline.geocodeDayAnchor(INSTANCE_A, { anchorAddress: "Tropea, Vibo Valentia" }),
    ).toBeNull();

    const empty = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      geocode: async () => null,
    });
    expect(
      await empty.geocodeDayAnchor(INSTANCE_A, { anchorAddress: "Tropea, Vibo Valentia" }),
    ).toBeNull();
  });

  test("coordinate esplicite o indirizzo vuoto → il geocoder non viene chiamato", async () => {
    const h = createHarness();
    let calls = 0;
    const service = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      geocode: async () => {
        calls += 1;
        return { lat: 1, lng: 2 };
      },
    });
    expect(
      await service.geocodeDayAnchor(INSTANCE_A, {
        anchorAddress: "Tropea, Vibo Valentia",
        anchorLat: 38.6757,
        anchorLng: 15.8997,
      }),
    ).toBeNull();
    expect(await service.geocodeDayAnchor(INSTANCE_A, { anchorAddress: "   " })).toBeNull();
    expect(calls).toBe(0);
  });

  test("PATCH con indirizzo invariato e coordinate presenti → nessuna geocodifica", async () => {
    const h = createHarness();
    let calls = 0;
    const service = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      geocode: async () => {
        calls += 1;
        return { lat: 38.6757, lng: 15.8997 };
      },
    });
    const day = service.createDay(INSTANCE_A, {
      title: "Giorno 1",
      anchorAddress: "Tropea, Vibo Valentia",
      anchorLat: 38.6757,
      anchorLng: 15.8997,
      anchorApprox: true,
    });
    expect(
      await service.geocodeDayAnchor(
        INSTANCE_A,
        { anchorAddress: "Tropea, Vibo Valentia" },
        day.id,
      ),
    ).toBeNull();
    expect(calls).toBe(0);

    // Indirizzo nuovo → si geocodifica (e resta `approx`).
    const moved = await service.geocodeDayAnchor(
      INSTANCE_A,
      { anchorAddress: "Delfi, Grecia", anchorLat: null, anchorLng: null },
      day.id,
    );
    expect(moved).toEqual({ lat: 38.6757, lng: 15.8997, approx: true });
    expect(calls).toBe(1);
  });

  test("le tappe non hanno più una geocodifica server-side: senza coordinate restano senza pin", () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Wawel",
      locationAddress: "Wawel 5, Cracovia",
    });
    expect(stage).toMatchObject({ lat: null, lng: null, placeId: null });
    // E il servizio non espone più alcun metodo per geocodificare le tappe.
    expect((service as unknown as Record<string, unknown>).geocodeStage).toBeUndefined();
  });
});

// Il tipo `tripsDays` è usato solo come riferimento nello schema: la tabella esiste.
test("lo schema del plugin dichiara le tre tabelle", () => {
  expect(Object.keys(tripsSchema).sort()).toEqual(["tripsDays", "tripsDocuments", "tripsStages"]);
  expect(tripsDays).toBeDefined();
});

describe("dati POI nello DTO della tappa (ticket 251)", () => {
  const PLACE = {
    id: "uuid-poi",
    placeId: "ChIJRoscioli",
    osmId: "N240109189",
    name: "Roscioli",
    nameSecondary: "Roscioli Salumeria",
    addressLocal: "Via dei Giubbonari 21, Roma",
    addressEn: "Via dei Giubbonari 21, Rome",
    lat: 41.8945,
    lng: 12.4718,
    hours: ["lun 12:00–16:00", "mar 12:00–16:00"],
    rating: 4.6,
    reviews: 3120,
    photos: [
      "https://lh3.googleusercontent.com/p/AF1QipOne=w480-h360-k-no",
      "https://lh3.googleusercontent.com/p/AF1QipTwo=w480-h360-k-no",
    ],
    source: "google_maps" as const,
    approx: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };

  function harnessWithPlaces(records: Record<string, typeof PLACE | null> = {}) {
    const h = createHarness();
    const asked: string[] = [];
    const service = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      placeLookup: (placeId) => {
        asked.push(placeId);
        return records[placeId] ?? null;
      },
    });
    return { ...h, service, asked };
  }

  test("tappa con placeId nello store: `place` popolato (orari, foto, rating, indirizzi, approx)", () => {
    const { service, asked } = harnessWithPlaces({ ChIJRoscioli: PLACE });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });

    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena da Roscioli",
      locationAddress: "Via dei Giubbonari 21, Roma",
      placeId: "ChIJRoscioli",
      lat: 41.8945,
      lng: 12.4718,
    });

    expect(asked).toEqual(["ChIJRoscioli"]);
    expect(stage.place).toEqual({
      name: "Roscioli",
      addressLocal: "Via dei Giubbonari 21, Roma",
      addressEn: "Via dei Giubbonari 21, Rome",
      hours: ["lun 12:00–16:00", "mar 12:00–16:00"],
      rating: 4.6,
      reviews: 3120,
      photos: [
        "https://lh3.googleusercontent.com/p/AF1QipOne=w480-h360-k-no",
        "https://lh3.googleusercontent.com/p/AF1QipTwo=w480-h360-k-no",
      ],
      approx: false,
    });

    // Stesso arricchimento in lettura (lista) e dopo una PATCH.
    expect(service.listStages(INSTANCE_A, day.id)[0]?.place).toEqual(stage.place);
    const patched = service.updateStage(INSTANCE_A, stage.id, { timeSlot: "20:30" });
    expect(patched?.place).toEqual(stage.place);
    // Una PATCH che non cambia niente rilegge comunque il POI.
    expect(service.updateStage(INSTANCE_A, stage.id, {})?.place).toEqual(stage.place);
  });

  test("orari EN del POI convertiti in italiano 24h nel DTO della tappa", () => {
    const { service } = harnessWithPlaces({
      ChIJRoscioli: {
        ...PLACE,
        hours: [
          "Monday: 9 AM–5 PM",
          "Sunday: Closed",
          "Saturday: Open 24 hours",
          "Monday: BOH",
        ],
      },
    });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena da Roscioli",
      placeId: "ChIJRoscioli",
      lat: 41.8945,
      lng: 12.4718,
    });

    expect(stage.place?.hours).toEqual([
      "Lunedì: 09:00–17:00",
      "Domenica: Chiuso",
      "Sabato: Aperto 24 ore",
      "Monday: BOH",
    ]);
    expect(service.listStages(INSTANCE_A)[0]?.place?.hours).toEqual(stage.place?.hours);
  });

  test("tappa senza placeId → `place` è null e lo store non viene interrogato", () => {
    const { service, asked } = harnessWithPlaces({ ChIJRoscioli: PLACE });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Passeggiata",
      locationAddress: "Piazza Navona, Roma",
    });

    expect(stage.place).toBeNull();
    expect(service.listStages(INSTANCE_A)[0]?.place).toBeNull();
    expect(asked).toEqual([]);
  });

  test("placeId sconosciuto allo store → `place` null (nessun buco nel DTO)", () => {
    const { service } = harnessWithPlaces({ ChIJRoscioli: PLACE });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Posto mai salvato",
      placeId: "ChIJMaiVisto",
    });

    expect(stage.place).toBeNull();
    expect(service.listStages(INSTANCE_A)[0]?.place).toBeNull();
    // Il `placeId` resta comunque nel DTO: è quello che il web gira alle rotte foto.
    expect(stage.placeId).toBe("ChIJMaiVisto");
  });

  test("lookup che lancia (store non pronto) → `place` null, la tappa resta valida", () => {
    const h = createHarness();
    const service = createTripsService({
      db: h.db,
      dataDir: h.dataDir,
      placeLookup: () => {
        throw new Error("store giù");
      },
    });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena",
      placeId: "ChIJRoscioli",
    });

    expect(stage.place).toBeNull();
    expect(service.listStages(INSTANCE_A, day.id)).toHaveLength(1);
  });

  test("senza lookup iniettato (default) e senza DB del Core: `place` null, nessuna eccezione", () => {
    const h = createHarness();
    const service = createTripsService({ db: h.db, dataDir: h.dataDir });
    const day = service.createDay(INSTANCE_A, { title: "Giorno 1" });
    const stage = service.createStage(INSTANCE_A, {
      dayId: day.id,
      activityTitle: "Cena",
      placeId: "ChIJRoscioli",
    });

    expect(stage.place).toBeNull();
  });
});
