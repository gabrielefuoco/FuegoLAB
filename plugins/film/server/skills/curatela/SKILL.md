---
name: curatela
description: "Legge lo stato della home, analizza qualità e duplicati, cerca titoli e modifica/compila la cura YACA (delta con modifica_cura, riscrittura completa o cura.svuota con scrivi_cura, limiti, righe motore, righe nascoste e semiMotore). Leggila prima di curare, analizzare o riordinare le righe della home."
---

# Curatela della home YACA

Prima di chiamare comandi articolati usa `yaca help` o `yaca help <comando>` per flag, tipi ed esempi aggiornati. Non duplicare qui i flag: segui il flusso, i limiti e le trappole sotto.

Per il dettaglio di tutte le **12 operazioni** della cura (campi esatti e regole), leggi `skills/curatela/references/operazioni-cura.md`.

## Flusso consigliato

1. **Orientati**: `yaca stato` (profilo attivo, conteggi semi, `libreriaSospette` compatto con `totale`, `errori?`, `perMotivo` ed `esempi` max 3 senza duplicare `risoluzioniSospette`, riepilogo righe, versione cura, ultima compilazione, `segnaliDopo`, `documenti` solo path, `voti` con `vistiSenzaVoto`/`saltati`/`esempi`).
2. **Leggi il dettaglio che serve**:
   - `yaca semi` (paginato; restituisce `medium` e `chiave` tipizzata `movie:<id>` | `tv:<id>`).
   - `yaca righe` (`semiChiavi` allineate a `semi`; usa `--dettagliSemi` per `titoliTotale`, `titoliDettagli`, conteggio `anime` e `semiDettagli` via `?dettagli=1` o fallback batch `POST /api/agent/v1/semi/dettagli`; `--incluseNascoste` per vedere anche righe nascoste con `nascosta: true` e `stato: "spenta"`; `--titoliMax` 0..60).
   - `yaca cura` (`versione` e operazioni salvate — obbligatoria prima di `scrivi_cura`).
3. **Analizza**: `yaca analizza_home` prima di creare nuove righe, per gli audit e dopo ogni `compila`.
   - Passa i vincoli letti da `persone/<slug>/gusti.md` in `vincoli` (es. `["no anime"]`) ed `escludiSemi` (chiavi `movie:<id>`/`tv:<id>`): i semi e i `titoliDettagli` fuori vincolo finiscono in `violazioniVincolo`, e i semi scoperti esclusi in `esclusiDaVincolo` (senza duplicare `semiScoperti`).
   - Usa `dettagliSemi: true` per audit di coerenza seme↔nome riga (batch `POST /api/agent/v1/semi/dettagli` chunk ≤100 chiavi con fallback cache locale max 60, invece di decine di chiamate singole).
   - Opzioni utili: `includiSpente`, `sogliaTitoliComuni` (default 3), `sogliaQuasiVuota` (default 4), `sogliaSovrapposizioneSemi` (default 0.5).
4. **Risolvi titoli e verifica**:
   - `yaca cerca --tipo titolo --q "..." [--medium movie|series]`: restituisce `{ chiave?, tmdbId, medium, titolo, anno?, poster?, voto?, nota? }` con `tentativi` (timeout 30s, retry breve su errori transitori). Se `medium` è `null`, confermalo prima di scrivere.
   - `yaca anteprima` accetta `prompt`/`testo`, `id`, `ids` (batch max 10), `rowId` o `filters`. Deduce `type` da `cataloghi`/`righe`, normalizza `tmdb:tv:`/`tmdb:movie:` → `tv:`/`movie:`, espone `anime` e mostra anche righe spente con titoli salvati (`spenta: true`, oppure `code: "riga_spenta"` se vuote).
5. **Applica la cura**:
   - **Ritocchi incrementali**: preferisci `modifica_cura` (delta lato server: `aggiungiRiga`, `modificaRiga`, `rimuoviRiga`, `nascondiRiga`, `ordina`, `operazioni`). Legge `expectedVersion` da solo e ritenta una volta su `409 conflitto_versione` riportando `ritentativi`.
   - **Riscrittura completa o `cura.svuota`**: usa `scrivi_cura` passando `expectedVersion` letta da `cura`. Per conservare righe dell'agente esistenti mantieni le relative `riga.aggiungi`.
   - **`compila`**: usalo solo quando serve ricompilare senza cambiare la cura (dopo nuovi segnali, dopo scritture con `compila: false` o dopo un errore del motore).
6. **Ricontrolla**: dopo ogni compilazione rilancia `yaca analizza_home`. Se compaiono righe vuote o sovrapposizioni `alta`, sistemalo nello stesso giro.

## Qualità della curatela e anti-duplicazione

