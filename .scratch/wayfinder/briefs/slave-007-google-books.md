Sei un ricercatore tecnico. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Misurare **Google Books API** come servizio metadati di un'app che registra libri letti in italiano, e
scrivere il documento che chiude il ticket `007` in
`.scratch/wayfinder/tickets/007-ricerca-google-books.md`.

REGOLE DI ISOLAMENTO (lavori in parallelo ad altri due agenti)
- **Non modificare nessun file della repo** tranne `docs/research/google-books.md`.
- Usa `curl` da shell. Niente installazioni, niente `package.json`.
- Non c'è una API key: misura il comportamento **anonimo**, che è il caso reale di partenza.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/007-ricerca-google-books.md` — le domande esatte.
2. `docs/spec/02-books.md`, sezione *I quattro tool* → `search_books`.
3. Materiale di partenza: `docs/source/transcript.txt` righe 1086-1744 (in particolare
   `googleBooks.ts`: due stadi `langRestrict=it` → fallback, ranking che premia copertina/ISBN/sinossi,
   `normalizeCoverUrl`).

MISURAZIONI RICHIESTE (numeri, non impressioni)
1. **Quote**: quante richieste consecutive prima del primo errore? Che HTTP status e che corpo? Documenta
   il conteggio esatto e il tempo trascorso.
2. **Italiano**: 6-8 ricerche reali, ognuna con `q` + `langRestrict=it`, poi la stessa senza il filtro.
   Casi suggeriti (adatta se non trovano nulla): «Il nome della rosa» Eco, «Le città invisibili»
   Calvino, «Solaris» Lem, «Dune» Herbert, «Sapiens» Harari, «La coscienza di Zeno» Svevo, «Norwegian
   Wood» Murakami, «L'amica geniale» Ferrante. Per ognuna riporta: primo risultato (titolo, autori,
   anno, lingua), presenza di copertina, ISBN-13, sinossi, e se è un'edizione italiana.
3. **Copertine**: prendi 3 URL di `imageLinks` e verifica con `curl -sI`: schema (http o https),
   eventuali redirect (dove puntano, quanti), `content-type`, `content-length`, e cosa succede
   aggiungendo `&zoom=2`/`&zoom=3`. Serve capire se un download alla conferma HITL è indispensabile.
4. **`printType=books`**: esclude audiolibri/ebook duplicati? Cerca un titolo noto e conta i duplicati
   dello stesso libro con `externalId` diversi.
5. **Combinazioni**: `q` + `inauthor:` funziona? Titoli con apostrofo (`L'amica geniale`), accenti,
   articoli iniziali (`Il`, `La`, `Le`) — cosa restituisce?
6. **Ordinamento**: l'ordine di default di Google è per rilevanza o per anno? Il ranking proposto dal
   transcript (copertina +4, ISBN +3, sinossi +2, anno +1, autori +1) sceglierebbe l'edizione giusta su
   quei casi reali? Prova ad applicarlo a mano sui risultati che hai raccolto.

OUTPUT — `docs/research/google-books.md`, in italiano, max ~150 righe
Struttura: tabella delle 6-8 ricerche (query → primo risultato → copertina/ISBN/sinossi → italiana?);
poi la sezione quote con i numeri; poi copertine (schema, redirect, durata percepita); poi un verdetto
secco su: «serve la API key?» e «la cache locale delle copertine è obbligatoria o è un
miglioramento?»; infine le raccomandazioni concrete per il servizio (fallback, ranking, timeout).
Incolla i comandi `curl` che hai usato, così sono riproducibili.

L'ultima riga del file deve essere:
`REPORT: google-books — <una riga con la scoperta più importante>`
Quando hai finito, stampa a schermo solo quella riga.
