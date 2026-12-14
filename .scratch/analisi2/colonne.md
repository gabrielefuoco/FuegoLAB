# Le colonne di sinistra: dove divergono, e un piano per unificarle

Slave `037e3412-39a3-4a34-b161-f29707a6252d` · HEAD `78ecd85` · nessun file del repo modificato
(misure, script e screenshot in `.scratch/slave-colonne/`).

**Ambiente.** Vite 5173 e API 3000 già accesi, `data/app.db` non toccato. Login
`drill@fuegolab.local`. Misure raccolte con Playwright (`py -3`), non dedotte dal codice:
- `/books` (un agente) 1360×880, 1024×800, 768×900, tema chiaro **e** scuro;
- `/fitness` (due agenti) 1360×880, 1024×800, 768×900;
- 390×844 con `is_mobile=True, has_touch=True`, cassetto aperto, tema chiaro **e** scuro.

Ogni numero qui sotto viene da `getBoundingClientRect`/`getComputedStyle`; ogni finding ha uno
screenshot in `.scratch/slave-colonne/` e un `file:riga`.

---

## 1. La tabella unica, a quattro colonne

Le quattro forme misurate. (a) un agente espansa, (b) un agente collassata, (c) più agenti
(rail + colonna), (d) telefono, cassetto a vista piena.

| elemento | (a) 1 agente espansa | (b) 1 agente collassata | (c) rail + colonna | (d) cassetto telefono |
|---|---|---|---|---|
| larghezza totale a sinistra | **240** | **56** | **56 + 240 = 296** | **331,5** (85% di 390) |
| testata (altezza) | **68,3** | *non esiste*: la striscia è tutta comandi | **53,1** | **54** |
| nome app | x=58 y=12, w=**128** | assente | x=68 y=12, w=**216** | x=58 y=16,4, w=**219,5** |
| riga app (tagline) | 2 righe (text block 50,3) | assente | 1 riga (text block 35,1) | 1 riga |
| marchio (Launcher) | 36×36 a (12; 19,1), **r=24**, **senza popup** | 36×36 a (10; 12), r=9999, popup | 36×36 a (10; 12), r=9999, popup (nel rail) | 36×36 a (12; 16), **r=24**, **senza popup** |
| primo comando (y) | Nuova chat a **y=68,3** | marchio y=12 | marchio y=12, toggle y=52, agenti y=**96** | marchio y=12, agenti y=62, Nuova chat y=114 |
| Nuova chat | Button 216×**36** | IconButton 36×**36** | Button 216×**36** | Button 307,5×**44** |
| pillola 3 viste | 216×33,4 a y=112,3 | assente | 216×33,4 a y=97,1 | 307,5×33,4 a y=114 |
| segmenti della pillola | attivo 82×**25,4**, inattivi 59×**22** | — | 82×**25,4** / 59×**22** | 97,2×**25,4** / 97,2×**22** |
| riga chat | 220×**51,7** a y=**185,9** | — | 220×**51,7** a y=**170,8** | 311,5×**51,7** a y=187,7 |
| etichetta gruppo («IERI») | 11 px / 500 / ls 0,55, h=32,3 | — | identico | identico |
| Impostazioni | **riga** 216×**33,4** a y=834,6, ingranaggio 16 px a (20; 843,3) | **icona** 36×36 a y=832, ingr. (20; 842) | **icona** nel rail 36×36 a y=832; **assente nella colonna** | **riga** 307,5×**33,4** a y=798,6, ingr. (20; 807,3) |
| collasso cronologia | `chevron-left` **32×32** a (196; 21,1) — *in testata, a destra* | `panel-left-open` 36×36 a (10; 52) | `panel-left-close` 36×36 a (10; 52) — *nel rail, a sinistra* | `chevron-left` **32×32** a (287,5; 12) — *chiude la vista* |
| agenti | assenti (1) | assenti | 2 IconButton 36×36 a y=96 e 136 | riga 2 IconButton 36×36 a y=62 + «Coach» |
| bersagli col dito (390, touch) | — | — | — | chiudi 32×**44**, agenti 36×**44**, Nuova chat **44**, Impostazioni **33,4**, segmenti **22/25,4** |

