---
id: 007
title: "Google Books: quote, italiano, copertine"
label: wayfinder:research
status: closed
assignee: agy
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-09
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

## Resolution

`docs/research/google-books.md`. Misurazioni del 2026-12-09, senza API key.

**Scoperta bloccante:** `www.googleapis.com/books/v1/volumes` **senza key fallisce alla richiesta #1**
con `429 RESOURCE_EXHAUSTED` e `quota_limit_value: "0"`. Non è «quote anonime basse»: è zero. Quindi
`GOOGLE_BOOKS_API_KEY` diventa un **requisito di deploy**, non un optional. (Il catalogo si è potuto
misurare lo stesso via l'endpoint legacy `books.google.com/books/feeds/volumes`, che anonimo risponde
200 — ma è GData/XML e non va usato come strada principale.)

Altri risultati che cambiano il codice:

1. **`printType=books` non esclude audiolibri né ebook**: un `Audio-eBook` di «La coscienza di Zeno»
   compare nella top-10 indisturbato. La stessa ricerca produce **9 `externalId` diversi** dello stesso
   libro (8 edizioni + 1 audio) e, per «Il nome della rosa», anche guide di terzi e analisi.
2. **Il ranking del transcript va rivisto**: premiando solo copertina/ISBN/sinossi/anno, su «L'amica
   geniale» mette il **Vol. 3** prima del Vol. 1, su «Norwegian Wood» l'edizione inglese prima
   dell'Einaudi, e sui classici scavalca le edizioni vere con `E-text`/`Lebooks`.
   Serve: `+4` se `language === "it"`, `+3` se il titolo normalizzato è esatto o prefisso della query,
   `−5` per pattern non-libro (`Analisi del libro`, `Book Analysis`, `Quicklet`, `Audio-eBook`).
3. **`inauthor:` funziona e serve**: restringe molto (`146` vs `931` risultati) e porta il volume giusto
   al primo posto. Il tool deve passare l'autore quando l'utente lo dice.
4. **Copertine**: nessun redirect, HTTPS nativo, `Cache-Control: private, max-age=86400`. `zoom=2` dà
   300×420 (nitido), `zoom=1` solo 128×179. **Trappola**: il placeholder «image not available» risponde
   `200` con un PNG e `max-age=30` → va scartato con `max-age <= 60` o `size < 2500 B` prima di salvarlo.
5. **Mai trasformare un errore in lista vuota**: il `if (!res.ok) return []` del transcript farebbe
   sembrare «libro non trovato» un problema di quota. L'errore va propagato e reso leggibile all'utente.
