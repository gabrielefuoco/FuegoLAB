/**
 * Ricerca alimenti sopra la soglia di 5.000 righe (ticket 144).
 *
 * Sotto soglia il service resta sul `LIKE` di sempre: qui si verifica che i risultati siano
 * **equivalenti**. Sopra soglia si passa a FTS5 (`foods_fts`, migration 0006) e si verifica
 * che:
 *
 * - il piano di esecuzione non faccia full scan su `foods` (il numero che cambia fra i ~900
 *   alimenti CREA di oggi e i 50.000 di domani);
 * - accenti (`caffe` ↔ `Caffè`) e token parziali (`pom` → `Pomodori`) si trovino;
 * - la sottostringa interna (`ollo` → `Pollo`), che il prefisso FTS5 non copre, resti coperta
 *   dal completamento `LIKE`;
 * - trigger e isolamento multi-utente continuino a valere con l'indice attivo.
 */
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import {
  FTS5_ROW_THRESHOLD,
  fts5MatchExpression,
  fts5RankedIdsQuery,
  shouldUseFts5,
} from "@core/db/fts";
import * as coreSchema from "@core/db/schema";
import {
  createFoodSourcesService,
  type FoodRow,
  type SearchFoodsParams,
} from "../foodSources";
import * as fitnessSchema from "../schema";
import type { FitnessDatabase } from "../seed/seedBase";

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const FOODS_FTS = { ftsTable: "foods_fts", contentTable: "foods" } as const;

/** 5.001 righe: la soglia documentata in `docs/spec/09-soglie-sqlite.md` §2.1. */
const ABOVE_THRESHOLD_ROWS = 5001;

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface TestDb {
  sqlite: Database;
  db: FitnessDatabase;
}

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

  cleanups.push(() => sqlite.close());
  return { sqlite, db };
}

const BASE_NAMES = [
  "Pomodori maturi",
  "Caffè espresso",
  "Olio d'oliva extravergine",
  "Pollo, petto",
  "Riso bianco",
  "Ricotta di vacca",
  "Pane integrale",
  "Zucchine",
  "Melanzane",
  "Fagioli borlotti",
];

function syntheticFoods(start: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const row = start + index;
    return {
      id: `food-${row}`,
      instanceId: null,
      source: "crea" as const,
      externalCode: `crea-${row}`,
      name: `${BASE_NAMES[row % BASE_NAMES.length]!} ${row}`,
      category: row % 3 === 0 ? "Cereali" : "Ortofrutta",
      kcalPer100g: 100,
      proteinPer100g: 1,
      carbsPer100g: 2,
      fatPer100g: 3,
    };
  });
}

/** Inserisce `count` alimenti a partire da `start`, in transazioni da 500 (~300 ms / 5.000). */
function insertSyntheticFoods(
  db: FitnessDatabase,
  start: number,
  count: number,
): void {
  const batchSize = 500;
  db.transaction((tx) => {
    for (let offset = 0; offset < count; offset += batchSize) {
      tx.insert(fitnessSchema.foods)
        .values(syntheticFoods(start + offset, Math.min(batchSize, count - offset)))
        .run();
    }
  });
}

/** DB con `count` alimenti sintetici sopra/sotto la soglia. */
function createDbWithFoods(count: number): TestDb {
  const harness = createMigratedTestDb();
  insertSyntheticFoods(harness.db, 0, count);
  return harness;
}

function search(db: FitnessDatabase, params: SearchFoodsParams): FoodRow[] {
  return createFoodSourcesService({ db }).searchFoods(params);
}

function ids(rows: FoodRow[]): string[] {
  return rows.map((row) => row.id);
}

function explain(db: FitnessDatabase, query: unknown): string[] {
  return db
    .all<{ detail: string }>(sql`EXPLAIN QUERY PLAN ${query}`)
    .map((row) => row.detail);
}

