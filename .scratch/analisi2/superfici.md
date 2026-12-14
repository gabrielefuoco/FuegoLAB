# Superfici: ombre, cuciture, piani, e quel che si rompe a 1024/768/390

Repo `C:\Users\gabri\APP\multipiagent`, HEAD `78ecd85`. Misure a vista 1360x880, 1024x800,
768x900, 390x844 (mobile, touch), tema chiaro e scuro, `/fitness` (rail + cronologia) e
`/books` (un agente). Tutto misurato con Playwright + lettura dei pixel
(`device_scale_factor=1`, quindi 1 px CSS = 1 px immagine). Nessun file del repo toccato.

Riproduzione: `.scratch/superfici/misura.py`, `cuciture.py`, `misure2.py`, `misure3.py`,
`misure4.py`, `misure5.py`, `verifica.py` (`misure4`/`misure5` misurano il cricchetto del
clamp; `verifica.py` applica i rimedi a runtime e li rimisura). Dati grezzi in `.scratch/superfici/misure*.json`, `cuciture.json`,
`verifica.json`. Screenshot ritagliati: `.scratch/superfici/*.png`.

---

## 0. I tre fatti che contano

1. **Il pannello destro non ha cucitura.** Il suo `shadow-panel` (filo + ombra specchiata) è
   disegnato e poi **coperto**: la radice di `ChatWorkspace` è `position: relative` con
   `bg-canvas` (`ChatWorkspace.tsx:1167`), e un discendente posizionato di un fratello
   precedente dipinge **sopra** un elemento non posizionato. Prova: forzando a runtime
   `box-shadow: -30px 0 20px 0 rgba(255,0,0,0.9)` sul pannello, i 39 px a sinistra del bordo
   restano `(246,243,236)` — **zero pixel rossi** (`seam-forced-light.png`). Il pannello è
   `static` (`AppWorkspace.tsx:683`); il gruppo di sinistra invece è `relative z-30` (`:542`),
   ed è per questo che la sua cucitura si vede. **Una riga di `position: relative` la fa
   comparire** (misurato: da `236,236 → canvas` a `205 → 223 → … → 245`).
2. **A 768 px la chat resta larga 172 px.** Con rail (56) + cronologia (240), la colonna del
   contenuto è 472; `panelMaxWidth` fa `Math.max(PANEL_MIN, w − CHAT_MIN)` = `max(300, 152)` =
   300, quindi alla chat restano **172 px** e il pannello (secondaria) è **1,7 volte** la chat
   (primaria). `shell.test.ts:173` (`expect(panelMaxWidth(560)).toBe(PANEL_MIN)`) **difende il
   difetto**. Misurato: `chatWidth = 172`, bolla 140 px, una parola per riga
   (`D-768-fit-panel-light.png`, `overlap-768.png`).
3. **Il clamp del pannello è un cricchetto che scrive su `localStorage`.** Il clamp passa da
   `setPrefs` (`AppWorkspace.tsx:197`), che è lo stesso stato che un effetto persiste
   (`:182-184`). Sequenza misurata, con `panelWidth: 720` scritto nell'intenzione:
   a 1360 → 420 · a 1024 → **408 e storage = 408** · ritorno a 1360 → **408** (non 720) ·
   a 768 → **300 e storage = 300** · ritorno a 1360 → **300 per sempre**, su ogni dispositivo,
   per quell'account. La larghezza scelta dall'utente non torna più.

---

## 1. Inventario delle ombre (valori risolti, non a occhio)

`getComputedStyle().boxShadow` risolto, tema chiaro salvo nota. Il canvas chiaro è
`#f6f3ec (246,243,236)`, la superficie `#fffefb (255,254,251)`; canvas scuro `#141210
(20,18,16)`, superficie `#1d1a17 (29,26,23)`.

| elemento | dove (file:riga) | riquadro a 1360 | box-shadow risolto (chiaro) | sfondo |
|---|---|---|---|---|
| colonna sinistra (rail+cronologia, insieme) | `AppWorkspace.tsx:542` | 0,0,296x880 | `0 0 0 1px rgb(120 100 70/.086), 16px 0 34px -22px rgb(120 100 70/.5)` | trasparente |
| rail agenti | `AgentRail.tsx:50` | 0,0,56x880 | `none` | surface |
| cronologia | `AppSidebar.tsx:320` (aside `z-20`) | 56,0,240x880 | `none` | surface |
| pannello destro | `AppWorkspace.tsx:683` | 940,0,420x880 | `0 0 0 1px …/.086, -16px 0 34px -22px …/.5` | surface (corpo: canvas) |
| riga della maniglia | `AppWorkspace.tsx:672` | 939.5, 1x880 | — (1 px `bg-subtle` = `/.14`) | — |
| pillola flottante (contenitore) | `AppWorkspace.tsx:593` | 774,12,154x34 | `lift` | trasparente (interno `bg-elevated`) |
| segmento attivo della pillola | `SegmentedControl.tsx:92` | 778,16,~72x29 | `soft` | accent |
| barra in basso (telefono) | `AppWorkspace.tsx:776` | 0,782,390x62 | `0 -1px 0 0 var(--border-subtle)` | surface |
| voce attiva della barra | `BottomTab.tsx:33` | 48,792,44x28 | `soft` | accent-soft |
| cassetto telefono | `AppWorkspace.tsx:808` | 0,0,331x844 | `panel-shadow` = `0 12px 30px -18px /.34, 0 2px 6px -2px /.10` | surface |
| dialogo impostazioni | `SettingsDialog.tsx:45` | 424,226,512x429 | `panel-shadow` | surface |
| popup del rail (tooltip) | `Tooltip.tsx:37` | 54,19,104x22 | `soft` | `#221d18` (invertito) |
| bolla messaggio | `ChatWorkspace.tsx:199` | — | `soft` | surface |
| composer | `ChatWorkspace.tsx:1459` | 312,814,612x54 | `soft` + `ring-1 ring-subtle` | surface |
| barra della pagina File | `FilePage.tsx:65` | 296,0,1064x61 | `0 1px 0 0 var(--border-subtle)` | trasparente |
| card della pagina File | `FilePage.tsx:91,105,144` | 320,108,496x341 | `soft` | surface (= il contenitore) |
| IconButton d'accento / Chip attivo / Stepper | `IconButton.tsx:24`, `Chip.tsx:31`, `Stepper.tsx:66` | 10,96,36x36 | `soft` | accent / accent / elevated |

