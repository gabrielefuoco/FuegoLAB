# Food Seed & OpenFoodFacts Cache Report (Ticket 026)

## Comandi
- Migration: `bun run db:migrate` (generata [0002_pale_killmonger.sql](file:///C:/Users/gabri/APP/multipiagent/server/drizzle/0002_pale_killmonger.sql))
- Seed base committato (USDA CC0): `bun run --cwd server seed:base`
- Seed CREA (download runtime o locale): `bun run --cwd server seed:crea` oppure `bun run --cwd server seed:crea -- --file <path.csv|zip>`
- Seed completo: `bun run --cwd server db:seed:foods`
- Verifica: `bun run typecheck` (exit 0) e `bun test` (100 pass, 0 fail)

## Numeri import verificati
- **USDA base (`seed:base`)**: `65` righe importate, `0` scartate (`15` con `seasonMonthsJson`).
- **CREA reale (`crea_food_composition_tables.csv`, 900 × 139 col.)**: `900` totali, **`900` importate**, **`0` scartate**, `73` celle `"tr"` normalizzate a `0`, `0` `NaN`.
- **Motivi di scarto gestiti** (`skipReasons` nel riepilogo): `missing_identity` (campi chiave vuoti), `non_numeric_<colonna>` (valori non numerici/negativi in `portion`, `energy_kcal`, `proteins`, `lipids`, `available_carbohydrates`, `total_fiber`).
- **Arricchimento dataset**: `180` righe con `seasonMonthsJson` (67 regole MASAF/Coldiretti), `55` liquidi/oli con `displayUnit="ml"` e `densityGPerMl` (`0.915` oli, `1.03` latte, `1.04` succhi, `0.99` alcolici), `prepState` (`207` `raw`, `143` `cooked`, `615` `null`; «Pollo, petto, crudo» vs «Pollo, petto, cotto, in padella» distinti).

## Scelta fonte seed committato
- Aggiunto `"usda"` a `foods.source` (`["crea", "openfoodfacts", "usda", "custom"]`) in [schema.ts](file:///C:/Users/gabri/APP/multipiagent/server/src/apps/fitness/schema.ts), con `userId: null` e `externalCode: "usda:<fdcId>"`. Evita di mescolare il catalogo CC0 di sistema con i record `"custom"` degli utenti e consente upsert idempotenti separati da CREA.

## Cache OpenFoodFacts e limite ricerca testuale
- **Cache barcode (`getByBarcode`)**: cerca `(source='openfoodfacts', externalCode=code)`; se `fetchedAt` < **30 giorni** restituisce la riga locale senza rete. Altrimenti `GET /api/v2/product/{barcode}.json` con `User-Agent` custom obbligatorio, timeout `5 s`, throttle `<= 15 req/min`. Scarta i prodotti con `kcal`, proteine, carboidrati o grassi null/mancanti.
- **Limite noto**: `searchFoods` / `diet_search_foods` per nome cerca **solo nel DB locale** (CREA, USDA, cache OFF, `custom` utente), perché `/api/v2/search` e `/cgi/search.pl` di OpenFoodFacts bloccano le chiamate anonime.

## Cosa deve usare il ticket 025
- Service/helper da [foodSources.ts](file:///C:/Users/gabri/APP/multipiagent/server/src/apps/fitness/foodSources.ts): `createFoodSourcesService`, `searchFoods`, `getByBarcode`, `upsertFromOff`, `mapOffProductToFood`, `OpenFoodFactsError`.
- Isolamento `custom`: passare sempre `userId` a `searchFoods({ query, userId })` per includere solo `userId IS NULL OR userId = currentUser`.
- Campi schema `foods` in [schema.ts](file:///C:/Users/gabri/APP/multipiagent/server/src/apps/fitness/schema.ts): `prepState` (`raw`|`cooked`|null), `densityGPerMl`, `displayUnit` (`g`|`ml`), `seasonMonthsJson`, `defaultPortionG`, `fetchedAt`.

REPORT: food-seed — Esteso schema foods con migration 0002, importati 65 alimenti USDA (CC0) e 900 CREA (0 scarti, 0 NaN, 73 "tr"->0), implementati stagionalita' MASAF, cache OFF per barcode (TTL 30gg, 15 req/min) e 7 nuovi test (100/100 verdi).
