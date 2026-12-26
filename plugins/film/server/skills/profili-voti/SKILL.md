---
name: profili-voti
description: "Gestisce profili-persona YACA, sotto-profili Stremio Supporters (feature-detect), segnali di gusto, correzioni semi Stremio, visti non votati, card HITL proponi_voti e analisi titoli (spiega, vicini, dettaglio_titolo). Leggila prima di toccare profili, voti, gusti o dettagli titolo."
---

# Profili, segnali di gusto e voti

Usa `yaca help` o `yaca help <comando>` per flag, tipi ed esempi precisi. Per la scala dei segnali, il medium esplicito e le differenze tra `ignora_seme`, `override_medium_seme` e `override_item_libreria`, leggi `skills/profili-voti/references/scala-segnali.md`.

## Profili-persona YACA

- `profili`: elenca `id`, `name`, `emoji`, `tipo` (`generale | anime | bambini`) e `attivo`.
- Tutte le modifiche sono **azioni dirette, solo su richiesta esplicita**:
  - `crea_profilo`: non lo attiva da solo e nasce senza home compilata.
  - `rinomina_profilo`: aggiorna solo il `nome`.
  - `attiva_profilo`: cambia il profilo attivo ovunque (Stremio, pannello e comandi).
  - `cambia_tipo_profilo`: cambia `tipo` (`generale | anime | bambini`) e **compila automaticamente la home** col nuovo tipo (la cura salvata resta).
  - `elimina_profilo`: **irreversibile** (elimina cronologia, gusti e cura; l'ultimo profilo non può essere eliminato).
  - `duplica_profilo`: duplica il profilo YACA (e, su Supporters con `stremioProfiloDestinazione`/`stremioModalita`, clona gli addon del sotto-profilo).

## Sotto-profili Stremio (feature-detect, solo Supporters)

1. Chiama **sempre prima** `yaca profili_stremio`.
2. Usa i sotto-profili **solo** se `supportati: true`. Su account free o con il solo «Master Profile» (`supportati: false`, nessun errore) resta sui **profili YACA** senza insistere.
3. Dichiara sempre che cronologia e libreria Stremio restano **account-wide** (non separate per sotto-profilo).
4. I **profili locali di Stremio Windows non sono raggiungibili**: non prometterli né citarli come opzione.
5. `collega_profilo_stremio`: collega un profilo YACA (usa `stremioProfiloId: null` per sganciare).
6. `addon_profilo_stremio`: legge addon sanificati (mai URL, token o PIN) o li modifica direttamente su richiesta esplicita (`dryRun: true` per anteprima).

## Segnali di gusto e semi sbagliati

- **`segna_gusto` / `togli_gusto`**: solo quando l'utente dichiara **esplicitamente** un fatto (voto o visione). Mai inventati, mai per voti proposti o dedotti. Non inviano mai `tmdbId` nudo: passa sempre la chiave tipizzata (`tv:1420`, `movie:603`) o `medium` esplicito; su `medium_ambiguo` chiedi all'utente.
- **Semi Stremio palesemente sbagliati** (es. `tv:12477` News accanto a `movie:12477`, o voci in `libreria.risoluzioniSospette`): spiegalo con chiave canonica e motivo. Usa `ignora_seme` (reversibile con `togli_ignora_seme`) o `override_medium_seme` (`{ da, a }` oppure `{ chiave, medium }`) **solo su richiesta esplicita**, sempre con chiavi canoniche (`movie:<id>`/`tv:<id>`).

## Visti non votati e card `proponi_voti`

- **`visti_non_votati`**: elenca i titoli visti non votati (`{ chiave, tmdbId, medium, titolo, anno?, saltato? }`). Di default `ignoraSaltati: true` esclude i titoli già saltati (che restano contati in `voti.saltati`). Usa `--ignoraSaltati false` **solo** se l'utente chiede esplicitamente di rivedere anche i saltati.
- **`proponi_voti` (unica card HITL `film.voti`, natura `post`)**:
  - **Non blocca il turno**: non aspettare risposta né chiamare `hitl_wait`.
  - Propone fino a **5 titoli** (Amato / Piaciuto / Non mi è piaciuto / Salta) con il medium preso dal seme (`medium`/`chiave`).
  - **Modalità semi (default)**: senza `candidati` legge i titoli `watched` non votati più recenti. Usa questa modalità per i profili con semi già presenti.
  - **Modalità candidati (`--candidati`)**: per titoli arbitrari non ancora nei semi (es. cold start), passa 1–5 chiavi tipizzate (`movie:<id>`/`tv:<id>`, `{ chiave }` oppure `{ tmdbId, medium? }`) via `--candidati '["movie:438631","tv:1396"]'` o `--json '{"candidati":["movie:438631","tv:1396"]}'`. Non legge `/seeds`, ignora `quanti` e `medium` globale, deduplica per chiave canonica (`movie:1420` ≠ `tv:1420`) ed esclude comunque i già saltati (salvo `--ignoraSaltati false`). Non usarla al posto del flusso semi senza motivo.
  - Alla conferma dell'utente il segnale viene scritto con chiave tipizzata e, se almeno un voto viene registrato, **la home si ricompila da sola**.
  - Alla proposta non scrive e non compila nulla: **non chiamare mai `segna_gusto`** per voti proposti o dedotti.
  - Dopo un audit o «curiamo», se `voti.vistiSenzaVoto` ≥ ~5 e l'utente non l'ha escluso, aprire `proponi_voti` è un passo naturale.

## Spiegazioni e schede titolo

- **`spiega`**: spiega perché un titolo è in una riga (contributi PPR per seme).
- **`vicini`**: trova titoli simili nel grafo (`k` fino a 100, default 20).
- **`dettaglio_titolo`**: legge la scheda completa (`titolo`, `anno`, `poster`, `trama`, `voto`, `generi`, `durata`, `trailer`). Se un campo è `null` o `[]`, omettilo senza inventare.

## Esempi rapidi

```text
yaca profili
yaca profili_stremio
yaca segna_gusto --tmdbId tv:1420 --tipo loved
yaca visti_non_votati --ignoraSaltati false
yaca proponi_voti --quanti 5
yaca proponi_voti --json '{"candidati":["movie:438631","tv:1396"]}'
yaca dettaglio_titolo --tmdbId 157336 --medium movie
```
