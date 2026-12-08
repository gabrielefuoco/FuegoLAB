---
id: 008
title: "Banche dati alimentari: CREA/BDA e OpenFoodFacts"
label: wayfinder:research
status: open
assignee: null
blocked_by: []
milestone: M2
created: 2026-12-08
closed: null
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