Screenshot: `a-1360-espansa.png`, `a-1360-dark.png`, `b-1360-collassata.png`, `c-1360-colonna.png`,
`c2-1360-solo-rail.png`, `m-390-cassetto-touch.png`, `m-390-cassetto-touch-dark.png`,
`m-390-cassetto-fitness-touch.png`, `a-1024-espansa.png`, `c-1024-colonna.png`, `c-768-colonna.png`,
`c-767-drawer-only.png`, `d-390-flottante.png`, `a-1360-archiviate.png`, `impostazioni-1360.png`.

### Le quattro domande del brief, con i numeri

**Chi apre le impostazioni?** Due forme, non una:
riga di testo (a)(d) — 216×33,4 e 307,5×33,4, glifo 16 px a x=20, `fontSize:12px`, `radius:14px`,
**senza `aria-label`** (`AppSidebar.tsx:268-278`); icona 36×36 (b)(c) — `IconButton`, `aria-label`
«Impostazioni», popup (`AppSidebar.tsx:373-384`, `AgentRail.tsx:118-131`). Nella forma (c) la colonna
da 240 px **non ha** impostazioni: giusto per DESIGN, ma il comando cambia forma *insieme al numero di
agenti*, non allo spazio disponibile — e (a) e (c) hanno la stessa colonna da 240.

**E il Launcher?** Presente in tutte e quattro, in due forme: bottone nudo `rounded-card` (r=**24**),
`hover:opacity-85`, **senza popup** in (a)(d) (`AppSidebar.tsx:213-221`); `IconButton` `rounded-pill`
(r=9999) dentro `Tooltip` in (b)(c) (`AppSidebar.tsx:331-340`, `AgentRail.tsx:52-60`). È lo stesso
comando, due raggi, due hover, popup in 2 forme su 4.

**Il comando di collasso esiste sempre?** No, e quando esiste cambia glifo, scatola e posto:
`chevron-left` 32×32 in testata a destra (a) · `panel-left-close` 36×36 nel rail a sinistra (c) ·
`panel-left-open` 36×36 quando è chiusa (b)(c) · nel cassetto il collasso **non esiste**, c'è una
`chevron-left` 32×32 con un nome diverso, «Chiudi le conversazioni» (d).
Quindi la coppia apertura/chiusura è coerente in (b)↔(c) (`panel-left-open` / `panel-left-close`) e
**slegata** in (a): una freccia contro un'icona di pannello, per lo stesso gesto.

**Doppioni e buchi.**
- Doppioni di nome: «Nuova chat» (testo, `shell.newChat`) vs «Nuova conversazione» (`aria-label`,
  `chat.newChatAria`) — stesso comando, due nomi; «Richiudi la barra» (`shell.collapseAria`) vs
  «Chiudi le conversazioni» (`shell.closeSidebarAria`) — stesso effetto, due nomi; in più
  `chat.newChatTitle` = «Nuova chat» e `chat.historyAria` = «Cronologia chat» sono un terzo nome per
  due comandi già nominati.
- Doppione di sostanza: `HistoryDrawer` (136 righe, `chat/HistoryDrawer.tsx`) è montato da
  `ChatWorkspace.tsx:1530` ma **nessuno lo apre**: `controlsRef.openHistory/openArchived`
  (`ChatWorkspace.tsx:1112-1119`) non hanno chiamanti fuori dal proto, e la riga «Cronologia» delle
  impostazioni non è cliccabile (misurato: `rigaCronologiaCliccabile: false`, i bottoni del dialogo
  sono solo «Chiudi» e la riga «File»). È una seconda lista di chat, irraggiungibile.
- Buco grave: **archiviare, rinominare ed eliminare una chat non si può fare dalla cornice.** Nella
  colonna i comandi sono sette — Launcher, Richiudi, Nuova chat, Recenti, Archiviate, Cerca,
  Impostazioni — e nessuno archivia (misurato su `/books`: 23 chat attive, 0 archiviate; la vista
  «Archiviate» mostra solo «Nessuna conversazione archiviata.», `a-1360-archiviate.png`). Le uniche
  azioni esistono nel drawer irraggiungibile. La pillola promette una vista che nessun comando può
  riempire.
- Buco: con più agenti e cronologia chiusa (c collassata) **non c'è** «Nuova chat» nel rail, mentre
  con un agente solo e cronologia chiusa (b) c'è: 4 bottoni in (b) contro 5 in (c), con `+` solo in
  (b) (`AppSidebar.tsx:352-362` vs `AgentRail.tsx:60-131`).
