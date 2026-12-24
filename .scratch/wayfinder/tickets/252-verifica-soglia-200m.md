---
id: 252
title: "Verifica sul campo della soglia 200 m (Nominatim ↔ Google Maps) su una città nuova"
label: wayfinder:research
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

La decisione 243 ha fissato la soglia di coerenza **200 m** tra pin Google (scraping) e punto
Nominatim, con la nota «ricordiamoci di testare se va». Sui dati del 24 dicembre regge: a Roma
l'errore massimo di Nominatim era 163 m (tutti i match legittimi passano), ad Atene l'unico caso
oltre 200 m (248 m) era un errore di Nominatim che 200 m scarta correttamente. Serve una prova
indipendente su una città nuova (fuori Italia/Grecia, es. Lisbona/Parigi/Madrid/Londra) con la
pipeline raffinata (`agy` lingua originale → Nominatim normalizzato → scraping Google Maps).

Da produrre: quanti posti, quanti match accettati/rifiutati con 200 m, elenco dei casi tra 150 e
300 m con il verdetto umano (chi ha ragione tra i due pin), eventuale raccomandazione di
aggiustare la soglia (150 / 200 / 300 m) o di spostare la regola su nome+indirizzo.

## Material

- `to-questionnaire-posti-viaggi.md` — «Soglia 200 m», «Cosa chiedere ad agy»
- Script dei test del 24 dic (`%TEMP%`, non versionati): `atene_v4.ts`, `roma_final2.ts`
- Decisione 243; ticket 248 (dove la soglia vive nel codice)

## Acceptance / Done when

- Report breve (in `.scratch/` o nel ticket) con: città, elenco posti, esiti accetta/rifiuta,
  distribuzione distanze, verdetto sui casi 150–300 m, raccomandazione finale sulla soglia.

## Risks

- Campione piccolo (20 posti): la sorella del test precedente; evitare conclusioni forti su un
  solo outlier.

## Resolution

**Città verificata:** Lisbona (`Lisboa`, Portogallo — `countrycodes=pt`, `language=pt`), 25 posti reali di colazione / viennoiserie / padaria artesanal in lingua originale. Esperimento locale senza modifiche al codice applicativo (`%TEMP%/lisbona_200m.mjs` → `%TEMP%/lisbona_200m_results.json`, 51 s).

### Riproduzione

```powershell
node "$env:TEMP/lisbona_200m.mjs"
```

### Numeri principali

