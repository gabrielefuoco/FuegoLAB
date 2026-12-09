Sei un ingegnere dati. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
La tabella `foods` è popolata con alimenti italiani affidabili, e un barcode sconosciuto viene risolto e
messo in cache. Chiude il ticket `026` in `.scratch/wayfinder/tickets/026-dati-alimentari.md`.

PERIMETRO
Tuo: `server/src/apps/fitness/foodSources.ts`, `server/src/apps/fitness/seed/**`, gli script in
`package.json` del server, la migration per estendere `foods`, e i test relativi.
Non toccare `core/*`, `apps/books/*`, `gymEngine.ts`/`dietEngine.ts` (chiusi e testati: se ti serve una
funzione da lì, importala).

COSA LEGGERE PRIMA (i fatti sono già verificati: non ripartire da zero)
1. `.scratch/wayfinder/tickets/026-dati-alimentari.md` — compresa la sezione in fondo «Verificato sul
   campo».
2. `docs/research/food-data.md` — **tutto**. Contiene l'intestazione reale del CSV CREA (139 colonne),
   i 40 alimenti già mappati, la licenza, e la scoperta che la ricerca testuale di OpenFoodFacts è chiusa
   agli anonimi.
3. `docs/spec/03-fitness.md` — sezione *Schema* (blocco Dieta) e l'**Addendum** in fondo.
4. `server/src/apps/fitness/schema.ts` — la tabella `foods` come è oggi.

LAVORO
1. **Estendi `foods`** con le colonne emerse dal dataset: `prepState` (`raw`|`cooked`|null),
   `densityGPerMl` (real, nullable), `displayUnit` (`g`|`ml`, default `g`), `fetchedAt` (timestamp_ms,
   nullable). Genera la migration e committala.
2. **Seed CREA** — script `seed:crea` che:
   - scarica (o prende da un path indicato con `--file`) il CSV `crea_food_composition_tables.csv`
     (900 righe × 139 colonne, il mirror indicato in `food-data.md`);
   - mappa solo le colonne che ci servono (`name`, `category`, `food_code`, `portion`, `energy_kcal`,
     `proteins`, `lipids`, `available_carbohydrates`, `total_fiber`);
   - **normalizza `"tr"` → `0`** e i separatori decimali; se un valore non è numerico, non deve diventare
     `NaN`: scarta la riga e **conta** gli scarti nel riepilogo finale;
   - è idempotente (`upsert` su `uniqueIndex(source, externalCode)`);
   - **non** committa il CSV nel repo: lo scarica a runtime o lo legge da un path.
3. **Seed committato USDA (CC0)** — 50–100 alimenti base tradotti in italiano, in un file `.ts` o `.csv`
   dentro `seed/`, caricati da `seed:base` con `source: "crea"`? **No**: usa `source: "custom"` con
   `userId: null` e un `externalCode` tipo `usda:<id>`, oppure aggiungi `"usda"` all'enum di `source`.
   Scegli e documenta. Questo seed serve a non avere `foods` vuota al primo avvio.
4. **OpenFoodFacts per barcode** in `foodSources.ts`:
   - `getByBarcode(code)`: prima cerca in `foods` per `(source, externalCode)`; se c'è ed è più recente di
     30 giorni (`fetchedAt`), **non** chiama la rete;
   - altrimenti `GET https://world.openfoodfacts.org/api/v2/product/{barcode}.json` con **`User-Agent`
     custom** obbligatorio, timeout 5 s, e throttle a ≤ 15 richieste/minuto;
   - mappa `nutriments` (attenzione alle unità: `_100g`), e **scarta il prodotto se i macro non sono
     completi**: non salvare righe con `kcal` o proteine nulli come se fossero validi;
   - `diet_search_foods` per **nome** cerca solo nel DB locale (la ricerca testuale online è chiusa):
     documenta questo limite nel report.
5. **`seasonMonthsJson`** — mappa statica italiana (calendari MASAF/Coldiretti) per ~40–60 ortofrutticoli,
   applicata al seed dove il nome corrisponde.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → i 93 esistenti restano verdi, più i nuovi.
- test: il seed CREA reale (usando il CSV scaricato) non produce **nessun** `NaN`; «Pollo, petto, crudo» e
  «Pollo, petto, cotto, in padella» sono **due righe** con macro diversi.
- test: `seed` rilanciato due volte non duplica.
- test: `getByBarcode` con una fixture reale salva il prodotto; una fixture con macro incompleti **non**
  viene salvata; una seconda chiamata entro 30 giorni non fa richieste di rete (usa un contatore).
- test: un alimento `custom` non compare nella ricerca di un altro utente.
- scrivi nel report **quanti** alimenti ha importato e quanti ha scartato, con il motivo.

OUTPUT
`docs/research/food-seed-report.md` (max ~60 righe): comandi, numeri dell'import (importati/scartati),
scelta fatta per la fonte del seed committato, la regola di cache, e l'elenco di ciò che il ticket 025
deve usare da qui.
Ultima riga: `REPORT: food-seed — <una riga con l'esito>`, poi stampa solo quella.