- Buco: sul telefono, con la superficie «pannello» a vista piena, il comando della cronologia è
  nascosto (`AppWorkspace.tsx:632-645`, `hidden` se `surface === "panel"`): misurato su
  `/books/libreria`, `{"aria":"Apri le conversazioni","vis":false,"box":0×0}`.

---

## 2. Tabella delle divergenze

| elemento | dove | misurato | atteso | perché è un difetto |
|---|---|---|---|---|
| glifo del collasso | `AppSidebar.tsx:241-249` (a) vs `AgentRail.tsx:63-78` (c) | `chevron-left` 32×32 vs `panel-left-close` 36×36 | un solo glifo per comando: `panel-left-close`/`panel-left-open`, scatola 36 | lo stesso gesto ha due disegni; la freccia altrove (d) significa «chiudi la vista», quindi chi impara su `/books` sbaglia su `/fitness` |
| posto del collasso | (a) x=**196**, y=21,1 · (c) x=**10**, y=**52** | 186 px di distanza orizzontale, 31 di verticale | stessa posizione relativa alla colonna in tutte le forme | il comando «che chiude la colonna» vive a destra in un'app e a sinistra nell'altra |
| scatola del collasso | (a) 32×32 (`IconButton sm`) · (c) 36×36 (`md`) | 32 / 36 | 36 (md) in tutte | due bersagli per lo stesso comando, e il più piccolo è quello in testata |
| nome del collasso | `strings.it.ts:88` vs `:90` | «Richiudi la barra» / «Chiudi le conversazioni» | una coppia sola per stato | due nomi per lo stesso effetto; e «barra» vs «conversazioni»: il toggle nomina due oggetti diversi |
| marchio | `AppSidebar.tsx:210-221` (a, d) vs `:331-340` e `AgentRail.tsx:52-60` (b, c) | r=**24**, no popup, `hover:opacity-85` vs r=**9999**, popup, `hover:bg-elevated` | un componente solo (`IconButton md` + `Tooltip`), in tutte e quattro | lo stesso tasto indietro cambia forma, raggio e feedback; solo in due forme dice cosa fa |
| impostazioni | `AppSidebar.tsx:268-278` (a, d) vs `:373-384` + `AgentRail.tsx:118-131` (b, c) | riga 216×**33,4** (`font 12`, `r 14`, senza `aria-label`) vs icona 36×**36** (`r 9999`, con nome) | stessa forma per la stessa forma della colonna; riga alta come una riga della cronologia; `aria-label` sempre | 33,4 px è l'unico comando della colonna **sotto i 44** col dito (misurato a 390 con `has_touch`, dove gli altri crescono a 44): è il comando che sfugge alla regola di `tokens.css:459-480` |
| altezza della testata | `AppSidebar.tsx:208` (a) vs (c) | **68,3** vs **53,1** (Δ 15,2) | altezza fissa (es. 64), identica nelle due colonne da 240 | la prima riga della cronologia cade a y=**185,9** in un'app e **170,8** nell'altra: due ritmi verticali per la stessa colonna |
| larghezza del nome app | (a) w=**128** vs (c) w=**216** | −88 px per marchio+chevron; la tagline passa a 2 righe | testata fissa, tagline a 1 riga, nome alla stessa x (58 vs 68) | è la causa della riga sopra; e il nome dell'app non parte dalla stessa x nelle due app |
| altezza dei segmenti | `SegmentedControl.tsx:83-90` (`py-1`, `collapseInactive`) | attivo **25,4** vs inattivi **22**, in una pillola da 33,4 | un'altezza sola (es. 24) per tutti i segmenti | dentro lo stesso controllo i tre segmenti hanno due altezze: la pillola sembra storta (visibile in `a-1360-espansa.png`) |
| bersaglio della pillola col dito | `SegmentedControl.tsx` (nessun `tap-target`) | 22 e 25,4 a 390 con `has_touch` | ≥44 in `pointer: coarse` come ogni altro comando | il comando principale della colonna (tre viste) è l'unico che resta sotto la soglia; su touch si sbaglia la vista |
| nome della nuova chat | `AppSidebar.tsx:263` vs `:358` | testo «Nuova chat» vs `aria-label` «Nuova conversazione» | `shell.newChat` in tutti e due; `chat.newChatTitle`/`chat.newChatAria` via | due nomi per un comando, e nessuno dei due è quello che lo screen reader sente nell'altra forma |
| terzo posto della striscia | (b) `+` a y=**92** · (c) primo agente a y=**96** | Δ 4 (`pt-1` del gruppo agenti, `AgentRail.tsx:85`) | stesso passo verticale in tutte le strisce da 56 | due ritmi nella stessa barra: 40 px in (b), 44 in (c) |
| capacità della striscia | (b) 4 comandi con `+` · (c) 5 comandi senza `+` | presente/assente | il rail tiene ciò che non cambia con l'agente, `+` compreso | con più agenti bisogna riaprire la colonna per una chat nuova; con uno no |
| chat non gestibili | `AppSidebar.tsx:386-437` (nessun archivia/elimina/rinomina) | 7 comandi, 0 di gestione; 23 chat attive, 0 archiviate | la vista «Archiviate» deve poter ricevere qualcosa | una delle tre viste della pillola non può mai avere contenuto; rinomina/elimina non esistono nella cornice |
| drawer di cronologia morto | `ChatWorkspace.tsx:1112-1119`, `:1530`; `SettingsDialog.tsx:96-100` | 0 chiamanti di `openHistory`/`openArchived`; riga «Cronologia» non cliccabile | una lista sola (la colonna) e azioni raggiungibili | 136 righe e 3 chiavi i18n che duplicano la colonna e non si aprono |
| chiavi i18n duplicate/morte | `strings.it.ts:91,96,90,213,214` | `shell.sidebarTitle` (solo proto), `shell.noArchived` (0 usi), `closeSidebarAria`, `newChatTitle`, `newChatAria` | una chiave per comando per stato | la stessa frase esiste in due namespace, e due chiavi morte restano a suggerire una forma che non c'è |