- **Nominatim hit:** 25/25 · **Google Maps hit:** 25/25 · **Coppie:** 25/25
- **Distribuzione distanze (m):** min **2**, p50 **7**, p90 **35**, max **22.274**
  - `0–10 m`: 18/25 (72%) · `11–50 m`: 4/25 (16%, include #7 POI piazza a 16 m) · `51–100 m`: 1/25 (4%, #19 a 90 m)
  - `101–149 m`: 0/25 · **`150–300 m`: 0/25** · `> 300 m`: 2/25 (8%: #13 a 12.772 m, #4 a 22.274 m)
- **Sola distanza:** `≤ 150 m` **23/25** · `≤ 200 m` **23/25** · `≤ 300 m` **23/25**
- **`validateGoogleMapsMatch` (regex produzione `googlemaps.ts`):** **20/25** accettati (`addressLocal` popolato `0/25`!)
- **`validateGoogleMapsMatch` (shadow regex CAP PT `\d{4}-\d{3}`):** **22/25** accettati (`addressLocal` popolato `23/25`, `doc[6][18]`/`doc[6][39]` `25/25`)

### Casi 150–300 m ed eccezioni

- **Fascia 150–300 m:** nessun caso (`0/25`); distribuzione nettamente bimodale (max legittimo **90 m**, min errore **12.772 m**).
- **#4 `Soares & CO.` (22.274 m — rifiutato):** Google Maps **ha ragione** (`R. Bernardim Ribeiro 21, 1150-068 Lisboa`); Nominatim (senza civico) ha preso l'omonima via a **Sintra** (`county: "Lisboa"`). Scartato da 150/200/300 m.
- **#13 `Dear Breakfast` (12.772 m — rifiutato):** Google Maps **ha ragione** (`R. das Gaivotas 17, 1200-163 Lisboa`); Nominatim (senza civico) ha preso l'omonima via a **Loures** (`county: "Lisboa"`). Scartato da 150/200/300 m.
- **#7 `Fábrica da Nata` (16 m — rifiutato da `validate.ts`):** `fallback_raw` di Google Maps ha agganciato `Praça dos Restauradores` invece del negozio. Rifiuto corretto.
- **#10 `doBeco` (6 m — falso rifiuto in prod):** pin Google esatto (`Do Beco Estefânia`), rifiutato per doppio bug: `POSTAL_CODE_RE` non riconosce `1150-053` e `placeNamesMatch("Do Beco Estefânia", "doBeco")` ritorna `false`. Con CAP PT passa (`addr+dist`).
- **#16 `Copenhagen Coffee Lab` (5 m — falso rifiuto in prod):** `fallback_raw` ha agganciato il civico `R. Nova da Piedade 10`; con CAP PT passa (`addr+dist`).
- **#19 `Pastelaria Careca` (90 m — accettato):** Nominatim centroide di via senza civico; accettato da 150/200/300 m.

### Tabella sintetica (25 posti)

| # | Posto | Dist (m) | `≤ 200 m` | `validate` prod | `validate` PT | Google Maps |
|---|---|---:|---|---|---|---|
| 1 | Pastelaria Benard | 7 | A | ACC (`name+dist`) | ACC (`name+addr`) | Pastelaria Benard |
| 2 | Tartine | 8 | A | ACC (`name+dist`) | ACC (`name+addr`) | Tartine |
| 3 | Isco Padaria e Bistro | 35 | A | ACC (`name+dist`) | ACC (`name+dist`) | Isco Padaria |
| 4 | Soares & CO. | 22.274 | R | REJ | REJ | Padaria Soares & CO. (Nom: Sintra) |
| 5 | Padaria São Roque | 4 | A | ACC (`name+dist`) | ACC (`name+addr`) | Padaria S. Roque |
| 6 | Micro Padaria | 18 | A | ACC (`name+dist`) | ACC (`name+dist`) | Micro Padaria |
| 7 | Fábrica da Nata | 16 | A | REJ | REJ | Praça dos Restauradores (POI errato) |
| 8 | Manteigaria | 8 | A | ACC (`name+dist`) | ACC (`name+addr`) | Manteigaria |
| 9 | Castro – Atelier de Pastéis de Nata | 5 | A | ACC (`name+dist`) | ACC (`name+addr`) | Castro - Atelier de Pastéis de Nata |
| 10 | doBeco | 6 | A | REJ | ACC (`addr+dist`) | Do Beco Estefânia |
| 11 | Pastéis de Belém | 9 | A | ACC (`name+dist`) | ACC (`name+addr`) | Pastéis de Belém |
| 12 | Aloma | 4 | A | ACC (`name+dist`) | ACC (`name+addr`) | Aloma |
| 13 | Dear Breakfast | 12.772 | R | REJ | REJ | Dear Breakfast (Nom: Loures) |
| 14 | Fauna & Flora | 7 | A | ACC (`name+dist`) | ACC (`name+addr`) | Fauna & Flora |
| 15 | Heim Café | 2 | A | ACC (`name+dist`) | ACC (`name+addr`) | Heim Cafe Santos |
| 16 | Copenhagen Coffee Lab | 5 | A | REJ | ACC (`addr+dist`) | R. Nova da Piedade 10 |
| 17 | Confeitaria Nacional | 3 | A | ACC (`name+dist`) | ACC (`name+dist`) | Confeitaria Nacional |
| 18 | Pastelaria Versailles | 3 | A | ACC (`name+dist`) | ACC (`name+dist`) | Versailles |
| 19 | Pastelaria Careca | 90 | A | ACC (`name+dist`) | ACC (`name+dist`) | Pastelaria Careca |
| 20 | Pão do Pastor | 2 | A | ACC (`name+dist`) | ACC (`name+dist`) | Pão do Pastor |
| 21 | La Boulangerie | 2 | A | ACC (`name+dist`) | ACC (`name+addr`) | La Boulangerie |
| 22 | Pastelaria Santo António | 5 | A | ACC (`name+dist`) | ACC (`name+addr`) | Santo António |
| 23 | Comobå | 13 | A | ACC (`name+dist`) | ACC (`name+dist`) | COMOBÅ |
| 24 | Nicolau Lisboa | 8 | A | ACC (`name+dist`) | ACC (`name+addr`) | Nicolau Lisboa |
| 25 | Massa Mãe | 2 | A | ACC (`name+dist`) | ACC (`name+addr`) | Massa Mãe - Pão Artesanal |

### Raccomandazione finale

**Tenere la soglia a 200 m** (con la regola ibrida attuale). Non ci sono evidenze per scendere a 150 m (Roma: match legittimo a 163 m) né per salire a 300 m (Atene: errore Nominatim a 248 m). **Non spostare su solo nome+indirizzo**: a Lisbona i due outlier da 12,8 e 22,3 km hanno nome e via omonimi, mentre #7 è a soli 16 m ma è il POI sbagliato.

### Follow-up consigliati (non modificati qui)

1. `googlemaps.ts`: `POSTAL_CODE_RE = /\b\d{3}\s?\d{2}\b/` manca i CAP portoghesi `XXXX-XXX` (e altri formati EU) — `addressLocal` resta vuoto su 25/25 posti a Lisbona.
2. `googlemaps.ts`: `placeNamesMatch` non gestisce spazi interni (`"Do Beco"` vs `"doBeco"`).
3. `validate.ts`: `addressMatches` ignora `addressParts.square` (#7, #17) e civici con spazio (`"15 A"` vs `"15A"`, #18).

Report completo: `C:/Users/gabri/.herdr/slaves/reports/f801477a-902f-455d-8c9b-9986702367fb.md`.
