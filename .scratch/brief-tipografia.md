# Il tuo compito: scala tipografica, spaziature e margini della chat

Area: **`web/src/core/theme/tokens.css`** (`--text-*`, `--reading-column`),
`web/src/core/chat/ChatWorkspace.tsx` (+ `AssistantBody.tsx`, `StreamSteps.tsx`, `HitlCarousel.tsx`),
`web/src/core/layout/AppWorkspace.tsx` (colonna contenuto), `web/src/core/layout/FilePage.tsx`,
le schermate dei plugin: `plugins/books/web/components/*`, `plugins/fitness/web/**`.

## Cosa devi trovare

1. **Font di dimensioni diverse tra widget e testo.** Misura `font-size`, `line-height`,
   `font-family`, `letter-spacing` reali di: prosa dell'assistente, prosa dell'utente, titoli,
   etichette dei bottoni, celle di tabella dentro i widget, KPI, legende dei grafici, testo dentro
   i widget OpenUI (`WidgetRenderer`/`OpenUIRenderer`), testo delle schermate plugin (Libreria,
   Allenamento), testo della colonna di sinistra. **Una tabella unica** con i valori calcolati.
   Dove lo stesso ruolo (es. "etichetta secondaria") ha due misure diverse, è un difetto.
   Verifica che nessun componente usi classi Tailwind di scala (`text-xs`, `text-sm`) invece dei
   token (`text-micro`, `text-meta`, `text-body`, ...): cerca con grep e riporta i file.
2. **Assenza di margini nella chat.** Misura il box del contenuto dei messaggi: padding sinistro e
   destro, spazio sopra il primo messaggio, spazio sotto l'ultimo, distanza fra bolla e bolla,
   larghezza della colonna di lettura (`--reading-column` = 96ch dichiarata: è rispettata? o i
   messaggi usano tutta la larghezza?). Confronta a 1360, 1024, 768, 390. Guarda il composer:
   allineato alle bolle o no? La misura (in px e in caratteri per riga) è la prova.
3. **Ritmo verticale.** Spazi fra i blocchi nella colonna: testata → nuova chat → pillola → gruppi →
   righe. Sono multipli di una unità o sono numeri casuali (`gap-1`, `pb-1.5`, `pt-3`, `py-2.5`)?
   Elenca i valori e proponi una scala.
4. **Le schermate plugin divergono dalla chat?** Titoli, sottotitoli, etichette, KPI: stessa scala
   della cornice o una scala propria? Confronta Libri e Fitness fra loro e con la chat.
5. **Telefono**: la prosa a 390 px — misura in caratteri per riga, `font-size`, e se il padding
   laterale è sufficiente. Cerca testi che vanno a capo male o sbordano.

## Cosa NON è nel tuo perimetro

Le ombre (un altro slave), i comandi della colonna (un altro), il contenitore dei widget e la loro
centratura (un altro — a te interessa il **testo** dentro i widget, non il loro box).

## Come misuri

`pg.evaluate` che cammina il DOM e restituisce, per un selettore, `{texto, fontSize, lineHeight,
fontFamily, letterSpacing, width, x}`; e un istogramma delle `font-size` distinte usate nella
pagina (è il modo più rapido per vedere quante scale diverse convivono). Screenshot a piena
risoluzione per il giudizio finale.

Consegna `.scratch/analisi/tipografia.md`.
