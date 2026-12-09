---
id: 029
title: "Web App Libri: shell, libreria, dettaglio, card HITL (M1)"
label: wayfinder:task
status: open
assignee: "agy:029-web-books"
blocked_by: [021, 028]
milestone: M1
created: 2026-12-08
closed: null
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
