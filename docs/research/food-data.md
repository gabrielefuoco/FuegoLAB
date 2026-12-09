# Banche dati alimentari: fonti, licenze e mappatura su `foods`

Ricerca e verifiche live effettuate il **2026-12-09** per chiudere il ticket `008` ([03-fitness.md](file:///C:/Users/gabri/APP/multipiagent/docs/spec/03-fitness.md)).

## (a) Confronto delle fonti analizzate

| Fonte | Licenza | Formato e dimensione | Copertura IT | Link |
| --- | --- | --- | --- | --- |
| **CREA (eTCA 2019)** | Copyright CREA con **riproduzione ammessa previa citazione fonte** (non è CC0/MIT; zona grigia su redistribuzione integrale in repo pubblico) | Sito HTML (nessun CSV/Excel ufficiale); mirror estratto su Kaggle: `671 KB` zip (`crea_food_composition_tables.csv` `442 KB`, 900 righe × 139 col) | **Ottima**: 900 alimenti italiani, crudi/cotti, porzioni LARN | [alimentinutrizione.it](https://www.alimentinutrizione.it/tabelle-nutrizionali/ricerca-per-alimento) · [Kaggle mirror](https://www.kaggle.com/datasets/andreal2000/crea-food-composition-tables) |
| **BDA-IEO (v. 1.2022)** | D.Lgs. 169/1999: **vietato uso commerciale** senza autorizzazione scritta; Excel solo previa donazione ≥ €50 | Web gratuito; Excel su richiesta a `info.bancadati@gmail.com` | **Ottima** (~1.110 righe in elenco) | [bda.ieo.it](https://bda.ieo.it/?page_id=148) · [Modulo donazione](https://bda.ieo.it/wp-content/uploads/2026/06/Donazione_progetto_BDA_IT_giu26.pdf) |
| **INRAN storico (2000)** | Assorbito da CREA (stesso regime di copyright/attribuzione) | Tabelle storiche confluite in CREA 2019 | Superata da CREA 2019 | [crea.gov.it](https://www.crea.gov.it/alimenti-e-nutrizione) |
| **USDA FoodData Central** | **CC0 1.0 Public Domain** (100% redistribuibile in git) | CSV/JSON ufficiali: `Foundation` `4,2 MB` zip, `SR Legacy` `6,1 MB` zip | **Scarsa su freschi/prodotti IT**, solo EN | [fdc.nal.usda.gov](https://fdc.nal.usda.gov/download-datasets) |
| **OpenFoodFacts (OFF)** | **ODbL** (attribuzione UI obbligatoria + Share-Alike su DB derivati distribuiti) | API v2/Search-a-licious; dump notturni: `jsonl.gz` `14,0 GB`, `csv.gz` `1,56 GB`, `food.parquet` `7,82 GB` | **Ottima su barcode**, scarsa/sporca su freschi IT | [world.openfoodfacts.org/data](https://world.openfoodfacts.org/data) · [API docs](https://openfoodfacts.github.io/openfoodfacts-server/api/) |

**Dettaglio licenza CREA (verificata nel footer HTML)**: *«Dati e testi di www.alimentinutrizione.it non possono essere copiati o in altro modo riprodotti o trasmessi in qualsiasi forma e con qualsiasi mezzo [...] senza una chiara indicazione della fonte originale. Il riferimento è: CREA Centro di ricerca Alimenti e Nutrizione (crea.gov.it/alimenti-e-nutrizione · alimentinutrizione.it)»*. Non vieta l'uso personale/app, ma evita problemi legali **non committare il dump completo in un repo pubblico**: committare solo lo script di seed/import locale (`pnpm seed:crea`).

## (b) Verdetto: primaria vs fallback e verifica buchi OpenFoodFacts

- **Primaria**: **CREA (eTCA 2019)** caricata localmente in `foods` (`source: "crea"`, `externalCode: food_code`), con attribuzione in UI/footer. Se serve un seed committato al 100% open in git senza fetch esterno: ~50–100 alimenti base da **USDA Foundation/SR Legacy (CC0)** tradotti.
- **Fallback**: **OpenFoodFacts**, per **barcode EAN** (`/api/v2/product/{barcode}.json`, **funziona senza account**, rate limit dichiarato `15 req/min/IP` su product read, richiesto `User-Agent` custom).
- **Scoperta critica API ricerca OFF**: `/cgi/search.pl` e `/api/v2/search` (sia `it` che `world`) ora **bloccano le richieste anonime** con muro login (*«only accessible to logged-in users»*). Resta aperto senza account **Search-a-licious** (`https://search.openfoodfacts.org/search`, AGPL-3.0; rate limit doc `10 req/min/IP` per search).
- **Test reali su `search.openfoodfacts.org/search?langs=it`** (confermano i buchi sui freschi IT):
  1. `«petto di pollo crudo»`: **1 hit** (`7613331143853`, Coop CH *in salamoia*, 102 kcal, P 21, C 0, F 2). Con `«petto di pollo»` (605 hit): *Al Forno Fresche Fette* (93 kcal), *Coop* (**macro nulli**), *Insalata Simmenthal* (168 kcal).
  2. `«ricotta vaccina»`: **13 hit** (`1` in `en`); top-3: `2224104001857` (**macro nulli**), `8003955304850` (senza marca, 150 kcal, P 7.5, C 3, F 12, Fib 0), `2015898001143` Familia Market (**macro nulli**).
  3. `«pasta di semola»`: **624 hit** (`61` in `en`); top-3: `8001129850509` Pasta Ferrara (352 kcal, P 11, C 72, F 1.4, Fib `null`), `8016921004029` (361 kcal, Fib 8.9), `8017356105046` *Thai Curry Sauce Bio (it:pasta di semola)* (dmBio, nome errato!).

## (c) Intestazione reale CREA (`crea_food_composition_tables.csv`, 900 righe, 139 colonne, per 100 g edibili)

```text
name,category,food_code,scientific_name,english_name,info,samples_number,edible_part,portion,image,water,energy_kcal,energy_kj,proteins,lipids,cholesterol,available_carbohydrates,starch,soluble_sugars,alcohol,total_fiber,soluble_fiber,insoluble_fiber,[...zuccheri/minerali/vitamine/acidi grassi/amminoacidi/composti]
```
Note parsing dal file reale: tutte le unità macro sono in `g/100g` edibile (`kcal` per `energy_kcal`, `portion` in `g`, anche per i liquidi: es. `Latte 135010` ha `portion=125` e nota *«Un litro di latte pesa mediamente 1030 g»*); alcune celle hanno `"tr"` (tracce) in `proteins`, `available_carbohydrates`, `lipids`, `total_fiber` → normalizzare a `0`.

## (d) Proposta seed: 40 alimenti base italiani reali mappati su `foods` (`source: "crea"`)

`seasonMonthsJson`: non presente in CREA/OFF; derivabile con mappa statica italiana (~40–60 ortofrutticoli da calendari MASAF/Coldiretti). Valori numerici reali dal CSV CREA (`"tr"` → `0`):

| `externalCode` | `name` | `category` | `kcal` | `P` | `C` | `F` | `Fib` | `seasonMonthsJson` | `defaultPortionG` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `106500` | Pollo, petto, crudo | Carni fresche | 100 | 23.3 | 0 | 0.8 | 0 | `null` | 100 |
| `106506` | Pollo, petto, cotto, in padella | Carni fresche | 129 | 30.2 | 0 | 0.9 | 0 | `null` | 75 |
| `106850` | Tacchino, fesa, crudo | Carni fresche | 107 | 24.0 | 0 | 1.2 | 0 | `null` | 100 |
| `101160` | Bovino adulto o vitellone, fesa, crudo | Carni fresche | 103 | 21.8 | 0 | 1.8 | 0 | `null` | 100 |
| `110020` | Bresaola della Valtellina IGP | Carni trasformate e conservate | 152 | 33.1 | 0.4 | 2.0 | 0 | `null` | 50 |
| `110510` | Prosciutto crudo DOP, di Parma | Carni trasformate e conservate | 269 | 25.9 | 0.3 | 18.3 | 0 | `null` | 50 |
| `181100` | Uova di gallina, intero | Uova | 128 | 12.4 | 0 | 8.7 | 0 | `null` | 50 |
| `182010` | Uova di gallina, albume | Uova | 43 | 10.7 | 0 | 0 | 0 | `null` | 35 |
| `121410` | Merluzzo o nasello | Prodotti della pesca | 71 | 17.0 | 0 | 0.3 | 0 | `null` | 150 |
| `122400` | Salmone, fresco | Prodotti della pesca | 185 | 18.4 | 1.0 | 12.0 | 0 | `null` | 150 |
| `123550` | Tonno in salamoia, sgocciolato | Prodotti della pesca | 103 | 25.1 | 0 | 0.3 | 0 | `null` | 50 |
| `123610` | Tonno sott'olio, sgocciolato | Prodotti della pesca | 192 | 25.2 | 0 | 10.1 | 0 | `null` | 50 |
| `166820` | Ricotta di vacca | Formaggi e latticini | 146 | 8.8 | 3.5 | 10.9 | 0 | `null` | 100 |
| `166000` | Parmigiano Reggiano DOP | Formaggi e latticini | 397 | 32.4 | 0 | 29.7 | 0 | `null` | 50 |
| `164820` | Mozzarella di vacca | Formaggi e latticini | 253 | 18.7 | 0.7 | 19.5 | 0 | `null` | 100 |
| `135020` | Latte di vacca, past., parz. scremato | Latte e yogurt | 46 | 3.5 | 5.0 | 1.5 | 0 | `null` | 125 |
| `150030` | Yogurt greco, 0% lipidi | Latte e yogurt | 51.0 | 9.0 | 4.0 | 0.0 | 0.0 | `null` | 125 |
| `150010` | Yogurt, da latte intero | Latte e yogurt | 66 | 3.8 | 4.3 | 3.9 | 0 | `null` | 125 |
| `000800` | Pasta di semola | Cereali e derivati | 341 | 13.5 | 72.7 | 1.2 | 1.7 | `null` | 80 |
| `000805` | Pasta di semola, cotta, bollita | Cereali e derivati | 175 | 6.9 | 37.3 | 0.6 | 0.9 | `null` | 200 |
| `000100` | Riso, brillato | Cereali e derivati | 334 | 6.7 | 80.4 | 0.4 | 1.0 | `null` | 80 |
| `000110` | Riso, integrale | Cereali e derivati | 341 | 7.5 | 77.4 | 1.9 | 1.9 | `null` | 80 |
| `000020` | Farro perlato, crudo | Cereali e derivati | 353 | 14.6 | 69.3 | 2.4 | 6.5 | `null` | 80 |
| `003030` | Fiocchi d'avena | Cereali e derivati | 367 | 8.0 | 66.8 | 7.5 | 8.3 | `null` | 30 |
| `000550` | Pane di tipo integrale | Cereali e derivati | 224 | 8.5 | 44.1 | 1.3 | 6.5 | `null` | 50 |
| `001500` | Fette biscottate | Cereali e derivati | 387 | 11.3 | 75.0 | 6.0 | 3.5 | `null` | 30 |
| `009210` | Olio di oliva extra vergine | Oli e grassi | 899 | 0 | 0 | 99.9 | 0 | `null` | 10 |
| `008540` | Mandorle dolci, secche | Frutta secca a guscio e semi | 628 | 22.0 | 4.6 | 55.3 | 12.7 | `null` | 30 |
| `008570` | Noci, secche | Frutta secca a guscio e semi | 702 | 14.3 | 5.1 | 68.1 | 6.2 | `null` | 30 |
| `009010` | Burro d'arachidi | Oli e grassi | 625 | 24.9 | 8.0 | 53.7 | 6.0 | `null` | 10 |
| `004000` | Ceci, secchi | Legumi | 343 | 20.9 | 46.9 | 6.3 | 13.6 | `null` | 50 |
| `004500` | Lenticchie, secche | Legumi | 319 | 22.7 | 51.1 | 1.0 | 13.8 | `null` | 50 |
| `006500` | Patate, crude | Verdure e ortaggi | 72 | 2.0 | 16.0 | 0.1 | 1.8 | `null` | 200 |
| `006600` | Pomodori, da insalata, freschi | Verdure e ortaggi | 19 | 1.2 | 2.8 | 0.2 | 1.0 | `[6,7,8,9]` | 200 |
| `005730` | Zucchine, crude | Verdure e ortaggi | 16 | 1.5 | 1.7 | 0.1 | 1.2 | `[5,6,7,8,9]` | 200 |
| `005700` | Spinaci, crudi | Verdure e ortaggi | 35 | 3.4 | 2.9 | 0.7 | 1.9 | `[1,2,3,4,10,11,12]` | 200 |
| `005110` | Broccolo a testa, crudo | Verdure e ortaggi | 33 | 3.0 | 3.1 | 0.4 | 3.1 | `[1,2,3,10,11,12]` | 200 |
| `005320` | Finocchi, crudi | Verdure e ortaggi | 15 | 1.2 | 1.5 | 0 | 2.2 | `[1,2,3,10,11,12]` | 200 |
| `007120` | Mele, fresche, con buccia | Frutta | 44 | 0.2 | 10.0 | 0 | 2.6 | `[1,2,3,9,10,11,12]` | 150 |
| `007730` | Fragole, fresche | Frutta | 30 | 0.9 | 5.3 | 0.4 | 1.6 | `[4,5,6]` | 150 |

**Campi mancanti in `foods` e cache OFF**:
- **Liquidi (`ml`) e `crudo/cotto`**: conviene aggiungere `prepState` (`'raw'|'cooked'|'ready'`, derivabile dal nome CREA) per non scambiare rese a crudo/cotto, e `densityGPerMl` (`real`, default `1.0`, `0.915` per oli) / `displayUnit ('g'|'ml')` per convertire `ml → g` senza toccare i calcoli interni per `100 g`.
- **Cache OFF**: sì, upsert su `foods` con `source: 'openfoodfacts'`, `externalCode: barcode`. `uniqueIndex(source, externalCode)` regge (in SQLite `NULL != NULL` su `custom`, oppure assegnare UUID ai `custom`); manca però `fetchedAt` su `foods` per applicare un TTL (es. refresh dopo 30 giorni solo su `source = 'openfoodfacts'`).

## (e) Comandi di verifica usati (in `/tmp/`)

```bash
curl -sL -o /tmp/crea-kaggle.zip "https://www.kaggle.com/api/v1/datasets/download/andreal2000/crea-food-composition-tables"
curl -s "https://bda.ieo.it/index.php?rest_route=/wp/v2/pages/148"
curl -sI "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_csv_2026-10-29.zip"
curl -s -A "multipiagent-research/0.1" "https://world.openfoodfacts.org/api/v2/product/8076800195057.json?fields=code,product_name,brands,nutriments"
curl -s -A "multipiagent-research/0.1" "https://search.openfoodfacts.org/search?q=ricotta+vaccina&langs=it&page_size=3"
curl -sI "https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz"
```

## (f) Decisioni aperte per l'utente

1. **Seed nel repo vs script di import al deploy**: committare solo lo script di fetch locale da CREA/Kaggle (zero rischi copyright sul repo pubblico) oppure committare un mini-seed ~50 voci USDA CC0 + import CREA locale?
2. **Estensione schema `foods`**: aggiungere `prepState`, `densityGPerMl` + `displayUnit` e `fetchedAt` (TTL 30 gg su OFF) prima dell'implementazione di M2?

REPORT: food-data — CREA (eTCA 2019, 900 alimenti) è la primaria migliore ma va importata al setup con attribuzione (non committata in blocco in repo pubblico), mentre OpenFoodFacts blocca ora `/api/v2/search` anonimo e fallisce sui freschi IT, restando utile solo per barcode via `/api/v2/product` e `search.openfoodfacts.org`.
