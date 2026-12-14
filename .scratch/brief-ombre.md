# Il tuo compito: ombre, fili e la posizione degli switch

Area: **`web/src/core/theme/tokens.css`** (token `--shadow-*`, `--border-*`),
`web/src/core/layout/{AppWorkspace,AppSidebar,AgentRail,FilePage}.tsx`,
`web/src/core/ui/{Tooltip,Chip,SegmentedControl,ResponsiveSheet}.tsx`, il pannello dei plugin
(si apre dalla pillola `Libreria` su `/books`).

## Cosa devi trovare

1. **Ombre a caso.** Inventario **completo** di ogni `shadow-*` / `box-shadow` visibile nella
   cornice: elemento, token, valore risolto (leggi il valore calcolato con `getComputedStyle`),
   tema chiaro e scuro. Poi la domanda che conta: **la stessa elevazione è usata per cose diverse,
   e cose uguali hanno elevazioni diverse?** (colonna sinistra, rail, pannello di destra, cassetto
   mobile, pillola flottante, dialoghi, popup dei tooltip, bolle, composer).
2. **Cuciture doppie o assenti.** Dove due superfici si toccano (rail ↔ cronologia, cronologia ↔
   chat, chat ↔ pannello) verifica che il bordo sia **una** cucitura: filo + ombra, o due ombre?
   Misura il pixel: fai screenshot ritagliati di 40 px sul bordo e descrivi la sequenza di colori
   che si vede. Vale anche per il bordo inferiore e per il cassetto.
3. **Filo sì, filo no.** Alcune superfici hanno `ring-1 ring-subtle` o `border`, altre solo ombra,
   altre niente. Elenca chi ha cosa. Nel tema chiaro il filo si vede? Nel scuro?
   (`--border-subtle` è 0.14 nel chiaro e 0.11 nel scuro: verifica il contrasto reale sul fondo.)
4. **Gli switch sono fuori dalla barra.** Oggi nello stesso schermo convivono **tre** modi di dire
   "dove sei": (a) la pillola flottante in alto a destra (superfici: Chat · Libreria · File),
   (b) la pillola dentro la colonna di sinistra (Recenti · Archiviate · Cerca), (c) la barra in
   basso su telefono. Sono la stessa forma? Stessa altezza, stesso raggio, stesso padding, stesso
   `bg-elevated`, stessa posizione relativa all'elemento che comandano? La pillola flottante è
   "appoggiata" su qualcosa o galleggia nel vuoto? Ha ombra proporzionata? Quando il pannello è
   aperto si sposta (`iconsOnly`) — controlla che non si sovrapponga a niente a 1360, 1024, 768.
5. **Gerarchia dei piani.** Costruisci una tabella `piano | elemento | z-index | ombra | sfondo` per
   capire se l'ordine di impilamento è coerente o è un accidente di `z-30`/`z-40`/`z-50` sparsi.
   Cerca in particolare i casi in cui un popup può finire **sotto** qualcosa.

## Cosa NON è nel tuo perimetro

La disposizione dei comandi nella colonna (un altro slave), i font (un altro), i widget (un altro).

## Come misuri

`pg.evaluate` con `getComputedStyle(el).boxShadow`, `zIndex`, `backgroundColor`, `borderColor`;
`getBoundingClientRect` per le sovrapposizioni. Screenshot ritagliati per i bordi
(`clip={"x":230,"y":300,"width":60,"height":200}`) e per i quattro viewport.
Tema chiaro e scuro, sempre.

Consegna `.scratch/analisi/ombre.md`.