---

## 3. Gravi e leggeri

**Gravi (correttezza e capacità, non estetica)**

1. **La cronologia non si gestisce**: archiviare/rinominare/eliminare non esistono nella cornice; la
   vista «Archiviate» è una promessa vuota (23 attive, 0 archiviate) e il drawer che le implementa non
   si apre. È il buco più grande delle colonne.
2. **Il collasso è tre comandi**: due glifi, due scatole, due posti, un terzo nome sul telefono.
   Rompe l'unica regola che DESIGN già scrive («chiudere la colonna è un comando suo, con la sua
   icona») perché la coppia apertura/chiusura è coerente solo nel rail.
3. **Impostazioni sotto i 44 px col dito** (33,4) mentre tutto il resto cresce a 44: un comando che
   sfugge alla regola del progetto, proprio quello che serve sul telefono.
4. **Pillola delle viste a 22/25,4 px col dito**: il comando principale della colonna è l'unico
   controllo che non ha mai un bersaglio comodo.

**Leggeri (coerenza, ritmo, copia)**

5. Marchio in due forme (r=24 senza popup / r=9999 con popup).
6. Testata di altezza variabile (68,3 vs 53,1) e nome app a x diversa (58 vs 68).
7. Segmenti della pillola con due altezze (25,4 / 22) dentro lo stesso controllo.
8. «Nuova chat» / «Nuova conversazione», «Richiudi la barra» / «Chiudi le conversazioni».
9. Terzo posto della striscia a 92 in (b) e 96 in (c); `+` presente solo in (b).
10. Chiavi i18n morte (`shell.sidebarTitle`, `shell.noArchived`) e drawer di cronologia irraggiungibile.
11. Sul telefono, con il pannello a vista piena, il comando della cronologia sparisce (scelta
    dichiarata nel codice: `AppWorkspace.tsx:629-632`; resta da dire *dove* sta la cronologia in
    quella superficie).

---

## 4. Piano, in ordine

Regola comune a tutti i passi: ogni passo stabilisce **una** regola, si verifica con le stesse quattro
misure di §1, e aggiorna i test che la fissano (`web/src/core/layout/__tests__/sidebar.test.tsx`,
`agentRail.test.tsx`). Nessun passo anima larghezze e nessuno tocca la chat.

