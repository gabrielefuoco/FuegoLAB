---
id: 029
title: "Web App Libri: shell, libreria, dettaglio, card HITL (M1)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [021, 028]
milestone: M1
created: 2026-12-08
closed: 2026-12-09
---

## Question

L'app Libri è usabile dal telefono: registro un libro in pochi secondi e lo ritrovo nella libreria.

## Material

- `docs/spec/02-books.md` (sezione *Frontend*) e `docs/spec/05-web.md`
- `docs/source/transcript.txt:3415-4533` (`Stepper`, `bookHitlRenderers`, `BookDetailSheet`,
  `LibraryView`), `:717-1085` (`BooksApp`, split view)

## Lavoro

1. `manifest.ts`: id `books`, `BookOpen`, accento `yellow`, un agente.
2. `BooksApp.tsx`: mobile a tab (Chat | Libreria), desktop split 45/55, `invalidateQueries` alla
   conferma di una card.
3. `bookHitlRenderers.tsx`: `book.upsert` (copertina, «Cambia edizione (n)» con foglio `fixed`,
   segmented Letto/Da leggere, `Stepper` 1–10 a destra, data, nota) e `book.delete`, più le ricevute.
4. `LibraryView`: segmented con conteggi, ricerca istantanea, chip voto, toggle ordinamento, righe
   piatte con badge voto, stato vuoto con suggerimento su cosa scrivere in chat.
5. `BookDetailSheet`: bottom sheet mobile / drawer desktop, modifica manuale, «Segna come letto»,
   «Chiedi simili in chat» che apre una **nuova** chat precompilata.
6. Registrare il manifest in `apps/registry.ts`.

## Done when

- dal telefono: «ho letto Solaris, 9, mi è piaciuto il finale» → card con voto 9 già impostata → un tap
  su Conferma → il libro appare in Letti.
- «Cambia edizione» mostra le alternative e aggiorna copertina e titolo nella card.
- modifica manuale del voto dal dettaglio persiste dopo reload.
- ordine Letti dal più recente al più vecchio, filtro 9–10 corretto.
- nessuna card annidata: solo righe separate da hairline.

## Risks

- Le copertine passano da `/api/books/covers/...` sotto auth: se il service worker le intercetta, la
  libreria sembra vuota.

## Resolution (verificato da me + deploy)

`typecheck` 0 · `bun test` **79 pass / 0 fail / 556 expect** · `bun --cwd web run build` ok · E2E su
Chromium in viewport mobile e desktop.

`web/src/apps/registry.ts` contiene `booksManifest`: il Launcher mostra Libri e la rotta `/books` esiste.

**Deploy fatto**: repo ricopiato sul mate con la procedura `tar` (esclusi `node_modules`, `data`, `.env`,
`web/dist`), `docker compose up -d --build`, container `healthy` in ~30 s.
Verificato via tailnet: `/api/health` → `{"ok":true}`; `/` serve la SPA (`<html lang="it"
data-accent="green">`, `viewport-fit=cover`); `/books` → `200`.

Da qui l'app è **apribile dal telefono** su https://mate.hyena-alphard.ts.net:8444. Manca solo il service
worker per poterla installare sulla home: è il ticket *PWA installabile, hardening e backup verificato*.
