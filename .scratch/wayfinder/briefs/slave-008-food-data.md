Sei un ricercatore tecnico, con attenzione alle licenze. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Trovare **da dove vengono i dati alimentari** dell'app dieta, con licenza chiara, e scrivere il documento
che chiude il ticket `008` in `.scratch/wayfinder/tickets/008-ricerca-banche-dati-alimentari.md`.
Senza questa risposta il Nutrizionista non può calcolare un solo macro.

REGOLE
- L'unico file che scrivi nella repo è `docs/research/food-data.md`. Niente installazioni nel progetto:
  se ti serve un dataset, scaricalo in `/tmp/` per ispezionarlo.
- Hai accesso al web. **Cita sempre la fonte con il link**, e distingui ciò che hai verificato scaricando
  il file da ciò che hai letto in una pagina.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/008-ricerca-banche-dati-alimentari.md` — le domande esatte.
2. `docs/spec/03-fitness.md` — sezione *Schema*, blocco Dieta: la tabella `foods` ha già una forma
   (`source`, `externalCode`, `name`, `category`, macro per 100 g, `seasonMonthsJson`, `defaultPortionG`).
3. `docs/source/transcript.txt:367-537` — la nota originale: OpenFoodFacts è ottimo per i prodotti
   confezionati ma ha buchi sugli alimenti freschi italiani (petto di pollo crudo, pasta di semola,
   ricotta vaccina). Verifica se è vero.

DOMANDE A CUI RISPONDERE, CON PROVE
1. **CREA / BDA** (Banca Dati di Composizione degli Alimenti, ~800-900 alimenti italiani):
   - esiste un download pubblico (CSV, Excel, PDF strutturato)? Da dove, con che URL?
   - **che licenza ha**? È redistribuibile in un repo pubblico, o solo uso personale, o cita la fonte?
   - il file scaricato: quante righe, quali colonne, che unità (per 100 g?), ci sono kcal/proteine/
     carboidrati/grassi/fibre? Incolla l'intestazione reale delle colonne.
2. **Alternative italiane** se CREA non è redistribuibile: IEO, INRAN storico, tabelle regionali, USDA.
   Quale è la migliore combinazione *licenza + copertura italiana*? Motiva.
3. **OpenFoodFacts**:
   - API per barcode (`/api/v2/product/{barcode}.json`) e ricerca testuale: funzionano senza account? Con
     che rate limit dichiarato?
   - che risultato danno tre ricerche reali: «petto di pollo crudo», «ricotta vaccina», «pasta di semola»?
     Riporta i primi 3 risultati con nome, marca e macro — serve a capire se i buchi esistono davvero.
   - il dump completo: formato, dimensione, licenza (ODbL?).
4. **Campi mancanti**: lo schema `foods` basta? Serve un'unità per i liquidi (ml)? Un flag «crudo/cotto»?
   Lo `seasonMonthsJson` è realistico da popolare per gli alimenti freschi italiani, e da dove si prende?
5. **Cache**: se un barcode viene risolto da OpenFoodFacts, si salva in `foods` con `source:
   openfoodfacts`? Con quale regola di refresh? Il vincolo `uniqueIndex(source, externalCode)` regge?

OUTPUT — `docs/research/food-data.md`, in italiano, max ~150 righe
Struttura: (a) tabella delle fonti con licenza, formato, copertura, link; (b) verdetto secco su quale è
**primaria** e quale **fallback**; (c) intestazione reale delle colonne del dataset scelto; (d) una
proposta di ~40 alimenti base italiani già mappati sulle colonne di `foods` (una tabella, valori reali
presi dal dataset — serve a dimostrare che lo schema regge); (e) i comandi `curl`/download usati;
(f) cosa resta da decidere all'utente, se qualcosa è ambiguo.

L'ultima riga del file deve essere:
`REPORT: food-data — <una riga con la scoperta più importante>`
Quando hai finito, stampa a schermo solo quella riga.