### 1a. La scaletta, misurata

Sette token iniettati sul canvas, `box-shadow: var(--token)`, decadimento della luminanza
(media) riga per riga **sotto** il bordo inferiore. `.scratch/superfici/ladder-{light,dark}.png`.

| token | chiaro: primo pixel / ampiezza | scuro: primo pixel / ampiezza |
|---|---|---|
| `--shadow-soft` | 230 (−13) su ~10 px | 11 (−7) su ~8 px |
| `--shadow-lift` | 228 (−15) su ~15 px | 9 (−9) su ~12 px |
| `--panel-shadow` | 223 (−20) su ~20 px | 9 (−9) su ~12 px |
| `--ui-bar-shadow` | 230 (−13) su ~14 px | 10 (−8) su ~10 px |
| `--ui-bottom-shadow` | 242 (−1) | 15 (−3) |
| `--shadow-sidebar` | 225 (−18) poi 238 | 28 (filo chiaro!) poi 17 |
| `--shadow-panel` | 225 (−18) | 28 poi 17 |

Tre conclusioni numeriche:

- **In chiaro `soft` e `ui-bar` sono indistinguibili** (230/−13 entrambi). La scaletta a tre
  gradini dichiarata nei token è in realtà: {soft, ui-bar, ui-bottom} ≈ 0–13, {lift} 15,
  {panel-shadow} 20. Fra `soft` e `lift` ci sono **2 livelli su 255**: non è un gradino.
- **In scuro tutte le ombre spariscono**: −3…−9 livelli su un canvas di 20. La stessa
  elevazione che in chiaro fa −13/−20 in scuro fa −5/−9. La scala non sopravvive al tema: è
  più forte dove il tema è chiaro, cioè al contrario di quanto serve.
- `--shadow-soft` in scuro ha un `inset 0 1px 0 rgb(255 245 230/.03)` che **in chiaro non
  c'è** (e `lift` ha `.05`). La stessa card ha un lume interno solo di notte.

### 1b. La stessa elevazione per cose diverse, e cose uguali con elevazioni diverse

`--shadow-soft` copre **sette ruoli** eterogenei: un popup a `z-50` (tooltip), un bottone
d'accento (IconButton, Chip attivo), un segmento *dentro* una pillola che ha già `lift`, una
card di messaggio ferma sulla tela, il composer, una card della pagina File, la voce attiva
della barra in basso. `--shadow-lift` copre la pillola flottante, il pulsante del telefono, la
card di login, le card del Launcher, il toast, il banner di aggiornamento: **chrome flottante e
card statiche insieme**.

Tre oggetti uguali con tre ricette diverse (stesso ruolo: «superficie laterale che si apre
sopra il contenuto»):

| | fillo | ombra | altro |
|---|---|---|---|
| cassetto telefono `AppWorkspace.tsx:808` | **nessuno** | `--panel-shadow` (**0 12px**: scende, non si sposta di lato) | — |
| `HistoryDrawer.tsx:141` | `ring-1 ring-[--panel-ring]` | `--panel-shadow` | — |
| `ResponsiveSheet.tsx:49` | `ring-1 ring-[--panel-ring]` | `--panel-shadow` | testata `--ui-bar-shadow` + piè `--ui-bottom-shadow` |

Nessuno dei tre usa `--shadow-sidebar`, che `DESIGN.md:747` dichiara valido per «cassetto su
telefono».

Stessa cosa per «la barra che separa un comando da ciò che scorre»:

| | dispositivo |
|---|---|
| barra pagina File (`FilePage.tsx:65`) | 1 px `--border-subtle` |
| testata `ResponsiveSheet` (`:55`) | `--ui-bar-shadow` (ombra vera) |
| barra in basso telefono (`AppWorkspace.tsx:776`) | 1 px `--border-subtle` |
| piè `ResponsiveSheet` (`:82`) | `--ui-bottom-shadow` |

E: `--ui-bottom-shadow` è consumato **solo** da `ResponsiveSheet`, che è usato **solo dai test**
(`core/ui/__tests__/render.test.tsx`): il token della «barra in basso» non tocca mai una barra
in basso vera. La barra vera usa una riga scritta a mano.

### 1c. Token orfani, token morti

- `--shadow-panel`: **zero pixel visibili sul bordo che dovrebbe staccare** (§0.1).
  Non «debole»: coperto. L'unica sua traccia è l'anello che finisce sul bordo dello schermo
  a 390 (§2f).
