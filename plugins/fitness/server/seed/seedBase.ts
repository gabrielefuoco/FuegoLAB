import { sql } from "drizzle-orm";
import { db as defaultDb, useLegacyDefaultDb } from "@core/db/client";
import { foods } from "../schema";
import { buildUsdaFoodInsertRows } from "./usdaBaseFoods";

export type FitnessDatabase = typeof defaultDb;

export interface SeedSummary {
  totalRows: number;
  imported: number;
  skipped: number;
  skipReasons: Record<string, number>;
}

/**
 * Carica il seed base committato (USDA FoodData Central CC0, tradotto in italiano).
 * Idempotente su uniqueIndex(source, externalCode); non tocca mai righe CREA/OFF/custom.
 */
export function seedBaseFoods(db: FitnessDatabase = defaultDb): SeedSummary {
  const rows = buildUsdaFoodInsertRows();

  db.transaction((tx) => {
    for (const row of rows) {
      tx.insert(foods)
        .values(row)
        .onConflictDoUpdate({
          target: [foods.source, foods.externalCode],
          set: {
            instanceId: sql`excluded.instance_id`,
            name: sql`excluded.name`,
            category: sql`excluded.category`,
            kcalPer100g: sql`excluded.kcal_per_100g`,
            proteinPer100g: sql`excluded.protein_per_100g`,
            carbsPer100g: sql`excluded.carbs_per_100g`,
            fatPer100g: sql`excluded.fat_per_100g`,
            fiberPer100g: sql`excluded.fiber_per_100g`,
            seasonMonthsJson: sql`excluded.season_months_json`,
            defaultPortionG: sql`excluded.default_portion_g`,
            prepState: sql`excluded.prep_state`,
            densityGPerMl: sql`excluded.density_g_per_ml`,
            displayUnit: sql`excluded.display_unit`,
          },
        })
        .run();
    }
  });

  return {
    totalRows: rows.length,
    imported: rows.length,
    skipped: 0,
    skipReasons: {},
  };
}

if (import.meta.main) {
  // Nessun DB viene più aperto all'import: la CLI installa l'istanza da `DB_PATH`/`DATA_DIR`.
  useLegacyDefaultDb();
  const summary = seedBaseFoods();
  console.log(
    `[seed:base] Importati ${summary.imported} alimenti base USDA (CC0) su foods (scartati: ${summary.skipped}).`,
  );
}
