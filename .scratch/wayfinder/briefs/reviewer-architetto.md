Sei un revisore architetto. Lavora nella repo `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Valutare se il piano di lavoro contenuto in `.scratch/wayfinder/` è costruibile davvero, e dove si
romperà. Non devi scrivere codice: devi scrivere una review.

COSA LEGGERE (in quest'ordine)
1. `.scratch/wayfinder/map.md` e `.scratch/wayfinder/TRACKER.md` — la mappa e le convenzioni.
2. `docs/spec/00-overview.md`, poi `docs/spec/01-core-backend.md`, `docs/spec/02-books.md`,
   `docs/spec/90-gaps.md`.
3. I 31 ticket in `.scratch/wayfinder/tickets/` (leggi almeno tutti i `blocked_by` e i milestone).
4. A campione, per capire quanto è affidabile il materiale: `docs/source/transcript.txt` righe
   5311-5750 (PiSessionHost) e 9306-9506 (schema DB). L'indice è in `docs/source/INDEX.md`.

DOMANDE A CUI RISPONDERE, UNA PER UNA
1. **Fattibilità**: quali passaggi dipendono da API che il materiale dichiara non verificate, e cosa
   succede al Core se una di quelle firme è diversa? Il ticket 005 è sufficiente a sbloccare, o serve
   anche altro?
2. **Ordine**: le dipendenze (`blocked_by`) sono corrette? Cosa è bloccato senza motivo, e cosa
   invece può partire prima? La frontiera attuale (`bash .scratch/wayfinder/frontier.sh`) è sensata?
3. **Buchi**: quale lavoro necessario non ha un ticket? Elenca solo ciò che manca davvero, non ciò che
   sarebbe bello avere.
4. **Contraddizioni**: dove due ticket (o un ticket e la spec) chiedono cose incompatibili? In
   particolare: timestamp, deduplica libri, semantica di abort, transazioni SQLite.
5. **Uscita di M0**: la definizione di «fatto» (backend + API testate, deploy sul mate) è verificabile
   con i test elencati nel ticket 022? Cosa manca per poter dire «M0 chiuso» senza autoinganno?
6. **Rischio numero uno**: se dovessi scommettere su cosa farà perdere più tempo, cosa scegli e perché?

REGOLE
- Nessuna affermazione generica: ogni punto cita file e riga/sezione.
- Se qualcosa nel materiale è sbagliato, dillo con la correzione concreta (la riga di codice o la
  decisione da prendere).
- Non riscrivere i ticket. Segnala.

OUTPUT
Scrivi la review completa in `docs/reviews/2026-12-08-architetto.md` (crea la cartella se serve),
in italiano, massimo ~150 righe, strutturata con le 6 domande come intestazioni.
L'ultima riga del file deve essere:
`REPORT: architetto — <una riga con il problema più grave trovato>`
Quando hai finito stampa a schermo solo quella riga `REPORT:`.
