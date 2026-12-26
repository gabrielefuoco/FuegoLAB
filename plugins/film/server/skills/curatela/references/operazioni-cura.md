# Le 12 operazioni di cura YACA

Usale dentro `scrivi_cura` (`operazioni`) oppure nella chiave `operazioni` di `modifica_cura` (eccetto `cura.svuota`, ammessa solo su `scrivi_cura` come unica operazione). I `rowId` citati vanno letti prima con `yaca righe`.

| Operazione | Campi | Note |
| --- | --- | --- |
| `riga.rinomina` | `rowId`, `nome` (max 32 car.) | Vale per righe agente e motore. |
| `riga.stato` | `rowId`, `acceso` (bool) | Accende (`true`) o spegne (`false`) una riga. |
| `riga.ordina` | `ids` (`rowId[]`, max 24, senza duplicati) | Imposta l'ordine esplicito; verificato dopo `/compile` (`idSpariti`). |
| `riga.aggiungi` | `nome`, `semi` (max 20), `rowId?` | Nuova riga dell'agente. I semi sono di curiosità: non scrivono segnali. |
| `riga.togli` | `rowId` | Rimuove una riga dell'agente; su riga motore la **spegne** soltanto. |
| `riga.nascondi` | `rowId`, `nascosto?` (default `true`) | Solo righe motore **già spente**. Rimozione reversibile da `righe`/pannello/manifest (`righeMotore.nascoste`). Per ripristinare: `nascosto: false`. |
| `riga.semi` | `rowId`, `aggiungi?`, `togli?` | Solo righe dell'agente. Accetta `tmdbId` o chiavi tipizzate (`movie:<id>`/`tv:<id>`). Almeno uno tra `aggiungi` e `togli` non vuoto. |
| `riga.semiMotore` | `rowId`, `aggiungi?`, `togli?` | Solo righe del **motore**. **Solo chiavi tipizzate** (`movie:<id>`/`tv:<id>`, mai numeri nudi). Almeno uno tra `aggiungi` e `togli` non vuoto. |
| `riga.sposta` | `seme`, `da`, `a` | Macro: sposta un seme (preferisci chiave tipizzata) da `da` a `a` (`da !== a`). |
| `riga.unisci` | `righe` (esattamente 2 id diversi), `nome` | Macro: fonde due righe nella prima con nuovo nome e rimuove la seconda. |
| `riga.separa` | `rowId`, `nome`, `semi` | Macro: estrae i semi indicati in una nuova riga dell'agente. |
| `cura.svuota` | *(nessun campo)* | Riporta tutto all'automatico. **Unica operazione** ammessa nella richiesta; solo `scrivi_cura` e solo su richiesta esplicita. |

## Scorciatoie di `modifica_cura`

- `aggiungiRiga`: `{ nome, semi, rowId? }`
- `modificaRiga`: `{ rowId, nome?, semi?, acceso? }` (`semi` sostituisce il set della riga)
- `rimuoviRiga`: `rowId` (rimuove riga agente o spegne riga motore)
- `nascondiRiga`: `{ rowId, nascosto? }` (`false` per ripristinare una riga motore nascosta)
- `ordina`: `rowId[]`
- `operazioni`: array di operazioni grezze (es. `riga.semiMotore`, `riga.unisci`, `riga.separa`, `riga.sposta`)
- `expectedVersion`: opzionale (letta lato server; retry automatico su `409 conflitto_versione`)
- `completo`: `true` solo se serve l'intera home compilata.

Quando il medium del seme è noto (da `semi.chiave` o `righe.semiChiavi`), passa sempre la chiave tipizzata `movie:<id>` o `tv:<id>`.
