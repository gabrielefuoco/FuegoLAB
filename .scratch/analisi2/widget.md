# Il contenitore dei widget: quattro superfici, una misura sola

Repo `C:\Users\gabri\APP\multipiagent`, HEAD `78ecd85`. Vite 5173 + API 3000 già accesi, `data/app.db`
non toccato, **nessun file del repo modificato**. Playwright (`py -3`), `device_scale_factor=1`
(1 px CSS = 1 px immagine). Viste 1360x880 · 1024x800 · 768x900 · 390x844 (`is_mobile`, `has_touch`),
tema chiaro e scuro (`localStorage['fuegolab:theme-mode']='dark'` prima del goto), login
`drill@fuegolab.local`.

Widget di riferimento: **lo stesso** spec (titolo + 3 KPI + tabella «Volumi») reso in quattro punti —
widget in chat, scheda **Artefatti** (dettaglio e card-anteprima), **pannello** del plugin, **schermata**
del plugin. Testo di controllo: la prosa del turno che contiene quel widget.

Riproduzione: `.scratch/widget2/{common,lib,probe,clicks}.py` + `m5..m18.py`, dati grezzi in
`.scratch/widget2/*.json`, screenshot `*.png` (nomi citati sotto). Skill `impeccable` caricata
(`impeccable.cmd context --target web/src/core/widgets/WidgetRenderer.tsx`, poi
`reference/craft-floor.md` e `reference/layout.md`).

