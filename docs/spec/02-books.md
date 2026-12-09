# 02 · App Libri (`appId: "books"`)

Riferimento codice: `transcript.txt:1086-1744` (tool + prompt + REST), `transcript.txt:5308-7045`
(implementazione completa), `transcript.txt:3415-4533` (renderer card e viste), `transcript.txt:717-1085`
(contratti frontend).

È la prima app perché è il caso più semplice e fa da banco di prova del Core: un agente, un DB di tre
colonne utili, zero calcolo deterministico.

## Un agente

| id          | nome     | thinking | tool                                                        |
| ----------- | -------- | -------- | ----------------------------------------------------------- |
| `librarian` | Libraio  | `low`    | `search_books`, `get_library`, `propose_book_actions`, `propose_book_delete` |

## Schema

```ts
books: id, userId→user, externalId (Google volumeId), isbn13,
       title, authorsJson, publishedYear, categoriesJson, description,
       coverPath (es. "<userId>/<bookId>.jpg"),
       dedupeKey,            // lower(title)|lower(primo autore), senza accenti né spazi doppi
       status('read'|'to_read'), rating (1..10 | null), notes,
       readAt (ISO YYYY-MM-DD, valorizzato solo se read),
       createdAt, updatedAt
  idx (userId, status, readAt, createdAt)
  idx (userId, status, rating)
  uq  (userId, dedupeKey)       // il duplicato lo rifiuta il DB, non la buona volontà del codice
  uq  (userId, externalId)      // resta, ma NON protegge: SQLite considera distinti i NULL
```

La libreria si ordina sempre dal più recente al più vecchio, con la chiave **normalizzata a testo**:
`coalesce(read_at, date(created_at / 1000, 'unixepoch'))`. La divisione è obbligatoria: la colonna è in
`timestamp_ms`, e `coalesce(text, integer)` confronterebbe tipi diversi (ogni `TEXT` ordina sopra ogni
`INTEGER` in `DESC`).

## I quattro tool

### 1. `search_books`

```ts
{ query: string, author?: string, maxResults?: number /* default 5, max 8 */ }
→ { results: BookEditionCandidate[] }
```

Ricerca **a due stadi**: prima `langRestrict=it`, se non esce nulla fallback senza filtro lingua — perché
anche le edizioni italiane vere sono a volte mal taggate (`en`), e certi titoli (Dune) non hanno
un'edizione IT nei primi risultati.

**Ranking corretto** (misurato, `docs/research/google-books.md` §4). Il punteggio del transcript
(copertina +4, ISBN-13 +3, sinossi +2, anno +1, autori +1) da solo **sbaglia l'edizione**: mette il
Vol. 3 de *L'amica geniale* prima del Vol. 1, l'edizione inglese di *Norwegian Wood* prima dell'Einaudi,
e sui classici preferisce `E-text`/`Lebooks` alle edizioni vere. Serve:

```
+4 se language === "it"
+3 se il titolo normalizzato è esatto o prefisso della query
−5 per pattern non-libro / guide: "Analisi del libro", "Book Analysis", "Quicklet", "Audio-eBook", "Studio su"
```

Il resto del punteggio del transcript resta. Dedup per `externalId` **dopo** il ranking.

Altri fatti misurati che entrano nel codice:

- `printType=books` **non** esclude audiolibri né ebook: un `Audio-eBook` della *Coscienza di Zeno* passa.
  La stessa ricerca produce fino a 9 `externalId` per lo stesso libro: le alternative servono, e il
  ranking deve scegliere.
- **`inauthor:` funziona e va usato** quando l'utente dice l'autore: restringe molto (`146` vs `931`
  risultati) e porta il volume giusto in cima.
- **Api key obbligatoria**: senza `GOOGLE_BOOKS_API_KEY` l'endpoint risponde `429` dalla prima richiesta.
  Inoltre `if (!res.ok) return []` (dal transcript) va eliminato: trasformare un errore di quota in lista
  vuota fa sembrare «libro non trovato» un problema di configurazione.
- **Copertine**: usare `zoom=2` (300×420, nitido) e non `zoom=1` (128×179); scartare la risposta se
  `Cache-Control: max-age <= 60` o se il corpo è < 2500 B — è il placeholder «image not available»,
  che per altro risponde `200` con un PNG.

### 2. `get_library`

```ts
{ status?: "read"|"to_read"|"all", minRating?, maxRating?, search?, limit? /* default 50, max 200 */ }
→ { totalMatched, books: [...] }
```

Ordine **sempre** dal più recente al più vecchio. Output **compatto**: niente sinossi lunghe, per
proteggere il budget di token. `limit` di default nel tool: 80.

### 3. `propose_book_actions`

Accetta un **array**: «ho letto X, Y e Z» deve produrre un unico carosello coerente nello stesso
`turnId`.

```ts
{ actions: [{
    mode: "add" | "update",       // update richiede bookId
    bookId?: string,
    status: "read" | "to_read",
    rating?: number | null,
    readAt?: string | null,       // default: oggi lato backend se status = read
    notes?: string | null,
    metadata: BookEditionCandidate,
    alternatives?: BookEditionCandidate[]   // 2–3 edizioni per «Cambia edizione»
}] }
→ { status: "pending_user_confirmation", createdActionIds: string[], summary: string }
```

