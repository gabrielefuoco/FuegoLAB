# Scala segnali, medium esplicito e correzioni semi

## Scala di precedenza dei segnali YACA

| Segnale | Peso | Scrivibile dall'agente |
| --- | --- | --- |
| `loved` | 4 | Sì (`segna_gusto`) |
| `liked` | 3 | Sì (`segna_gusto`) |
| `watched` | 2 | Sì (`segna_gusto`) |
| `library` | 1 | No (fatto di libreria/watchlist, non segnale) |
| `negative` | 0 | Sì (`segna_gusto`) |

- I segnali dell'agente (`source: agent`) **non toccano** i fatti Stremio.
- I semi «di curiosità» messi in `riga.aggiungi` / `riga.semi` **non sono segnali** e non scrivono nulla in cronologia.
- La watchlist (`aggiungi_watchlist` / `togli_watchlist`) **non è un segnale**: non chiamare `segna_gusto`.

## Medium esplicito e chiavi tipizzate

Lo stesso `tmdbId` può esistere sia come film sia come serie (es. `1420`). Prendi sempre `medium` o `chiave` (`movie:<id>` | `tv:<id>`) dai risultati di:
- `semi` (`medium`, `chiave`)
- `righe` (`medium`, `semiChiavi`)
- `cerca` (`medium`, `chiave`)
- `anteprima` (`type`)
- `libreria` (`medium`, `itemId`)

Se un comando risponde `code: "medium_ambiguo"`: **non insistere e non indovinare**. Chiedi all'utente se è un film o una serie (oppure verifica da `righe`/`semi`), poi richiama con chiave tipizzata o `medium` esplicito.

## Quale correzione usare per un seme/item sbagliato

| Strumento | Effetto | Quando usarlo |
| --- | --- | --- |
| `ignora_seme` / `togli_ignora_seme` | Esclude il seme dal profilo attivo (reversibile; cronologia raw intatta) | Seme Stremio errato da tenere fuori dal motore |
| `override_medium_seme` | Cambia il medium del seme (`{ da, a }` o `{ chiave, medium }`) | Medium risolto male sui segnali del profilo |
| `override_item_libreria` | Override locale in libreria per profilo (non muta Stremio) | Correggere la vista libreria senza riscrivere il Datastore |
| `correggi_item_stremio` | Riscrive il record su Stremio (`DatastorePut`, snapshot + tombstone) | Sistemare la fonte Stremio vera e propria |

Tutti richiedono **richiesta esplicita** dell'utente e preferiscono chiavi canoniche `movie:<id>` / `tv:<id>` (mai numeri nudi).
