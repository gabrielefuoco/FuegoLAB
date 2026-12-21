# Ticket T13 · Libri: `CollectionView`, autosave, scheda libro

**Fase**: 4 · **Stato**: fatto — `b24eaa1` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07, T08 (`CollectionView`), T09 (`useAutosave`, `status`) · **Decisioni**: D15, D5, D11

## Obiettivo

D15: Libreria con `CollectionView`, **griglia di partenza** e lista piatta a un tap, tabs `Letti |
Da leggere` con conteggi, `Filtri` in sheet (voto, genere, ordinamento), generi come testo
secondario, scheda libro con **autosave** e indicatore, copertina con fallback unico e camera
discreta, via «Chiedi simili in chat». Più lo `status` del plugin per la Home.

## Perimetro file

`plugins/books/web/components/LibraryView.tsx`, `BookDetailSheet.tsx`, `StarRating.tsx` (token/raggi),
`plugins/books/web/bookUtils.ts` (normalizzazione categoria: minuscolo, prima voce prima di `/`,
trim), `plugins/books/web/hitl/bookHitlRenderers.tsx` (`BookCoverThumb`: raggi, fallback unico,
solo se serve), `plugins/books/web/BooksApp.tsx`, `plugins/books/web/manifest.ts` (`status`),
test in `plugins/books/web/__tests__/`, `web/src/core/i18n/strings.it.ts`.

## Passi

1. **Libreria**: usa `CollectionView` (T08): tab `Letti N` | `Da leggere N` (conteggi calcolati dai
   dati caricati), ricerca, `Filtri` → sheet con: Voto (solo in Letti: Tutti · 9–10 · 7–8), Genere
   (dalle categorie presenti normalizzate), Ordina (recenti · voto · titolo). **Default griglia**
   (copertine, 3 colonne telefono / più su desktop), icona di scambio nell'header → lista piatta con
   hairline: copertina 52×76, titolo `text-title`, autore `text-meta`, trama 2 righe `text-meta`,
   generi in `text-data` minuscolo (`classici · fantasy`). Via le `Chip` dei generi. Persisti la
   scelta di vista per utente (localStorage è sufficiente).
2. **Generi**: `categories_json` normalizzato in lettura (minuscolo, prima voce, senza `/`);
   filtro sulle categorie presenti; nessuna migrazione dati.
3. **Scheda libro** (`BookDetailSheet`):
   - autosave: sostituisci stato dirty + bottone «Salva modifiche» con `useAutosave` (debounce 400 ms)
     su voto (stelle + stepper 0,5), stato, data lettura, lingua; indicatore in testata
     `Salvataggio… / ✓ Salvato / Non salvato · Riprova` (`text-data`); il cambio stato sposta subito
     il libro tra le tab; l'errore non chiude la scheda e offre Riprova;
   - copertina: fallback unico (icona `BookOpen`) come nel thumb; icona camera discreta sull'angolo
     della copertina al posto dei due `+`;
   - via «Chiedi simili in chat» (e chiavi i18n morte); resta «Rimuovi dalla libreria» con conferma;
   - raggi/tipografia nuovi: titolo `text-subtitle`/`text-title` serif, Trama in `text-reading`,
     metadati (LETTO · anno · editore · pp. · ISBN) in `text-data`; `SegmentedControl` Letto/Da
     leggere con `rounded-control`;
   - 44 px ovunque.
4. **`status`**: in `manifest.ts` dichiara `status: useLibraryStatus` → «17 letti · 21 da leggere»
   (dalla stessa query della Libreria o una query leggera di conteggio; se i dati non ci sono,
   `null`).
5. Test aggiornati: Libreria (default griglia, scambio a lista, filtri in sheet, generi come testo),
   scheda (autosave, indicatore, nessun bottone Salva, niente «Chiedi simili»), normalizzazione.

## Criterio di accettazione

- `bun run typecheck`, `bun test` (books + core), `bun run build:web` verdi; `ui:check` verde.
- Nella Libreria nessuna `Chip` di genere; nessun `Salva modifiche`; nessun bottone `+` acceso sulla
  copertina.
- `staticRules` verde; nessun `rounded-pill`.
