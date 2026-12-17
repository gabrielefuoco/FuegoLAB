import zlib from "node:zlib";
import { sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { foods } from "../schema";
import {
  inferLiquidProps,
  inferPrepState,
  parseCreaNumeric,
  type DisplayUnit,
  type PrepState,
} from "./foodMetadata";
import { formatSeasonMonthsJson } from "./seasonality";
import type { FitnessDatabase } from "./seedBase";

export const CREA_KAGGLE_ZIP_URL =
  "https://www.kaggle.com/api/v1/datasets/download/andreal2000/crea-food-composition-tables";

const REQUIRED_COLUMNS = [
  "name",
  "category",
  "food_code",
  "portion",
  "energy_kcal",
  "proteins",
  "lipids",
  "available_carbohydrates",
  "total_fiber",
] as const;

export interface CreaFoodRow {
  id: string;
  instanceId: null;
  source: "crea";
  externalCode: string;
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
  seasonMonthsJson: string | null;
  defaultPortionG: number;
  prepState: PrepState;
  densityGPerMl: number | null;
  displayUnit: DisplayUnit;
  fetchedAt: null;
}

export interface CreaParseSummary {
  totalRows: number;
  imported: number;
  skipped: number;
  skipReasons: Record<string, number>;
  trNormalized: number;
}

export interface CreaParseResult {
  rows: CreaFoodRow[];
  summary: CreaParseSummary;
}

/**
 * Parser CSV RFC-4180 (gestisce campi quotati, apici doppi escaped, CRLF/LF e BOM UTF-8).
 */
export function parseCsv(rawText: string): string[][] {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function recordSkip(reasons: Record<string, number>, reason: string): void {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

/**
 * Estrae `crea_food_composition_tables.csv` in memoria da un archivio ZIP
 * leggendo la Central Directory (con supporto ZIP64 extra field).
 */
export function extractCreaCsvFromZip(zipData: Uint8Array): string {
  const buf = Buffer.from(zipData.buffer, zipData.byteOffset, zipData.byteLength);
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Archivio ZIP non valido: End of Central Directory assente");
  }

  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Archivio ZIP corrotto: firma Central Directory non valida");
    }
    const method = buf.readUInt16LE(pos + 10);
    let compSize = buf.readUInt32LE(pos + 20);
    let uncompSize = buf.readUInt32LE(pos + 16); // only used if needed
    void uncompSize;
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    let lfhOffset = buf.readUInt32LE(pos + 42);

    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    const extra = buf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen);

    if (compSize === 0xffffffff || lfhOffset === 0xffffffff) {
      let ePos = 0;
      while (ePos + 4 <= extra.length) {
        const tag = extra.readUInt16LE(ePos);
        const size = extra.readUInt16LE(ePos + 2);
        if (tag === 0x0001) {
          let valPos = ePos + 4;
          const origUncomp = buf.readUInt32LE(pos + 24);
          if (origUncomp === 0xffffffff && valPos + 8 <= ePos + 4 + size) {
            valPos += 8;
          }
          if (compSize === 0xffffffff && valPos + 8 <= ePos + 4 + size) {
            compSize = Number(extra.readBigUInt64LE(valPos));
            valPos += 8;
          }
          if (lfhOffset === 0xffffffff && valPos + 8 <= ePos + 4 + size) {
            lfhOffset = Number(extra.readBigUInt64LE(valPos));
          }
          break;
        }
        ePos += 4 + size;
      }
    }

    if (name.endsWith("crea_food_composition_tables.csv")) {
      if (buf.readUInt32LE(lfhOffset) !== 0x04034b50) {
        throw new Error("Archivio ZIP corrotto: Local File Header non valido");
      }
      const lNameLen = buf.readUInt16LE(lfhOffset + 26);
      const lExtraLen = buf.readUInt16LE(lfhOffset + 28);
      const dataStart = lfhOffset + 30 + lNameLen + lExtraLen;
      const compressed =
        compSize === 0xffffffff
          ? buf.subarray(dataStart)
          : buf.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        return compressed.toString("utf8");
      }
      if (method === 8) {
        return zlib.inflateRawSync(compressed).toString("utf8");
      }
      throw new Error(`Metodo di compressione ZIP non supportato: ${method}`);
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error(
    "File crea_food_composition_tables.csv non trovato nell'archivio ZIP",
  );
}

/**
 * Parsa e normalizza il CSV CREA (900 righe x 139 colonne), estraendo solo le 9 colonne utili.
 */
