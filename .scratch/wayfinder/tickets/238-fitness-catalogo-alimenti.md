---
id: 238
title: "Fitness: catalogo alimenti — CREA automatico, USDA di riserva, OFF su barcode, attribuzione"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
---

## Question

In locale `foods` ha **0 righe**: i seed sono due script manuali (`seedBase.ts` 126 USDA,
`seedCrea.ts` 900 CREA da Kaggle) non documentati e mai lanciati. Un Nutrizionista nuovo non trova
cibo. Deciso (226): **CREA eTCA 2019 automatico** alla prima apertura di un'istanza senza alimenti,
**USDA base 126** come riserva se la rete manca, **OpenFoodFacts su barcode** con controllo di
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
   fallisce, semina i **126 USDA** committati. Un secondo avvio non ri-importa.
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