**Limite dichiarato:** la "quarta superficie" (schermata del plugin) **non disegna widget**: `grep`
su `plugins/**/web` non trova nessun `WidgetRenderer`, e a runtime `div[data-openui-theme]` nel
pannello/schermata del plugin è **0** (solo quello della chat, nascosto). Lì il plugin disegna viste
React a mano. Quindi le superfici realmente confrontabili sono **tre** (chat, Artefatti-dettaglio,
Artefatti-anteprima) più il contenitore HITL `pin_page`; il pannello/schermata del plugin lo misuro
come *termine di paragone* (la regola che l'app già applica altrove), non come quarta copia del widget.
I grafici li ho misurati nel banco di prova `/__dev/widgets?sample=kpi` (unico punto deterministico):
dichiarato come tale.

---

## 1. Le superfici affiancate (1360x880, tema chiaro)

Stesso spec, stessa tabella. `root` = `div[data-openui-theme]` di `OpenUIRenderer.tsx:68`.

| superficie | contenitore esterno (file:riga) | x,y,w,h contenitore | padding | widget `root` x / w | gap bordo→widget | max-width | text-align / justify |
|---|---|---|---|---|---|---|---|
| **chat** (bolla che si ritira) | turno `px-4 py-2` — `ChatWorkspace.tsx:199`; scroller `px-4` — `:1208` | turno **256,145,1088** (utile 1056) | turno 8/16 | **288 / 1024** | **32** (16+16) | `none` | `start` / `normal` |
| chat, **card del widget** | `group/widget … rounded-card bg-surface p-4 shadow-soft` — `AssistantBody.tsx:108` | card **272,258,1056,793**, radius 24, bg `rgb(255,254,251)`, `shadow-soft` | **16** | — | — | `none` | `start` |
| **Artefatti — dettaglio** | `space-y-3 p-4 md:p-6` — `FilePage.tsx:117`; `WidgetRenderer` nudo a `:127` | **240,61,1120,921** | **24** | **264 / 1072** | **24** | `none` | `start` |
| **Artefatti — card anteprima** | card `p-4` (`:140`+`:144`) → `button.bg-canvas` (`:180`) → `pointer-events-none max-h-40 overflow-hidden px-2 py-2` — `FilePage.tsx:185` | card **264,85,349,247**; riquadro anteprima **280,156,317x160** | **16 + 8** | **288 / 301** (h 994 **clippata a 160**) | **24** | `none` | `start` |
| *(bonus)* **HITL `pin_page`** | card `snap-start … rounded-panel border p-4` — `web/src/core/hitl/…:354`, `pinPage.tsx:35` | **256,-1049,1088,937**, radius 22 | **16** (+1 bordo) | **273 / 1054** (stato `opacity-60 pointer-events-none`) | **17** | `none` | `start` |
| **pannello del plugin** (Libreria) | `section[aria-label=Libreria]` — `AppWorkspace.tsx:683`; testata `px-4` | **940,0,420,880**; contenuto 420x824 | testata 4/16/12; righe **16** | **nessun widget** (0 renderer) | — | `none` | `start` |
| **schermata del plugin** (390) | `section[aria-label=Libreria]` a vista piena | **0,0,390,782** | testata 4/16/12; righe 12/16 | **nessun widget** | — | `none` | `start` |

Larghezza della **stessa** tabella «Volumi» per superficie: **1020** (chat) · **1068** (dettaglio) ·
**550** dentro un riquadro da **297** (anteprima) · **1050** (HITL). Quattro box, quattro cornici, un
solo contenuto.

### 1a. Perché quattro cornici sono quattro difetti e non quattro scelte

- **La cornice c'è o non c'è a caso.** In chat il widget è una card (radius 24, `bg-surface`,
  `shadow-soft`, `p-4`); nel dettaglio Artefatti **non ha cornice** (`bg` trasparente, `radius 0`,
  `shadow none`, `padding 0`) e sta nudo sulla superficie della pagina; nell'anteprima è un **inset su
  `bg-canvas`** (più scuro della superficie) dentro un'altra card. Lo stesso oggetto cambia pelle tre
  volte.
- **Il padding si somma invece di essere deciso.** 16+16 = **32** in chat, **24** nel dettaglio, **24**
  in anteprima (16+8), **17** in HITL. Nessuno di questi valori è un token: sono tre utility diverse
  in tre file.
- **Il widget è indentato 16 px più della prosa** pur partendo dallo stesso bordo (prosa a 272, prima
  cella a 290): l'asse sinistro è condiviso, la *misura* no (§2).
- **L'anteprima non è un widget**: è un ritaglio a 160 px di altezza su 994. A 1360 la tabella comincia
  a `y=511` — **fuori dal riquadro**: l'anteprima mostra sempre titolo + KPI e **mai** la tabella che
  dovrebbe rappresentare (`v1360-artefatti-grid.png`, `.scratch/widget2/px-light-grid.png`).
- **Nessuna superficie ha un `max-width`.** Le sei righe della tabella qui sopra sono tutte `none`
  (`AssistantBody.tsx:150`: «Nessun cap»). Il contenitore quindi non è una regola: è il risultato di
  chi ha scritto quel `div`.

---

## 2. Widget e prosa nello stesso turno

Misurato sul turno che contiene il widget (stesse coordinate, 1360x880):

| | sinistra | destra | larghezza | font | caratteri/riga |
|---|---|---|---|---|---|
| prosa (`<p>` del turno) | **272** | 1328 | **1056** | 14 / 22.75 | **117** (234 caratteri / 2 righe) |
| card del widget | **272** | 1328 | **1056** | — | — |
| contenuto del widget (`root`) | **288** | 1312 | **1024** | 14 mono nelle celle | — |
| tabella | 290 | 1311 | **1020** | — | 5 colonne |

- **Sì, asse condiviso** per il *box*: prosa e card partono a 272 e finiscono a 1328.
- **No, misura condivisa**: la prosa arriva a **117 caratteri per riga** — a 14 px sono ~8,4 px per
  carattere, quindi 1056 px ≈ **126 ch** di capacità, il **68% oltre** il tetto di 65–75 ch (il tetto
  sarebbe ~550–630 px). La misura «176 caratteri» di un altro slave non è riproducibile su questo
  turno: il massimo che misuro è **117** (2 righe piene, `firstLineW 1023`). Resta comunque ~1,6× il
  massimo leggibile.
- **Il widget non è l'unico a rispettare una misura: è l'unico che *non può* averne una**, perché è
  una tabella. Oggi né la prosa né il widget hanno un cap; il widget non ne ha bisogno (dati), la
  prosa sì.

---

## 3. Responsive: cosa si rompe a 1024 / 768 / 390

Colonna della chat = shell − rail − cronologia − pannello. `scrollWidth > clientWidth` **sul documento
è sempre `false`** in tutte le viste (1360/1024/768/390) — e questo è il punto: la shell ha
`overflow: hidden`, quindi **lo sbordo viene tagliato, non scrollato**. Le misure che contano sono
quelle dei contenitori interni.

### 3a. Chat: la tabella non ha breakpoint

| vista | colonna | bolla | card | widget | tabella (min-content) | contenitore tabella | sborda |
|---|---|---|---|---|---|---|---|
| 1360 | 1120 | 1088 | 1056 | **1024** | 1020 (5 col) | 1022 | 0 |
| 1024 | 784 | 752 | 720 | **688** | 684 | 686 | 0 |
| 768 | 528 | 496 | 464 | **432** | **632** | **428** | **+204** |
| 390 | 390 | 358 | 326 | **294** | **632** | **290** | **+342** |
| 1360 + pannello 420 | 700 | 668 | 636 | **604** | 620 | 600 | **+32** |
| 1360 + pannello 720 | 400 | 368 | 336 | **304** | 632 | 300 | **+332** |
| 1360, pannello a tutto schermo | **0** | — | — | **non disegnato** | — | — | — |

Min-content della tabella misurato: **550** (4 colonne) · **632** (5) · **821** (6) → ~110–137 px per
colonna. Sotto quella soglia il `.openui-table-container` (`overflow-x: auto`) scorre **dentro** il
widget: a 390 la tabella è **632 px in un riquadro da 290** (54% nascosto), a 768 **632 in 428**. È
esattamente lo «sbordo interno» che il brief dichiara non tollerabile.

**KPI grid: si salva, ed è l'unico pezzo che si salva.** 3 colonne a 1360 (335 px ciascuna), 2+1 a 1024
(339), **1 colonna** a 768 (430) e a 390 (292). Non è merito della libreria: è l'override
`flex flex-wrap gap-2 [&>*]:flex-[1] [&>*]:basis-[15rem]` in `libraryOverrides.tsx:116-121`, che
decide le colonne **dallo spazio del contenitore, non dal viewport**. È la regola giusta, già scritta:
va solo estesa al resto.

### 3b. Artefatti: a 390 la pagina sfonda lo schermo di 196–244 px

| vista | dettaglio: widget | disponibile | sborda | anteprima: widget | riquadro | tabella | nascosto |
|---|---|---|---|---|---|---|---|
| 1360 | 1072 | 1072 | 0 | 301 | 297 | 550 | **253** |
| 1024 | 736 | 736 | 0 | 189 | 185 | 550 | **365** |
| 768 | **554** | **480** | **+74** | 186 | 182 | 550 | **368** |
| 390 | **554** | **358** | **+196** | **554** | **390** | 550 | **+164 oltre il viewport** |

A 390 la catena misurata è: viewport **390** → `section.bg-surface` **586** → scroll File **634** →
`p-4` **634** → `grid` **602** → card **602** → widget **554** → tabella **550**. Ogni livello si
allarga per far posto al min-content del figlio, e la shell taglia. Nell'anteprima il pezzo in più è
`pointer-events-none` + `overflow-hidden`: **non c'è modo di raggiungere le colonne tagliate**, né col
mouse né col dito (a differenza della chat, dove il contenitore scorre).

A 768 il dettaglio sfora già di 74 px (root 554 in 480): è il primo punto in cui il difetto compare,
non il telefono. Screenshot: `v768-artefatto-dettaglio.png`, `f390-detail.png`, `f390-grid.png`.

### 3c. Grafici

Banco di prova `/__dev/widgets?sample=kpi` (unico punto deterministico): l'SVG della colonna è
**1326x205** a 1360, **734x205** a 768, **356x205** a 390. Larghezza elastica, **altezza fissa 205**
(la libreria è clampata a 140–280 in `libraryOverrides.tsx:26-44`), asse a **12 px costanti**. Nessun
overflow. Rischio residuo non misurato: etichette lunghe sull'asse a 390 (il sample ha 3 barre).
Screenshot `dev-kpi-{1360,768,390}.png`.

---

## 4. Pannello: 420 · 300 · tutto schermo

| pannello | colonna chat | widget | tabella | esito |
|---|---|---|---|---|
| **420** (default) | 700 | **604** | 620 in 600 | **+32**: la tabella scorre di 32 px dentro il widget — per 32 px, che è il difetto peggiore perché è invisibile e gratuito |
| **300** (`Home`) | 820 | **724** | 720 in 720 | sta |
| **720** (`End`) | 400 | **304** | 632 in 300 | **+332**: la colonna primaria è **metà** della secondaria (0,56×) e il widget è illeggibile |
| **tutto schermo** (`Tutto schermo`) | **0** | **non disegnato** | — | il widget sparisce con la chat: non esiste una vista «widget a schermo intero» |

Il widget **si adatta** (è `flex-1 min-w-0`, scende 1024 → 724 → 604 → 304) ma **non ha un pavimento**:
si adatta fino a rompersi. Il plugin, nello stesso pannello, non si rompe perché non ha tabelle: righe
a piena larghezza (`px-4 py-3`), troncamento, e griglia con **container query**
(`@container grid grid-cols-1 @[34rem]:grid-cols-2`) — misurata 1 colonna a 300/420/720 e a 390, sempre
dentro il contenitore.

Nota: `CHAT_MIN = 320` (`shell.ts:24`) protegge la chat, non il widget: 320 px di chat = 224 px di
widget utili (misurato a 1024 + pannello 720).

---

## 5. Tema scuro

La mappatura è già fatta bene: `tokens.css:532-598` lega `--openui-*` ai token dell'app con
specificità `:root [data-openui-theme]` (0,2,0), che batte sia il CSS del pacchetto sia lo `<style>`
iniettato a runtime — quest'ultimo però colpisce **`body`** e sparge la palette OpenUI su tutto il
documento (`--openui-elevated`, `--openui-sunk`, `--openui-highlight` **non** mappati, per scelta
dichiarata: sono velature alpha).

Misure (tema scuro, 1360): testo celle `rgb(242,237,228)` su card `rgb(29,26,23)`; bordi
`rgba(235,220,195,0.11)`; nessun letterale: tutte le superfici del widget vengono da token. I widget
**non divergono** dalla superficie, con una sola eccezione strutturale:

**La card del widget è trasparente** (`openui-card` → `rgba(0,0,0,0)`), quindi il fondo lo decide
l'host. Stesso widget, pixel campionati (`.scratch/widget2/px-*.png`, media PIL):

| | chat (host `bg-surface`) | anteprima (host `bg-canvas`) | Δ |
|---|---|---|---|
| chiaro | KPI `(238,236,228)` | KPI `(236,232,223)` | 1–5 |
| scuro | KPI `(39,37,33)` | KPI `(36,32,29)` | 1–4 |

Divergenza piccola ma reale e **strutturale**: nelle anteprime il widget vive su canvas, altrove su
surface. È il sintomo, non la malattia (§1a): è la stessa assenza di una regola di contenitore.

---

## 6. Divergenze

`elemento | dove | misurato | atteso | perché`

| elemento | dove | misurato | atteso | perché |
|---|---|---|---|---|
| cornice del widget | chat / dettaglio / anteprima | card 24px+ombra · nuda · inset canvas | **una** regola per variante, dichiarata | tre utility in tre file (`AssistantBody.tsx:108`, `FilePage.tsx:127`, `:185`) |
| padding bordo→contenuto | chat 32 · dettaglio 24 · anteprima 24 · HITL 17 | 4 valori | **16** ovunque (somma di un solo contenitore) | il padding è scritto nel host, non deciso da un contenitore |
| larghezza widget (1360) | chat 1024 · dettaglio 1072 · anteprima 301 · HITL 1054 | 4 box | stessa colonna, con cap dichiarato | nessun `max-width` in nessuna superficie |
| asse prosa/widget | chat | prosa 272, prima cella 290 | stesso bordo | card `p-4` dentro turno `px-4` |
| misura della prosa | chat 1360 | **117 cpl** (1056 px a 14 px) | 65–75 ch | `AssistantBody.tsx:150` «nessun cap» |
| tabella sotto 632 px | chat 768/390, pannello 420/720 | 632 in 428 / 290 / 300 | 0 overflow | tabella senza breakpoint, `table-layout: auto` |
| dettaglio Artefatti ≤768 | `FilePage.tsx:117` | root 554 in 480 (768) · 554 in 358 (390) | ≤ contenitore | widget con `min-width: auto`, il contenitore si allarga e la shell taglia |
| pagina File a 390 | `FilePage.tsx:113/140` | section **586**, grid **602** su viewport **390** | 390 | il min-content del widget risale la catena (grid item `min-width:auto`) |
| anteprima Artefatti | `FilePage.tsx:185` | tabella 550 in 297, `pointer-events-none`, clip 160/994 | riassunto leggibile, non ritaglio | si clippa un widget intero invece di disegnarne il riassunto |
| KPI in anteprima | stessa card a 390 | card 602, KPI 554 in 390 | card 358 | idem: nessun `min-width: 0` sul grid item |
| pannello 720 | `AppWorkspace.tsx:662-676` | chat 400, widget 304 | primaria ≥ secondaria | `CHAT_MIN` 320 è sotto il min-content di un widget |
| tutto schermo | `AppWorkspace.tsx` | chat 0, widget assente | un modo per vedere il widget | il pannello prende `flex-1` e la chat è `hidden` |
| card del widget | tutte | trasparente | superficie dichiarata dal contenitore | `--openui-foreground` sì, ma la card non la usa |
| quarta superficie | `plugins/books/web`, `plugins/fitness/web` | **0** `WidgetRenderer` | widget anche lì | il plugin disegna a mano: la regola non è verificabile in quel punto |

### Gravi (rompono l'uso)

1. **A 390 la scheda Artefatti sfonda lo schermo di 196 px** (dettaglio) e **212 px** (griglia: card
   602 su 390). Tagliata dalla shell, senza scrollbar: contenuto irraggiungibile. A **768** già +74.
2. **Anteprima Artefatti**: 253–368 px di tabella nascosti e **non raggiungibili** (`overflow-hidden` +
   `pointer-events-none`); la tabella non entra mai nell'anteprima (comincia a y=511 su 160 px utili).
3. **Tabella senza breakpoint**: 632 px di min-content contro 290 (390), 428 (768), 300 (pannello 720).
   Sbordo **interno** al widget a ogni vista stretta — non tollerabile per il brief.
4. **Pannello a 720 su 1360**: la chat (400) è più stretta del pannello (720) e il widget utile è 304:
   la superficie secondaria mangia la primaria.
5. **`document.scrollWidth` non rileva nulla di tutto questo** (sempre = viewport): un test che guarda
   solo il documento passa mentre 244 px sono tagliati. Serve il controllo per contenitore.

### Leggeri (non rompono, ma sono la stessa radice)

6. Tre cornici per lo stesso widget (card / nuda / inset): incoerenza percettiva, non un blocco.
7. Padding 32/24/24/17: quattro regole dove ne basta una.
8. Widget 16 px più indentato della prosa: l'asse «testo, widget e composer sulla stessa colonna» è
   vero per il box, falso per il contenuto.
9. Prosa a 117 cpl: si legge, si legge male (58% oltre il tetto).
10. Pannello a 420: **32 px** di tabella nascosti — il difetto più inutile della lista.
11. KPI in anteprima/scuro: Δ 4–5/255 di fondo, dovuto alla card trasparente.
12. Tutto schermo: il widget non esiste (accettabile, ma va deciso e scritto).

---

## 7. Piano (ordinato, un passo = una verifica)

**Regola unica di contenitore da introdurre** (una sola, in un solo posto):

> Il widget **non ha mai padding proprio né larghezza propria**. Il contenitore lo veste in una delle
> **tre varianti** — `message` (card `radius-card`, `bg-surface`, `shadow-soft`, padding **16**),
> `page` (nudo sulla superficie della pagina, padding **16**, il resto lo dà la pagina),
> `preview` (nudo su `bg-canvas`, padding **8**, altezza **160**, sola sintesi) — e gli dà
> `min-width: 0`, `container-type: inline-size` e un tetto `max-width: var(--widget-max, 88rem)`.
> La prosa ha il suo tetto, `68ch`, sullo stesso asse, senza rientri.

1. **`web/src/core/widgets/WidgetShell.tsx`** (nuovo, ~40 righe): un solo componente con
   `variant: "message" | "page" | "preview"`; dentro, `WidgetRenderer`. Sostituisce i tre wrapper
   esistenti: `AssistantBody.tsx:108`, `FilePage.tsx:125-131`, `FilePage.tsx:185-188`,
   `hitl/renderers/pinPage.tsx:34-38`. *Verifica:* le quattro `root` hanno **lo stesso** padding
   calcolato rispetto al proprio bordo (16/16/8) e nessuno ha `max-width: none`.
   *Rischio:* basso (markup, nessuna logica); il pin button resta in `AssistantBody` sopra la shell.
2. **`FilePage.tsx:140`** — `min-w-0` sul grid item e sul wrapper `p-4 md:p-6`, `WidgetShell
   variant="preview"` con tabelle in sola sintesi (`[data-variant=preview] .openui-table-container
   { display: none }` oppure, meglio, `Sintesi` = titolo + KPI: il widget non si clippa).
   *Verifica:* a 390 `section.bg-surface` = **390** (oggi 586), `grid` = **358** (oggi 602), anteprima
   senza tabella. *Rischio:* medio — l'anteprima perde la tabella; è il prezzo per non mostrare un
   ritaglio (decisione da confermare).
3. **Tabella senza sbordo** (`libraryOverrides.tsx`, override `Table`): `table-layout: fixed`,
   `width: 100%`, `min-width: 0`, celle `white-space: normal; overflow-wrap: anywhere`, e container
   query per nascondere le colonne a bassa priorità sotto 34rem. **Già provato a runtime** a 390:
   tabella **632 → 290** (entra), `wrap.sw/cw = 290/290` (zero sbordo), altezza 505 → 1387.
   *Verifica:* per ogni widget, a 1360/1024/768/390 e a pannello 420/300/720:
   `wrap.scrollWidth <= wrap.clientWidth`. *Rischio:* celle che vanno a capo (altezza che cresce) e
   numeri spezzati: va scelto `nowrap` per le colonne numeriche corte.
4. **Pavimento del pannello**: alzare `CHAT_MIN` a **480** (o `PANEL_MAX` a 640 a 1360) così la
   primaria non è mai più stretta della secondaria. *Verifica:* a 1360 `Panel=720 → chat ≥ 480`,
   widget ≥ 384. *Rischio:* il pannello non arriva più a metà schermo (ma il full screen c'è).
5. **Tetto alla prosa**: `max-width: 68ch` sul markdown del turno (`AssistantBody` `Markdown`), non sul
   widget. *Verifica:* cpl misurato 65–75 a 1360 e 1024, nessun cambio a 768/390 (già sotto).
   *Rischio:* basso; allinea prosa e composer (che è già più stretto).
6. **Test di regressione** (uno solo, in `web/src/core/**,` Playwright o vitest+jsdom con misure
   fisse): per ogni superficie e per le 4 viste + i 3 pannelli, `root.scrollWidth <= root.clientWidth`
   **e** ogni antenato fino alla shell non supera la shell. Sostituisce il controllo
   `document.scrollWidth`, che oggi passa sempre (§6.5).
7. **Tutto schermo**: decidere. O il widget non è la superficie del full screen (e allora la pillola
   non deve promettere un widget lì), o il full screen mostra il widget dell'artefatto aperto.

Ordine consigliato: **3** (sblocca 390/768 e il pannello, una sola regola, già verificato) → **2**
(la griglia smette di sfondare) → **1** (unifica cornici e padding) → **4** → **5** → **6** → **7**.

---

## 8. Regole per `DESIGN.md` (3–6)

1. **Un widget non ha padding proprio.** La cornice e il padding vengono da un solo contenitore
   (`WidgetShell`) in tre varianti dichiarate — `message`, `page`, `preview` — e il padding è 16 nelle
   prime due, 8 in anteprima. Mai due padding che si sommano.
2. **La cornice segue il ruolo, non il file.** Il widget è una card quando è un messaggio o una
   proposta (chat, HITL); è nudo quando è una pagina (Artefatti); è un inset su `bg-canvas` quando è
   un'anteprima. Nessuna quarta variante senza aggiornare questa riga.
3. **Prosa e widget condividono l'asse, non la misura.** La prosa si ferma a **68ch**; il widget può
   arrivare a **88rem**; nessuno dei due supera la colonna. Il widget non è mai indentato più della
   prosa.
4. **La responsività dei widget è a contenitore, non a viewport.** `container-type: inline-size` sul
   contenitore; dentro un widget si usano `@container` e `flex-wrap` con base dichiarata (come le KPI,
   `libraryOverrides.tsx:116`), mai `md:`/`lg:`.
5. **Nessun overflow orizzontale dentro un widget, a nessuna larghezza ≥320.** Le tabelle usano
   `table-layout: fixed` e vanno a capo; sotto 34rem le colonne a bassa priorità spariscono. Un
   `scrollWidth > clientWidth` dentro un widget è un bug, non un comportamento.
6. **Un'anteprima è una sintesi, non un ritaglio.** Se il contenuto non sta in 160 px, l'anteprima
   mostra la sua forma breve (titolo + KPI), non le prime righe di un widget intero.

---

## 9. Riproduzione

```
.scratch/widget2/common.py     login, wait_widget
.scratch/widget2/lib.py        CHAIN / CONTENT / THEME / OPEN_CONV
.scratch/widget2/clicks.py     pillola, barra in basso, pulsante Fissa
.scratch/widget2/m5.py         chat 1360: catena, prosa, tabella, KPI, tema
.scratch/widget2/m7.py         pannello (contenuto plugin) + dettaglio Artefatti
.scratch/widget2/m8.py         4 viste x (chat, griglia, dettaglio) + pannello 300/720
.scratch/widget2/m9.py         pannello 420/300/720 + temi (colori risolti)
.scratch/widget2/m10,m11.py    conversazioni con widget, full screen
.scratch/widget2/m13,m14.py    grafici (chat e banco di prova /__dev/widgets)
.scratch/widget2/m15.py        pixel KPI chat vs anteprima (chiaro/scuro)
.scratch/widget2/m16.py        390: File/Artefatti + schermata plugin
.scratch/widget2/m17,m18.py    prova del rimedio a runtime (tabella fixed) + misura
```

Screenshot chiave: `x-chat-1360.png` (chat, catena), `v1360-artefatti-grid.png`,
`v1360-artefatto-dettaglio.png`, `v768-artefatto-dettaglio.png`, `f390-grid.png`, `f390-detail.png`,
`f1360-panel.png`, `f390-panel.png`, `t-dark-chat.png`, `t-dark-panel300.png`, `w-fullscreen-1360.png`,
`fix2-390-chat.png` (dopo il rimedio), `dev-kpi-390.png`.