- `--panel-shadow`: usato solo su superfici **sopra `bg-backdrop`** (cassetto, dialogo,
  HistoryDrawer, sheet). Lì il backdrop fa già tutto: a 6 px dal bordo del dialogo il backdrop
  vale `185,181,175`, a 1 px vale `182,178,170`: **3 livelli** su 255 di contributo dell'ombra. Il commento nei token («in
  scuro l'ombra da sola sparisce, quindi serve un'ombra più fonda») descrive un problema che
  quel token non risolve, perché non è mai usato dove l'ombra sarebbe l'unico stacco.
- `--panel-ring`: in chiaro è **lo stesso valore** di `--border-subtle` (`.14`); in scuro è
  `.16` contro `.11`. Cioè: nel tema chiaro è un doppione, in scuro è un terzo valore.
- Due tinti di nero nello scuro: `rgb(6 4 2)` per soft/lift/ui-bar/ui-bottom/panel-shadow,
  `rgb(0 0 0)` per sidebar/panel. Il `DESIGN.md` dice «il filo non è mai nero»: il filo no, ma
  l'ombra sì, e in due modi.
- Il filo ha **cinque opacità** diverse: `.055` (cucitura scura), `.085` (cucitura chiara),
  `.11` (`border-subtle` scuro), `.14` (`border-subtle` chiaro, e `panel-ring` chiaro), `.16`
  (`panel-ring` scuro).

---

## 2. Cuciture: dove due superfici si toccano, che cosa si vede

Metodo: ritaglio di 1 px di altezza a cavallo del bordo, `y=400`, `device_scale_factor=1`, e
sequenza RGB delle colonne. La misura è ripetibile (`.scratch/superfici/cuciture.json`).

### 2a. Gruppo sinistro ↔ chat (la cucitura che funziona)

`x = 292…301`, 1360x880, chiaro (`.scratch/superfici/seam-group-1360.png`):

```
292..295  (255,254,251)   superficie della cronologia
296       (212,207,193)   ← filo: 1 px, −34 livelli sul canvas
297       (223,218,207)
298       (225,220,209)
299       (227,221,210)
300       (227,222,211)
301       (228,223,213)   ← poi sfuma fino al canvas (246,243,236) a ~x=320
```

Scuro: `296 (anticipo 14,13,11) → 15,13,12 → 17,15,14 → 19,17,15`. **Una cucitura: 1 px di
filo + ~24 px di ombra.** È il riferimento giusto.

### 2b. Chat ↔ pannello destro (la cucitura che non c'è)

`x = 934…945`, stesso momento, stesso schermo, pannello aperto a 1360 (`.scratch/superfici/
seam-1360-light.png`, `seam-wide-{light,dark}.png`) — scansione larga `x = 900…945`:

```
900..938  (246,243,236)  canvas piatto, 39 px senza una variazione
939       (236,232,224)
940       (236,232,224)
941..945  (246,243,236)
```

Scuro: 39 px a `(20,18,16)`, poi `(31,29,25)` due volte. Le due colonne a 236/31 sono **la
riga della maniglia** (`AppWorkspace.tsx:672`, `1 px bg-subtle .14`), non il filo del pannello:
il conto torna esattamente (`.14 × 50% = .07 → 246 − 8.8 = 237`). Del pannello non arriva
niente: né il filo `0 0 0 1px`, né l'ombra `-16px 0 34px -22px`.

**Perché**: il pannello è `static`; `ChatWorkspace.tsx:1167` è `relative` + `bg-canvas`. Un
discendente posizionato di un fratello precedente dipinge sopra il background e la box-shadow
(non `inset`) di un elemento non posizionato.

Prova in chiaro e in scuro, con `pan.style.position = 'relative'` a runtime:

```
prima           900..938 = (246,243,236)  ·  939,940 = (236,232,224)  ·  941.. = canvas
dopo relative   900 (245,242,235) → 918 (241,237,229) → 934 (228,223,213)
                → 938 (223,218,207) → 939 (205,199,184) ← filo
                → 940 (236,232,224) → 941.. (246,243,236)
```

Cioè: filo a −41 e ombra su ~38 px, **simmetrico** alla cucitura del gruppo (filo a −34, ombra
su ~24 px, stessa forma). `.scratch/superfici/verifica-relative-{light,dark}.png`.

### 2c. La cucitura doppia della maniglia: 1 px che diventano 2

La riga della maniglia è `left-1/2 w-px -translate-x-1/2` dentro una maniglia da 12 px con
`-mx-1.5` (`AppWorkspace.tsx:668` la maniglia, `:672` la riga). Il centro cade a **x = 939,5**: la riga da 1 px
copre mezzo pixel su 939 e mezzo su 940, e Chrome la mostra come **due colonne al 50%**.
Misurato a riposo, hover e focus (`maniglia-{riposo,hover,focus}.png`):

```
riposo  939 (236,232,224)  940 (236,232,224)   ← 2 px al 50% di --border-subtle
hover   939 (223,131,136)  940 (223,131,136)   ← 2 px al 50% dell'accento
focus   939 (223,131,136)  940 (223,131,136)   ← idem
```

`(223,131,136)` è l'accento `#c81524` mescolato al 50% col canvas: **una riga da 1 px resa
come 2 px slavati**. Non è un caso raro: dopo un trascinamento a 300 px la maniglia finisce a
`x = 1059,5` (misurato), quindi è sempre a metà pixel — la geometria è `panel.width` intera e
la maniglia centrata sul bordo con `-translate-x-1/2`.

