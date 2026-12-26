---
name: cataloghi
description: "Gestisce i cataloghi Esplora, la valutazione qualità prima di attivare preset, attivazione/riordino manuale, storico cataloghi, diagnostica/refresh del manifest Stremio e cataloghi manuali (creazioni). Leggila quando l'utente parla di Esplora, preset, cataloghi Stremio, manifest o liste manuali fisse."
---

# Cataloghi Esplora, manifest e creazioni

Usa `yaca help` o `yaca help <comando>` per flag, tipi ed esempi precisi.

**Regola base**: tutte le modifiche ai cataloghi e alla watchlist si eseguono **solo su richiesta esplicita** dell'utente (non proporle né applicarle di tua iniziativa, nemmeno nella routine settimanale).

## Modello del pannello (Home vs Esplora)

- **Home** mostra i cataloghi/righe **attivi**.
- **Esplora** mostra i cataloghi **non attivi** disponibili da aggiungere (raggruppati in `suggerimenti`, `watchlist`, `creazioni`, `tutti`).
- Attivare o riordinare cataloghi agisce sullo **strato manuale del profilo**: NON scrive operazioni nella cura.

## Lettura e audit

- `yaca cataloghi`: espone i gruppi con `descrizione` (sui preset), stato attivo e ordine, più:
  - `attivi`: lista autorevole usata da `attiva_catalogo`/`ordina_cataloghi`;
  - `fissi`: cataloghi di ricerca sempre presenti nel manifest, **inclusi nel conteggio totale** e non disattivabili;
  - `orfani`: id attivi non risolvibili o non servibili.
  - Se `troncato: true`, usa `q`, `gruppo`, `soloAttivi`, `offset` e `limit` invece di fermarti ai primi 50.
- `yaca storico_cataloghi [--limit N]` (max 50): legge attivazioni, riordini, riconciliazioni in compilazione e creazioni recenti (utile per l'audit).
- `yaca anteprima --id <id>` oppure `--ids '[...]'` (batch max 10): verifica le card reali di preset, watchlist o creazioni. Deduce `type` automaticamente dai cataloghi noti e dalle righe.

## Diagnostica «non vedo i cataloghi» in Stremio

1. Chiama `yaca manifest_stremio` (`configVersion`, `cataloghi`, `totale` inclusi i fissi, `ultimaCompilazione`, `addonUrlHost`, `ultimoFetchClient`; mai URL con token).
2. Se serve o su richiesta esplicita, chiama `yaca aggiorna_manifest_stremio`: alza `configVersion` e riscrive l'addon in Stremio (azione diretta, nessuna card).

## Valutare prima di attivare

**Prima di attivare un catalogo Esplora**, valutalo sempre con `yaca valuta_cataloghi` (`ids` o `gruppi`, `campione` 1..20 default 10) oppure con `anteprima`. Controlla:
- `votoMedio` e `quotaSotto7` (qualità);
- `quotaAnime` (coerenza coi vincoli del profilo);
- `sovrapposizioneConRighe` (anti-duplicazione con la home);
- `esempi` (fino a 5 titoli reali).

## Attivazione e riordino

- `yaca attiva_catalogo`: singolo (`id` + `attivo`) oppure batch (`voci: [{ id, attivo }]`) con **una sola** compilazione finale.
- `yaca ordina_cataloghi`: `ids` accetta anche una **lista parziale** (gli id attivi non citati restano in coda nell'ordine corrente).
- Entrambi ricompilano una volta con retry breve su `409 compilazione_in_corso`. Passa `compila: false` per accumulare più modifiche e lanciare `yaca compila` alla fine.
- Di default restituiscono un delta compatto (`completo: true` solo se serve l'intera home compilata).
- Se rispondono `status: "partial"`, dillo chiaramente: catalogo salvato, ma compilazione fallita (la home precedente resta online).

## Catalogo manuale («creazione») vs riga della cura

- **Catalogo manuale**: lista **fissa** di titoli scelti a mano, servita nell'ordine dato senza passare dal motore (indipendente dalla cura; compare in Esplora → `creazioni`).
- **Riga della cura** (`riga.aggiungi`, skill `curatela`): usa alcuni semi affinché il motore consigli titoli simili.

Comandi per cataloghi manuali (diretti, **nessun auto-compile**, solo su richiesta esplicita):
- `yaca catalogo_manuale` (elenco del profilo attivo).
- `yaca crea_catalogo_manuale` (`nome`, `tipo`, `titoli`).
- `yaca aggiorna_catalogo_manuale` (`id`, `nome?`, `tipo?`, `titoli?`).
- `yaca elimina_catalogo_manuale` (`id`, rimuove e disattiva su tutti i profili).

In `titoli` passa **sempre** chiavi tipizzate (`movie:<id>` / `tv:<id>`) o `{ tmdbId, medium }`: i numeri nudi ambigui vengono rifiutati con `medium_ambiguo`. Dopo creazione/modifica verifica le card con `yaca anteprima --id creazione_...`; attivala con `yaca attiva_catalogo` solo se richiesto.

## Watchlist

La watchlist è un **fatto di libreria, non un segnale di gusto** (non chiamare `segna_gusto` quando aggiungi o togli titoli). I comandi `aggiungi_watchlist` e `togli_watchlist` sono descritti nella skill `libreria-stremio`.

## Esempi rapidi

```text
yaca cataloghi --q "noir"
yaca valuta_cataloghi --json '{"ids":["preset_noir"],"campione":10}'
yaca attiva_catalogo --json '{"voci":[{"id":"preset_noir","attivo":true}]}'
yaca ordina_cataloghi --json '{"ids":["preset_noir"]}'
yaca manifest_stremio
yaca crea_catalogo_manuale --json '{"nome":"Serata Cronenberg","tipo":"movie","titoli":["movie:1100","movie:9426"]}'
```
