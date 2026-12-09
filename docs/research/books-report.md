# Report Backend App Libri (Ticket 021)

## File creati e aggiornati
- `server/src/apps/books/googleBooks.ts`: ricerca 2 stadi (`langRestrict=it` -> fallback), `printType=books`, `inauthor:`, `AbortSignal` + timeout 8 s, errori tipizzati `GoogleBooksError` (`MISSING_API_KEY`, `QUOTA_EXCEEDED` su 429/403), ranking rivisto e dedup per `externalId`.
- `server/src/apps/books/booksService.ts`: service puro su `userId` (`list`, `getById`, `upsertFromHitl`/`upsertFromHitlSync`, `patchDirect` con clamp 1–10 e `readAt`, `remove`/`removeSync`, `resolveCoverFilePath` con `safeResolveUnder`, `dedupeKey`), ordinamento `coalesce(read_at, date(created_at / 1000, 'unixepoch'))`, download copertine `zoom=2` con allowlist host, max 2 redirect, limite 2 MB a chunk, magic bytes JPEG/PNG/WebP e filtro placeholder (`max-age <= 60` o `< 2500 B`).
- `server/src/apps/books/tools.ts`: 4 tool TypeBox (`search_books` con `signal`, `get_library` compatto, `propose_book_actions` array + `emitHitlProposed`, `propose_book_delete`), ognuno con `label`.
- `server/src/apps/books/hitlHandlers.ts`: `book.upsert` e `book.delete` con `payloadSchema` TypeBox, `resolveAssets` pre-transazione, `confirm` sincrono e `cleanup` post-commit.
- `server/src/apps/books/prompt.ts`: `LIBRARIAN_SYSTEM_PROMPT` completo (anti-stale, flusso registrazione, consigli).
- `server/src/apps/books/index.ts` e `server/src/core/registry/index.ts`: `booksBackendApp` (`id: "books"`, agente `librarian`, `thinkingLevel: "low"`, `toolNames`), route REST `GET/PATCH/DELETE /api/books` e `GET /api/books/covers/:file` + registrazione.
- `server/src/apps/books/__tests__/books.test.ts`: suite da 12 test (Google Books, HITL, copertine, REST, registry).

## Tabella score finale (`scoreCandidate`)
| Criterio | Punteggio | Note |
| --- | ---: | --- |
| Copertina presente (`coverUrl`) | `+4` | HTTPS normalizzata + `zoom=2` |
| `ISBN_13` presente | `+3` | da `industryIdentifiers` |
| Sinossi presente (`description`) | `+2` | strip HTML, max 450 char |
| Anno di pubblicazione (`publishedYear`) | `+1` | estratto da `publishedDate` |
| Autori presenti (`authors.length > 0`) | `+1` | — |
| Lingua italiana (`language === "it"`) | `+4` | batte edizioni EN a parità metadati |
| Titolo normalizzato esatto o prefisso della query | `+3` | es. *L'amica geniale* Vol. 1 (`18`) > Vol. 3 (`15`) |
| Pattern non-libro nel titolo | `−5` | `Analisi del libro`, `Book Analysis`, `Quicklet`, `Audio-eBook`, `Studio su` |

## Test eseguiti (`bun run typecheck` exit 0 · `bun test` 48/48 pass, 12/12 books)
- `L'amica geniale (author Ferrante) mette Vol. 1 al primo posto sopra Vol. 3 e guide` — pass
- `La coscienza di Zeno non sceglie Audio-eBook né E-text come prima proposta` — pass
- `fallback allo stadio 2 senza langRestrict quando stadio 1 è vuoto e propagazione AbortSignal` — pass
- `ricerca senza API key o con HTTP 429/403 lancia GoogleBooksError (mai lista vuota)` — pass
- `propose_book_actions con 3 libri crea 3 pending_actions nello stesso turnId e zero in books; confirm crea 3 libri e copertine` — pass
- `due libri con stesso titolo/autore ma externalId nullo: il secondo aggiorna tramite dedupeKey, mai un secondo insert` — pass
- `mode=update con bookId inesistente o altrui -> 409; payload invalido -> 400; book.delete rimuove riga e file` — pass
- `get_library ordina dal più recente al più vecchio gestendo read_at e created_at ms` — pass
- `scarta placeholder < 2500 B e placeholder con Cache-Control max-age <= 60` — pass
- `valida magic bytes (ignora Content-Type), allowlist host, max 2 redirect, limite 2 MB e pulizia vecchi <bookId>.*` — pass
- `GET/PATCH/DELETE /api/books e sicurezza copertine (401, ownership, path traversal)` — pass
- `registry espone app books con agente librarian, thinkingLevel low e 4 tool` — pass

## Cosa resta alla UI (ticket 029)
1. Implementare shell e componenti web (`manifest.ts`, `BooksApp.tsx` tab mobile + split 45/55 con `invalidateQueries`, `bookHitlRenderers.tsx` con foglio `fixed` per «Cambia edizione» e `Stepper`, `LibraryView`, `BookDetailSheet`).
2. Escludere `/api/books/covers/*` (e `/api/*`) dalla cache del Service Worker PWA per non rompere le copertine autenticate con cookie.

REPORT: books — Backend App Libri implementato e registrato (Google Books 2-stage + ranking rivisto, booksService con dedupeKey e download copertine sicuro, 4 tool TypeBox, handler HITL sincroni, REST /api/books*): typecheck exit 0 e 48/48 test verdi (12/12 books).