Con la superficie posizionata e la riga a riposo nascosta (`display:none`), lo stesso ritaglio
dà `939 (212,207,193)` **una colonna sola** — identico al filo del gruppo, che è a 212. Cioè:
la riga della maniglia non serve più a riposo, e lo stacco resta **un solo dispositivo**
(`verifica-senza-riga-light.png`).

### 2d. Barra in basso ↔ chat (390x844)

`y = 777…785` a `x=200` (`.scratch/superfici/seam-nav-390.png`):

```
777..780  (246,243,236)  canvas
781       (228,222,212)  ← 1 px, --border-subtle
782..784  (255,254,251)  superficie della barra
```

**Solo filo, nessuna ombra.** Il composer sopra di lui ha `soft` e nessun filo: a 12 px di
distanza, in fondo allo stesso schermo, due modi opposti di staccare (`gapComposerNav = 12`).

### 2e. Cassetto ↔ backdrop (390x844)

`x = 327…336`, cassetto largo 331,5 (`.scratch/superfici/seam-drawer-390.png`,
`mobile-drawer.png`):

```
327..331  (255,254,251)  superficie del cassetto
332       (186,184,179)
333       (188,186,182)
334       (190,188,184)
335       (190,187,184)
```

`(186,184,179)` è **esattamente** il backdrop composto sul canvas
(`246×0.72 + 34×0.28 = 186,5`): il cassetto non aggiunge né filo né ombra. Lo stacco lo fa
tutto il backdrop. (Visivamente regge; il problema è che `DESIGN.md` promette un'altra cosa e
che l'ombra dichiarata è `0 12px`, cioè verso il basso, dove non c'è niente da staccare.)

### 2f. Bordo dello schermo, pannello a vista piena (390x844)

Con il pannello a vista piena il suo `0 0 0 1px` disegna un filo sul **bordo dello schermo**:

```
x=0   (234,231,221)   ← filo del pannello, 12 livelli sotto il canvas
x=1.. (246,243,236)
x=385..389 (246,243,236)   ← a destra niente
```

Un filo asimmetrico appiccicato al bordo sinistro del telefono, che non separa niente da
niente: è la dimostrazione che `0 0 0 1px` è un **anello**, non una cucitura — funziona solo
finché uno dei quattro lati cade esattamente dove due superfici si toccano.

### 2g. Tabella riassuntiva delle cuciture

| cucitura | filo | ombra | misurato (chiaro) | verdetto |
|---|---|---|---|---|
| gruppo ↔ chat | 1 px `.086` | `16/34/-22` | 212 → 245 su ~24 px | giusta |
| chat ↔ pannello | **coperto** | **coperto** | 236,236 (la maniglia) | rotta |
| chat ↔ pannello (con `relative`) | 1 px a 205 | visibile | 205 → 245 su ~38 px | così va |
| maniglia a riposo/hover | 1 px reso su 2 | — | 236,236 / accento ×2 | doppia |
| barra in basso ↔ chat | 1 px `.14` | **nessuna** | 228 | monca |
| cassetto ↔ backdrop | **nessuno** | `0 12px` invisibile | 186 = solo backdrop | altro meccanismo |
| dialogo ↔ backdrop | **nessuno** | ~3 livelli | 185 vs 182 | irrilevante |
| pannello a vista piena | 1 px sul bordo schermo | — | 234 a x=0 | artefatto |

---

## 3. Piani: `elemento | z-index | posizione | ombra | sfondo`

| elemento | z | posizione | ombra | sfondo | contesto che lo contiene |
|---|---|---|---|---|---|
| gruppo sinistro | 30 | relative | `shadow-sidebar` | trasparente | shell |
| rail agenti | 40 | relative | none | surface | **gruppo (30) → cappato a 30** |
| cronologia `aside` | 20 | absolute | none | surface | colonna (nessun z) → cappata a 30 |
| **pannello destro** | **auto** | **static** | `shadow-panel` | surface | — |
| maniglia | 10 | relative | — | trasparente | — |
| pillola flottante | 30 | absolute | `shadow-lift` | trasparente | colonna del contenuto |
| pulsante conversazioni (telefono) | 30 | absolute | `shadow-lift` | surface | idem |
| barra in basso | 10 | relative | 1 px | surface | — |
| cassetto telefono | 50 | fixed | `panel-shadow` | surface | shell |
| dialogo impostazioni | 50 | fixed | `panel-shadow` | surface | shell |
| tooltip | 50 | absolute | `soft` | invertito | **il padre decide: rail → 30** |
| toast | 50 | fixed | `lift` | — | shell |
| banner aggiornamento | 40 | fixed | `lift` | surface | shell |

Casi in cui un popup può finire sotto qualcosa:

- **La pillola e il gruppo hanno lo stesso `z-30`.** Chi sta sopra lo decide l'ordine nel DOM,
  non la scaletta: la pillola vince solo perché la colonna del contenuto viene dopo il gruppo.
  Un tooltip del rail dichiara `z-50` e ne ottiene 30 (il gruppo è un contesto di stacking):
  oggi non si sovrappongono — la pillola più vicina è a `x=302` (768, pannello aperto) e il
  tooltip più largo finisce a `x=169`, 133 px di margine — ma la difesa è la distanza, non il
  piano.
- **Il pannello non è un piano.** È `static` e `z: auto`: qualunque popup che esca dal
  contenuto del pannello (un `Tooltip` di `Chip`, un menù) finisce **sotto** la pillola (30) e
  sotto la maniglia (10). E la stessa `static` è la causa della cucitura mangiata (§0.1): un
  `relative` risolve i due problemi insieme.
