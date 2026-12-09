---
id: 008
title: "Banche dati alimentari: CREA/BDA e OpenFoodFacts"
label: wayfinder:research
status: closed
assignee: agy
blocked_by: []
milestone: M2
created: 2026-12-08
closed: 2026-12-09
---

## Question

Il Nutrizionista non può funzionare senza una tabella `foods` popolata. Quali dati, da dove, con quale
licenza?

1. **CREA / BDA** (Banca Dati di Composizione degli Alimenti, ~800–900 alimenti italiani): esiste un
   download pubblico (CSV/Excel/PDF)? Con che licenza (redistribuibile nel repo? solo uso personale?).
   Che chiavi ha (codice, nome italiano, categoria)? Ci sono i valori per 100 g di kcal/proteine/
   carboidrati/grassi/fibre?
2. **Alternativa italiana** se CREA non è redistribuibile: IEO, INRAN storico, USDA (inglese), tabelle
   regionali. Cosa si può includere in un seed committato?
3. **OpenFoodFacts**: API per barcode (`/api/v2/product/{barcode}.json`), ricerca testuale
   (`/cgi/search.pl`, `search-a-licious`), dump scaricabile (parquet/CSV, dimensione), rate limit
   dichiarato. Copertura sugli alimenti freschi italiani: che risultati dà per «petto di pollo crudo»,
   «ricotta vaccina», «pasta di semola»?
4. **Forma della tabella**: `foods` del transcript ha `source`, `externalCode`, macro per 100 g,
   `seasonMonthsJson`, `defaultPortionG`. Basta? Manca l'unità di misura per gli alimenti liquidi?
5. **Cache OFF**: se un utente cerca un barcode, si salva il risultato in `foods` (`source:
   openfoodfacts`)? Con quale TTL/refresh? Il `uniqueIndex(source, externalCode)` regge?

## Material

- `docs/source/transcript.txt:7046-7865` (schema `foods`, tabella dei tool dieta)
- `docs/spec/03-fitness.md` (sezione *Schema*, blocco Dieta)
- transcript 367–537 (nota sui buchi di OpenFoodFacts sugli alimenti freschi italiani)

## Done when

`docs/research/food-data.md` con: licenza esplicita di ogni fonte (con link), il formato del seed, una
proposta di ~40 alimenti base italiani già mappati su `foods` (prova che lo schema regge), e il
verdetto su quale fonte è primaria e quale è fallback.

## Risks

- Un seed non redistribuibile costringe a un import manuale sul server: cambia il deploy.
- Senza questo, `diet_calculate_recipe` non ha numeri e l'intero motore dieta resta teorico.

## Resolution

`docs/research/food-data.md`. Verifiche live del 2026-12-09, con download e ispezione dei file.

**Fonti, licenze, verdetto:**

| Fonte | Licenza | Uso deciso |
| ----- | ------- | ---------- |
| **CREA (eTCA 2019)** — 900 alimenti italiani, 139 colonne, macro per 100 g edibile | copyright con **citazione obbligatoria della fonte**; *non* CC0 | **Primaria**, ma il dump **non si committa** in un repo pubblico: si importa al setup con uno script, con attribuzione nella UI |
| **USDA Foundation / SR Legacy** | **CC0 1.0** (redistribuibile) | Seed minimo **committato** (50–100 alimenti base tradotti), per non dipendere da un download al primo avvio |
| **OpenFoodFacts** | ODbL (attribuzione + share-alike) | Solo **barcode** via `/api/v2/product/{barcode}.json` (funziona senza account, 15 req/min/IP) |

**Scoperta che cambia il disegno del Nutrizionista**: la **ricerca testuale di OpenFoodFacts è chiusa agli
anonimi**. `/cgi/search.pl` e `/api/v2/search` rispondono con un muro di login (*«only accessible to
logged-in users»*). Resta aperto solo `search.openfoodfacts.org` (Search-a-licious, 10 req/min) e la
ricerca per barcode. Quindi:

- `diet_search_foods` cerca **prima nel DB locale** (`foods`), che è la fonte affidabile;
- il fallback online è **per barcode**, non per nome;
- l'agente non deve promettere «cerco su OpenFoodFacts» per un nome generico.

**I buchi di OpenFoodFacts sui freschi italiani sono confermati**, con numeri: «petto di pollo crudo» → **1
hit**, che è un prodotto in salamoia; «ricotta vaccina» → 13 hit, i primi tre con **macro nulli**; «pasta
di semola» → 624 hit, inclusa una *Thai Curry Sauce* taggata come pasta di semola. Non è una fonte per il
cibo fresco.

**Estensioni allo schema `foods` necessarie** (emerse dal dataset reale, non teoriche):

- `prepState` (`raw` | `cooked`) — CREA ha righe distinte per crudo e cotto con macro molto diversi
  (petto di pollo: 100 kcal crudo, 129 cotto);
- `densityGPerMl` + `displayUnit` — CREA dà le porzioni in grammi anche per i liquidi (il latte è
  `portion=125` g);
- `fetchedAt` — per la TTL della cache dei barcode (30 giorni);
- i valori `"tr"` (tracce) vanno normalizzati a `0` all'import, altrimenti rompono i calcoli.

`seasonMonthsJson` **non esiste** in nessuno dei dataset: va derivato da una mappa statica italiana
(calendari MASAF/Coldiretti) per ~40–60 ortofrutticoli.
