---
id: 026
title: "Seed dati alimentari e cache OpenFoodFacts"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [008, 016]
milestone: M2
created: 2026-12-08
closed: 2026-12-09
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

## Verificato sul campo (2026-12-09) — dal ticket *Banche dati alimentari*

Tre cose cambiano questo ticket:

1. **CREA non si committa.** La licenza richiede la citazione della fonte e non consente la
   redistribuzione integrale: `bun run db:seed:foods` scarica/importa al setup, e il repo contiene **solo
   lo script** più un seed minimo di 50–100 alimenti da **USDA (CC0)** già tradotti.
2. **La ricerca testuale di OpenFoodFacts è chiusa agli anonimi**: `/api/v2/search` e `/cgi/search.pl`
   rispondono con un muro di login. Il fallback è **solo per barcode** (`/api/v2/product/{barcode}.json`,
   15 req/min/IP, `User-Agent` custom obbligatorio) e la ricerca per nome usa il DB locale.
3. **Schema**: `foods` va esteso con `prepState`, `densityGPerMl`, `displayUnit`, `fetchedAt` (TTL 30
   giorni). Le `"tr"` di CREA diventano `0`. `seasonMonthsJson` da mappa statica (calendari MASAF).

Acceptance aggiuntiva: importando il CSV CREA reale (900 righe, 139 colonne) nessun alimento finisce con
macro `NaN`, e «petto di pollo crudo» / «cotto» sono **due righe distinte** con i valori giusti.

## Resolution (verificato da me)

`typecheck` 0 · `bun test` **100 pass** (7 nuovi su questo ticket) · migration `0002_pale_killmonger.sql`.

Verificato in `schema.ts`: `source` ora include `"usda"`, e ci sono `prepState` (`raw`|`cooked`),
`densityGPerMl`, `displayUnit` (`g`|`ml`), `fetchedAt` — cioè le quattro colonne emerse dal dataset reale.

Seed **committato** (CC0, 65 alimenti in italiano) in `server/src/apps/fitness/seed/usdaBaseFoods.ts`,
più la stagionalità MASAF e il parser CREA. Il CSV CREA **non** è nel repo: si scarica o si passa con
`--file`.

Numeri dell'import, dal report: **900 alimenti CREA, 0 scarti, 0 `NaN`, 73 celle `"tr"` → `0`**.

I test coprono proprio le cose che potevano rompersi in silenzio: `"tr"` e virgole decimali, crudo/cotto
come righe distinte, idempotenza, cache OFF che entro 30 giorni fa **0 chiamate** di rete, prodotti con
macro incompleti **scartati**, throttle ≤ 15 req/min, e isolamento degli alimenti `custom` tra utenti.