- **Ogni riga = una tesi distinta**: niente doppioni né sinonimi (es. non tenere insieme «Sitcom» e «Sitcom americane», «Sci-fi» e «Fantascienza», «Superhero» e «Superhero Marvel & DC»).
- **Poche righe ben fatte**: preferisci ridurre, fondere (`riga.unisci`), rinominare o riscrivere i semi di righe esistenti invece di aggiungerne di nuove. Usa `semiScoperti` per vedere se un gusto resta davvero fuori.
- **Audit completo**: includi la **qualità Esplora** (`valuta_cataloghi` sui cataloghi attivi/candidati + `storico_cataloghi`; vedi skill `cataloghi`) e verifica la **watchlist** rispetto ai vincoli del profilo (YACA v8 filtra il serving della watchlist: segnalalo con `anteprima`/`valuta_cataloghi` senza filtri client-side).
- I semi usati in `riga.aggiungi`/`riga.semi` sono **semi di curiosità**: non scrivono segnali in cronologia.

## Limiti e risposte

- Limiti: **24 righe** per profilo, **32 caratteri** per nome riga, **20 semi** per riga, **60 operazioni** per richiesta (`cura.svuota` deve essere l'unica operazione e si usa solo su richiesta esplicita).
- **Delta vs compilazione**: `modifica_cura` restituisce due liste separate: `righeModificateDalDelta` (tocchi espliciti) e `righeCambiateCompilazione` (diff completo di `/compile`). **Riporta all'utente solo le `righeModificateDalDelta`**; le altre sono effetto della compilazione.
- **Risposte compatte**: `modifica_cura`, `scrivi_cura` e `compila` omettono di default i titoli completi (`esito`, `durataMs`, delta, `curaVersione`, `segnaliDopo`, `tentativi`, `ritentativi`). Passa `completo: true` solo se serve davvero l'intera home compilata.

## Trappole ed errori frequenti

- **Pre-validazione `row_id_non_trovato` e `idSpariti`**: prima del PUT, `modifica_cura`/`scrivi_cura` controllano i `rowId` citati contro `/rows`; se ne manca uno tornano `row_id_non_trovato` senza scrivere (rileggi `righe`). Dopo la compilazione verificano l'ordine effettivo: se mancano id tornano `status: "partial"` con `idSpariti`.
- **Compilazione concorrente o parziale**: su `409 compilazione_in_corso` l'auto-compilazione ritenta fino a 3 volte (`tentativi`). Se torna `status: "partial"` (`409 compilazione_in_corso`, `503 motore_giu`, ordine fallito o avviso `righeMotore`), dillo chiaramente: la home precedente resta online.
- **Righe motore (`righeMotore` / `righeMotore.nonRispettate` / `righeMotoreNonRispettate`)**: i dati arrivano dai campi nativi di `POST /compile` (`righeMotore`, `righeMotoreNonRispettate`, `righeCambiate` con `azione: "rigenerata"`, `migrazioniRighe`) con ripiego locale. Se compare un avviso (riga motore spenta rigenerata con nuovo id, rinomina persa o id sparito), **rileggi `righe` e riapplica la modifica una sola volta con gli id nuovi**; se persiste fermati e spiega cosa non è stato rispettato **senza annunciare come fatto ciò che non lo è**.
- **Righe motore nascoste (`riga.nascondi`)**: non esiste un `riga.elimina` definitivo per le righe del motore. `riga.nascondi { rowId, nascosto? }` è la **rimozione reversibile** di una riga motore **già spenta** (sparisce da `righe`, stato, pannello e manifest e compare in `righeMotore.nascoste`). Non usarla su righe dell'agente (lì usa `rimuoviRiga`/`riga.togli`); se è accesa spegnila prima. Per vederle usa `yaca righe --incluseNascoste`; per ripristinarle usa `modifica_cura` con `nascondiRiga { rowId, nascosto: false }` (o `cura.svuota`).
- **Semi sulle righe motore (`riga.semiMotore`)**: accetta **solo chiavi tipizzate** (`movie:<id>` | `tv:<id>`, mai numeri nudi) e solo righe del motore; sulle righe agente resta `riga.semi`.

## Esempi rapidi

```text
yaca stato
yaca righe --dettagliSemi --titoliMax 10
yaca analizza_home --json '{"vincoli":["no anime"],"dettagliSemi":true}'
yaca cerca --tipo titolo --q "dune" --medium movie
yaca modifica_cura --json '{"aggiungiRiga":{"nome":"Fantascienza d'\''autore","semi":["movie:438631","movie:157336"]}}'
yaca modifica_cura --json '{"nascondiRiga":{"rowId":"r_motore_vecchia","nascosto":false}}'
yaca scrivi_cura --json '{"expectedVersion":3,"operazioni":[{"op":"cura.svuota"}]}'
```
