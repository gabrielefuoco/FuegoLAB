---
name: libreria-stremio
description: "Ispeziona e ripara la libreria YACA e la libreria Stremio alla fonte (Datastore), gestisce watchlist, rimuovi_visti (con conferma obbligatoria), override/rimozione item, addon Stremio, aggiornamenti YACA, shrink guard e snapshot/ripristino. Leggila per operazioni su libreria, watchlist o addon Stremio."
---

# Libreria, watchlist e addon Stremio

Usa `yaca help` o `yaca help <comando>` per flag, tipi ed esempi precisi.

**Sicurezza**: mai mostrare, ripetere o chiedere URL di installazione (`transportUrl`, `url`), token, `authKey` o PIN. L'URL passato a `installa` resta solo lato server e non compare mai nelle risposte.

**Regola base**: tutte le scritture su libreria, watchlist e addon sono **azioni dirette da eseguire solo su richiesta esplicita** dell'utente (nessuna card HITL).

## Vista YACA (`libreria`) vs fonte Stremio (`libreria_stremio`)

- **`libreria`** (`GET /api/profilo/libreria`): vista normalizzata e watchlist condivisa tra i profili YACA (`itemId`, `rawItemId`, `titolo`, `tipo`, `anno`, `stato`, `override`, `risoluzioniSospette`).
- **`libreria_stremio`**: record reali nel **Datastore `libraryItem`** di Stremio (attivi, tombstones, sospetti es. `tv:12477`, orfani, date/durate corrotte). Supporta `soloSospetti`, paginazione (`limit`/`offset`), `diagnostica: true` e `meta: true`.

## Operazioni sulla libreria YACA e watchlist

- **Watchlist = fatto di libreria, non un segnale** (non chiamare `segna_gusto`):
  - `aggiungi_watchlist`: passa `tmdbId` (risolvilo prima con `cerca`), `medium` (`movie` | `series`) e `titolo?`.
  - `togli_watchlist`: preferisci `itemId` letto da `libreria` (molti titoli Stremio usano id `tt...`).
- **Correzione locale reversibile (senza toccare Stremio)**: `override_item_libreria` (`itemId` o `chiave`, più `a` / `medium` / `tmdbId`, `motivo?`).
- **Rimozione locale**: `rimuovi_item_libreria` (`itemId` o `chiave`; soft-delete + esclusione dai semi).
- **`rimuovi_visti` (distruttivo — doppia fase obbligatoria)**:
  1. Chiama **prima** `yaca rimuovi_visti` senza `conferma` (o `--conferma false`) per ottenere l'anteprima (`GET /api/profilo/libreria/visti`: quanti e quali titoli verrebbero rimossi).
  2. Mostra l'anteprima all'utente e chiedi conferma esplicita in chat.
  3. **Solo dopo** la conferma esplicita richiama `yaca rimuovi_visti --conferma true` (`POST /api/profilo/libreria/visti`).

## Riparazione e snapshot della libreria Stremio

- `correggi_item_stremio`: corregge alla fonte tramite `DatastorePut` (es. `tv:12477` → `movie:12477`), con snapshot automatico e tombstone del vecchio id se cambia.
- `rimuovi_item_stremio`: scrive tombstone (`removed: true`), soft-delete locale ed esclusione dai semi. Usa `--dryRun` per la sola anteprima.
- `ripara_libreria_stremio`: ripara date mancanti/corrotte, tombstone e campi `state`/`duration` incoerenti. **Default: esegue subito** (`dryRun: false`, con snapshot automatico); passa `--dryRun` se vuoi solo l'anteprima.
- `snapshot_libreria_stremio`: `azione: "elenca"` o `"crea"` (output sanificato, mai `dati` grezzi).
- `ripristina_libreria_stremio`: ripristina lo snapshot scelto (quelli aggiunti dopo vanno a tombstone).

## Addon Stremio e aggiornamenti YACA

- `addon_stremio`: sola lettura — elenco addon sanificato e stato YACA (`installato`, `versioneInstallata`, `versioneUltima`, `aggiornabile`). Mai URL o token.
- `aggiorna_yaca`: `azione: "installa"` o `"aggiorna"` l'addon YACA in Stremio.
- `gestisci_addon_stremio`: `azione` ∈ `abilita | disabilita | riordina | rimuovi | aggiorna | installa | collezione-ripara`, con `dryRun` e `force` opzionali.
  - **Shrink guard (`409 addon_collezione_sospetta`)**: se una rimozione dimezza o azzera la collezione, YACA la blocca. Segnalalo chiaramente e usa `force: true` **solo** se l'utente autorizza esplicitamente.
- `snapshot_addon_stremio`: `azione: "elenca"` o `"crea"` (snapshot sanificati). Ogni scrittura crea comunque uno snapshot automatico, e ogni ripristino crea `pre-ripristino`.
- `ripristina_addon_stremio`: ripristina la collezione allo `snapshotId` scelto.

## Esempi rapidi

```text
yaca libreria_stremio --soloSospetti --diagnostica
yaca ripara_libreria_stremio --dryRun
yaca rimuovi_visti
yaca rimuovi_visti --conferma true
yaca addon_stremio
yaca gestisci_addon_stremio --json '{"azione":"disabilita","id":"com.esempio.addon","dryRun":true}'
```