**Passo 0 — prima di toccare l'interfaccia: la gestione delle chat.**
File: `AppSidebar.tsx` (riga chat + pillola), `AppWorkspace.tsx` (passare i comandi),
`ChatWorkspace.tsx:1110-1120` (esporre `onToggleArchive`/`onDeleteChat`/`onRenameChat` via
`controlsRef` o, meglio, sollevare lo snapshot azionabile). Regola: **la vista «Archiviate» esiste solo
se un comando della colonna può riempirla**; ogni riga della cronologia ha le azioni che il drawer
oggi possiede. Verifica: su `/books` archiviare una chat → compare in «Archiviate» con il conteggio
che passa da 0 a 1; rinominare ed eliminare dalla stessa riga. Rischio: è l'unico passo che tocca il
comportamento (non solo la forma) e richiede il canale chat→cornice; farlo per primo, da solo.

**Passo 1 — un comando, un glifo, una scatola: la cronologia.**
File: `AppSidebar.tsx:227-253` e `:342-352`, `AgentRail.tsx:63-78`, `AppWorkspace.tsx:632-645`,
`strings.it.ts:88-90`. Regola: il toggle cronologia usa **sempre** `panel-left-open` /
`panel-left-close` in `IconButton size="md"` (36×36), con `shell.expandAria` / `shell.collapseAria` e
nient'altro; `closeSidebarAria` si cancella e il cassetto usa la stessa coppia. Verifica: nelle
quattro forme la scatola è 36×36, le classi icona sono `{panel-left-open, panel-left-close}` e le
`aria-label` sono due; screenshot 1360/1024/768/390. Rischio: 4 px di spostamento in testata (32→36)
e un'icona che cambia disegno in `/books`; i test asseriscono i nomi, non i glifi.

**Passo 2 — il marchio è un componente solo.**
File: `AppSidebar.tsx:210-221` e `:331-340`, `AgentRail.tsx:52-60`, nuovo
`web/src/core/layout/LauncherBrand.tsx`. Regola: il marchio è **sempre** `IconButton size="md"
variant="ghost"` dentro `Tooltip`, `BrandMark h-9 w-9`, `aria-label={t("launcher.backToLauncher")}`.
Verifica: `borderRadius` 9999 e `.group/tt` presente in tutte e quattro le forme (oggi 24 e assente in
a/d). Rischio: cambia l'hover della testata (da opacità a tinta elevata); estetica, non comportamento.

**Passo 3 — le impostazioni: una forma per forma della colonna.**
File: `AppSidebar.tsx:268-278` (estrarre `ColumnAction`), `AgentRail.tsx:118-131`. Regola: a 56 px
icona 36×36 con popup; a 240 px (e nel cassetto) **riga con nome**, alta come una riga della
cronologia (≥44 con `pointer: coarse`), con `aria-label="Impostazioni"`. Verifica: a 390 con
`has_touch` la riga è ≥44 (oggi 33,4) e ha un nome accessibile; a 1360 la riga e le righe delle chat
hanno la stessa altezza. Rischio: sposta la riga in su di ~10 px e le dà una tinta al passaggio del
puntatore; è la stessa riga in due app, quindi va guardata in `/books` **e** `/fitness`.

**Passo 4 — testata ad altezza fissa.**
File: `AppSidebar.tsx:208-253`. Regola: il blocco identità ha un'altezza fissa (`h-16`, 64 px) in
entrambe le colonne da 240; nome e tagline occupano lo spazio che resta, con `line-clamp-1` sulla
tagline quando il marchio è presente. Verifica: testata = 64 e prima riga di chat allo stesso `y`
(oggi 68,3/185,9 vs 53,1/170,8); nome app alla stessa `x` nelle due app. Rischio: si perde la seconda
riga della tagline in `/books` — è la scelta, e va scritta in DESIGN.

**Passo 5 — la pillola delle viste: un'altezza, e il dito.**
File: `SegmentedControl.tsx:83-90` (+ eventuale `tap-target`), `AppSidebar.tsx:126-146`. Regola: tutti
i segmenti hanno la stessa altezza (`h-6`), e con `pointer: coarse` il controllo cresce a ≥44 come ogni
altro comando. Verifica: i tre segmenti hanno la stessa `height`; a 390 con `has_touch` la pillola è
≥44. Rischio: `SegmentedControl` è condiviso con la pillola delle superfici in alto a destra e con le
linguette del pannello — la regola vale per tutte e tre, quindi il passo va coordinato con gli altri
due slave (o limitato con una prop esplicita).

