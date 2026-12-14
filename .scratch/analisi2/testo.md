# Testo: quante scale tipografiche e quante spaziature convivono (chat, widget, plugin)

Slave `f7fefddc` · repo `C:\Users\gabri\APP\multipiagent` @ `78ecd85` · solo misura, **nessun file del repo toccato**.

Artefatti (tutti in `.scratch/analisi2/`): `cpl.py` + `cpl.json` (caratteri per riga), `misura2.py` + `misura2-all.json` (geometria alle 4 viste, dump testo), `misura3b.py` + `misura3b.json` (schermate plugin), `misura4.py` + `misura4.json` (markdown, banco widget), `align.py` + `align.out.json` (allineamenti), `widget.py`, `th.py`, `thirteen.py`, `devtools.py`, `zoom.py`. Screenshot: `m1-books-1360-chiaro.png`, `m2-1360-dark.png`, `m2-1024-light.png`, `m2-768-light.png`, `m2-390-light.png`, `m4-fitness-chart.png`, `m5-devwidgets.png`, `s-books-Libreria.png`, `s-fitness-Allenamento.png`, `s-books-File.png`, `s-fitness-File.png`, `z1-prosa-widget.png` (3×), `z3-sidebar.png` (3×), `z4-composer.png` (3×).

Metodo: camminata del DOM su nodi di testo visibili, `getComputedStyle` per `font-size / line-height / font-weight / letter-spacing / font-family`, un esempio di testo per combinazione. Caratteri per riga: `Range` per singolo carattere, bucket per `rect.top` (spazi inclusi), su `.md-prose p` più lungo della conversazione. Playwright `py -3`, login drill, server già accesi (Vite 5173 / API 3000), nessun avvio/stop.

---

## Risposta in una riga

Sulla sola schermata di chat convivono **3 famiglie** (invece di 1), **10 taglie** (invece di 6), **9 interlinee** (nessuna dichiarata) e **11 combinazioni** (15 contando i pesi); la misura di lettura è dichiarata (`--reading-column: 96ch`), **non è usata da nessun file**, e la prosa arriva a **176 caratteri per riga** a 1360 px. Gli spazi sono per metà sulla griglia 4 px e per metà no (2/6/10/14/20).

---

## 1. Istogrammi

### 1.1 Chat + widget, 1360×880, tema chiaro (identico in scuro)

