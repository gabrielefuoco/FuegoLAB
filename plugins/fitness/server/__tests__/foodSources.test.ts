import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import {
  OpenFoodFactsError,
  SlidingWindowRateLimiter,
  createFoodSourcesService,
  type OffProductResponse,
} from "../foodSources";
import * as fitnessSchema from "../schema";
import { importCreaCsv, parseCreaCsv } from "../seed/creaCsv";
import { seedBaseFoods, type FitnessDatabase } from "../seed/seedBase";
import { loadCreaCsvText, seedCreaFoods } from "../seed/seedCrea";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

interface TestDb {
  sqlite: Database;
  db: FitnessDatabase;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createMigratedTestDb(): TestDb {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Utente A",
        email: "a@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Utente B",
        email: "b@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  db.insert(coreSchema.instances)
    .values([
      { id: "user-a", appId: "fitness", name: "Palestra", createdAt: now },
      { id: "user-b", appId: "fitness", name: "Palestra", createdAt: now },
    ])
    .run();

  const cleanup = () => sqlite.close();
  cleanups.push(cleanup);
  return { sqlite, db, cleanup };
}

// Estratto fedele del CSV CREA (139 colonne, separatore virgola, valori reali + "tr" + virgola decimale + riga malformata)
function buildCreaSampleCsv(): string {
  const extraCols = Array.from({ length: 130 }, (_, i) => `extra_${i}`);
  const header = [
    "name",
    "category",
    "food_code",
    "portion",
    "energy_kcal",
    "proteins",
    "lipids",
    "available_carbohydrates",
    "total_fiber",
    ...extraCols,
  ].join(",");

  const pad = Array.from({ length: 130 }, () => "0").join(",");
  const rows = [
    `"Pollo, petto, crudo","Carni fresche",106500,100,100,"23,3","0,8",0,0,${pad}`,
    `"Pollo, petto, cotto, in padella","Carni fresche",106506,75,129,"30,2","0,9",0,0,${pad}`,
    `"Uova di gallina, albume","Uova",182010,35,43,"10,7",tr,tr,0,${pad}`,
    `"Olio di oliva extra vergine","Oli e grassi",009210,10,899,0,"99,9",0,0,${pad}`,
    `"Latte di vacca, pastorizzato, parzialmente scremato","Latte e yogurt",135020,125,46,"3,5","1,5","5,0",0,${pad}`,
    `"Ricotta di vacca","Formaggi e latticini",166820,100,146,"8,8","10,9","3,5",0,${pad}`,
    `"Pomodori, da insalata, freschi","Verdure e ortaggi",006600,200,19,"1,2","0,2","2,8","1,0",${pad}`,
    `"Fragole, fresche","Frutta",007730,150,30,"0,9","0,4","5,3","1,6",${pad}`,
    `"Riga corrotta senza macro","Prodotti vari",999999,100,N/D,"1,0","1,0","1,0",0,${pad}`,
  ];

  return [header, ...rows].join("\n");
}

const REAL_OFF_PASTA_PAYLOAD: OffProductResponse = {
  code: "8076800195057",
  status: 1,
  status_verbose: "product found",
  product: {
    code: "8076800195057",
    product_name: "Spaghetti Nº5",
    product_name_it: "Spaghetti n.5",
    brands: "Barilla",
    categories: "Cereals and their products, Pastas, Dry durum wheat pasta",
    quantity: "500 g",
    product_quantity_unit: "g",
    serving_quantity: 85,
    serving_size: "1 serving (85 g)",
    nutriments: {
      "energy-kcal_100g": 359,
      "energy-kj_100g": 1521,
      proteins_100g: 13,
      carbohydrates_100g: 71,
      fat_100g: 2,
      fiber_100g: 3,
    },
  },
};

describe("foods seed, CREA parser & OpenFoodFacts cache (ticket 026)", () => {
  test("seed:base popola 65 alimenti USDA CC0 in italiano ed e' idempotente", () => {
    const { db } = createMigratedTestDb();

    const first = seedBaseFoods(db);
    expect(first.imported).toBe(65);
    expect(first.skipped).toBe(0);

    const second = seedBaseFoods(db);
    expect(second.imported).toBe(65);

    const usdaRows = db
      .select()
      .from(fitnessSchema.foods)
      .where(eq(fitnessSchema.foods.source, "usda"))
      .all();
    expect(usdaRows).toHaveLength(65);
    expect(usdaRows.every((r) => r.instanceId === null)).toBe(true);

    const oliveOil = usdaRows.find((r) => r.externalCode === "usda:171413");
    expect(oliveOil?.displayUnit).toBe("ml");
    expect(oliveOil?.densityGPerMl).toBe(0.915);

    const tomatoes = usdaRows.find((r) => r.externalCode === "usda:170457");
    expect(tomatoes?.seasonMonthsJson).toBe("[6,7,8,9]");
  });

  test("parseCreaCsv normalizza 'tr' -> 0, virgole decimali, scarta non-numerici e distingue crudo/cotto", () => {
    const csv = buildCreaSampleCsv();
    const { rows, summary } = parseCreaCsv(csv);

    expect(summary.totalRows).toBe(9);
    expect(summary.imported).toBe(8);
    expect(summary.skipped).toBe(1);
    expect(summary.skipReasons).toEqual({ non_numeric_energy_kcal: 1 });
    expect(summary.trNormalized).toBe(2);

    // Nessun NaN
    for (const r of rows) {
      expect(Number.isFinite(r.kcalPer100g)).toBe(true);
      expect(Number.isFinite(r.proteinPer100g)).toBe(true);
      expect(Number.isFinite(r.carbsPer100g)).toBe(true);
      expect(Number.isFinite(r.fatPer100g)).toBe(true);
      expect(Number.isFinite(r.fiberPer100g)).toBe(true);
    }

    // Pollo petto crudo vs cotto: due righe con macro diversi
    const polloCrudo = rows.find((r) => r.externalCode === "106500");
    const polloCotto = rows.find((r) => r.externalCode === "106506");
    expect(polloCrudo?.name).toBe("Pollo, petto, crudo");
    expect(polloCrudo?.prepState).toBe("raw");
    expect(polloCrudo?.kcalPer100g).toBe(100);
    expect(polloCrudo?.proteinPer100g).toBe(23.3);

    expect(polloCotto?.name).toBe("Pollo, petto, cotto, in padella");
    expect(polloCotto?.prepState).toBe("cooked");
    expect(polloCotto?.kcalPer100g).toBe(129);
    expect(polloCotto?.proteinPer100g).toBe(30.2);

    // Albume con "tr" -> 0
    const albume = rows.find((r) => r.externalCode === "182010");
    expect(albume?.fatPer100g).toBe(0);
    expect(albume?.carbsPer100g).toBe(0);

    // Liquidi (ml + densita') e stagionalita'
    const olio = rows.find((r) => r.externalCode === "009210");
    expect(olio?.displayUnit).toBe("ml");
    expect(olio?.densityGPerMl).toBe(0.915);

    const latte = rows.find((r) => r.externalCode === "135020");
    expect(latte?.displayUnit).toBe("ml");
    expect(latte?.densityGPerMl).toBe(1.03);

    const fragole = rows.find((r) => r.externalCode === "007730");
    expect(fragole?.seasonMonthsJson).toBe("[4,5,6]");
  });

  test("seed CREA reale (o --file) e' idempotente e privo di NaN", async () => {
    const { db } = createMigratedTestDb();
    const candidateRealCsv =
      process.env.CREA_CSV_PATH ||
      path.join(os.tmpdir(), "crea-kaggle", "crea_food_composition_tables.csv");

    if (fs.existsSync(candidateRealCsv)) {
      const s1 = await seedCreaFoods({ filePath: candidateRealCsv, db });
      const s2 = await seedCreaFoods({ filePath: candidateRealCsv, db });

      expect(s1.imported).toBe(900);
      expect(s1.skipped).toBe(0);
      expect(s2.imported).toBe(900);

      const allCrea = db
        .select()
        .from(fitnessSchema.foods)
        .where(eq(fitnessSchema.foods.source, "crea"))
        .all();
      expect(allCrea).toHaveLength(900);

      for (const row of allCrea) {
        expect(Number.isFinite(row.kcalPer100g)).toBe(true);
        expect(Number.isFinite(row.proteinPer100g)).toBe(true);
        expect(Number.isFinite(row.carbsPer100g)).toBe(true);
        expect(Number.isFinite(row.fatPer100g)).toBe(true);
      }

      const rawChicken = allCrea.find((r) => r.externalCode === "106500");
      const cookedChicken = allCrea.find((r) => r.externalCode === "106506");
      expect(rawChicken?.prepState).toBe("raw");
      expect(cookedChicken?.prepState).toBe("cooked");
      expect(rawChicken?.kcalPer100g).not.toBe(cookedChicken?.kcalPer100g);
    } else {
      // Verifica idempotenza anche senza file locale scaricato
      const csv = buildCreaSampleCsv();
      const s1 = importCreaCsv(csv, db);
      const s2 = importCreaCsv(csv, db);
      expect(s1.imported).toBe(8);
      expect(s2.imported).toBe(8);

      const allCrea = db
        .select()
        .from(fitnessSchema.foods)
        .where(eq(fitnessSchema.foods.source, "crea"))
        .all();
      expect(allCrea).toHaveLength(8);
    }

    // Verifica loader --file con CSV temporaneo
    const tmpFile = path.join(os.tmpdir(), `crea-sample-${Date.now()}.csv`);
    fs.writeFileSync(tmpFile, buildCreaSampleCsv(), "utf8");
    cleanups.push(() => {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    });
    const loaded = await loadCreaCsvText({ filePath: tmpFile });
    expect(loaded).toContain("106500");
  });

  test("getByBarcode salva fixture OFF reale, riusa cache entro 30gg (0 chiamate) e aggiorna dopo 30gg", async () => {
    const { db } = createMigratedTestDb();
    let currentTime = new Date("2026-12-01T10:00:00Z");
    let fetchCalls = 0;
    let capturedUserAgent = "";

    const service = createFoodSourcesService({
      db,
      now: () => currentTime,
      userAgent: "FuegoLAB-Test/1.0",
      rateLimiter: new SlidingWindowRateLimiter({
        maxRequests: 15,
        windowMs: 60_000,
        now: () => currentTime.getTime(),
      }),
      fetchImpl: async (_input, init) => {
        fetchCalls++;
        const headers = new Headers(init?.headers);
        capturedUserAgent = headers.get("User-Agent") ?? "";
        return new Response(JSON.stringify(REAL_OFF_PASTA_PAYLOAD), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    // 1. Prima chiamata -> rete + salvataggio
    const first = await service.getByBarcode("8076800195057");
    expect(fetchCalls).toBe(1);
    expect(capturedUserAgent).toBe("FuegoLAB-Test/1.0");
    expect(first).not.toBeNull();
    expect(first?.source).toBe("openfoodfacts");
    expect(first?.externalCode).toBe("8076800195057");
    expect(first?.name).toBe("Spaghetti n.5 (Barilla)");
    expect(first?.kcalPer100g).toBe(359);
    expect(first?.proteinPer100g).toBe(13);
    expect(first?.carbsPer100g).toBe(71);
    expect(first?.fatPer100g).toBe(2);
    expect(first?.fiberPer100g).toBe(3);
    expect(first?.defaultPortionG).toBe(85);
    expect(first?.fetchedAt?.getTime()).toBe(currentTime.getTime());

    // 2. Seconda chiamata dopo 10 giorni -> cache hit, 0 chiamate di rete
    currentTime = new Date("2026-12-11T10:00:00Z");
    const second = await service.getByBarcode("8076800195057");
    expect(fetchCalls).toBe(1);
    expect(second?.id).toBe(first?.id);

    // 3. Terza chiamata dopo 31 giorni -> TTL scaduto, refresh di rete
    currentTime = new Date("2027-01-02T10:00:00Z");
    const third = await service.getByBarcode("8076800195057");
    expect(fetchCalls).toBe(2);
    expect(third?.fetchedAt?.getTime()).toBe(currentTime.getTime());
  });

  test("getByBarcode e upsertFromOff scartano prodotti con macro incompleti", async () => {
    const { db } = createMigratedTestDb();
    let fetchCalls = 0;

    const incompletePayload: OffProductResponse = {
      code: "2224104001857",
      status: 1,
      product: {
        code: "2224104001857",
        product_name_it: "Ricotta vaccina senza macro",
        nutriments: {
          "energy-kcal_100g": null,
          proteins_100g: null,
          carbohydrates_100g: 3,
          fat_100g: 10,
        },
      },
    };

    const service = createFoodSourcesService({
      db,
      fetchImpl: async () => {
        fetchCalls++;
        return new Response(JSON.stringify(incompletePayload), { status: 200 });
      },
    });

    const result = await service.getByBarcode("2224104001857");
    expect(fetchCalls).toBe(1);
    expect(result).toBeNull();

    const directUpsert = service.upsertFromOff({
      code: "2015898001143",
      product_name: "Prodotto senza proteine",
      nutriments: {
        "energy-kcal_100g": 200,
        carbohydrates_100g: 20,
        fat_100g: 10,
      },
    });
    expect(directUpsert).toBeNull();

    const savedOff = db
      .select()
      .from(fitnessSchema.foods)
      .where(eq(fitnessSchema.foods.source, "openfoodfacts"))
      .all();
    expect(savedOff).toHaveLength(0);
  });

  test("getByBarcode rispetta il throttle <= 15 req/min e il timeout 5s", async () => {
    const { db } = createMigratedTestDb();
    const fixedNow = new Date("2026-12-09T12:00:00Z");
    let fetchCount = 0;

    const service = createFoodSourcesService({
      db,
      now: () => fixedNow,
      rateLimiter: new SlidingWindowRateLimiter({
        maxRequests: 15,
        windowMs: 60_000,
        now: () => fixedNow.getTime(),
      }),
      fetchImpl: async () => {
        fetchCount++;
        return new Response(JSON.stringify({ status: 0 }), { status: 404 });
      },
    });

    for (let i = 0; i < 15; i++) {
      const code = `80000000000${String(i).padStart(2, "0")}`;
      expect(await service.getByBarcode(code)).toBeNull();
    }
    expect(fetchCount).toBe(15);

    await expect(service.getByBarcode("8000000000099")).rejects.toThrow(
      OpenFoodFactsError,
    );
    // La 16a chiamata non tocca la rete
    expect(fetchCount).toBe(15);

    // Verifica timeout con AbortSignal
    const slowService = createFoodSourcesService({
      db,
      timeoutMs: 25,
      rateLimiter: new SlidingWindowRateLimiter(),
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });

    await expect(slowService.getByBarcode("8076800195057")).rejects.toThrow(
      /Timeout OpenFoodFacts/,
    );
  });

  test("isolamento multi-utente: alimento custom di user-a non compare nella ricerca di user-b", () => {
    const { db } = createMigratedTestDb();
    importCreaCsv(buildCreaSampleCsv(), db);

    db.insert(fitnessSchema.foods)
      .values({
        id: "custom-a-1",
        instanceId: "user-a",
        source: "custom",
        externalCode: null,
        name: "Biscotto proteico segreto di A",
        category: "Dolci",
        kcalPer100g: 380,
        proteinPer100g: 28,
        carbsPer100g: 42,
        fatPer100g: 10,
      })
      .run();

    const service = createFoodSourcesService({ db });

    // Ricerca condivisa italiana
    const ricottaA = service.searchFoods({ query: "ricotta", instanceId: "user-a" });
    expect(ricottaA.some((f) => f.externalCode === "166820")).toBe(true);

    // Stopword italiane ("petto di pollo") trova sia crudo che cotto
    const polloA = service.searchFoods({
      query: "petto di pollo",
      instanceId: "user-a",
    });
    expect(polloA.map((f) => f.externalCode)).toContain("106500");
    expect(polloA.map((f) => f.externalCode)).toContain("106506");

    // Isolamento custom: visibile a user-a, invisibile a user-b e a query anonime
    const secretForA = service.searchFoods({
      query: "Biscotto proteico segreto",
      instanceId: "user-a",
    });
    const secretForB = service.searchFoods({
      query: "Biscotto proteico segreto",
      instanceId: "user-b",
    });
    const secretAnon = service.searchFoods({
      query: "Biscotto proteico segreto",
    });

    expect(secretForA).toHaveLength(1);
    expect(secretForA[0]?.id).toBe("custom-a-1");
    expect(secretForB).toHaveLength(0);
    expect(secretAnon).toHaveLength(0);

    // Ri-eseguire i seed non sovrascrive gli alimenti custom
    seedBaseFoods(db);
    importCreaCsv(buildCreaSampleCsv(), db);
    const customStillThere = db
      .select()
      .from(fitnessSchema.foods)
      .where(
        and(
          eq(fitnessSchema.foods.id, "custom-a-1"),
          eq(fitnessSchema.foods.instanceId, "user-a"),
        ),
      )
      .get();
    expect(customStillThere?.name).toBe("Biscotto proteico segreto di A");
  });
});
