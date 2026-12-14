# Il tuo compito: i widget su tutte le superfici, e la responsività

Area: **`web/src/core/widgets/{WidgetRenderer,OpenUIRenderer,libraryOverrides,chartPalette}.tsx`**,
`web/src/core/chat/{ChatWorkspace,AssistantBody}.tsx`, `web/src/core/layout/FilePage.tsx`
(scheda Artefatti), il pannello dei plugin (`plugins/books/web/**`, `plugins/fitness/web/**`),
`web/src/core/theme/openui-bridge.css`, `scripts/gen-openui-theme.ts`.

## Cosa devi trovare

1. **Lo stesso widget, centrato in modo diverso su pagine diverse.** Un widget (una tabella, un
   grafico, una card KPI) appare in almeno quattro posti: nella chat, nella scheda Artefatti di
   `File`, nel pannello laterale del plugin, e — per i plugin — dentro la loro schermata.
   Misura per ogni posto: larghezza del contenitore, `padding`, `max-width`, allineamento
   (`text-align`, `justify-content`, `margin auto`), e **dove finisce il bordo del widget rispetto
   al bordo della bolla**. Se lo stesso widget ha margini/centratura diversi nei quattro posti, è
   **il** difetto da documentare: elenca le quattro misure affiancate e la regola unica che le
   unificherebbe.
2. **Widget e testo sulla stessa larghezza?** La regola dichiarata è "testo, widget e composer sulla
   stessa colonna". Verificala con i numeri: prendi un messaggio con prosa e uno con widget e
   confronta i rettangoli. Se divergono, di quanto.
3. **Responsività**: a 1024 e 768 la cornice ha tre colonne + pillola flottante. Cosa si rompe?
   Cerca: sovrapposizioni (widget sotto la pillola, tabelle che sbordano, grafici che collassano),
   testo troncato in modo sbagliato, altezze che si sommano male. Misura lo scroll orizzontale:
   `document.documentElement.scrollWidth > clientWidth` è un difetto grave, a **ogni** viewport.
4. **Vista mobile**: 390x844 su `/books` e `/fitness`. Il cassetto, la pillola, la barra in basso, il
   composer, i widget larghi (tabelle con molte colonne, grafici). Cosa sborda? Cosa diventa
   illeggibile? Il primo messaggio è coperto da qualcosa? Le card dei plugin hanno ancora margini?
5. **Pannello e full screen**: quando il pannello è aperto o a tutto schermo il widget si adatta o
   resta con le misure della chat? Confronta le stesse quattro misure del punto 1.

## Cosa NON è nel tuo perimetro

Le ombre della cornice (un altro slave), i token tipografici (un altro: a te interessa il **box** e
il layout, non la scala dei font), i comandi della colonna di sinistra (un altro).

## Come misuri

`pg.evaluate` con un walker che, dato un selettore, restituisce `{x, y, w, h, padding, maxWidth,
textAlign}` del widget e del suo genitore. Serve anche `getComputedStyle` sul contenitore OpenUI
(`--openui-*`). Screenshot a piena risoluzione: i widget si giudicano guardandoli.

Consegna `.scratch/analisi/widget.md`.
