Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
L'app Libri esiste: l'agente Libraio registra letture e consiglia, **senza mai scrivere direttamente** nel
DB di dominio. Chiude il ticket `021` in `.scratch/wayfinder/tickets/021-backend-libri.md`.

PERIMETRO
Tuo: `server/src/apps/books/*` (schema già fatto, il resto no: `googleBooks.ts`, `booksService.ts`,
`tools.ts`, `hitlHandlers.ts`, `prompt.ts`, `index.ts`), più la registrazione in
`server/src/core/registry/index.ts`. Non toccare `core/*`.
Se serve un campo nuovo in `shared/src/books.ts`, aggiungilo in modo additivo.

COSA LEGGERE PRIMA (in quest'ordine, sono tutti brevi)
1. `.scratch/wayfinder/tickets/021-backend-libri.md` — comprese le **tre** sezioni in fondo («Note dalla
   review», «Decisioni già prese», «Verificato sul campo»). Contengono le risposte: non inventare.
2. `docs/research/google-books.md` — **tutto**. È la misurazione sul campo: ranking, placeholder, quota.
3. `docs/spec/02-books.md` — il contratto completo dell'app: 4 tool, handler, system prompt, REST.
4. `server/src/core/registry/types.ts` — la firma `HitlHandler` (ha `payloadSchema`, `resolveAssets`,
   `cleanup`) e `BackendAppDefinition`. Il motore HITL è già fatto e non va toccato.
5. `docs/spec/01-core-backend.md` §HITL engine — le tre regole che i tuoi handler devono rispettare.
6. `docs/source/transcript.txt:6400-6900` — l'implementazione originale, da cui partire e da cui
   **discostarsi** nei punti segnalati dai documenti.

LAVORO
1. `googleBooks.ts` — ricerca a due stadi (`langRestrict=it` → fallback senza filtro), `printType=books`,
   timeout 8 s con `AbortSignal` **propagato dal tool** (`execute` riceve `signal`), dedup per
   `externalId`, e il **ranking corretto**:
   `+4` copertina · `+3` ISBN-13 · `+2` sinossi · `+1` anno · `+1` autori · **`+4` se `language === "it"`**
   · **`+3` se il titolo normalizzato è esatto o prefisso della query** · **`−5` per pattern non-libro**
   (`Analisi del libro`, `Book Analysis`, `Quicklet`, `Audio-eBook`, `Studio su`).
   **Mai `if (!res.ok) return []`**: `429`/`403` sono errori, non «nessun risultato». Restituisci un errore
   tipizzato che dica «quota esaurita o API key mancante».
2. `booksService.ts` — TypeScript puro, `userId` sempre primo argomento: `list`, `getById`,
   `upsertFromHitl`, `patchDirect`, `remove`, `resolveCoverFilePath`, e la funzione di normalizzazione
   `dedupeKey(title, authors)` (minuscole, senza accenti, spazi collassati, primo autore).
   `upsertFromHitl` cerca per `bookId` → `dedupeKey` → `externalId` e **aggiorna** invece di inserire.
   Ordinamento: `coalesce(read_at, date(created_at / 1000, 'unixepoch'))` (la colonna è in ms).
3. `downloadCoverLocally` — `zoom=2` (URL `https://books.google.com/books/content?id=<id>&printsec=frontcover&img=1&zoom=2`),
   allowlist host, **magic bytes** JPEG/PNG/WebP (non il `Content-Type`), `Content-Length` verificato,
   lettura a chunk con abort oltre 2 MB, max 2 redirect solo verso host in allowlist. Scarta il
   placeholder: se `Cache-Control: max-age <= 60` **o** il corpo è `< 2500 B` → nessuna copertina
   (`coverPath = null`, il libro si salva comunque). Rimuovi i `<bookId>.*` precedenti prima di scrivere.
4. `tools.ts` — i 4 tool con TypeBox. `propose_book_actions` accetta un **array** e crea una card per
   elemento nello stesso `turnId`, chiamando `ctx.emitHitlProposed` subito per ognuna. Restituisce
   `{ status: "pending_user_confirmation", createdActionIds, summary }`. **Non tocca `books`.**
   Ogni tool dichiara anche il proprio `label` leggibile (serve al client per la pillola di stato).
5. `hitlHandlers.ts` — `book.upsert` e `book.delete` con `payloadSchema` (TypeBox) e, per l'upsert,
   `resolveAssets` che scarica la copertina **fuori** dalla transazione. `book.delete` rimuove riga e
   file; `cleanup` rimuove il file dopo il commit.
6. `prompt.ts` — **copia il system prompt di `docs/spec/02-books.md` per intero**, non riassumerlo. È il
   pezzo che decide se l'agente propone una card o cinque.
7. `index.ts` — `BackendAppDefinition` (`id: "books"`, agente `librarian` con `toolNames` = i 4 nomi,
   `thinkingLevel: "low"`) + route `GET/PATCH/DELETE /api/books` e `GET /api/books/covers/:file`
   (ownership + `safeResolveUnder`). Registra l'app in `core/registry/index.ts`.
8. `bun run db:generate` non serve: lo schema books è già migrato (tabella presente). Verifica che le
   colonne che usi esistano davvero (`dedupe_key` c'è).

VERIFICA (senza consumare token: mocka l'HTTP di Google)
- `bun run typecheck` → exit 0; `bun test` → verde.
- test con fixture: `search_books("L'amica geniale", author "Ferrante")` → il **Vol. 1** è la prima
  proposta; «La coscienza di Zeno» → **non** un `Audio-eBook` né un `E-text`; la ricerca senza key → errore
  tipizzato, non lista vuota.
- test: `propose_book_actions` con 3 libri crea 3 righe in `pending_actions` e **zero** in `books`.
- test: confermare le 3 card (usando il motore HITL vero) crea 3 libri; riproporre lo stesso libro **non**
  crea un duplicato (grazie a `dedupe_key`).
- test: due libri con stesso titolo/autore ma `externalId` nullo → il secondo è un `409` o un update, mai
  un secondo insert.
- test: una copertina placeholder (< 2500 B) non viene salvata.
- test: `GET /api/books/covers/../app.db` → 404/400, mai il file.

OUTPUT
`docs/research/books-report.md` (max ~70 righe): file creati, esito dei test con i loro nomi, la tabella
degli score finale, e le due cose che restano alla UI (ticket 029).
Ultima riga: `REPORT: books — <una riga con l'esito>`, poi stampa solo quella.
