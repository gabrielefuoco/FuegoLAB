---
id: 021
title: "Backend App Libri: metadati, servizio, 4 tool, commit, prompt"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [007, 019, 020]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

L'agente Libraio registra letture e dà consigli, senza mai scrivere direttamente in `books`.

## Material

- `docs/source/transcript.txt:1745-2154` (parte tool + handler + prompt in `docs/spec/02-books.md`)
- `docs/source/transcript.txt:6400-6900` (`googleBooks.ts`, `booksService.ts`, `tools.ts`,
  `hitlHandlers.ts`, `apps/books/index.ts`)
- `docs/spec/02-books.md` per il contratto completo
- difetti: `docs/spec/90-gaps.md` G-02, G-05, G-24

## Lavoro

1. `apps/books/schema.ts` con **`timestamp_ms`** (G-01) e la deduplica decisa nel ticket 014 (G-02).
2. `googleBooks.ts`: due stadi (`langRestrict=it` → fallback), `printType=books`, timeout 8 s,
   dedup per `externalId`, ranking (copertina +4, ISBN-13 +3, sinossi +2, anno +1, autori +1),
   normalizzazione copertine in HTTPS, sinossi ripulita dai tag e troncata a ~450 char.
3. `booksService.ts` in TypeScript puro (riusabile dalla CLI): `list`, `getById`, `upsertFromHitl`,
   `patchDirect`, `remove`, `resolveCoverFilePath`. Ordinamento sempre recente→vecchio, `search` su
   titolo+autori in memoria (o SQL `LIKE`, ma documentato).
4. `downloadCoverLocally` con le difese del ticket 014 (G-05): allowlist content-type, limite di
   dimensione, host allowlist, nessun redirect.
5. `tools.ts`: i 4 tool con schemi TypeBox **verificati** (ticket 005). `propose_book_actions` accetta
   un array e produce un solo carosello; `emitHitlProposed` per ogni card, subito.
6. `hitlHandlers.ts`: `book.upsert` (cover + insert/update su `userId`), `book.delete` (riga + file).
7. `prompt.ts`: il system prompt anti-stale in `docs/spec/02-books.md` — copiarlo **intero**, non
   riassumerlo.
8. `index.ts`: `BackendAppDefinition` + route `GET/PATCH/DELETE /api/books`, `GET /api/books/covers/:file`.
9. Registrare l'app in `core/registry/index.ts`.

## Done when

- `search_books("Solaris")` restituisce un risultato con copertina HTTPS e sinossi (o documenta il
  fallback se non la trova).
- `propose_book_actions` con 3 libri crea 3 righe in `pending_actions` e **zero** in `books`.
- confermare le 3 card crea 3 libri con copertine in `data/covers/<userId>/`.
- riproporre lo stesso libro già presente non crea un duplicato.
- `GET /api/books/covers/x.jpg` senza cookie → 401; con cookie dell'altro utente → 404.
- `get_library` restituisce l'ordine atteso dopo aver registrato 3 libri con date diverse.

## Risks

- Il system prompt è il pezzo che determina se l'agente propone una card o cinque: va copiato, non
  riscritto.
- Senza le difese sul download, `covers/` diventa un vettore di XSS e SSRF.

## Note dalla review (2026-12-08)

Correzioni dalle review:

- **`upsertFromHitl` deve cercare anche per la chiave di deduplica** (decisa nel ticket 014), non solo
  per `bookId` o `externalId`: altrimenti il vincolo scatta come `SQLITE_CONSTRAINT` invece di aggiornare.
- **`patchDirect` non fa il clamp 1–10** sul voto (`transcript.txt:6524-6530`): aggiungerlo, insieme
  alla normalizzazione di `readAt`.
- **Copertine**: validare i magic bytes, non il `Content-Type`; leggere a chunk con abort oltre il
  limite; seguire al massimo 2 redirect solo verso host in allowlist (Google usa 302 verso
  `books.googleusercontent.com` e `lh3.googleusercontent.com`, quindi `maxRedirects: 0` avrebbe rotto
  *tutte* le copertine).
- **Copertine orfane**: se l'edizione cambia da `.jpg` a `.png`, il vecchio file resta su disco: rimuovere
  `<bookId>.*` a ogni upsert.
- **Acceptance**: sostituire il test live su Google Books («Solaris») con una fixture; il live test è
  opzionale e vive nel ticket 007.
- Aggiungere `bun run db:generate` al lavoro (seconda migration).

## Decisioni già prese (2026-12-08) — non chiedere

- Schema con **`dedupeKey`** = `lower(title)|lower(primo autore)` normalizzato (niente accenti, spazi
  doppi collassati) e **indice univoco `(userId, dedupeKey)`**. `uq(userId, externalId)` resta ma non
  protegge, perché SQLite considera distinti i `NULL`.
- `upsertFromHitl` cerca per `bookId` → `dedupeKey` → `externalId`, e aggiorna invece di inserire.
- Ordinamento: `coalesce(read_at, date(created_at / 1000, 'unixepoch'))` — la divisione è obbligatoria
  perché la colonna è in `timestamp_ms`.
- Copertine: magic bytes (JPEG/PNG/WebP), `Content-Length` verificato, lettura a chunk con abort oltre
  2 MB, max 2 redirect solo verso host in allowlist. Se il download fallisce il libro si salva con
  `coverPath = null`, e si rimuovono i `<bookId>.*` precedenti prima di scrivere.

## Verificato sul campo (2026-12-09) — dal ticket *Google Books*

`docs/research/google-books.md` ha misurato il comportamento reale. Tre cose sono ora obbligatorie:

1. **`GOOGLE_BOOKS_API_KEY` è un requisito**, non un optional: senza, `v1/volumes` risponde `429` alla
   prima richiesta (`quota_limit_value: "0"`). Va validata in `env.ts` all'avvio.
2. **Ranking**: aggiungere `+4` per `language === "it"`, `+3` per titolo normalizzato esatto/prefisso, `−5`
   per pattern non-libro (`Analisi del libro`, `Book Analysis`, `Quicklet`, `Audio-eBook`). Il punteggio
   del transcript da solo mette il Vol. 3 de *L'amica geniale* prima del Vol. 1.
3. **Copertine**: `zoom=2` (300×420), e scartare il placeholder «image not available» — risponde `200`
   con un PNG e `max-age=30`. Criterio: `max-age <= 60` **oppure** corpo `< 2500 B` → `coverPath = null`.
4. **Mai `if (!res.ok) return []`**: un errore di quota diventa «libro non trovato». Propagare l'errore.

Acceptance aggiuntiva: cercando «L'amica geniale Ferrante» con `author` la prima proposta è il **Vol. 1**;
cercando «La coscienza di Zeno» la prima proposta non è un `Audio-eBook` né un `E-text`.

## Resolution (verificato da me)

`typecheck` 0 · `bun test` **48 pass / 0 fail / 342 expect** (12 dei quali sull'app Libri).

Verificato nel codice, non nel report: normalizzazione del titolo per il matching
(`normalizeTextForMatch`, NFD + lowercase) e penalità per i pattern non-libro in `googleBooks.ts`;
`MIN_COVER_BYTES = 2500` e parsing di `max-age` per scartare il placeholder in `booksService.ts`;
system prompt anti-stale copiato (5 occorrenze di `get_library`, sezione ANTI-STALE); app registrata in
`core/registry/index.ts`.

Il download delle copertine passa da `resolveAssets` (fuori dalla transazione) e i tool non toccano il DB
di dominio: entrambe le cose hanno un test.