/** Rimuove la tabella virtuale e i trigger: il service deve ricadere sul LIKE storico. */
function disableFts(sqlite: Database): void {
  sqlite.exec(
    "DROP TRIGGER IF EXISTS `foods_fts_ai`; " +
      "DROP TRIGGER IF EXISTS `foods_fts_ad`; " +
      "DROP TRIGGER IF EXISTS `foods_fts_au`; " +
      "DROP TABLE IF EXISTS `foods_fts`;",
  );
}

describe("soglia di 5.000 alimenti", () => {
  test("la soglia documentata e' 5.000 righe; a 900 (CREA) FTS5 resta spento", () => {
    expect(FTS5_ROW_THRESHOLD).toBe(5000);

    const { db } = createDbWithFoods(900);
    expect(shouldUseFts5(db, FOODS_FTS)).toBe(false);
  });

  test("a 5.000 righe spento, a 5.001 acceso", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS - 1);
    expect(shouldUseFts5(db, FOODS_FTS)).toBe(false);

    insertSyntheticFoods(db, ABOVE_THRESHOLD_ROWS - 1, 1);
    expect(shouldUseFts5(db, FOODS_FTS)).toBe(true);
  });
});

describe("risultati prima/dopo la soglia", () => {
  test("sotto soglia: LIKE di sempre, stessi risultati di un filtro in memoria", () => {
    const { db } = createDbWithFoods(900);

    const results = search(db, { query: "pom", instanceId: "user-a", limit: 5 });

    expect(results.length).toBe(5);
    for (const row of results) {
      expect(row.name.toLowerCase()).toContain("pom");
      expect(row.instanceId).toBeNull();
    }
    // Ordinamento invariato: prefisso ("Pomodori ...") batte contenuto; a parità di
    // punteggio decide `localeCompare` (quindi "10" prima di "3", come prima del ticket).
    expect(results.map((row) => row.name).slice(0, 3)).toEqual([
      "Pomodori maturi 0",
      "Pomodori maturi 10",
      "Pomodori maturi 100",
    ]);
  });

  test("sopra soglia: FTS5 e LIKE restituiscono gli stessi alimenti", () => {
    const { db, sqlite } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);
    const queries: SearchFoodsParams[] = [
      { query: "ricotta di vacca 42", instanceId: "user-a", limit: 20 },
      { query: "pom", instanceId: "user-a", limit: 5 },
      { query: "finocchi", instanceId: "user-a", limit: 20 },
    ];

    const withFts = queries.map((params) => ids(search(db, params)));
    expect(withFts[0]!.length).toBeGreaterThan(0);

    // Stesso DB, stesso dati: senza la tabella virtuale il service ricade sul LIKE.
    disableFts(sqlite);
    const withoutFts = queries.map((params) => ids(search(db, params)));

    expect(withFts).toEqual(withoutFts);
  });

  test("il limite e' rispettato e non ci sono duplicati", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    const results = search(db, { query: "riso", instanceId: "user-a", limit: 7 });

    expect(results).toHaveLength(7);
    expect(new Set(ids(results)).size).toBe(7);
  });
});

describe("piano di esecuzione", () => {
  test("sopra soglia la ricerca FTS5 non fa full scan su foods (il LIKE si')", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    const ftsPlan = explain(
      db,
      fts5RankedIdsQuery({
        ...FOODS_FTS,
        match: fts5MatchExpression(["pom"])!,
        limit: 100,
      }),
    );
    expect(ftsPlan.some((detail) => detail.includes("VIRTUAL TABLE"))).toBe(true);
    expect(
      ftsPlan.some((detail) =>
        detail.includes("SEARCH foods USING INTEGER PRIMARY KEY"),
      ),
    ).toBe(true);
    expect(ftsPlan.filter((detail) => /SCAN foods\b/.test(detail))).toEqual([]);

    // Baseline documentata: `LIKE '%token%'` non può usare l'indice ed è uno scan completo.
    const likePlan = explain(
      db,
      sql`SELECT COUNT(*) FROM foods WHERE lower(name) LIKE ${"%pom%"}`,
    );
    expect(likePlan.some((detail) => /SCAN foods\b/.test(detail))).toBe(true);
  });
});