- **`z-50` per tre cose diverse** (cassetto, dialogo, toast): chi sta sopra chi è deciso dal
  DOM. Il toast (`Toast.tsx:103`, `bottom-16`) e il cassetto (`fixed inset-0`) hanno lo stesso
  piano.
- Il `z-40` del rail dentro un gruppo `z-30` è un valore che **mente**: il commento in
  `AgentRail.tsx:48` spiega «`z-40`: sopra la colonna della cronologia (`z-20`), o i popup
  finiscono sotto» — è vero solo *dentro* il gruppo, e il gruppo è già a 30.

Non ho trovato sovrapposizioni **visibili** oggi: la pillola, a 1360/1024/768 col pannello
aperto, sta sempre 12 px a sinistra del pannello (`right: calc(var(--panel-width) + 0.75rem)`)
e non tocca né il contenuto della chat (`pillMsgOverlapPx2 = 0` in tutte e tre le viste) né la
testata del pannello. Il problema è che la scaletta non lo garantisce: lo garantisce
l'aritmetica di un `calc`.

---

## 4. Rotture responsive (misurate)

Nessuna vista produce **scroll orizzontale**: `document.documentElement.scrollWidth ===
clientWidth` a 1360, 1024, 768, 390, in chiaro e in scuro, chat/pannello/file/cassetto/dialogo.

| vista | colonna contenuto | pannello | chat | verdetto |
|---|---|---|---|---|
| 1360x880, pannello aperto | 1064 | 420 | **644** | ok |
| 1024x800, pannello aperto | 728 | 408 | **320** | esattamente al minimo |
| 768x900, pannello aperto | 472 | 300 | **172** | **grave**: chat 1,7× più stretta del pannello |
| 768x900, cronologia chiusa + pannello | 712 | 300 | 412 | meglio, ma il pannello **non ricresce** (cricchetto) |
| 390x844, chat | 390 | — | 390 | ok |
| 390x844, pannello | 390 | 390x781,7 | — | ok, ma filo sul bordo schermo (§2f) |
| 390x844, cassetto | — | 331,5 (85%) | — | copre la barra (`z-50` > `10`), accettabile |

Dettagli:

- **768**: la bolla di messaggio è larga 119–140 px in una colonna da 172, e il testo va a capo
  una parola per riga (`D-768-fit-panel-light.png`). La pillola `iconsOnly` è larga 154 su 172:
  **il 90% della colonna**. `md:` (768) accende insieme le due colonne *e* il pannello
  affiancato, ma `CHAT_MIN = 320` non è più garantito sotto una colonna di 620 px.
- **Il cricchetto del clamp** (§0.3): 720 → 408 → 300 e non torna. È il difetto con il
  rapporto danno/costo peggiore di tutto il rapporto: non si vede in una fotografia, si vede
  dopo una settimana su due schermi.
- **1024**: la chat sta a 320 esatti. Non si rompe, ma non c'è margine: è il caso limite
  calcolato a mano, non un caso che il layout sappia difendere (a 768 infatti salta).
- **390**: `safe-area-inset-bottom` = 0 su Chromium, quindi la barra in basso (62 px) è tutta
  utile; il composer è a `y=708`, la barra a `y=781,7`, 12 px di canvas in mezzo. Nessuno
  spazio morto.

---

## 5. Divergenze: `elemento | dove | misurato | atteso | perché`

