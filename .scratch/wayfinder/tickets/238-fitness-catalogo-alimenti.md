---
id: 238
title: "Fitness: catalogo alimenti — CREA automatico, USDA di riserva, OFF su barcode, attribuzione"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

In locale `foods` ha **0 righe**: i seed sono due script manuali (`seedBase.ts` 65 USDA,
`seedCrea.ts` 900 CREA da Kaggle) non documentati e mai lanciati. Un Nutrizionista nuovo non trova
cibo. Deciso (226): **CREA eTCA 2019 automatico** alla prima apertura di un'istanza senza alimenti,
**USDA base 65** come riserva se la rete manca, **OpenFoodFacts su barcode** con controllo di
coerenza e cache in `foods`, **custom** per istanza, attribuzione in UI. Copiare dai migliori
(Cronometer: curato piccolo; MFP: no al database community globale).

## Material

- `plugins/fitness/server/seed/{seedBase.ts,seedCrea.ts,creaCsv.ts,foodMetadata.ts,seasonality.ts,usdaBaseFoods.ts}`,
  `plugins/fitness/server/foodSources.ts` (OFF barcode: `/api/v2/product/{barcode}.json`, throttle),
  `schema.ts` (`foods`: `source`: crea|usda|openfoodfacts|custom, `instance_id` NULL = globale),
  `routes/diet.ts` / `dietService.ts` (`searchFoods`, `getByBarcode`), `docs/research/food-data.md`.
- `plugins/fitness/server/index.ts` (punto di aggancio all'apertura di una rotta/istanza).
- `README.md` (sezione seed, oggi assente), `web/src/core/i18n/strings.it.ts`.

## Acceptance / Done when

1. **Prima apertura di un'istanza senza alimenti** (o primo uso delle rotte del dietista): se
   `foods` non ha righe base globali, il plugin importa CREA (zip ~671 KB, timeout 30 s) con
   lock/idempotenza (una sola importazione anche con richieste concorrenti); se la rete manca o
   fallisce, semina i **65 USDA** committati. Un secondo avvio non ri-importa.
2. **OpenFoodFacts su barcode**: dopo il lookup la riga entra in `foods` (`source: openfoodfacts`)
   solo se i macro sono coerenti (kcal ≈ 4P+4C+9G entro tolleranza; niente righe con macro mancanti)
   — così l'agente legge sempre una riga pulita.
3. **Attribuzione** in UI dove si vedono gli alimenti / nel pannello del Nutrizionista: «Dati:
   CREA … (eTCA 2019) e Open Food Facts (ODbL)».
4. **Documentazione**: `README` — come arrivano i dati (automatico + script manuali per reimportare),
   e il limite di licenza CREA (script, non dump committato).
5. Test: import automatico (fetch finto) → conteggio/righe; fallback USDA con rete giù; non
   ri-importazione; validazione macro OFF; attribuzione presente (stringa in `strings.it.ts`).
6. `bun run typecheck`, `bun test` verdi.

## Risks

- Rischio di bloccare la prima apertura su un download: il timeout e il fallback USDA devono essere
  rapidi, e l'import non deve far fallire la richiesta (background best-effort o attesa breve).
- Licenza CREA: niente dump committato, solo import via script/download; attribuzione obbligatoria.
- Concorrenza tra due prime aperture: lock su riga/tabella, non «if count == 0».

## Resolution

Chiuso il 2026-12-23. Nota di fatto: la base USDA committata è di **65** alimenti (non 126, come
scritto nel ticket e nel grilling: corretto in mappa 12, ticket 226/238, README e
`docs/spec/03-fitness.md`).

Cosa è cambiato:

1. **Import automatico** — `plugins/fitness/server/seed/catalogue.ts`: `hasBaseCatalogue(db)` (una
   riga globale, `instance_id IS NULL`, `source` `crea` o `usda`) e `ensureFoodCatalogue({ db,
   fetchImpl?, timeoutMs?, url?, filePath? })`. Se il catalogo base c'è → `{ source: "present" }`;
   altrimenti prova il **CREA** (`seedCreaFoods`, timeout 30 s) e, se la rete manca o il download
   non dà righe, semina la base **USDA** committata. Single-flight per db (una `WeakMap` di
   promesse: le chiamate concorrenti aspettano la stessa importazione); gli upsert di
   `importCreaCsv`/`seedBaseFoods` restano idempotenti su `(source, external_code)`.
2. **Aggancio** — `mountRoutes` del plugin: middleware `/fitness/*` che chiama
   `ensureFoodCatalogue` in `void` (best-effort: la richiesta non aspetta l'import e un errore di
   rete non la fa fallire). In `NODE_ENV=test` senza `fetchImpl` il middleware non si monta (i test
   non toccano la rete); con un `fetchImpl` finto il giro è completo.
3. **OpenFoodFacts coerente** — `isAtwaterCoherent` in `foodSources.ts` (`|kcal − (4·P + 4·C +
   9·G)| ≤ max(25 kcal, 25%)`): `mapOffProductToFood` scarta i prodotti incoerenti oltre a quelli
   con macro mancanti, così in `foods` entra solo una riga che sta in piedi.
4. **Attribuzione in UI** — `fitnessDiet.attribution` («Dati alimenti: CREA (eTCA 2019) · USDA
   FoodData Central · Open Food Facts (ODbL)») in fondo al pannello `Nutrizione`.
5. **Documentazione** — README: sezione «Fitness: due agenti, due pannelli e il catalogo alimenti»
   (import automatico, fallback, comandi di reimportazione, limite di licenza CREA: script e non
   dump). Sistemati gli script `seed:*` (puntavano a `src/apps/fitness/...`, percorso morto):
   ora in `plugins/fitness/package.json` (`seed:base`, `seed:crea`, `seed:exercises`) e in
   `server/package.json`.
6. **Test** — `plugins/fitness/server/__tests__/catalogue.test.ts` (6: CREA importato una volta e
   non ri-importato, rete giù → 65 USDA, chiamate concorrenti → una sola importazione, un alimento
   custom non conta come base, `isAtwaterCoherent`, `mapOffProductToFood` scarta l'incoerente e
   accetta il coerente); `fitnessRailPanels` verifica l'attribuzione nel pannello Nutrizione.

Verifica: `bun run typecheck` verde; `plugins/fitness/server` 66 pass 0 fail (aggiornati due
elenchi esatti: `core.form` fra gli handler del plugin e fuori dal confronto di disgiunzione con
Books, perché è del Core); test web `fitnessRailPanels` verde.
