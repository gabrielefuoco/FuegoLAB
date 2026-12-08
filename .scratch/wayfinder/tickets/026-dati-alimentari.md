---
id: 026
title: "Seed dati alimentari e cache OpenFoodFacts"
label: wayfinder:task
status: open
assignee: null
blocked_by: [008, 016]
milestone: M2
created: 2026-12-08
closed: null
---

## Question

`foods` è popolata con una base italiana affidabile, e un barcode sconosciuto viene risolto e messo in
cache.

## Material

- `docs/spec/03-fitness.md` (schema `foods`)
- output del ticket 008 (licenza, formato, fonte primaria)
- transcript 367–537 (nota sui buchi di OpenFoodFacts sugli alimenti freschi italiani)

## Lavoro

1. `apps/fitness/foodSources.ts`: `searchFoods(query)`, `getByBarcode(code)`, `upsertFromOff(product)`.
2. Script di seed `bun run db:seed:foods` che importa il dataset scelto (CREA/BDA o alternativa) in
   `source: "crea"`, idempotente (upsert su `uniqueIndex(source, externalCode)`).
3. Fallback OpenFoodFacts: chiamata API con timeout, mapping dei campi (attenzione a `nutriments` e
   alle unità), salvataggio in `foods` con `source: "openfoodfacts"`. Se il prodotto non ha i macro
   completi, **non** va salvato come se li avesse.
4. `seasonMonthsJson` per gli alimenti freschi italiani dove il dato è noto.
5. Test: seed idempotente, mapping di un payload OFF reale (fixture), prodotto incompleto scartato.

## Done when

`bun run db:seed:foods` popola almeno ~800 alimenti base; `diet_search_foods("ricotta")` trova
risultati italiani sensati; un barcode reale viene scaricato, salvato e riletto senza seconda chiamata.

## Risks

- Senza licenza chiara il seed non si può committare: se il ticket 008 dice «no», il dataset va
  scaricato sul mate con uno script documentato e il repo resta senza dati.

## Note dalla review (2026-12-08)

Dal ticket 024/red team: se `foods` accoglie alimenti `source: "custom"`,
allora serve `userId` nullable sulla tabella, e il seed CREA/OFF lo lascia `NULL`. Il seed non deve mai
sovrascrivere un alimento custom.

Aggiungere all'acceptance: un alimento custom creato dall'utente A non compare nella ricerca
dell'utente B.