| # | elemento | dove | misurato | atteso | perché è un problema |
|---|---|---|---|---|---|
| 1 | pannello destro | `AppWorkspace.tsx:683` + `ChatWorkspace.tsx:1167` | 39 px di canvas piatto a sinistra del bordo; nemmeno un'ombra rossa forzata a 30 px si vede | filo 1 px + ombra su ~24 px, come il gruppo | la superficie secondaria non è staccata: la cucitura che `DESIGN.md` chiama «una sola» vale per una colonna e non per l'altra, sullo stesso schermo |
| 2 | chat a 768 con pannello | `shell.ts:54-57` | chat **172 px**, pannello 300 | chat ≥ `CHAT_MIN` = 320 | `Math.max(PANEL_MIN, w − CHAT_MIN)` fa vincere il minimo del pannello sul minimo della chat; il test (`shell.test.ts:173`) approva |
| 3 | larghezza del pannello | `AppWorkspace.tsx:213-224` | 720 → 1024 → **408** → 768 → **300** → 1360 → **300**, con lo storage riscritto a ogni passo | il pannello torna a 720 | il clamp è una *vista*, ma passa da `setPrefs` che è lo stato che si persiste |
| 4 | maniglia | `AppWorkspace.tsx:672` | 1 px reso come 2 colonne al 50% (`236,236`; hover `223,131,136 ×2`) | 1 colonna piena | `left-1/2 -translate-x-1/2` su un contenitore da 12 px centrato su una corda intera: cade sempre a metà pixel |
| 5 | `--shadow-panel` | `tokens.css:120,180` | 0 px visibili | usato | token che promette una cucitura e non la consegna |
| 6 | `--panel-shadow` | `tokens.css:160,213` | cassetto/dialogo: ~0–3 livelli sopra il backdrop | lo stacco laterale del cassetto | è un'ombra **verticale** (`0 12px`) usata come ombra **laterale**; nei tre cassetti/dialoghi non si vede; `DESIGN.md:747` dice che per il cassetto vale `--shadow-sidebar` |
| 7 | cassetto telefono | `AppWorkspace.tsx:808` | né `ring`, né ombra visibile | `ring-1 ring-[--panel-ring]` come `HistoryDrawer.tsx:141` e `ResponsiveSheet.tsx:49` | tre ricette per lo stesso oggetto |
| 8 | barra in basso | `AppWorkspace.tsx:776` | 1 px `.14`, nessuna ombra | filo + ombra, o almeno lo stesso dispositivo della cucitura del gruppo | il `--ui-bottom-shadow` esiste, è documentato, e la barra vera non lo usa; il composer 12 px sopra usa l'ombra e non il filo |
| 9 | `--shadow-soft` | `Tooltip.tsx:37`, `IconButton.tsx:24`, `SegmentedControl.tsx:92`, `BottomTab.tsx:33`, `ChatWorkspace.tsx:199,1459`, `FilePage.tsx:91` | un solo valore per 7 ruoli; in chiaro `soft` e `ui-bar` sono identici (−13 entrambi) | 3 gradini distinti | un popup a `z-50` ha la stessa elevazione di una card ferma sulla tela: l'elevazione non dice più «quanto sono sopra» |
| 10 | scaletta chiara vs scura | `tokens.css:148-166` vs `:207-217` | chiaro −13/−15/−20, scuro −7/−9/−9 | la stessa differenza percepita nei due temi | in scuro la scaletta si appiattisce: `soft` −7, `lift` −9, `panel-shadow` −9 |
| 11 | `--shadow-soft`/`--shadow-lift` scure | `tokens.css:148,150` | hanno `inset 0 1px 0` (`.03`/`.05`), le chiare no | la stessa struttura nei due temi | un lume interno solo di notte |
| 12 | `--panel-ring` | `tokens.css:161,214` | chiaro `.14` = `--border-subtle`; scuro `.16` ≠ `.11` | un valore suo, in entrambi i temi | in chiaro è un doppione, in scuro un terzo valore di filo |
| 13 | tinta dell'ombra in scuro | `tokens.css:119-120` | `rgb(0 0 0)` per sidebar/panel, `rgb(6 4 2)` per tutto il resto | una tinta sola | due neri |
| 14 | `--ui-bottom-shadow` | `tokens.css:166,217` | consumato solo da `ResponsiveSheet`, che è usato solo dai test | consumato da una barra vera | token documentato e mai in produzione |
| 15 | piano del pannello | `AppWorkspace.tsx:683` | `z: auto`, `static` | un piano dichiarato | qualunque popup del pannello finisce sotto pillola (30) e maniglia (10) |
| 16 | pillola vs gruppo | `AppWorkspace.tsx:585` / `:542` | entrambi `z-30` | piani distinti | chi sta sopra lo decide il DOM; il `z-50` del tooltip è cappato a 30 |
| 17 | filo sul bordo schermo | `AppWorkspace.tsx:683` (`0 0 0 1px`) | a 390 con pannello a vista piena: `x=0` a 234 contro 246 | nessuna riga | l'anello disegna anche dove non c'è nessuna superficie da staccare |

---

## 6. Gravi vs leggeri

