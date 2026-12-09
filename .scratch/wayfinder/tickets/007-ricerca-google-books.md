---
id: 007
title: "Google Books: quote, italiano, copertine"
label: wayfinder:research
status: open
assignee: "agy:007-google-books"
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Il servizio metadati dell'app Libri si regge su Google Books. Cosa regge davvero?

1. **Quote**: quante richieste/giorno senza API key (limite anonimo per IP), e cosa succede al
   superamento (429? 403? corpo vuoto? `quotaExceeded`?). Con key: quota gratuita reale e se serve
   billing.
2. **`langRestrict=it`**: filtra la lingua dei **metadati** o delle **edizioni**? Un titolo italiano
   cercato con `langRestrict=it` trova Einaudi/Mondadori/Adelphi/Sellerio? E un classico (es. «Solaris»
   di Lem, «Dune») trova l'edizione italiana o niente (e quindi serve il fallback)?
3. **`printType=books`** esclude gli audiolibri? Ci sono duplicati ebook/cartaceo con lo stesso titolo?
4. **Copertine**: gli URL `books.google.com/books/content?id=…&printsec=frontcover&img=1&zoom=1`
   quanto vivono? Sono raggiungibili in HTTPS? Che risoluzione danno con `zoom=1|2|3`? Esiste un caso
   in cui rispondono 302 verso `http://`?
5. **Ricerca**: combinare `q` + `inauthor:` funziona come nel transcript? Cosa succede con titoli
   italiani accentati, apostrofi, «Il»/«La» iniziali?
6. **Licenza/ToS**: scaricare e ridistribuire le copertine su disco (cache locale) è ammesso per uso
   personale? Che attribuzione serve?

## Material

- `docs/source/transcript.txt:1086-1744` (`googleBooks.ts`: 2 stadi, ranking, `normalizeCoverUrl`)
- `docs/spec/02-books.md` (sezione *search_books*)
- endpoint reale: `https://www.googleapis.com/books/v1/volumes?q=…`

## Done when

`docs/research/google-books.md` con: numero di richieste osservate prima del 429, 6–8 ricerche reali
documentate (query → primo risultato → presenza copertina/ISBN/sinossi in italiano), durata e
risoluzione delle copertine, verdetto secco su «serve la API key?» e «la cache locale è necessaria?».

## Risks

- Se le quote anonime sono bassissime, senza key l'app Libri è inutilizzabile e la key diventa un
  requisito di deploy, non un optional.
- Se le copertine scadono, il download alla conferma HITL diventa **obbligatorio**, non un
  miglioramento: cambia il flusso di commit.
