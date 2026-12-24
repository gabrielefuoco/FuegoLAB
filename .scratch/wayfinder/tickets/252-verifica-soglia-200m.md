---
id: 252
title: "Verifica sul campo della soglia 200 m (Nominatim ↔ Google Maps) su una città nuova"
label: wayfinder:research
status: open
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: null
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