Nodi di testo visibili: **150** (escluso l'overlay di sviluppo, 27 nodi, vedi §9).

| # nodi | size / line-height | peso | letter-spacing | famiglia | chi è |
| --- | --- | --- | --- | --- | --- |
| 57 | **14 / 21** | 400 | **−0.14px** | **JetBrains Mono** | tutto il widget: sottotitolo, label KPI, celle, header tabella |
| 45 | 11 / 14.3 | 400 | 0 | **ui-sans-serif (sistema)** | «ieri · 10.3k ctx», date, badge |
| 25 | 12 / 17.4 | 400 | 0 | ui-sans-serif | titoli riga della colonna sinistra |
| 4 | **14 / 22.75** | 400 | 0 | ui-sans-serif | **prosa dell'assistente** |
| 4 | 14 / 21 | **500** | −0.14px | JetBrains Mono | **valori KPI** (`9`, `3`, `7.3`) |
| 3 | 13 / 19.5 | 400 | −0.14px | JetBrains Mono | paginazione `1 / 2` del widget |
| 3 | 12 / 17.4 | 500 | 0 | ui-sans-serif | «Recenti», «Chat» |
| 2 | 11 / 14.3 | 500 | **+0.55px** | ui-sans-serif | etichette di gruppo «IERI», «ULTIMI 7 GIORNI» |
| 2 | **11.9 / 19.3375** | 400 | 0 | **ui-monospace (sistema)** | **inline code** `Query("stats", {})` |
| 1 | 16 / 20 | 600 | 0 | ui-sans-serif | titolo app nella colonna sinistra |
| 1 | 16 / 20 | 600 | **−0.16px** | JetBrains Mono | titolo del widget («La mia libreria») |
| 1 | 14 / 23.1 | 400 | 0 | ui-sans-serif | **bolla utente** |
| 1 | 14 / 23.1 | 500 | 0 | ui-sans-serif | bottone «Nuova chat» |
| 1 | 11 / 15.125 | 400 | 0 | ui-sans-serif | sottotitolo dell'app (`leading-snug`) |

**11 combinazioni distinte** (size × line-height × famiglia × tracking), **15** contando anche il peso, su una schermata: 11/14.3 (ls 0 e +0.55px) · 11/15.125 · 11.9/19.34 ui-monospace · 12/17.4 · 13/19.5 mono · 14/21 mono · 14/22.75 · 14/23.1 · 16/20 sans · 16/20 mono. Ruoli tipografici realmente presenti: ~18. Ruoli offerti dai token: 6.

Famiglie (150 nodi): `ui-sans-serif` **84**, `JetBrains Mono Variable` **64**, `ui-monospace` **2** (le due inline `code`). **La famiglia dichiarata (JetBrains Mono) copre il 43% dei nodi**: la prosa, la colonna sinistra, le schermate plugin e i chip sono in sans di sistema. Prova visiva: `z1-prosa-widget.png` — la riga «Ecco la pagina…» è proporzionale, il widget sotto è monospazio.

### 1.2 Il widget, da solo (65 nodi, 1360)

| size / lh | peso | ls | ruolo |
| --- | --- | --- | --- |
| 16 / 20 | 600 | −0.16px | titolo card («La mia libreria», «Allenamenti — mese corrente») |
| 14 / 21 | 400 | −0.14px | **tutto il resto**: sottotitolo, label KPI, valore KPI, titolo di sezione («Volumi»), descrizione, header tabella, celle, date |
| 14 / 21 | 500 | −0.14px | solo i valori KPI (`9`, `3`, `7.3`) |
| 13 / 19.5 | 400 | −0.14px | paginazione, senza classe propria (eredita 13px da un contenitore della libreria) |

Due sole misure. Conseguenze misurate:
- **KPI senza gerarchia**: valore `9` = 14/21/500, etichetta «volumi conclusi» = 14/21/400. Il numero non è più grande della sua etichetta (screenshot `z2-kpi.png`).
- **Header di tabella indistinguibile dalle celle**: `th` ha `font-weight: 700`, ma il `div.openui-table-head-content` dentro resetta a **400**, stesso colore `rgb(34,29,24)`, stessa 14/21 → a schermo header e righe pesano uguale (confronto in `m2-1360-dark.png`).
- **13px** non appartiene a nessuna scala (né token, né bridge).

### 1.3 Le schermate dei plugin

**Libreria** (pannello laterale, `/books` → tab Libreria; 141 nodi nel pannello):
| size / lh | peso | ruolo |
| --- | --- | --- |
| 16 / 21.6 | 500 | titolo pannello «Libreria» (`text-title`, lh 1.35) |
| 14 / 23.1 | 500 | titolo libro (`text-body font-medium`) |
| 12 / 17.4 | 400 / 500 / 600 | autore, segmentato «Letti/Da leggere», badge voto |
| 11 / 14.3 | 400 / 500 | data, conteggi, chip filtro |

**Allenamento** (`/fitness` → tab Allenamento, 31 nodi): 16/21.6/500 (titolo), 14/23.1/600 («Allenamento Live», «Nuovo»), 12/17.4/400-500-600 (tab Live/Dieta/Storico/Metriche, descrizione), 12/18/600 (badge «Live»).

**File** (`/books` e `/fitness` → tab File): 16/20/600 (titolo app, `text-title leading-tight`), 14/23.1/400-500 (nomi cartella, «Carica», «Nuova»), 12/17.4/500, 11/14.3/400-500 («Workspace dell'agente», «Skill dell'agente», hint).

I plugin sono la parte **più disciplinata**: usano solo token (`text-meta` 209, `text-micro` 136, `text-body` 44, `text-title` 13, `text-display` 8, `text-field` 1), zero `text-xs|sm`. Le loro derive sono solo di interlinea (override) e di peso, non di taglia.

### 1.4 Le taglie del prodotto contro le sei dichiarate

Dichiarate in `web/src/core/theme/tokens.css:65-90`: **11 / 12 / 14 / 16 / 16 (campo) / 20** = 6.

Effettivamente renderizzate (misurate o lette dal CSS applicato):

| px | da dove |
| --- | --- |
| 11 | `text-micro` |
| **11.9** | `markdown.css:108` `code { font-size: .85em }` di 14 |
| 12 | `text-meta` |
| **12.48** | `markdown.css:120,145` `pre`, tabella `.78rem` |
| **12.95** | `markdown.css:39` `h3 { .925rem }` × 14 |
| **13** | paginazione widget (nessuna classe) |
| 14 | `text-body`, widget `--openui-text-body-*` |
| **15.05** | `markdown.css:31` `h1 { 1.075rem }` × 14 |
| 16 | `text-title`, `text-field`, `--openui-heading-*` |
| 20 | `text-display` |

**10 taglie** per 6 ruoli. Interlinee: 1.25 · 1.3 · 1.35 · 1.375 · 1.4 · 1.45 · 1.5 · 1.625 · 1.65 → **9 rapporti**, nessuno dichiarato come tale: sono il risultato di `leading-relaxed` (9 occorrenze), `leading-snug` (3), `leading-tight` (1), `leading-none` (1) più i token.

---

## 2. Classi di scala «vietate» (punto c)

- `text-xs|text-sm|text-base|text-lg`: **0 occorrenze** nei componenti. Le uniche 4 sono l'asserzione del test `web/src/core/ui/__tests__/render.test.tsx:44-48`. La regola 2 di DESIGN.md è rispettata.
- Taglie arbitrarie: **1** — `web/src/core/markdown/Markdown.tsx:195` `text-[0.85em]` (blocco matematico in streaming).
- Le taglie fuori scala non vengono dalle utility ma da **due CSS**: `web/src/core/markdown/markdown.css` (6 valori: `1.075rem`, `1rem`, `0.925rem`, `0.85rem`, `0.78rem` ×2, `0.85em`) e `web/src/core/theme/openui-bridge.css` (39 shorthand con `12/14/16/20px`, interlinee `1.1/1.25/1.5`, pesi `400/500/600/700`, tracking `−0.01em` implicito nei 14px).
- **Il ponte OpenUI non è mappato sui token**: `openui-bridge.css` è una scala *parallela* in px, non un rimando a `--text-*`. È il punto in cui «una sola scala» si rompe, perché è generato (`scripts/gen-openui-theme.ts`) e quindi si può correggere in un posto solo.
- Pesi: DESIGN.md:37-38 dichiara «400, più `font-medium`». Misurati: `font-medium` 86, **`font-semibold` 44**, `font-normal` 3, `font-light` 1 (`HistoryDrawer.tsx:146`, su `text-display`), `font-bold` 1 (`BottomTab.tsx:39`). Il 600 è ovunque (titoli markdown, titoli widget, bottoni plugin).

---

## 3. I margini della chat (punto d)

Misura alle quattro viste, conversazione con widget («Proponimi una pagina con 3 KPI»). `pt` = spazio sopra il primo messaggio, `pb` = sotto l'ultimo, `gap` = fra i turni.

| vista | colonna messaggi | prosa (px) | **caratteri/riga** | capacità in ch del font in uso (mono: 126/86/55/39) | pt / pb / gap | com'è allineato il composer |
| --- | --- | --- | --- | --- | --- | --- |
| **1360×880** | x240 w1120 (px 16) | **1056** | **176** | 140 | 56 / 16 / 20 | composer 256→1344, card assistente 272→1328: **16 px di scarto per lato**; bolla utente finisce a 1344 (= composer) |
| **1024×800** | x240 w784 (px 16) | 720 | **122** | 95 | 56 / 16 / 20 | stesso scarto di 16 |
| **768×900** | x240 w528 (px 16) | 464 | **76** | 61 | 56 / 16 / 20 | stesso scarto di 16 |
| **390×844** | x0 w390 (px 16) | 326 | **50** | 43 | 64 / 16 / 20 | composer 16→374, card 16→374: **allineati** (l'indent `px-4` sparisce) |

Conteggio esatto (`cpl.json`, spazi inclusi, prima riga del paragrafo più lungo): **176 · 122 · 76 · 50**. Senza spazi (corse precedenti): 144 · 99 · 62 · 39. La «capacità in ch» è `larghezza / avanzamento di '0'` del font **in uso** (sans, 7.55 px a 14px): 140 ch a 1360. Se la famiglia diventasse mono (8.4 px/ch) la stessa larghezza sarebbe **126 ch**: sempre sopra i 72 dichiarati.

Confronto con il dichiarato:
- `DESIGN.md:35` e `:42`: misura **72ch**.
- `tokens.css:108`: `--reading-column: 96ch`, commento «96ch ≈ 810px».
- **In tutto il codice `--reading-column` non è usata nemmeno una volta** (`grep -rn reading-column web plugins` → solo la dichiarazione). Morta.
- `AssistantBody.tsx:150-152` documenta la rimozione del cap: «su schermo largo tagliare a 96ch spezzava le righe a metà frase lasciando mezzo schermo vuoto». Il cap è stato tolto **invece di centrare la colonna**: è la causa diretta dei 176 caratteri.

Altri numeri del «senza margini»:
- Il blocco di testo dell'assistente è **1056 px** dentro una finestra di 1360 con 240 di barra laterale: 32 px di margine a sinistra e 32 a destra, nessuna centratura, nessun `max-w`.
- Il composer è **16 px più largo per lato** dei messaggi: 1088 vs 1056. Due assi verticali diversi nella stessa schermata.
- La bolla utente è `px-4 py-2` (16/8) = 39 px di altezza per una riga; la card dell'assistente è `px-4 py-3` (16/12) senza widget e `px-4 py-2` (16/8) con widget: **lo stesso ruolo, due padding verticali** (`ChatWorkspace.tsx:199`).
- `pt` del primo messaggio 56 (≥768) / 64 (390) / 16 quando c'è la top bar: tre valori per lo stesso spazio.
- Widget: le celle della tabella stanno in 532 px con mono 14 → 63 ch; **il widget rispetta la misura di lettura, la prosa no**. È l'inversione esatta dell'intento.

---

## 4. Ritmo verticale della colonna sinistra (punto e)

Blocchi `aside` a 1360 (`ritmo` in `misura3.json`):

| blocco | y | h | padding interno | spazio che produce |
| --- | --- | --- | --- | --- |
| testata (logo, titolo, sottotitolo, collapse) | 0 | 68 | `px-3 pb-1.5 pt-3` → **12 / 6** | 12 sopra, 6 sotto |
| «Nuova chat» | 68 | 44 | blocco `px-3 pb-2` → **8** | bottone h36, 8 sotto |
| pillola segmentata (Recenti/Archivio/Cerca) | 112 | 41 | stessi **8** | 8 sotto (misurato 41: 36 + 8 arrotondato) |
| lista | 154 | 669 | `px-2.5 pb-3` → **10 / 12** | — |
| etichetta di gruppo «IERI» | 154 | 32 | `px-2 pb-1.5 pt-3` → **12 / 6** | 12 sopra, 6 sotto |
| riga conversazione | 186 | 52 | `px-2 py-2.5` → **10 / 10** | righe **contigue**, gap 0 |
| fra un gruppo e il successivo | 548→552 | — | `pb-1` → **4** | 4 |
| footer «Impostazioni» | 823 | 57 | `p-3` → **12** | 12 |

Valori che generano il ritmo: **4 · 6 · 8 · 10 · 12**. Sulla griglia 4: 4, 8, 12; il 6 è il mezzo passo ammesso; **il 10 (`py-2.5`, `px-2.5`) non è né griglia né eccezione dichiarata**. Non c'è una scala: 12/6/8/8/10/12/6/4.

Nella chat: `space-y-5` = **20** (DESIGN.md:60 dice `space-y-3` = 12), `space-y-3` dentro il turno, `gap-0.5` = 2 fra bolla e azioni, `gap-2` = 8 nei gruppi. Il 20 non esiste nella scala dichiarata (4·8·12·16·24·32).

Inventario delle classi di spazio usate nei componenti (grep):
`gap`: 2 (6) · 4 (31) · 6 (42) · 8 (141) · 10 (6) · 12 (34) · 14 (3) · 16 (3) · 24 (2).
`space-y`: 2 (34) · 4 (15) · 6 (6) · 8 (11) · 10 (8) · 12 (17) · 14 (2) · 16 (4) · 20 (2) · 24 (2).
`p*-`: 2 (17+6) · 4 (50) · 6 (19) · 8 (71) · 10 (9+16) · 12 (83+29) · 16 (11) · 20 (5) · 24 (12) · 32 (8).
Fuori griglia: **2, 6, 10, 14** (2 e 6 ammessi solo inline; 10 e 14 non ammessi da nessuna regola).

---

## 5. Tabella delle divergenze

`ruolo | dove | misurato | atteso (una scala) | perché è un difetto`

| ruolo | dove | misurato | atteso | perché |
| --- | --- | --- | --- | --- |
| **Famiglia del testo** | `tokens.css:353-358` (`body`) vs `:43` (`--font-sans`) | sans di sistema (84 nodi) per prosa, colonna, plugin; mono (65) per i widget | **una sola: JetBrains Mono** | la riga `body { font-family: ui-sans-serif… }` batte `--font-sans`: la scelta di mondo dichiarata in DESIGN.md:35 è applicata al 44% dei nodi |
| **Prosa dell'assistente** | `ChatWorkspace.tsx:195` + `markdown.css` | 14 / **22.75** (sans) | 14 / **22.4** (mono, token body) | `leading-relaxed` sovrascrive il token: stesso ruolo, interlinea diversa da ogni altro 14px |
| **Testo del widget** | `openui-bridge.css:16-17` | 14 / **21** (mono, ls −0.14px) | 14 / 22.4, ls 0 | mono con tracking negativo: il mono non va stretto (DESIGN.md:35) |
| **Prosa vs widget, stesso turno** | `AssistantBody.tsx:154` + widget | 14/22.75 sans **accanto a** 14/21 mono | stessa famiglia, stesso 14/22.4 | due mondi tipografici nella stessa risposta (`z1-prosa-widget.png`) |
| **Titolo di pannello** | `AppWorkspace.tsx:688` (`text-title`) | 16 / **21.6** (lh 1.35) | 16 / **20.8** (lh 1.3) | — |
| **Titolo di app nella colonna** | `AppSidebar.tsx:222` (`text-title … leading-tight`) | 16 / **20** (lh 1.25) | 16 / 20.8 | stesso ruolo (titolo di testata), tre interlinee in tre posti |
| **Titolo di widget** | `--openui-text-heading-*` | 16 / 20 / 600, ls −0.16px | 16 / 20.8 / 600, ls 0 | il tracking negativo sul mono |
| **Titoli della prosa** | `markdown.css:31-43` | h1 **15.05**, h2 14, h3 **12.95**, h4 **11.9** | titolo 16 · meta 12 (o solo `title`/`body`) | 6 taglie fuori scala per un solo ruolo (titolo di sezione) |
| **Codice inline** | `markdown.css:108` | **11.9** / 19.34 **ui-monospace** | 12 / 17.4 JetBrains Mono | terza famiglia, e interlinea ereditata dalla prosa |
| **Blocco di codice** | `markdown.css:120` | **12.48** / 18.72 JetBrains Mono | 12 / 17.4 | due famiglie diverse fra codice inline e codice a blocco |
| **Tabella markdown** | `markdown.css:145` | **12.48** / 17.47 | 12 / 17.4 | — |
| **Valore KPI** | `.openui-metric-indicator` | 14 / 21 / 500 | **16 / 20.8 / 500** (titolo) | il numero non è più grande dell'etichetta: nessuna gerarchia (`z2-kpi.png`) |
| **Etichetta KPI** | `.openui-text-block--text-subtext` | 14 / 21 / 400 | 12 / 17.4 | è un metadato, non testo corrente |
| **Header di tabella** | `th` 700 + `div.openui-table-head-content` 400 | 14 / 21 / **400**, stesso colore delle celle | 12 / 17.4 / 500, `text-secondary` | header irriconoscibile: 700 annullato dal div interno |
| **Titolo di sezione nel widget** | `openui-inline-header-heading` | 14 / 21 / 500 | 16 / 20.8 / 600 (titolo) | convive con il titolo card 16/20/600: due livelli uguali a ruoli diversi |
| **Paginazione widget** | `.openui-card` footer | **13** / 19.5, nessuna classe | 12 / 17.4 | taglia in nessuna scala, ereditata da CSS della libreria |
| **Bolla utente** | `ChatWorkspace.tsx:1251` | 14 / 23.1 | 14 / 22.4 | `text-body` senza override → il token; la prosa accanto no: due 14px nella stessa conversazione |
| **Padding verticale bolla** | `ChatWorkspace.tsx:199` | 12 (senza widget) / **8** (con widget) | 12 sempre | stesso componente, due inset |
| **Misura di lettura** | `tokens.css:108`, `AssistantBody.tsx:150` | dichiarata 96ch, **mai usata**; prosa 176 char/riga | 72ch centrata (605 px) | la regola esiste, il codice la ignora e il commento giustifica la rimozione |
| **Assi verticali chat** | `ChatWorkspace.tsx:1208` vs `:1402/1459` | messaggi 272→1328, composer 256→1344 | un solo asse | 16 px di scarto per lato: nessun margine condiviso |
| **Riga della lista** | colonna sinistra | `py-2.5` = 10 | 12 (o 8) | 10 non sta su nessuna griglia |
| **Ritmo fra turni** | `ChatWorkspace.tsx:1208` | 20 | 24 o 16 | 20 non è nella scala; DESIGN.md:60 dichiara 12 |
| **Pesi** | 44 × `font-semibold`, 1 × `font-light`, 1 × `font-bold`, th 700 | 300/400/500/600/700 | 400 + 500 (600 solo titoli, se si aggiorna DESIGN.md) | DESIGN.md:37 dichiara due pesi; il codice ne usa cinque |
| **Tracking** | 23 × `tracking-wider` (+0.55px) solo su micro; −0.01em nei widget | 3 valori | 0, più **un** passo positivo per le etichette maiuscole | due direzioni di tracking, nessuna dichiarata |

---

## 6. Gravi vs leggeri

**Gravi** (cambiano la leggibilità o l'identità, vanno chiusi insieme):
1. **Famiglia sdoppiata**: sans per la prosa, mono per i widget. Un turno si legge in due caratteri diversi. `tokens.css:353-358`.
2. **Misura di lettura assente**: 176 caratteri per riga a 1360 e 122 a 1024; il token dichiarato è morto. `tokens.css:108`, `AssistantBody.tsx:150-152`.
3. **Assi disallineati**: composer 1088 px contro messaggi 1056 px; l'utente e l'assistente non condividono il bordo.
4. **Il widget ha una sola taglia**: KPI = etichetta = cella = header di tabella (14/21), header annullato dal `div` a 400. Nessuna gerarchia interna dove serve leggere in fretta.

**Leggeri** (si chiudono con la stessa passata, ma da soli non si notano):
5. `leading-relaxed/snug/tight/none` (14 occorrenze) che scavalcano i token.
6. Interlinee 21.6 vs 20 per lo stesso ruolo di titolo; 22.75 vs 23.1 per lo stesso 14px.
7. Sei taglie markdown fuori scala + `text-[0.85em]` + 12.48 rem-based.
8. Codice inline in `ui-monospace` e blocco in JetBrains.
9. 13px della paginazione.
10. Pesi: `font-semibold` 44, `font-light` 1, `font-bold` 1, th 700.
11. `tracking-wider` sparso (23) e tracking negativo nei widget.
12. Ritmo della colonna: 4/6/8/10/12 senza regola; `space-y-5` = 20 contro i 12 dichiarati.
13. Doc drift: DESIGN.md dice 72ch / 1.6 / −0.02em / space-y-3 / px-4 py-3; il codice dice 96ch / 1.65 / 0 / space-y-5 / px-4 py-2.

---

## 7. Piano ordinato

Regola unica che tiene tutto: **una famiglia (JetBrains Mono), sei taglie, un'interlinea per taglia, una misura (72ch), una griglia (4 px con 2/6 solo inline)**. Ogni passo è verificabile con gli script in `.scratch/analisi2/` e con `bun run --cwd web typecheck` + `bun test web/`.

### P0 — Il riferimento (nessuna modifica: solo il numero)
Scrivere nel commento di `tokens.css:106-108` e in DESIGN.md i numeri veri: **72ch = 605 px** (mono 14px, passo 8.4 px). Cancellare «96ch ≈ 810px». *Verifica*: `cpl.json`. *Rischio*: nullo.

### P1 — Una famiglia (`tokens.css:353-358`)
`body { font-family: var(--font-sans); }` e via lo stack di sistema. *Perché prima*: è una riga, e senza di essa ogni altra misura resta doppia. *Verifica*: `misura2.py` → tutte le voci `fontFamily` = `JetBrains Mono Variable` (tranne l'overlay dev, §9); `grep -c "ui-sans-serif" web/src`.
*Rischio*: **alto se spedita da sola** — in mono i 176 caratteri per riga diventano fisicamente più larghi; **va in coppia con P2**. Alternativa documentata: tenere il sans e togliere il mono dai widget (una riga in `gen-openui-theme.ts`), ma cancella il mondo dichiarato in DESIGN.md:35 e l'identità dei widget: sconsigliata.

### P2 — Una misura (`tokens.css:108` + `ChatWorkspace.tsx`)
`--reading-column: 72ch`. Un solo wrapper nella lista messaggi: `mx-auto w-full max-w-[var(--reading-column)]`, e lo **stesso** wrapper sul composer (`ChatWorkspace.tsx:1402`), così card, bolle e composer condividono l'asse. Rimuovere il `px-4` extra del turno che contiene widget (`:199`) e lasciarlo al wrapper. Cancellare il commento `AssistantBody.tsx:150-152`: il problema di allora era la non-centratura, non il cap. *Verifica*: `cpl.py` → 72±3 caratteri/riga a 1360 e 1024; ~55 a 768 e ~39 a 390 (la colonna è più stretta del cap: lì comanda lo spazio, non la misura); `align.py` → `assistantCard.x == composer.x` e `userBubble.x+width == composer.x+width`.
*Rischio*: a 1360 restano ~340 px di vuoto per lato. È il prezzo dichiarato della misura; se il prodotto vuole la pagina piena, la via è 88ch (740 px) e va scritta nel token, non lasciata al caso.

### P3 — Un'interlinea per ruolo (`tokens.css:65-90` + 14 file)
Portare i token a: display 20/**1.2**, title 16/**1.3** (20.8), body 14/**1.6** (22.4), meta 12/1.45, micro 11/1.3, field 16/1.5. Rimuovere **tutti** i `leading-*`: `leading-relaxed` in `ChatWorkspace.tsx:110,195`, `StreamSteps.tsx:173`, `BookDetailSheet.tsx:310`, `LibraryView.tsx:165`, ecc.; `leading-snug` in `AppSidebar.tsx:226` e le altre 2 occorrenze; `leading-tight` in `AppSidebar.tsx:222`; `leading-none` in `HistoryDrawer.tsx:146`. *Verifica*: la tabella §1.1 deve scendere a 6 righe di taglia e 6 di interlinea; `grep -rn "leading-" web/src plugins` → vuoto.
*Rischio*: basso (≤3% di densità); l'unico visibile è `leading-none` sul titolo del drawer.

### P4 — Il markdown dentro la scala (`markdown.css`, `Markdown.tsx:195`)
h1/h2 → `--text-title` (16/1.3/600), h3/h4 → `--text-meta` (12/1.45/500-600), `pre`/tabella → `--text-meta` (12/17.4), `code` inline → `12px` con `font-family: var(--font-mono)` (stessa famiglia del blocco), `text-[0.85em]` → `text-meta`. *Verifica*: la sonda `misura4.py → markdown` deve restituire solo 12, 14, 16; `grep -n "rem\|em" web/src/core/markdown/markdown.css` senza `font-size` residui.
*Rischio*: h1 scende da 15.05 a 16? no: **sale** a 16 (era 15.05) e h3 scende da 12.95 a 12 — differenze sotto il pixel percepito.

### P5 — Il ponte OpenUI sulla stessa scala (`scripts/gen-openui-theme.ts` → `openui-bridge.css`)
Mappare le 39 shorthand sui token: body 14/1.6, body-sm 12/1.45, body-xs 11/1.3, label 12/1.45, heading-md 16/1.3/600, heading-sm 14/1.3/600, heading-lg 20/1.2/600, numbers-* = heading-*, tracking 0, pesi max 600. Nel foglio `openui` aggiungere due override: `.openui-metric-indicator` (valore) a `text-title`, `.openui-table-head-content` a `12/1.45/500` + `color: var(--text-secondary)`, e `font-size: 12px` sul footer della card per uccidere il 13px. *Verifica*: `widget.py` → al massimo 4 combinazioni, famiglia unica, header ≠ celle a schermo (`z2-kpi.png` rifatto).
*Rischio*: medio — 39 variabili in un file generato; serve rigenerare e guardare `/__dev/widgets` e una conversazione con tabella (il banco di prova non copre la paginazione: verificare sul widget vero, come fatto qui).

### P6 — Una scala di spazi (`ChatWorkspace.tsx`, `AppSidebar.tsx`, plugin)
Sei ruoli, un numero per ruolo: inset di colonna **16** (mobile) / **24** (≥768); ritmo fra turni **24**; ritmo dentro il turno **12**; inset di card **16**; bolla `px-4 py-3` **sempre** (16/12); testata di colonna `pt-3 pb-2` (12/8); etichetta di gruppo `pt-4 pb-2` (16/8); riga di lista `py-3` (12) con altezza 48; gap inline **8** (mai 10). Sostituzioni: `space-y-5`→24, `py-2.5`/`px-2.5`→12, `gap-2.5`→8, `gap-3.5`/`space-y-3.5`→12 o 16, `pt-16/pt-14`→ un solo valore. *Verifica*: `grep -rhoE '\b(space-y|gap|p[xy]?)-[0-9.]+'` → solo `0.5`, `1`, `2`, `3`, `4`, `6`, `8`; il ritmo della colonna §4 deve leggere 12/8/8/16/8/… *Rischio*: basso, ma tocca molti file: farlo dopo P1–P3 così si misura una scala per volta.

### P7 — DESIGN.md allineato (dopo P1–P6)
Aggiornare: famiglia (una, mono), tabella ruoli con le interlinee nuove, la frase «pesi 400 + `font-medium`» (o si tolgono i 44 `font-semibold`, o si dichiara 600 per i titoli), la misura 72ch **con il numero di px**, «pila messaggi `space-y-3`»→24, «padding bolla `px-4 py-3`»→sempre. *Verifica*: `grep -n "72ch\|space-y-3\|px-4 py-3\|−0.02em" DESIGN.md` deve combaciare con `tokens.css`.
*Rischio*: nullo, ma senza questo passo la deriva riparte (è già successa: 96ch vs 72ch, 1.6 vs 1.65).

Ordine consigliato: **P0 → P1+P2 (un solo commit) → P3 → P4 → P5 → P6 → P7**. Ogni passo si misura con `py -3 .scratch/analisi2/{cpl,misura2,misura3b,widget}.py` prima e dopo; il criterio di chiusura è la tabella §1.1 ridotta a **6 taglie × 1 interlinea × 1 famiglia**.

---

## 8. Regole per DESIGN.md (3–6)

1. **Una famiglia sola, e si vede.** JetBrains Mono è la famiglia del prodotto: nessun `font-family` di sistema nel foglio base, nessuna eccezione per la prosa. La prova è `getComputedStyle(p).fontFamily` sulla prosa della chat, non la dichiarazione in `@theme`.
2. **Sei taglie, un'interlinea per taglia, nessun override.** 11/1.3 · 12/1.45 · 14/1.6 · 16/1.3 · 20/1.2 · 16/1.5 (campo). `leading-relaxed`, `leading-snug`, `leading-tight`, `leading-none` sono vietati quanto `text-[15px]`: l'interlinea è proprietà del ruolo, non della superficie.
3. **La misura è 72ch e si applica al contenitore, non al testo.** Messaggi, bolle, composer e widget condividono un solo asse verticale centrato (`max-w: var(--reading-column)`); se una superficie non ci sta, si restringe, non si allarga la colonna. Un token dichiarato e mai usato è un bug come un raggio inventato.
4. **Un solo ruolo per passo di scala.** Un numero più importante di un'etichetta è un titolo, non un `font-medium` sulla stessa taglia. Un header di tabella è meta (12/1.45/500, secondario), una cella è testo (14/1.6).
5. **Pesi: 400, 500, e 600 solo per i titoli.** Nessun `font-light`, nessun 700 (nemmeno dentro i widget): `700` su un mono variable non aggiunge gerarchia, la toglie — perché il componente che lo contiene la resetta.
6. **Spazi: griglia 4 (4·8·12·16·24·32) e sei ruoli con un numero ciascuno** — inset di colonna, ritmo fra turni (24), ritmo interno (12), inset di card (16), bolla (16/12), riga di lista (12). I mezzi passi 2 e 6 solo inline; **10 e 14 non esistono**.

---

## 9. Limiti e cose fuori perimetro

- L'overlay **`OpenUI Devtools`** (famiglia `OpenUI Devtools Inter`, 27 nodi, coordinate fuori viewport: x≈1377 e x≈209) è montato anche sulle pagine di prodotto ma non è visibile: escluso da tutti gli istogrammi. Se un giorno finisse on-screen sarebbe una quarta famiglia in produzione: da ticket a parte.
- Non ho toccato: box/centratura dei widget, ombre, comandi della colonna. **La misura di lettura però li attraversa**: se il widget resta a 1056 px e la prosa va a 605, il turno si sfalsa. La decisione «prosa e widget sulla stessa colonna da 72ch» va presa con lo slave dei widget; qui è solo misurata (le celle stanno già a 63ch).
- Il contrasto in tema scuro non è stato rivalutato (fuori mandato); la tipografia in scuro è **identica** in tutte le misure (stessi `font-size`/`line-height`, verificato su `misura2-all.json`).
- `misura2-all.json` contiene geometria e dump delle quattro viste; i numeri citati sono tutti riproducibili con gli script elencati in testa.
