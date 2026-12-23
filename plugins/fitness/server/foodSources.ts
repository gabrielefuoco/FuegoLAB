import {
  and,
  eq,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import {
  fts5MatchExpression,
  fts5RankedIds,
  shouldUseFts5,
} from "@core/db/fts";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { foods } from "./schema";
import { inferLiquidProps, inferPrepState } from "./seed/foodMetadata";
import { formatSeasonMonthsJson } from "./seed/seasonality";
import type { FitnessDatabase } from "./seed/seedBase";

export type FoodRow = typeof foods.$inferSelect;

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export const OFF_PRODUCT_BASE_URL =
  "https://world.openfoodfacts.org/api/v2/product";
export const OFF_DEFAULT_USER_AGENT =
  "FuegoLAB-Fitness/0.1 (+https://github.com/fuegolab)";
export const OFF_DEFAULT_TIMEOUT_MS = 5000;
export const OFF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 giorni
export const OFF_MAX_REQUESTS_PER_MINUTE = 15;
export const OFF_RATE_WINDOW_MS = 60_000;

export type OpenFoodFactsErrorCode =
  | "INVALID_BARCODE"
  | "INVALID_USER_AGENT"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "UPSTREAM_ERROR";

export class OpenFoodFactsError extends Error {
  readonly code: OpenFoodFactsErrorCode;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    code: OpenFoodFactsErrorCode,
    message: string,
    options?: { status?: number; retryAfterMs?: number },
  ) {
    super(message);
    this.name = "OpenFoodFactsError";
    this.code = code;
    this.status = options?.status;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

export interface OffNutriments {
  "energy-kcal_100g"?: unknown;
  "energy-kj_100g"?: unknown;
  energy_100g?: unknown;
  energy_unit?: unknown;
  proteins_100g?: unknown;
  carbohydrates_100g?: unknown;
  fat_100g?: unknown;
  fiber_100g?: unknown;
  [key: string]: unknown;
}

export interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_it?: string;
  brands?: string;
  categories?: string;
  quantity?: string;
  product_quantity_unit?: string;
  serving_quantity?: unknown;
  serving_size?: string;
  nutriments?: OffNutriments;
}

export interface OffProductResponse {
  code?: string;
  status?: number;
  status_verbose?: string;
  product?: OffProduct;
}

export interface SearchFoodsParams {
  query: string;
  instanceId?: string | null;
  limit?: number;
  category?: string;
  prepState?: "raw" | "cooked";
  excludeFoodIds?: string[];
  excludeKeywords?: string[];
}

export interface SlidingWindowRateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Rate limiter a finestra scorrevole (default: max 15 req/minuto per OpenFoodFacts).
 */
export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: SlidingWindowRateLimiterOptions = {}) {
    this.maxRequests = options.maxRequests ?? OFF_MAX_REQUESTS_PER_MINUTE;
    this.windowMs = options.windowMs ?? OFF_RATE_WINDOW_MS;
    this.maxWaitMs = options.maxWaitMs ?? 0;
    this.now = options.now ?? (() => Date.now());
    this.sleep =
      options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async acquire(): Promise<void> {
    while (true) {
      const current = this.now();
      while (
        this.timestamps.length > 0 &&
        current - this.timestamps[0]! >= this.windowMs
      ) {
        this.timestamps.shift();
      }

      if (this.timestamps.length < this.maxRequests) {
        this.timestamps.push(current);
        return;
      }

      const waitMs = Math.max(1, this.windowMs - (current - this.timestamps[0]!));
      if (waitMs > this.maxWaitMs) {
        throw new OpenFoodFactsError(
          "RATE_LIMITED",
          `Rate limit OpenFoodFacts (${this.maxRequests} req/${Math.round(this.windowMs / 1000)}s) superato`,
          { status: 429, retryAfterMs: waitMs },
        );
      }

      await this.sleep(waitMs);
    }
  }

  reset(): void {
    this.timestamps.length = 0;
  }
}

export interface FoodSourcesDeps {
  db?: FitnessDatabase;
  fetchImpl?: FetchLike;
  now?: () => Date;
  timeoutMs?: number;
  userAgent?: string;
  rateLimiter?: SlidingWindowRateLimiter;
}

const defaultRateLimiter = new SlidingWindowRateLimiter();