**Gravi** (si rompono sotto gli occhi dell'utente, o perdono dati)

1. **#2 — chat 172 px a 768** con pannello aperto (`D-768-fit-panel-light.png`).
2. **#3 — il cricchetto del clamp**: la larghezza scelta non torna più, e la scrittura è
   silenziosa (`localStorage`).
3. **#1 — il pannello non ha cucitura**: metà del disegno della cornice non esiste, e la
   stessa schermata mostra due modi diversi di staccare. Non è estetica: è il contratto che
   `DESIGN.md` scrive e che il codice non mantiene.
4. **#15/#16 — il pannello non è un piano**: è la premessa perché qualunque popup futuro
   finisca sotto qualcosa; oggi lo si evita per aritmetica di un `calc`.

**Leggeri** (si vedono, non si rompono)

5. #4 la maniglia a 2 px slavati (e sempre a metà pixel).
6. #8 la barra in basso con il filo e senza ombra, a 12 px da un composer con l'ombra e senza
   filo.
7. #9/#10/#11 la scaletta: sette ruoli su `soft`, `soft`≈`ui-bar` in chiaro, gradini appiattiti
   in scuro, lume interno solo in scuro.
8. #7/#6 i tre cassetti con tre ricette, e l'ombra verticale usata per staccare di lato.
9. #5/#12/#13/#14/#17 token morti, doppioni e fili sul bordo dello schermo.

---

## 7. Piano ordinato

Vincoli: `DESIGN.md:741-758` resta valido — lo stacco **non** è una tinta in più, e l'ombra
appartiene al bordo esterno del gruppo. Non si tocca la disposizione dei comandi, i font o i
box dei widget.

### Passo 1 — il clamp è una vista, non una scrittura (grave #3)

- **File**: `web/src/core/layout/AppWorkspace.tsx` (l'effetto `192-203`), `web/src/core/layout/shell.ts`.
- **Regola unica**: `panelWidth` in `localStorage` è l'**intenzione** dell'utente; la larghezza
  disegnata è `clampPanelWidth(prefs.panelWidth, containerWidth)` calcolata al render. Il
  `ResizeObserver` resta (per far riclamplare), ma non fa più `setPrefs`.
- **Verifica**: `localStorage` salvato a 720; passare a 1024 e tornare a 1360 → il pannello
  torna a 720 e lo storage contiene ancora 720. Oggi: 408 e 408.
- **Rischio**: basso. Il valore è già clampato in `readShellPrefs`; si sposta il clamp da stato
  a derivato. Nessun cambio di API pubblica (`WorkspacePanelState.width` resta la larghezza
  effettiva).

### Passo 2 — la superficie che porta la cucitura è posizionata (grave #1, #15)

- **File**: `web/src/core/layout/AppWorkspace.tsx:683`.
- **Regola unica**: aggiungere `relative` alla `<section>` del pannello (e `relative` a
  qualunque futura superficie che porti `shadow-sidebar`/`shadow-panel`).
- **Verifica**: ritaglio `x=900…945, y=400` deve passare da `246,…,246,236,236,246` a
  `245 → 223 → 205(filo) → 236`. Misurato a runtime: sì (`verifica-relative-{light,dark}.png`).
  In più: forzare una `box-shadow` vistosa sul pannello e vedere che **si vede**.
- **Rischio**: basso. Da controllare solo che il pannello non scavalchi la maniglia (`z-10`,
  resta sopra perché il pannello prende `z: auto`) e che l'anello non compaia sul bordo destro
  (il pannello è a filo della finestra: niente).
- **Bonus**: risolve anche #17? No: il filo sul bordo dello schermo a 390 resta, perché è
  l'anello. Si risolve al passo 3 se si abbandona `0 0 0 1px` per un `border-left`.

### Passo 3 — una cucitura, un dispositivo (leggeri #4, #8, #6, #7, #17)

- **File**: `AppWorkspace.tsx:672` (riga della maniglia), `:776` (barra in basso),
  `:808` (cassetto), `FilePage.tsx:65`, `ResponsiveSheet.tsx:55,82`.
- **Regola unica**: *dove due superfici si toccano passa una cucitura sola = un filo da 1 px
  sul lato interno della superficie che sta sopra, e l'ombra dal lato della chat.* Conseguenze,
  tutte meccaniche:
  - via `0 0 0 1px` da `--shadow-sidebar`/`--shadow-panel`, dentro `border-left` (gruppo) e
    `border-left` (pannello): il filo cade **solo** dove le superfici si toccano e sparisce dal
    bordo dello schermo (#17);
  - la riga della maniglia a riposo **non si disegna** (`group-hover:`/`group-focus-visible:`
    soltanto, non `bg-subtle` di base): lo stacco a riposo è quello del pannello, 1 px;
  - la barra in basso prende `--ui-bottom-shadow` e perde la riga scritta a mano: stesso
    dispositivo del composer sopra di lei;
  - il cassetto del telefono prende `border-left` + `--shadow-panel`, **come le altre due
    superfici laterali**, e non più `--panel-shadow` (verticale);
  - la barra della pagina File e la testata della sheet usano lo stesso token (`--ui-bar-shadow`
    o un filo, non entrambi i modi in due posti).
- **Verifica**: i quattro ritagli di §2 devono mostrare **la stessa forma**: 1 px a −34/−41
  livelli + sfumatura su 20–40 px. Maniglia a riposo: una colonna sola (212). Hover: una
  colonna sola piena d'accento, non due al 50%.
- **Rischio**: medio. `border` cambia il box (usare `border-left` con `box-sizing: border-box`,
  che Tailwind ha già, e sottrarre 1 px dalla larghezza del pannello o accettarlo sul padding).
  `0 0 0 1px` non occupa spazio: passando a `border` la chat perde 1 px. Va rifatto il conto di
  `CHAT_MIN` (passo 4) o si accetta 1 px.

### Passo 4 — sotto 620 px di colonna il pannello non sta di fianco (grave #2)

- **File**: `web/src/core/layout/shell.ts` (nuova `panelSideBySide(containerWidth)`),
  `AppWorkspace.tsx` (la `chatHidden` e la classe `md:w-[var(--panel-width)]`).
- **Regola unica**: `PANEL_SIDE_MIN = PANEL_MIN + CHAT_MIN + 12` (= 632). Sopra, il pannello è
  affiancato; sotto, è una vista — la stessa regola che il telefono già usa
  (`chatHidden = … || !isDesktop`), ma decisa dalla **misura della colonna**, non da `md:`.
- **Verifica**: a 768 con pannello aperto `chatVisibleWidth` non deve esistere (pannello a
  vista piena, `panel.width = content.width = 472`); a 1024 deve valere 320; a 1360 → 644.
  Guardare che la chat non si smonti (regola 1 di `AppWorkspace`: `hidden` + `inert`).
- **Rischio**: basso-medio. Toglie la modalità «chat + pannello» fra 768 e 1023 px, che oggi è
  inutilizzabile: è una perdita di funzione solo nominale. Il test `shell.test.ts:173` va
  riscritto: l'invariante vero è «se il pannello è affiancato, alla chat restano ≥ 320», non
  «`panelMaxWidth(560) === PANEL_MIN`».

### Passo 5 — la scaletta delle elevazioni, con tre gradini veri (leggeri #9, #10, #11, #12, #13, #14)

- **File**: `tokens.css` (blocchi `:root` e `[data-theme="light"]`), poi i consumatori.
- **Regola unica**: **tre** elevazioni, una per famiglia di distanza dalla tela, uguali nei due
  temi in *percezione* (stesso calo di luminanza), non in numeri:
  `--shadow-raised` (controllo sopra una superficie: segmento attivo, IconButton, Chip, voce
  della barra), `--shadow-floating` (chrome sopra la tela: pillola, pulsante del telefono,
  toast, banner, popup), `--shadow-surface` (una superficie sopra l'altra: colonne, pannello,
  cassetto). `--ui-bar-shadow`, `--ui-bottom-shadow`, `--panel-shadow` si riducono a
  `--shadow-surface` + direzione, o spariscono.
- **Verifica**: la tabella di §1a rifatta: in chiaro i tre gradini devono stare a −13 / −20 /
  −34; in scuro a −7 / −11 / −18 (oggi: −7 / −9 / −9 e un −13 uguale a −13).
  `soft` e `ui-bar` non devono più essere lo stesso numero.
- **Rischio**: medio-alto, è un cambio di token che tocca ~30 punti. Va fatto **dopo** i passi
  1–4, perché è l'unico che può cambiare l'aspetto di ogni schermata. Il divieto da rispettare:
  niente tinte nuove (si usano `rgb(120 100 70)` in chiaro e una sola tinta scura, non due).

### Passo 6 — i piani diventano una scaletta (grave #4)

- **File**: `AppWorkspace.tsx:542,585,776,808`, `AgentRail.tsx:50`, `AppSidebar.tsx:320`,
  `Tooltip.tsx:37`, `SettingsDialog.tsx:39`, `Toast.tsx:103`, `UpdateBanner.tsx:70`.
- **Regola unica**: cinque piani, uno per famiglia: `10` comandi dentro una superficie, `20`
  barre/linguette dentro una superficie, `30` superfici (gruppo, pannello, barra in basso), `40`
  rail, `50` popup e sovrapposizioni. Il `z` si scrive **solo** dove serve, e il tooltip
  dichiara il piano del **padre** (il rail è 40, quindi il popup del rail è 40, non 50).
- **Verifica**: `document.querySelectorAll` con `z-index !== 'auto'` deve dare al massimo 5
  valori distinti (oggi ne dà 5 ma con due `30` che non significano la stessa cosa e un `50`
  per tre cose). Con il pannello `relative` (passo 2) il pannello entra a 30 e i suoi popup a 50
  non vengono più superati dalla maniglia.
- **Rischio**: basso. Nessuna sovrapposizione è oggi visibile, quindi nessuna regressione
  attesa; il rischio è il contrario — che una sovrapposizione oggi *nascosta* diventi visibile,
  ed è quello che vogliamo.

---

## 8. Regole per `DESIGN.md` (3–6, da aggiungere a «Lo stacco non è un colore in più»)

1. **Una cucitura sola, e la porta la superficie che sta sopra.** Dove due superfici si
   toccano passa *un* filo da 1 px, sul lato interno della superficie sollevata, e *una* ombra
   dal lato della chat. Concretamente: `border-left` sul pannello, `border-right` sulle colonne
   di sinistra, `border-top` sulla barra in basso — **non** `0 0 0 1px`, che è un anello e
   disegna anche dove non c'è niente da staccare (misurato: un filo a 12 livelli sul bordo
   sinistro dello schermo, a 390 px, con il pannello a vista piena).

2. **La superficie che porta una cucitura è `position: relative`.** Un discendente posizionato
   di un fratello precedente dipinge sopra il background e la `box-shadow` di un elemento
   statico: è così che il pannello destro ha perso filo e ombra, mentre la colonna di sinistra
   (che è `relative z-30`) li ha. Regola operativa: `shadow-*` su un elemento `static` è un
   bug, non una svista. Prova: forzare l'ombra e vedere se i pixel cambiano.

3. **Una riga da 1 px si disegna su un pixel intero.** La maniglia sta al centro di una corda
   intera con `-translate-x-1/2`: cade a metà pixel e diventa due colonne al 50% (misurato:
   `(223,131,136)` due volte in hover). Il filo della maniglia **non si disegna a riposo** — a
   riposo lo stacco è quello della superficie — e in hover è un accento da 1 px pieno.

4. **Tre elevazioni, non sette, e si misurano in luminanza, non in pixel di blur.** Un
   controllo sopra una superficie (`raised`), il chrome sopra la tela (`floating`), una
   superficie sopra l'altra (`surface`). Stesso *calo di luminanza* nei due temi (oggi: in
   chiaro −13/−15/−20, in scuro −7/−9/−9, cioè la scaletta si appiattisce proprio dove
   servirebbe più netta). E una sola tinta d'ombra per tema: due neri non sono una scelta.

5. **Il clamp è una vista, non una scrittura.** Una misura che dipende dalla finestra (larghezza
   del pannello, colonne, tipografia) si calcola al render e non si persiste mai: lo stato
   salvato è l'**intenzione** dell'utente. Misurato: 720 → 408 → 300 → e non torna, con lo
   storage riscritto a ogni passaggio.

6. **Una modalità si spegne quando non ci sta, non quando cambia il breakpoint.** «Affiancato»
   è una proprietà della misura (`containerWidth − panelWidth ≥ CHAT_MIN`), non di `md:`: a 768
   px `md:` accende il pannello affiancato e lascia alla chat 172 px, sotto il minimo che il
   codice stesso dichiara di difendere. Sotto `PANEL_MIN + CHAT_MIN` la superficie secondaria
   diventa una vista (la regola che il telefono già applica).

---

## 9. Quel che non ho guardato (fuori perimetro)

Disposizione dei comandi nella colonna, font e tipografia, box dei widget. Non ho toccato
`data/app.db`, non ho avviato o fermato Vite/API, non ho modificato né committato file del repo:
tutte le prove sui rimedi sono state fatte a runtime (`element.style`), e sono tracciabili in
`verifica.py` / `misure5.py`.
