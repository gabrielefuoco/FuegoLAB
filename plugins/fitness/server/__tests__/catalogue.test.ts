import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import { isAtwaterCoherent, mapOffProductToFood } from "../foodSources";
import * as fitnessSchema from "../schema";
import {
  ensureFoodCatalogue,
  hasBaseCatalogue,
} from "../seed/catalogue";
import type { FitnessDatabase } from "../seed/seedBase";

/**
 * Il catalogo alimenti (ticket 238): alla prima apertura di un'istanza senza alimenti base
 * si importa il CREA (o la base USDA se la rete manca), una volta sola anche con richieste
 * concorrenti; i prodotti OpenFoodFacts entrano in `foods` solo se i macro sono coerenti.
 */

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function createMigratedTestDb(): FitnessDatabase {
  const sqlite = new Database(":memory:");
  cleanups.push(() => sqlite.close());
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-a",
      name: "Utente A",
      email: "a@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(coreSchema.instances)
    .values({ id: "inst-a", appId: "fitness", name: "Palestra", createdAt: now })
    .run();
  return db;
}

/** Un estratto fedele del CSV CREA (9 righe, una malformata). */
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

function tempCreaCsv(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-crea-csv-"));
  const file = path.join(dir, "crea.csv");
  fs.writeFileSync(file, buildCreaSampleCsv(), "utf8");
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

describe("catalogo alimenti: prima apertura (ticket 238)", () => {
  test("senza alimenti base importa il CREA una volta sola", async () => {
    const db = createMigratedTestDb();
    expect(hasBaseCatalogue(db)).toBe(false);

    const first = await ensureFoodCatalogue({ db, filePath: tempCreaCsv() });
    expect(first.source).toBe("crea");
    expect(first.imported).toBe(8);
    expect(hasBaseCatalogue(db)).toBe(true);

    const creaRows = db
      .select()
      .from(fitnessSchema.foods)
      .where(eq(fitnessSchema.foods.source, "crea"))
      .all();
    expect(creaRows).toHaveLength(8);

    // Un secondo avvio non ri-importa (nessuna chiamata, nessuna riga nuova).
    const second = await ensureFoodCatalogue({ db, filePath: tempCreaCsv() });
    expect(second).toEqual({ source: "present", imported: 0 });
    expect(
      db.select().from(fitnessSchema.foods).all(),
    ).toHaveLength(8);
  });

  test("rete giù: ripiega sulla base USDA committata (65 voci)", async () => {
    const db = createMigratedTestDb();
    let calls = 0;
    const result = await ensureFoodCatalogue({
      db,
      timeoutMs: 50,
      fetchImpl: async () => {
        calls += 1;
        throw new Error("offline");
      },
    });
    expect(calls).toBe(1);
    expect(result.source).toBe("usda");
    expect(result.imported).toBe(65);
    expect(hasBaseCatalogue(db)).toBe(true);
    expect(
      db
        .select()
        .from(fitnessSchema.foods)
        .where(eq(fitnessSchema.foods.source, "usda"))
        .all(),
    ).toHaveLength(65);
  });

  test("chiamate concorrenti: una sola importazione (stessa promessa)", async () => {
    const db = createMigratedTestDb();
    let calls = 0;
    const slowOffline = async () => {
      calls += 1;
      await Bun.sleep(15);
      throw new Error("offline");
    };
    const [a, b] = await Promise.all([
      ensureFoodCatalogue({ db, timeoutMs: 50, fetchImpl: slowOffline }),
      ensureFoodCatalogue({ db, timeoutMs: 50, fetchImpl: slowOffline }),
    ]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    expect(a.source).toBe("usda");
  });

  test("un alimento custom non conta come catalogo base", async () => {
    const db = createMigratedTestDb();
    db.insert(fitnessSchema.foods)
      .values({
        id: "custom-1",
        instanceId: "inst-a",
        source: "custom",
        externalCode: null,
        name: "Biscotto proteico",
        category: "Dolci",
        kcalPer100g: 380,
        proteinPer100g: 28,
        carbsPer100g: 42,
        fatPer100g: 10,
      })
      .run();
    expect(hasBaseCatalogue(db)).toBe(false);

    const result = await ensureFoodCatalogue({
      db,
      timeoutMs: 50,
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(result.source).toBe("usda");
    // Il custom resta dov'è.
    expect(
      db
        .select()
        .from(fitnessSchema.foods)
        .where(eq(fitnessSchema.foods.id, "custom-1"))
        .get()?.name,
    ).toBe("Biscotto proteico");
  });
});

describe("OpenFoodFacts: coerenza dei macro (ticket 238)", () => {
  const product = (nutriments: Record<string, unknown>) => ({
    code: "8001129850509",
    product_name: "Pasta di semola",
    brands: "Test",
    categories: "Pasta",
    nutriments,
  });

  test("isAtwaterCoherent: kcal ≈ 4·P + 4·C + 9·G entro il 25% (o 25 kcal)", () => {
    expect(
      isAtwaterCoherent({ kcal: 359, proteinG: 13, carbsG: 71, fatG: 2 }),
    ).toBe(true);
    // Acque e prodotti a zero: la tolleranza minima li accetta.
    expect(isAtwaterCoherent({ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 })).toBe(true);
    expect(isAtwaterCoherent({ kcal: 20, proteinG: 0, carbsG: 0, fatG: 0 })).toBe(true);
    // Kcal di un'altra confezione (500 contro ~44 dai macro) → incoerente.
    expect(isAtwaterCoherent({ kcal: 500, proteinG: 1, carbsG: 1, fatG: 4 })).toBe(
      false,
    );
  });

  test("mapOffProductToFood scarta i prodotti incoerenti e accetta i coerenti", () => {
    const good = mapOffProductToFood(
      product({
        "energy-kcal_100g": 359,
        proteins_100g: 13,
        carbohydrates_100g: 71,
        fat_100g: 2,
      }),
    );
    expect(good?.kcalPer100g).toBe(359);

    const incoherent = mapOffProductToFood(
      product({
        "energy-kcal_100g": 600,
        proteins_100g: 2,
        carbohydrates_100g: 3,
        fat_100g: 1,
      }),
    );
    expect(incoherent).toBeNull();

    const missingMacros = mapOffProductToFood(
      product({
        "energy-kcal_100g": 200,
        carbohydrates_100g: 20,
        fat_100g: 10,
      }),
    );
    expect(missingMacros).toBeNull();
  });
});