/**
 * Tabella virtuale FTS5 degli alimenti: creata dalla migration `0006_foods_fts.sql`
 * (`content='foods'`, trigger di sincronizzazione, tokenizer `unicode61 remove_diacritics 2`).
 * Il dialetto vive in `@core/db/fts`; qui si dice solo *quale* tabella indicizzare.
 */
const FOODS_FTS = {
  ftsTable: "foods_fts",
  contentTable: "foods",
  idColumn: "id",
} as const;

const ITALIAN_QUERY_STOPWORDS = new Set([
  "di",
  "del",
  "della",
  "dello",
  "dei",
  "delle",
  "degli",
  "da",
  "dal",
  "dalla",
  "al",
  "alla",
  "allo",
  "ai",
  "alle",
  "con",
  "in",
  "per",
  "a",
  "e",
]);

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function tokenizeSearchQuery(query: string): string[] {
  const rawTokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (rawTokens.length <= 1) return rawTokens;

  const filtered = rawTokens.filter((t) => !ITALIAN_QUERY_STOPWORDS.has(t));
  return filtered.length > 0 ? filtered : rawTokens;
}

function toFiniteNonNegative(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function extractServingPortionG(product: OffProduct): number {
  const sq = toFiniteNonNegative(product.serving_quantity);
  if (sq != null && sq > 0) return sq;
  if (product.serving_size) {
    const match = product.serving_size.match(/(\d+(?:[.,]\d+)?)\s*(?:g|ml)\b/i);
    if (match) {
      const parsed = Number(match[1]!.replace(",", "."));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return 100;
}

function extractOffKcalPer100g(nutriments: OffNutriments): number | null {
  const kcal = toFiniteNonNegative(nutriments["energy-kcal_100g"]);
  if (kcal != null) return kcal;

  const unit =
    typeof nutriments.energy_unit === "string"
      ? nutriments.energy_unit.trim().toLowerCase()
      : "";
  if (unit === "kcal") {
    const energy = toFiniteNonNegative(nutriments.energy_100g);
    if (energy != null) return energy;
  }

  const kj = toFiniteNonNegative(nutriments["energy-kj_100g"]);
  if (kj != null) {
    return Math.round((kj / 4.184) * 10) / 10;
  }

  return null;
}

function formatOffName(product: OffProduct): string | null {
  const baseName =
    (product.product_name_it ?? "").trim() ||
    (product.product_name ?? "").trim();
  if (!baseName) return null;

  const primaryBrand = (product.brands ?? "")
    .split(",")
    .map((b) => b.trim())
    .find(Boolean);

  if (
    primaryBrand &&
    !baseName.toLowerCase().includes(primaryBrand.toLowerCase())
  ) {
    return `${baseName} (${primaryBrand})`;
  }
  return baseName;
}

function extractOffCategory(product: OffProduct): string {
  const raw = (product.categories ?? "").trim();
  if (!raw) return "Confezionati";
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[parts.length - 1] ?? "Confezionati";
}

export type NewFoodInsert = typeof foods.$inferInsert;

/**
 * Coerenza di Atwater (ticket 238): `kcal ≈ 4·P + 4·C + 9·G`. Le righe OpenFoodFacts le
 * scrive la community: capita che i macro manchino o che le kcal siano di un'altra
 * confezione. Si accetta solo ció che sta in piedi — scarto entro il 25% (o 25 kcal, per i
 * prodotti quasi a zero) — cosí l'agente legge sempre una riga pulita.
 */
export const ATWATER_TOLERANCE_RATIO = 0.25;
export const ATWATER_TOLERANCE_MIN_KCAL = 25;

export function isAtwaterCoherent(input: {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}): boolean {
  const macroKcal = 4 * input.proteinG + 4 * input.carbsG + 9 * input.fatG;
  const tolerance = Math.max(
    ATWATER_TOLERANCE_MIN_KCAL,
    macroKcal * ATWATER_TOLERANCE_RATIO,
  );
  return Math.abs(input.kcal - macroKcal) <= tolerance;
}

/**
 * Converte un prodotto OpenFoodFacts in una riga `foods` pronta per l'upsert.
 * Ritorna `null` se mancano nome, barcode o macro essenziali (kcal, proteine, carboidrati, grassi).
 */
export function mapOffProductToFood(
  product: OffProduct,
  fallbackCode?: string,
  fetchedAt: Date = new Date(),
): NewFoodInsert | null {
  const code = (product.code ?? fallbackCode ?? "").trim();
  if (!code) return null;

  const name = formatOffName(product);
  if (!name) return null;

  const nutriments = product.nutriments;
  if (!nutriments) return null;

  const kcalPer100g = extractOffKcalPer100g(nutriments);
  const proteinPer100g = toFiniteNonNegative(nutriments.proteins_100g);
  const carbsPer100g = toFiniteNonNegative(nutriments.carbohydrates_100g);
  const fatPer100g = toFiniteNonNegative(nutriments.fat_100g);

  if (
    kcalPer100g == null ||
    proteinPer100g == null ||
    carbsPer100g == null ||
    fatPer100g == null
  ) {
    return null;
  }
  if (
    !isAtwaterCoherent({
      kcal: kcalPer100g,
      proteinG: proteinPer100g,
      carbsG: carbsPer100g,
      fatG: fatPer100g,
    })
  ) {
    return null;
  }

  const fiberPer100g = toFiniteNonNegative(nutriments.fiber_100g) ?? 0;
  const category = extractOffCategory(product);
  const liquid = inferLiquidProps(name, category);
  const isDeclaredMl =
    product.product_quantity_unit?.toLowerCase() === "ml" ||
    /\b\d+(?:[.,]\d+)?\s*ml\b/i.test(product.quantity ?? "");

  const displayUnit =
    liquid.displayUnit === "ml" || isDeclaredMl ? "ml" : "g";
  const densityGPerMl =
    displayUnit === "ml" ? (liquid.densityGPerMl ?? 1.0) : null;

  return {
    id: `off-${code}`,
    instanceId: null,
    source: "openfoodfacts",
    externalCode: code,
    name,
    category,
    kcalPer100g,
    proteinPer100g,
    carbsPer100g,
    fatPer100g,
    fiberPer100g,
    seasonMonthsJson: formatSeasonMonthsJson(name, category),
    defaultPortionG: extractServingPortionG(product),
    prepState: inferPrepState(name, category),
    densityGPerMl,
    displayUnit,
    fetchedAt,
  };
}

function scoreLocalFoodMatch(
  row: FoodRow,
  normalizedQuery: string,
  tokens: string[],
): number {
  const normName = row.name.toLowerCase();
  let score = 0;

  if (normName === normalizedQuery) score += 100;
  else if (normName.startsWith(normalizedQuery)) score += 60;
  else if (tokens.every((t) => normName.includes(t))) score += 30;

  if (row.source === "custom") score += 20;
  else if (row.source === "crea") score += 15;
  else if (row.source === "usda") score += 10;

  // Preferisci nomi piu' concisi a parita' di punteggio
  score -= Math.min(25, Math.floor(row.name.length / 4));
  return score;
}

export function createFoodSourcesService(deps: FoodSourcesDeps = {}) {
  let db = deps.db ?? defaultDb;

  /**
   * Esegue `fn` con tutte le query del service indirizzate sulla transazione HITL `tx`.
   * `fn` è rigorosamente sincrona: il `finally` ripristina sempre il db.
   */
  function withTx<T>(tx: HitlTransaction, fn: () => T): T {
    const previous = db;
    db = tx as unknown as FitnessDatabase;
    try {
      return fn();
    } finally {
      db = previous;
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? OFF_DEFAULT_TIMEOUT_MS;
  const userAgent = (deps.userAgent ?? OFF_DEFAULT_USER_AGENT).trim();
  const rateLimiter = deps.rateLimiter ?? defaultRateLimiter;

  if (!userAgent) {
    throw new OpenFoodFactsError(
      "INVALID_USER_AGENT",
      "User-Agent custom obbligatorio per le chiamate OpenFoodFacts",
    );
  }

  /**
   * Ricerca alimenti nel DB locale (CREA, USDA, OFF in cache, custom dell'utente).
   * La ricerca testuale online su OpenFoodFacts e' disabilitata agli anonimi:
   * per prodotti non presenti localmente si usa `getByBarcode(code)`.
   *
   * Contratto (ticket 144): i chiamanti passano query + filtri e ricevono righe ordinate;
   * nessuno costruisce SQL ne' filtra in memoria per conto suo. L'implementazione cambia
   * sotto/sopra la soglia misurata (`shouldUseFts5`, 5.000 righe in `foods`):
   *
   * - **sotto soglia** (CREA a ~900): `LIKE '%token%'` come sempre, risultati identici;
   * - **sopra soglia**: candidati dall'indice FTS5 in ordine `bm25`, poi il completamento con
   *   `LIKE` solo se l'indice restituisce meno del limite (le query "a metà parola", che il
   *   prefisso FTS5 non copre).
   *
   * In entrambi i casi l'ordine finale resta quello di `scoreLocalFoodMatch` (nome esatto >
   * prefisso > token contenuti, poi fonte, poi nome breve): l'ordinamento con cui l'utente
   * sceglie il suo alimento non cambia.
   */
  function searchFoods(input: string | SearchFoodsParams): FoodRow[] {
    const params: SearchFoodsParams =
      typeof input === "string" ? { query: input } : input;

    const trimmedQuery = params.query.trim();
    const limit = Math.max(1, Math.min(100, params.limit ?? 20));
    const candidateLimit = Math.max(limit * 4, 100);
    const conditions: SQL[] = [];

    // Isolamento multi-utente: solo catalogo condiviso (instanceId NULL) + custom dell'utente corrente
    if (params.instanceId) {
      conditions.push(or(isNull(foods.instanceId), eq(foods.instanceId, params.instanceId))!);
    } else {
      conditions.push(isNull(foods.instanceId));
    }

    if (params.category) {
      conditions.push(eq(foods.category, params.category));
    }

    if (params.prepState) {
      conditions.push(eq(foods.prepState, params.prepState));
    }

    if (params.excludeFoodIds && params.excludeFoodIds.length > 0) {
      conditions.push(notInArray(foods.id, params.excludeFoodIds));
    }

    if (params.excludeKeywords && params.excludeKeywords.length > 0) {
      for (const kw of params.excludeKeywords) {
        const cleanKw = kw.trim().toLowerCase();
        if (!cleanKw) continue;
        const pattern = `%${escapeSqlLike(cleanKw)}%`;
        conditions.push(
          sql`lower(${foods.name}) NOT LIKE ${pattern} ESCAPE '\\'`,
        );
      }
    }

    const tokens = tokenizeSearchQuery(trimmedQuery);
    const isBarcodeQuery = /^\d{8,14}$/.test(trimmedQuery);

    // Candidati per id, nell'ordine in cui li ha trovati il motore: prima l'indice (se
    // attivo), poi eventualmente il LIKE. Una riga entra una volta sola.
    const candidates = new Map<string, FoodRow>();

    if (tokens.length > 0 && !isBarcodeQuery && shouldUseFts5(db, FOODS_FTS)) {
      const match = fts5MatchExpression(tokens);
      if (match) {
        const ids = fts5RankedIds(db, {
          ...FOODS_FTS,
          match,
          limit: candidateLimit,
        });
        if (ids.length > 0) {
          const rank = new Map(ids.map((id, index) => [id, index]));
          const rows = db
            .select()
            .from(foods)
            .where(and(...conditions, inArray(foods.id, ids)))
            .all()
            .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
          for (const row of rows) candidates.set(row.id, row);
        }
      }
    }

    if (candidates.size < limit) {
      if (tokens.length > 0) {
        if (isBarcodeQuery) {
          conditions.push(eq(foods.externalCode, trimmedQuery));
        } else {
          for (const token of tokens) {
            const pattern = `%${escapeSqlLike(token)}%`;
            conditions.push(
              sql`lower(${foods.name}) LIKE ${pattern} ESCAPE '\\'`,
            );
          }
        }
      }

      const rows = db
        .select()
        .from(foods)
        .where(and(...conditions))
        .limit(candidateLimit)
        .all();
      for (const row of rows) {
        if (!candidates.has(row.id)) candidates.set(row.id, row);
      }
    }

    const normQuery = trimmedQuery.toLowerCase();
    return [...candidates.values()]
      .sort((a, b) => {
        const scoreDiff =
          scoreLocalFoodMatch(b, normQuery, tokens) -
          scoreLocalFoodMatch(a, normQuery, tokens);
        if (scoreDiff !== 0) return scoreDiff;
        return a.name.localeCompare(b.name, "it");
      })
      .slice(0, limit);
  }

  /**
   * Valida e salva/aggiorna un prodotto OpenFoodFacts su `foods` (`source: "openfoodfacts"`).
   * Scarta il prodotto (ritorna `null`) se mancano macro completi.
   */
  function upsertFromOff(
    product: OffProduct,
    fallbackCode?: string,
  ): FoodRow | null {
    const mapped = mapOffProductToFood(product, fallbackCode, now());
    if (!mapped) return null;

    db.insert(foods)
      .values(mapped)
      .onConflictDoUpdate({
        target: [foods.source, foods.externalCode],
        set: {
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
          fetchedAt: sql`excluded.fetched_at`,
        },
      })
      .run();

    const saved = db
      .select()
      .from(foods)
      .where(
        and(
          eq(foods.source, "openfoodfacts"),
          eq(foods.externalCode, mapped.externalCode!),
        ),
      )
      .get();

    return saved ?? null;
  }

  /**
   * Risolve un barcode EAN/UPC:
   * 1) Cerca in cache locale (`source = 'openfoodfacts'`, `externalCode = code`) entro TTL 30 giorni;
   * 2) Altrimenti interroga OpenFoodFacts `/api/v2/product/{barcode}.json` con throttle <= 15 req/min,
   *    User-Agent custom e timeout 5 s; salva in cache solo se i macro sono completi.
   */
  async function getByBarcode(rawCode: string): Promise<FoodRow | null> {
    const code = rawCode.trim();
    if (!/^\d{8,14}$/.test(code)) {
      throw new OpenFoodFactsError(
        "INVALID_BARCODE",
        `Barcode non valido: "${rawCode}" (attesi 8-14 cifre numeriche)`,
      );
    }

    const cached = db
      .select()
      .from(foods)
      .where(
        and(eq(foods.source, "openfoodfacts"), eq(foods.externalCode, code)),
      )
      .get();

    if (cached?.fetchedAt) {
      const ageMs = now().getTime() - cached.fetchedAt.getTime();
      if (ageMs >= 0 && ageMs < OFF_CACHE_TTL_MS) {
        return cached;
      }
    }

    await rateLimiter.acquire();

    const url =
      `${OFF_PRODUCT_BASE_URL}/${encodeURIComponent(code)}.json` +
      "?fields=code,product_name,product_name_it,brands,categories,quantity,product_quantity_unit,serving_size,serving_quantity,nutriments";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "User-Agent": userAgent,
          Accept: "application/json",
        },
      });
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        throw new OpenFoodFactsError(
          "TIMEOUT",
          `Timeout OpenFoodFacts (${timeoutMs} ms) per barcode ${code}`,
        );
      }
      throw new OpenFoodFactsError(
        "UPSTREAM_ERROR",
        `Errore di rete OpenFoodFacts per barcode ${code}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 404) {
      return null;
    }
    if (response.status === 429) {
      throw new OpenFoodFactsError(
        "RATE_LIMITED",
        "OpenFoodFacts ha risposto HTTP 429 (rate limit)",
        { status: 429 },
      );
    }
    if (!response.ok) {
      throw new OpenFoodFactsError(
        "UPSTREAM_ERROR",
        `OpenFoodFacts HTTP ${response.status} per barcode ${code}`,
        { status: response.status },
      );
    }

    let payload: OffProductResponse;
    try {
      payload = (await response.json()) as OffProductResponse;
    } catch {
      throw new OpenFoodFactsError(
        "UPSTREAM_ERROR",
        `Risposta JSON non valida da OpenFoodFacts per barcode ${code}`,
      );
    }

    if (payload.status === 0 || !payload.product) {
      return null;
    }

    return upsertFromOff(payload.product, code);
  }

  return {
    withTx,
    searchFoods,
    getByBarcode,
    upsertFromOff,
  };
}

export function searchFoods(
  input: string | SearchFoodsParams,
  deps?: FoodSourcesDeps,
): FoodRow[] {
  return createFoodSourcesService(deps).searchFoods(input);
}

export function getByBarcode(
  barcode: string,
  deps?: FoodSourcesDeps,
): Promise<FoodRow | null> {
  return createFoodSourcesService(deps).getByBarcode(barcode);
}

export function upsertFromOff(
  product: OffProduct,
  deps?: FoodSourcesDeps,
  fallbackCode?: string,
): FoodRow | null {
  return createFoodSourcesService(deps).upsertFromOff(product, fallbackCode);
}