describe("accenti e token parziali sui dati CREA", () => {
  test("caffe trova Caffè e viceversa (remove_diacritics 2)", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    for (const query of ["caffe", "caffè", "CAFFÈ"]) {
      const results = search(db, { query, instanceId: "user-a", limit: 3 });
      expect(results.length).toBe(3);
      for (const row of results) {
        expect(row.name.toLowerCase()).toContain("caff");
      }
    }
  });

  test("i prefissi trovano il token intero, le sottostringhe interne le copre il LIKE", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    for (const query of ["pom", "pomo", "pomodor", "pomodori"]) {
      const results = search(db, { query, instanceId: "user-a", limit: 3 });
      expect(results.map((row) => row.name)).toEqual([
        "Pomodori maturi 0",
        "Pomodori maturi 10",
        "Pomodori maturi 100",
      ]);
    }

    // "ollo": nessun prefisso FTS5, ma il completamento LIKE trova "Pollo, petto".
    const substring = search(db, { query: "ollo", instanceId: "user-a", limit: 2 });
    expect(substring.length).toBe(2);
    for (const row of substring) {
      expect(row.name.toLowerCase()).toContain("pollo");
    }
  });
});

describe("indice attivo e dati vivi", () => {
  test("insert/update/delete passano dall'indice senza ricostruirlo", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    db.insert(fitnessSchema.foods)
      .values({
        id: "custom-finocchi",
        instanceId: "user-a",
        source: "custom",
        name: "Finocchi gratinati fatti in casa",
        category: "Ortofrutta",
        kcalPer100g: 45,
        proteinPer100g: 1.2,
        carbsPer100g: 5,
        fatPer100g: 2,
      })
      .run();
    expect(ids(search(db, { query: "finocchi", instanceId: "user-a" }))).toEqual([
      "custom-finocchi",
    ]);

    db.run(
      sql`UPDATE foods SET name = 'Sedano gratinato fatto in casa' WHERE id = ${"custom-finocchi"}`,
    );
    expect(search(db, { query: "finocchi", instanceId: "user-a" })).toEqual([]);
    expect(ids(search(db, { query: "sedano", instanceId: "user-a" }))).toEqual([
      "custom-finocchi",
    ]);

    db.run(sql`DELETE FROM foods WHERE id = ${"custom-finocchi"}`);
    expect(search(db, { query: "sedano", instanceId: "user-a" })).toEqual([]);
  });

  test("sopra soglia l'isolamento multi-utente vale ancora", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    db.insert(fitnessSchema.foods)
      .values({
        id: "secret-a",
        instanceId: "user-a",
        source: "custom",
        name: "Segreto di Alice al pistacchio",
        category: "Dolci",
        kcalPer100g: 400,
        proteinPer100g: 5,
        carbsPer100g: 40,
        fatPer100g: 20,
      })
      .run();

    expect(
      ids(search(db, { query: "pistacchio", instanceId: "user-a" })),
    ).toEqual(["secret-a"]);
    expect(search(db, { query: "pistacchio", instanceId: "user-b" })).toEqual([]);
    expect(search(db, { query: "pistacchio" })).toEqual([]);
  });

  test("i filtri del servizio (categoria, preparazione, esclusi) restano validi sopra soglia", () => {
    const { db } = createDbWithFoods(ABOVE_THRESHOLD_ROWS);

    const cereali = search(db, {
      query: "pom",
      instanceId: "user-a",
      category: "Cereali",
      limit: 5,
    });
    expect(cereali.length).toBeGreaterThan(0);
    for (const row of cereali) expect(row.category).toBe("Cereali");

    const excluded = search(db, {
      query: "pom",
      instanceId: "user-a",
      excludeFoodIds: ["food-0"],
      excludeKeywords: ["maturi 3"],
      limit: 3,
    });
    expect(ids(excluded)).not.toContain("food-0");
    for (const row of excluded) expect(row.name).not.toContain("maturi 3");
  });
});