**Passo 6 — un nome per comando (i18n).**
File: `strings.it.ts:88-96,212-214`. Regola: una chiave per comando per stato —
`shell.newChat` per la nuova chat (testo **e** `aria-label`), `shell.expandAria`/`shell.collapseAria`
per la cronologia, `shell.settings` per le impostazioni; si cancellano `shell.closeSidebarAria`,
`shell.noArchived`, `chat.newChatAria` (o si tengono solo dove servono davvero) e `shell.sidebarTitle`
resta al proto. Verifica: `grep` per comando → una chiave; le `aria-label` delle quattro forme sono
insiemi identici (a meno dei comandi che non esistono in quella forma). Rischio: basso; i test
asseriscono le stringhe, quindi si aggiornano nello stesso commit.

**Passo 7 — capacità uguali nelle due strisce.**
File: `AgentRail.tsx:79-116`, `AppSidebar.tsx:316-390`. Regola: la striscia da 56 px contiene **sempre**
ciò che non dipende dall'agente (marchio, toggle cronologia, nuova chat, impostazioni) e poi gli
agenti; il passo verticale è 40 px uniforme. Verifica: (b) e (c) hanno lo stesso insieme di comandi e
lo stesso ritmo (terzo posto a 92 in tutte e due, oggi 92 vs 96). Rischio: il rail arriva a 6 slot:
misurare a 768×900 e 390 (il rail non esiste sotto 768) e con tre agenti.

**Passo 8 — togliere il doppione.**
File: `chat/HistoryDrawer.tsx` (cancellare), `ChatWorkspace.tsx:1112-1119,1530`,
`chat/types.ts:7-9`, `strings.it.ts:226,232`. Regola: **una lista di chat sola** (la colonna); se
serve, la cronologia non ha un secondo posto. Verifica: nessun riferimento a `HistoryDrawer`;
`shell.noArchived`/`chat.historyTitle`/`chat.historyAria` senza usi. Rischio: nullo **dopo** il passo
0 (prima no: il drawer è l'unico posto dove le azioni esistono).

---

## 5. Regole normative per DESIGN.md

1. **Un comando, un glifo, una scatola.** Ogni comando della cornice ha un solo glifo, una sola
   scatola (36×36 se è un'icona, 44×44 col dito) e un solo nome per stato, in tutte le forme della
   colonna: espansa, chiusa, rail, cassetto. Se un comando cambia forma cambia solo *dove* sta, mai
   *come* si chiama. (Oggi: il collasso è `chevron-left` 32×32 a destra, `panel-left-close` 36×36 a
   sinistra, e sul telefono si chiama «Chiudi le conversazioni».)
2. **La testata della colonna è un blocco di misura fissa.** Altezza unica (64 px) e nome dell'app
   sempre alla stessa `x`: quello che cambia è il contenuto (c'è o non c'è il marchio), mai il ritmo
   della colonna. Corollario: la prima riga della cronologia cade allo stesso `y` in ogni app.
3. **Ciò che non dipende dall'agente sta nella striscia da 56 px; ciò che dipende dall'agente sta
   nella colonna da 240.** Vale per il rail come per la striscia di un agente solo — compreso «nuova
   chat», che non cambia significato cambiando agente.
4. **Una vista esiste solo se un comando la riempie.** Nessuna delle tre voci della pillola può essere
   uno stato che la cornice non sa produrre: «Archiviate» implica un comando che archivia, nella
   colonna, non in un secondo posto.
5. **Il dito non conosce eccezioni di ruolo.** In `pointer: coarse` ogni comando della colonna — icona,
   riga di testo, segmento di pillola — ha un bersaglio di almeno 44 px. Se un controllo non può
   crescere, cresce la sua area che risponde, come per le icone quadrate.
6. **Dentro un controllo, un'altezza sola.** I segmenti di una pillola hanno la stessa altezza, attivo
   e inattivo: la larghezza può cambiare con l'etichetta, l'altezza no.

---

## 6. Fuori perimetro

Ombre e fili (`--shadow-sidebar`, la cucitura unica), font, spaziature della chat e box dei widget non
sono stati toccati né giudicati: li prendono gli altri due slave. Un'unica nota di passaggio: l'ombra
sta correttamente sul gruppo rail+colonna (`AppWorkspace.tsx:578`) e non sui due pezzi, quindi il
criterio «una cucitura sola» regge in tutte le forme misurate.
