import { and, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { foods } from "../schema";
import { seedBaseFoods, type FitnessDatabase } from "./seedBase";
import { seedCreaFoods, type FetchLike } from "./seedCrea";

/**
 * Il **catalogo alimenti** alla prima apertura (mappa 12, ticket 238): se `foods` non ha
 * righe base (CREA o USDA, globali), si importa il CREA eTCA 2019 (900 alimenti italiani);
 * se la rete manca o il download fallisce, si semina la base USDA committata (126 voci
 * CC0). Un secondo avvio non ri-importa: la presenza di una riga base basta.
 *
 * - **una sola importazione alla volta** per db: le chiamate concorrenti condividono la
 *   stessa promessa (`WeakMap`), e gli upsert di `importCreaCsv`/`seedBaseFoods` sono
 *   comunque idempotenti su `(source, external_code)`;
 * - **best-effort**: chi chiama non aspetta (vedi `mountRoutes` in `../index.ts`); un
 *   errore di rete non diventa un errore della richiesta.
 */

/** Timeout del download CREA: oltre, si ripiega sulla base USDA. */
export const CATALOGUE_IMPORT_TIMEOUT_MS = 30_000;

export type CatalogueSource = "present" | "crea" | "usda";

export interface EnsureFoodCatalogueResult {
  /** `present` = c'era già; `crea` = importato il CREA; `usda` = ripiego sulla base. */
  source: CatalogueSource;
  imported: number;
}

export interface EnsureFoodCatalogueOptions {
  db?: FitnessDatabase;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Override per i test (file locale o URL diverso da quello CREA). */
  url?: string;
  filePath?: string;
}

const inFlight = new WeakMap<object, Promise<EnsureFoodCatalogueResult>>();

/** C'è già almeno una riga base globale (CREA o USDA)? */
export function hasBaseCatalogue(db: FitnessDatabase = defaultDb): boolean {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(foods)
    .where(
      and(isNull(foods.instanceId), inArray(foods.source, ["crea", "usda"])),
    )
    .get();
  return (row?.count ?? 0) > 0;
}

async function importCatalogue(
  db: FitnessDatabase,
  options: EnsureFoodCatalogueOptions,
): Promise<EnsureFoodCatalogueResult> {
  if (hasBaseCatalogue(db)) return { source: "present", imported: 0 };

  try {
    const summary = await seedCreaFoods({
      db,
      timeoutMs: options.timeoutMs ?? CATALOGUE_IMPORT_TIMEOUT_MS,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.url ? { url: options.url } : {}),
      ...(options.filePath ? { filePath: options.filePath } : {}),
    });
    if (summary.imported > 0) return { source: "crea", imported: summary.imported };
  } catch {
    // Rete giù, dataset cambiato, CSV inatteso: si ripiega sulla base committata.
  }

  const base = seedBaseFoods(db);
  return { source: "usda", imported: base.imported };
}

/**
 * Garantisce il catalogo base (CREA, con ripiego USDA). Idempotente; le chiamate
 * concorrenti sullo stesso db attendono la stessa importazione.
 */
export function ensureFoodCatalogue(
  options: EnsureFoodCatalogueOptions = {},
): Promise<EnsureFoodCatalogueResult> {
  const db = options.db ?? defaultDb;
  const running = inFlight.get(db);
  if (running) return running;

  const promise = importCatalogue(db, options).finally(() => {
    inFlight.delete(db);
  });
  inFlight.set(db, promise);
  return promise;
}
