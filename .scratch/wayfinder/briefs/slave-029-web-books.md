Sei un ingegnere frontend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
L'app Libri è usabile dal telefono: registro un libro parlando e lo ritrovo nella libreria. Chiude il
ticket `029` in `.scratch/wayfinder/tickets/029-web-libri.md`. È l'ultimo pezzo per poter installare la
PWA e provarla davvero.

PERIMETRO
Tuo: `web/src/apps/books/**` e la riga di registrazione in `web/src/apps/registry.ts`.
**Il Core è finito e testato (74 test): non modificarlo.** Se ti manca qualcosa, risolvilo dentro l'app o
segnalalo nel report; non toccare `web/src/core/**`.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/029-web-libri.md`.
2. `docs/research/web-core-report.md` — **contiene la lista esatta di cosa deve fornire un'app al Core**.
   È la tua specifica d'interfaccia.
3. `web/src/core/registry/types.ts`, `web/src/core/chat/types.ts`, `web/src/core/hitl/types.ts` — i
   contratti. Guardali nel codice, non a memoria.
4. `docs/spec/02-books.md` (sezione *Frontend*) e `docs/spec/05-web.md`.
5. `docs/research/books-report.md` — cosa restituisce il backend, quali `actionType` esistono.
6. Materiale di partenza: `docs/source/transcript.txt:3415-4533` (`bookHitlRenderers`, `BookDetailSheet`,
   `LibraryView`) e `:717-1085` (`BooksApp`, split view). Attenzione ai difetti noti in
   `docs/spec/90-gaps.md`.

LAVORO
1. `manifest.ts`: `id: "books"`, `name: "Libri"`, `tagline`, `basePath: "/books"`, icona `BookOpen`
   (lucide), `defaultAccent: "yellow"`, **un agente** (`librarian`, nome «Libraio»), `RootComponent` lazy.
2. `BooksApp.tsx`: mobile a due tab (Chat | Libreria) con `BottomTab`, desktop **split view 45/55**;
   `ChatWorkspace` a sinistra, `LibraryView` a destra; alla conferma di una card invalida la query della
   libreria (`onActionsCommitted`), così su desktop il libro appare accanto senza cambiare schermata.
3. `hitl/bookHitlRenderers.tsx`: implementa `HitlRendererEntry` per `book.upsert` e `book.delete`.
   - `getHeader`: `+ Aggiungi a Letti` / `+ Aggiungi a Da leggere` / `Aggiorna libro` / `Rimuovi libro`
     con il tono giusto.
   - `CardBody` dell'upsert: copertina, titolo, autori, anno; «Cambia edizione (n)» che apre un foglio
     **`fixed`** (mai dentro l'`overflow-x` del carosello) con le alternative; segmented Letto / Da
     leggere; **`Stepper` 1–10** a destra (nascosto se «Da leggere»), con data lettura e nota.
   - `ReceiptRow`: `Solaris — Letto — 9/10` con un link «Modifica» che apre il dettaglio.
4. `components/LibraryView.tsx`: segmented Letti (n) / Da leggere (n), ricerca istantanea, chip di voto
   (Tutti · 9–10 · 7–8 · ≤6 · Senza voto), toggle ordinamento Recenti/Voto, **righe piatte** (niente card
   dentro card) con copertina, titolo, autore, mese/anno e badge voto; stato vuoto che suggerisce cosa
   scrivere in chat. Usa TanStack Query con `queryKey: ["books","library"]` (il Core invalida quella).
5. `components/BookDetailSheet.tsx`: usa `ResponsiveSheet` del Core; modifica manuale di stato/voto/data/
   nota, «Segna come letto» per i libri in Da leggere, «Chiedi simili in chat» che apre una **nuova** chat
   precompilata (`pendingDraft` con `forceNewChat: true`).
6. Registra il manifest in `web/src/apps/registry.ts` (l'array oggi è vuoto).

VINCOLI VISIVI
Niente ombre, niente vetro, niente card annidate: righe separate da hairline, l'unico bordo chiuso è la
card HITL e i fogli. Accenti dal tema (`--accent`), mai colori hardcoded.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → i 74 esistenti restano verdi; `bun --cwd web run build` → ok.
- Aggiungi test unitari per la logica pura che scrivi (filtri di voto, ordinamento, formattazione della
  data, trasformazione del draft quando si cambia edizione). Niente test di rendering.
- **Prova reale nel browser** (Playwright, come ha fatto il ticket 028, oppure manuale con documentazione
  dello screenshot): avvia `bun run dev:server` (con `FakeAgentSession` o il backend locale) +
  `bun run dev:web`, apri `/books`, e verifica: il Launcher mostra Libri; la chat streama; una card
  proposta si conferma dal carosello e il libro compare nella libreria; «Cambia edizione» apre il foglio;
  il dettaglio salva una modifica al voto; dopo un reload la libreria è ancora corretta.
  Documenta cosa hai visto, con i passaggi.
- Non usare `as any` per far tacere i tipi di `shared/`.

OUTPUT
`docs/research/web-books-report.md` (max ~70 righe): albero dei file, i due renderer come sono fatti,
l'esito dei test, la trascrizione della prova nel browser (passo → cosa hai visto), e cosa resta per
rendere la PWA installabile (ticket 031).
Ultima riga: `REPORT: web-books — <una riga con l'esito>`, poi stampa solo quella.
