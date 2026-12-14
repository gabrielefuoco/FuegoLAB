# Il tuo compito: le colonne di sinistra e i comportamenti single vs multi agente

Area: **`web/src/core/layout/AppSidebar.tsx`, `AgentRail.tsx`, `AppWorkspace.tsx`, `shell.ts`,
`web/src/core/i18n/strings.it.ts`**, più il cassetto mobile.

## Cosa devi trovare

1. **Le quattro forme della colonna di sinistra divergono?** Sone quattro: (a) un agente, espansa;
   (b) un agente, collassata; (c) più agenti, rail + colonna; (d) telefono, cassetto a vista piena.
   Misura per ognuna: larghezza, altezza della testata, padding orizzontali/verticali, dimensione del
   marchio, altezza delle righe, dimensione e posizione della pillola cronologia, dove stanno
   "nuova chat", impostazioni, il comando di collasso, il marchio. Produci **una tabella unica**
   con le quattro colonne affiancate: le divergenze non giustificate dal contesto sono i difetti.
2. **Single vs multi: comportamenti diversi per gli stessi comandi.** Oggi con un agente solo il
   marchio è in testata (espansa) o nella striscia (chiusa); con più agenti il marchio è nel rail e
   la colonna **non ha né marchio né impostazioni** (`railMode`). Verifica: chi apre le
   impostazioni nei due casi? quale bottone? stessa posizione? stessa icona? stessa etichetta?
   Il comando di collasso c'è in tutti e quattro i casi? Con che icona, in che punto, con che
   `aria-label`? Cerca **doppioni** e **buchi** (comandi presenti in una forma e assenti nell'altra).
3. **La cronologia chiusa**: nel caso (b) è una striscia da 56 px con icone; nel caso (c) la colonna
   non si disegna affatto. Va bene? Misura cosa resta cliccabile e cosa cambia nella percezione.
4. **Ordine e gerarchia**: sequenza verticale dei blocchi in ognuna delle quattro forme. Le azioni
   primarie stanno nello stesso ordine? Le etichette usano lo stesso sostantivo (`Nuova chat` vs
   `Nuova conversazione` vs `Apri le conversazioni` vs `Richiudi la barra`)? Cerca anche le chiavi
   i18n duplicate o incoerenti in `strings.it.ts` (`shell.*`, `chat.*`, `launcher.*`).
5. **Mobile**: cassetto a vista piena — la testata, la riga degli agenti, la pillola, il cassetto a
   `85%`/`max-w-sm` a 390 e 768. Cosa c'è nel cassetto che su desktop sta nel rail, e viceversa?
6. **Accessibilità dei quattro**: `aria-label` dei bottoni-icona, `aria-pressed`/`aria-selected`,
   focus visibile, `inert` del cassetto chiuso, ordine di tabulazione.

## Cosa NON è nel tuo perimetro

Le ombre e i fili (le prende un altro slave), i font e i margini della chat (un altro), il
contenitore dei widget (un altro). Se li incontri, citali in una riga ma non analizzarli.

## Come misuri

Script Playwright con `pg.evaluate` che restituisce, per ogni bottone della colonna, un oggetto
`{ariaLabel, x, y, w, h, icona}`; e per ogni colonna
`{w, h, paddingX, paddingY, testataH, fontFamily, fontSize}` da `getComputedStyle`.
Guarda anche gli screenshot: le divergenze che contano non si leggono solo nei numeri.

Consegna `.scratch/analisi/cornice.md`.