export function parseCreaCsv(csvText: string): CreaParseResult {
  const parsed = parseCsv(csvText);
  if (parsed.length < 2) {
    throw new Error("CSV CREA vuoto o privo di righe dati");
  }

  const header = parsed[0]!.map((col) => col.trim());
  const colIndex = new Map<string, number>();
  for (const col of REQUIRED_COLUMNS) {
    const idx = header.indexOf(col);
    if (idx === -1) {
      throw new Error(`Colonna CREA obbligatoria mancante: ${col}`);
    }
    colIndex.set(col, idx);
  }

  const rows: CreaFoodRow[] = [];
  const skipReasons: Record<string, number> = {};
  let skipped = 0;
  let trNormalized = 0;

  const idxName = colIndex.get("name")!;
  const idxCat = colIndex.get("category")!;
  const idxCode = colIndex.get("food_code")!;
  const idxPortion = colIndex.get("portion")!;
  const idxKcal = colIndex.get("energy_kcal")!;
  const idxProt = colIndex.get("proteins")!;
  const idxFat = colIndex.get("lipids")!;
  const idxCarbs = colIndex.get("available_carbohydrates")!;
  const idxFiber = colIndex.get("total_fiber")!;

  for (let i = 1; i < parsed.length; i++) {
    const rawRow = parsed[i]!;
    const name = (rawRow[idxName] ?? "").trim();
    const category = (rawRow[idxCat] ?? "").trim();
    const foodCode = (rawRow[idxCode] ?? "").trim();

    if (!name || !category || !foodCode) {
      skipped++;
      recordSkip(skipReasons, "missing_identity");
      continue;
    }

    const numericCells: Array<[string, string | undefined]> = [
      ["portion", rawRow[idxPortion]],
      ["energy_kcal", rawRow[idxKcal]],
      ["proteins", rawRow[idxProt]],
      ["lipids", rawRow[idxFat]],
      ["available_carbohydrates", rawRow[idxCarbs]],
      ["total_fiber", rawRow[idxFiber]],
    ];

    for (const [, rawVal] of numericCells) {
      if (rawVal?.trim().toLowerCase() === "tr") {
        trNormalized++;
      }
    }

    const defaultPortionG = parseCreaNumeric(rawRow[idxPortion]);
    const kcalPer100g = parseCreaNumeric(rawRow[idxKcal]);
    const proteinPer100g = parseCreaNumeric(rawRow[idxProt]);
    const fatPer100g = parseCreaNumeric(rawRow[idxFat]);
    const carbsPer100g = parseCreaNumeric(rawRow[idxCarbs]);
    const fiberPer100g = parseCreaNumeric(rawRow[idxFiber]);

    const invalidCol =
      defaultPortionG == null || defaultPortionG <= 0
        ? "portion"
        : kcalPer100g == null
          ? "energy_kcal"
          : proteinPer100g == null
            ? "proteins"
            : fatPer100g == null
              ? "lipids"
              : carbsPer100g == null
                ? "available_carbohydrates"
                : fiberPer100g == null
                  ? "total_fiber"
                  : null;

    if (invalidCol) {
      skipped++;
      recordSkip(skipReasons, `non_numeric_${invalidCol}`);
      continue;
    }

    const liquid = inferLiquidProps(name, category);
    rows.push({
      id: `crea-${foodCode}`,
      instanceId: null,
      source: "crea",
      externalCode: foodCode,
      name,
      category,
      kcalPer100g: kcalPer100g!,
      proteinPer100g: proteinPer100g!,
      carbsPer100g: carbsPer100g!,
      fatPer100g: fatPer100g!,
      fiberPer100g: fiberPer100g!,
      seasonMonthsJson: formatSeasonMonthsJson(name, category),
      defaultPortionG: defaultPortionG!,
      prepState: inferPrepState(name, category),
      densityGPerMl: liquid.densityGPerMl,
      displayUnit: liquid.displayUnit,
      fetchedAt: null,
    });
  }

  return {
    rows,
    summary: {
      totalRows: parsed.length - 1,
      imported: rows.length,
      skipped,
      skipReasons,
      trNormalized,
    },
  };
}

/**
 * Importa il CSV CREA in `foods` in modo idempotente (upsert su uniqueIndex(source, externalCode)).
 */
export function importCreaCsv(
  csvText: string,
  db: FitnessDatabase = defaultDb,
): CreaParseSummary {
  const { rows, summary } = parseCreaCsv(csvText);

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

  return summary;
}
