# Report Ticket 029 — Web App Libri

## Albero dei file (`web/src/apps/books` + `registry.ts`)
```text
web/src/apps/
  registry.ts                          # registrato booksManifest in frontendApps
  books/
    manifest.ts                        # id "books", BookOpen, yellow, agente librarian ("Libraio"), lazy RootComponent
    BooksApp.tsx                       # mobile 2 tab (BottomTab) / desktop split 45/55, invalidateQueries(["books","library"]), context dettaglio
    booksContext.tsx                   # BooksDetailContext per aprire BookDetailSheet dal link "Modifica" delle ricevute
    bookUtils.ts                       # filtri voto, ordinamento, formatReadDate, applyEditionToDraft, parseBookUpsertResult
    hitl/bookHitlRenderers.tsx        # HitlRendererEntry per "book.upsert" e "book.delete"
    components/LibraryView.tsx         # query ["books","library"], segmented con conteggi, ricerca, chip voto, sort, ListRow piatte
    components/BookDetailSheet.tsx     # ResponsiveSheet: modifica stato/voto/data/nota, "Segna come letto", "Chiedi simili in chat"
    __tests__/booksUtils.test.ts       # 5 test unitari sulla logica pura
```

## I due renderer HITL (`hitl/bookHitlRenderers.tsx`)
- `book.upsert`: `getHeader` emette `+ Aggiungi a Letti` / `+ Aggiungi a Da leggere` (`accent`) oppure `Aggiorna libro` (`neutral`). `CardBody` (`BookUpsertBody`) mostra copertina, titolo, autori, anno e «Cambia edizione (n)» che apre `ResponsiveSheet` (`fixed inset-0 z-50`) tramite `createPortal(..., document.body)` così non è tagliato dall'`overflow-x` del carosello (rimettendo la precedente edizione tra le alternative); sotto, `SegmentedControl` `Letto`/`Da leggere`, `Stepper` 1–10 (`allowClear`, `initialUpValue=7`, `initialDownValue=5`, nascosto se `Da leggere`), `Data lettura` e nota 2 righe. `ReceiptRow` (`BookUpsertReceipt`) mostra `Titolo` + `Letto · 9/10` (o `Scartato`) e link «Modifica» collegato a `BookDetailSheet` via `BooksDetailContext`.
- `book.delete`: `getHeader` emette `Rimuovi libro` (`danger`); `CardBody` mostra miniatura, titolo, autori e motivo; `ReceiptRow` mostra `Rimosso: <titolo>` / `Mantenuto: <titolo>`.
- Nota sul Core (`web/src/core/hitl/HitlCarousel.tsx`): non toccato come richiesto; `HitlCarousel` oggi non passa `onQuickEdit` a `ReceiptRow`, aggirato localmente con `BooksDetailContext`.

## Esito verifiche
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`), zero `as any` sui tipi `shared/`.
- `bun test`: `79 pass, 0 fail` su 9 file (74 esistenti invariati + 5 nuovi test in `web/src/apps/books/__tests__/booksUtils.test.ts`).
- `bun run --cwd web build`: exit 0 (`dist/index.html` 0.86 kB, `index-*.css` 26.46 kB, `BooksApp-*.js` 66.23 kB, `index-*.js` 344.21 kB).

## Trascrizione prova nel browser (Chromium headless + `FakeAgentSession` + `dev:web`)
1. `390×844` `/` → redirect a `/login`, registrazione nuovo utente → ingresso nel Launcher `/` con tile **Libri** visibile.
2. Click su **Libri** → `/books` con `BottomTab` (`Chat` | `Libreria`); invio `"Ho letto Solaris, 9, mi è piaciuto il finale"`.
3. Stream SSE (`search_books` → `propose_book_actions` → testo) e comparsa card HITL `+ Aggiungi a Letti` con `Solaris`, `9/10`, `Cambia edizione (2)`.
4. Tap su `Cambia edizione (2)` → `ResponsiveSheet` `fixed` a schermo intero; scelta `Solaris (Edizione Sellerio)` → card aggiornata a `Solaris (Edizione Sellerio)` / `Stanislaw Lem · 2013`.
5. Tap `Conferma` → ricevuta `Letto · 9/10` + `Modifica`; click `Modifica` apre `BookDetailSheet` direttamente dalla chat.
6. Tab `Libreria` → `Letti 1`, riga piatta con copertina caricata via `/api/books/covers/...` (`naturalWidth > 0`) e badge `9/10`.
7. Apertura dettaglio → incremento `Stepper` `9 → 10` + `Salva modifiche` → badge `10/10`; `page.reload()` → `10/10` persistito.
8. Filtro chip `7–8` (vuoto) e `9–10` (presente), poi `Chiedi simili in chat` → nuova chat precompilata (`Consigliami 3 libri simili a "Solaris (Edizione Sellerio)"...`).
9. Resize desktop `1280×800` → bottom bar nascosta, split view `577px` / `703px` (45% / 55%), zero errori console e zero HTTP `>= 400`.

## Cosa resta per rendere la PWA installabile (ticket 031)
- Configurare `VitePWA` (`vite-plugin-pwa`) in `web/vite.config.ts` (manifest con `display: "standalone"`, icone già presenti in `web/public/icons/`, `theme_color: "#09090b"`, shortcuts `/books` e `/fitness`).
- Impostare Workbox con `registerType: "autoUpdate"`, `navigateFallbackDenylist: [/^\/api\//]` e `runtimeCaching` `NetworkOnly` su `/api/` per non intercettare SSE, auth e `/api/books/covers/*`.
- Verifica installazione standalone su Android/iOS (tastiera/viewport, refresh su `/books`) e setup backup systemd/restore sul server.

REPORT: web-books — App Libri (manifest, BooksApp mobile/split, renderer HITL con foglio fixed, LibraryView e BookDetailSheet) implementata e verificata (typecheck 0, 79/79 test, build ok, E2E Chromium mobile+desktop pass).