Comportamento: valida l'ownership di ogni `bookId`, inserisce le righe in `pending_actions` con
`actionType: "book.upsert"`, chiama `ctx.emitHitlProposed` per ognuna così il frontend riceve la card
**prima** che il turno finisca. Non tocca mai `books`.

### 4. `propose_book_delete`

```ts
{ bookId: string, reason?: string }
```

Verifica ownership, salva in `pending_actions` con snapshot di titolo/autori/copertina (serve alla
card e alla ricevuta anche dopo la cancellazione della riga).

## Handler di commit

`book.upsert`:

1. se c'è una `coverUrl` valida, scarica l'immagine in `/app/data/covers/<userId>/<bookId>.jpg`
   (fallimento del download **non** blocca il salvataggio: `coverPath = null`)
2. `INSERT` o `UPDATE` filtrato per `userId`; se esiste già una riga con lo stesso `externalId` la
   aggiorna invece di duplicarla (caso «era in Da leggere, ora ho finito»)
3. normalizza: `rating` solo se `status === "read"` (clamp 1–10, arrotondato), `readAt` default oggi
4. ritorna `{ bookId, title, status, rating }` → salvato in `result_json`, mostrato dalla ricevuta

`book.delete`: elimina la riga `WHERE id = ? AND user_id = ?` e rimuove il file copertina.

## System prompt del Libraio

Tre blocchi, tutti necessari (transcript 1086–1744):

1. **Anti-stale**: la libreria cambia fuori dalla chat (conferme HITL, modifiche manuali, altre chat);
   i risultati di `get_library` nei messaggi precedenti sono potenzialmente obsoleti; prima di
   consigliare, rispondere sullo storico o controllare duplicati, richiamare **sempre** `get_library`.
2. **Flusso di registrazione obbligatorio**: `get_library` (esiste già?) → `search_books` (metadati
   ufficiali in italiano) → **una sola** chiamata `propose_book_actions` con tutte le azioni del turno.
   `rating` solo se l'utente ha espresso un voto. Se era in `to_read` e l'utente dice di averlo letto:
   `mode: "update"` con il suo `bookId`.
3. **Consigli**: `get_library` con `minRating: 8` per capire cosa ama, voti bassi e note come segnali
   negativi, 3–4 titoli con titolo/autore/anno e 2 righe di motivo. **Non** chiamare
   `propose_book_actions` sui consigli: si propongono in testo, l'utente decide.

## REST di dominio

| Metodo | Path | Note |
| ------ | ---- | ---- |
| GET | `/api/books?status=&q=` | vista Libreria; ordine recente→vecchio |
| PATCH | `/api/books/:id` | modifica manuale dal dettaglio (stato, voto, data, nota) |
| DELETE | `/api/books/:id` | dal dettaglio |
| GET | `/api/books/covers/:file` | serve solo copertine dell'utente loggato, `Cache-Control: private, max-age=604800, immutable` |

## Frontend (M1)

- `bookHitlRenderers`: `book.upsert` e `book.delete` implementano `getHeader` / `CardBody` / `ReceiptRow`.
- Card: copertina + titolo + autori + anno, «Cambia edizione (n)» che apre le alternative in un foglio
  **fixed** (mai dentro l'`overflow-x` del carosello), segmented Letto/Da leggere, **Stepper 1–10** a
  destra (nascosto se Da leggere), data lettura, nota 1–2 righe.
- Stepper del Core: da `null` il primo tap su `+` vale 7 e su `−` vale 5; tap sul numero centrale
  azzera a `null` (`allowClear`). Riusato identico in Fitness per kg/reps/RPE.
- Libreria: segmented Letti (n) / Da leggere (n), ricerca istantanea titolo/autore, chip voto
  (Tutti · 9–10 · 7–8 · ≤6 · Senza voto), toggle ordinamento Recenti/Voto, righe piatte (niente card
  dentro card), badge voto a destra.
- `BookDetailSheet`: bottom sheet su mobile / drawer destro su desktop; modifica manuale, «Segna come
  letto», «Chiedi simili in chat» (apre una **nuova** chat precompilata: zero contesto sporco).
- Desktop: split view 45% chat / 55% libreria; confermare una card aggiorna la libreria accanto senza
  cambiare schermata (`invalidateQueries(["books","library"])`).

## Trappole note

- `uq_books_user_external` non protegge da duplicati quando `externalId` è `NULL` (libro inserito a
  mano): per questo esiste `dedupe_key` con indice univoco.
- Il download copertina deve avere timeout, limite di dimensione e allowlist di content-type: un SVG
  servito con il suo content-type è un vettore di XSS — vedi G-05.
- `GET /api/books/covers/:file` sta sotto `requireAuth`: va bene per `<img>` same-origin con cookie,
  ma va documentato e testato (altrimenti la libreria sembra senza copertine).
