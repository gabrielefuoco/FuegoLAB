# DESIGN.md — FuegoLAB, identità editoriale v2

Il sistema visivo della cornice (`web/src/core`) e delle app dei plugin (`plugins/*/web`): uno
solo, perché è il motivo per cui esiste. **Questo file è la fonte**; il codice è
l'implementazione. Se divergono, vince questo file e il codice è da correggere.

Nasce da `docs/spec/13-identita-editoriale-v2.md` (decisioni D1–D20, storia delle scelte) e
sostituisce l'identità A2.2 «carta morbida» (`docs/spec/07-design-a22.md`, superato). Vale
**telefono e web**: l'handoff è stato fatto su mobile, la derivazione desktop è nostra.

## Le decisioni in una riga (D1–D20)

| # | Regola | Dove vive qui |
| --- | --- | --- |
| D1 | Tre famiglie self-hosted (Newsreader, Inter, JetBrains Mono), ciascuna nel suo ruolo | §Tipografia |
| D2 | Scala chiusa di 9 ruoli (`text-display`…`text-field`), famiglia × misura × interlinea | §Tipografia |
| D3 | Asse sfondo unico 0–100, salto di polarità a 50, 10 posizioni nominate, default Alabastro | §Colori |
| D4 | Accento = tinta 0–360 + Mono; scala soft mischiata con lo sfondo; `--accent-ink` e `--accent-on`; un solo accento pieno per schermata | §Colori |
| D5 | Contenitori: elenco chiuso di card; tutto il resto è piatto; trattamento della chat | §Contenitori |
| D6 | Raggi 2 / 4 / 5 / 8; spariscono `rounded-pill` e `rounded-composer` | §Forme e profondità |
| D7 | `UnderlineTabs` per filtrare/navigare un elenco; `SegmentedControl` per cambiare un valore in un modulo | §Componenti |
| D8 | Bordi hairline traslucidi, due ombre ambientali senza `inset`, icone lineari 1.5 px **nude**, area 44 | §Forme e profondità, §Componenti |
| D9 | Aspetto: `user.appearance`, specchio in `localStorage` letto prima del primo paint, ingresso solo da Impostazioni, `theme-color` dal lato dello spettro | §Aspetto e persistenza |
| D10 | Guardie: `famiglia` per ruolo in `ui:check`, test di contrasto, controlli statici sui valori arbitrari | §Verifica |
| D11 | Home: Fissati = app (cap 4 su telefono), categorie dal manifest, `status` vivo, banner ultimo completato, chat recenti | §Superfici e widget, `shared/src/plugin.ts` |
| D12 | Notifiche: via il pager, due sezioni («In attesa di te» con card HITL, «Oggi» righe piatte) | §Contenitori |
| D13 | Drawer/sidebar: istanze nel `RailStrip`, cronologia con ricerca + `UnderlineTabs Recenti \| Archivio` | §Componenti |
| D14 | Artefatti: stato in `UnderlineTabs`, filtri in sheet, cartelle come intestazioni leggibili, righe piatte, lettore a una riga | §Contenitori |
| D15 | Libri: `CollectionView` (griglia di partenza, lista a un tap), autosave con `useAutosave`, copertina con fallback unico | §Componenti |
| D16 | Viaggi: itinerario a timeline verticale, `PlacesCarousel` con `Maps ↗` e `Menziona in chat` | §Contenitori |
| D17 | Briefing/Fonti: stella del tier nuda, chip → riga di testo mono, «Genera adesso» senza stelline | §Colori, §Componenti |
| D18 | Studio: bottom bar a 2 tab (Chat / Artefatti), lettore editoriale | §Componenti |
| D19 | Cinque fasi, ognuna verde (test + `ui:check`) e spedibile | §Verifica |
| D20 | Residui decisi: cap Fissati, icone nude, lettore (prosa serif / liste sans / tabelle mono), `--accent-on`, copy in `strings.it.ts`, `DESIGN.md` prima del codice | §Lettura, §Copy |

### Rifiniture dopo T17 (22 dicembre 2026)

Regole nate guardando le schermate in produzione, non nuove decisioni di identità:

| # | Regola | Dove |
| --- | --- | --- |
| R1 | I dialoghi della cornice (Impostazioni, Aspetto, Notifiche) sono **popup centrati** con scroll interno, non pannelli laterali né schermate intere | §Contenitori |
| R2 | Titoli di dialoghi e fogli in `text-title` (serif 17); su telefono il pannello-tab non ha la X | §Contenitori, §Componenti |
| R3 | Aspetto: **niente interruttore «Segui il sistema»** in UI; il cursore sceglie direttamente uno dei 10 stop (la prima scelta manuale spegne `systemOn`) | §Aspetto e persistenza |
| R4 | **Scheda libro dentro il pannello** (vista con «← Libreria»), non un foglio sopra il pannello: via lingua e camera, «Apri in Google Books» accanto a «Rimuovi dalla libreria» | §Componenti |
| R5 | Libreria: griglia **auto-fill** (`minmax(7rem, 1fr)`), il voto in griglia è `★ n` in `text-data` | §Componenti |
| R6 | Viaggi: la mappa mostra **solo il giorno corrente** (niente «tutto il viaggio», niente legenda di giorni sotto — i giorni si scelgono dalle linguette in cima), con una riga di recap del viaggio | §Componenti |
| R7 | Home: shell `h-dvh` + `main` unico scroller (`min-h-0`), documento mai scrollabile e scrollbar di finestra nascosta; contenitore `max-w-5xl → lg:6xl → xl:7xl`; Fissati auto-fit; colonne in basso in altezza residua | §Componenti |
| R8 | Chat: colonna 60rem, prosa 76ch | §Tipografia |

## Modalità

**Operate.** La persona sta completando un compito, ripetutamente, spesso su telefono. Quindi:
prevedibilità, densità, scanability, stati veri. Non colpi di scena, non display decorativi, non
decorazione. L'identità editoriale aggiunge il tono (serif nei titoli, prosa che si legge come
prosa, numeri allineati), non il rumore.

## Colori

Semantici, mai letterali. Ogni componente legge token, non valori: **nessun esadecimale inventato
fuori da `web/src/core/theme/appearance.ts`**.

### Un asse solo, dieci posizioni (D3)

Lo sfondo è un asse unico **0–100** con un **salto di polarità a 50**: sotto è chiaro, sopra è
scuro. Non esistono più «due temi» né tre modi (`system|light|dark`). Le posizioni nominate sono
dieci, tutte misurate in `appearance.ts` (`BG_STOPS`):

| # | Nome | Riferimento | Polarità |
| --- | --- | --- | --- |
| 0 | Alabastro | `#FAFAFB` | chiaro (default) |
| 1 | Bianco | `#FFFFFF` | chiaro |
| 2 | Perla | `#F2F3F5` | chiaro |
| 3 | Pietra | `#EFECE6` | chiaro |
| 4 | Carta calda | `#F5F1E8` | chiaro |
| 5 | Grafite | `#1C1D21` | scuro (stop scuro di default) |
| 6 | Antracite | `#16171A` | scuro |
| 7 | Antracite caldo | `#1A1816` | scuro |
| 8 | Ossidiana | `#111113` | scuro |
| 9 | Nero profondo | `#0B0C0E` | scuro |

- **Default**: Alabastro (0), tinta 355, «Segui il sistema» acceso (chiaro 0 / scuro 5).
- **«Segui il sistema»** è un interruttore che ricorda **due posizioni** (una chiara, una scura) e
  lascia scegliere all'OS. Migrazione: `light` → Alabastro, `dark` → Grafite, `system` →
  interruttore acceso.
- Da ogni stop il motore deriva superfici, elevata, bordi, testi, semantici e ombre
  (`surfaceTokens(stop)`): `surface` = 75% bianco in chiaro / 5,5% in scuro; `elevated` = 4,5%
  inchiostro in chiaro / 10% bianco in scuro; i testi partono dall'inchiostro del lato mischiato
  con lo sfondo. **Ogni numero è documentato in `appearance.ts`.**

### Accento: tinta continua, niente nomi (D4)

L'accento è una **tinta 0–360** più un interruttore **Mono** (inchiostro). Non esistono più
`ACCENT_COLORS`, il tipo `AccentColor`, il campo `accent` dei manifest né gli swatch con nome. Il
campo server `accentColor` resta solo come **alias legacy in lettura** per la migrazione
(`fuego`/`red` → 355, `green` → 150, `yellow` → 45, `blue` → 215, `purple` → 272).

- **Base**: `hsl(hue, 58%, 44%)` in chiaro, `hsl(hue, 58%, 58%)` in scuro.
- **Adattamento allo sfondo**: caldo → tinta +3°, saturazione −6%; freddo → tinta −2°,
  saturazione −2%; scuro → luminosità +4%, saturazione +2%.
- **Miscela con lo sfondo** (non alfa): `softer` = 5%, `soft` = 10%, `border` = 26% di accento
  dentro lo sfondo.
- **`--accent-ink`**: la stessa tinta con la luminosità spostata finché il contrasto sullo sfondo
  è ≥ 4.5:1. È l'accento usato **come testo**.
- **`--accent-on`**: bianco o inchiostro scuro (il più leggibile dei due, ≥ 4.5:1 sul pieno). Era
  `--accent-fg`, che resta come alias deprecato.
- **`mono`**: l'accento è l'inchiostro dello sfondo (`text`), `on` è lo sfondo.

**Regola d'oro: un solo elemento ad accento pieno per schermata.** Gli stati attivi secondari
(tab, filtri, badge) usano `--accent-ink` + `--accent-soft`, mai il pieno. Il pieno è dell'azione
primaria (Nuova chat, Invia, il comando che conferma) e dello stato «sto lavorando».

### Token utili

| Ruolo | Token | Utility |
| --- | --- | --- |
| Canvas (fondo) | `--bg-canvas` | `bg-canvas` |
| Fondo esterno (fuori dalla shell) | `--bg-outer` | `bg-outer` |
| Superficie (card, bolla, pannello) | `--bg-surface` | `bg-surface` |
| Elevata (barre, pillole, controlli) | `--bg-elevated` | `bg-elevated` |
| Velo dei modali | `--bg-backdrop` | `bg-backdrop` |
| Bordi (base / leggero / marcato) | `--border` / `--border-subtle` / `--border-strong` | `border-border` / `border-subtle` / `border-strong` |
| Testo primario / secondario / spento | `--text-primary` / `--text-secondary` / `--text-muted` | `text-primary` / `text-secondary` / `text-muted` |
| Accento (scala completa) | `--accent-softer` / `--accent-soft` / `--accent-border` / `--accent` / `--accent-ink` / `--accent-on` | `bg-accent`, `text-accent-ink`, `bg-accent-soft`, `border-accent-border`, `text-accent-on` |
| Pericolo / successo / avviso / info | `--danger`, `--success`, `--warning`, `--info` (+ `-soft`) | `text-danger`, `bg-success-soft`… |
| Ombre | `--shadow-soft`, `--shadow-lift`, `--shadow-sheet` | `shadow-soft`, `shadow-lift`, `shadow-sheet` |

`--panel-shadow`, `--ui-bar-shadow`, `--ui-bottom-shadow`, `--shadow-sidebar`, `--shadow-panel`,
`--panel-ring` restano variabili CSS dove servono (cambiano con l'aspetto). Le ombre sono due
livelli ambientali **senza `inset`** (D8):

- card: `0 1px 2px rgba(15,17,22,.03), 0 10px 28px -14px rgba(15,17,22,.10)`;
- sheet: `0 -10px 32px -8px rgba(15,17,22,.14)`;
  adattate al lato scuro (opacità più alta). I bordi sono hairline traslucidi:
  `rgba(18,20,26,.075)` in chiaro, `rgba(255,255,255,.08)` in scuro; `subtle` `.045`; `strong`
  `.13` / `.16`.

I token del grafico e dei widget leggono gli stessi: la palette categorica dei grafici ha sei
tinte in ordine fisso, derivate dal motore `accentTokens` con lo sfondo attivo e l'accento
utente in posizione centrale; il colore non è mai l'unico portatore d'informazione (etichetta o
legenda accanto alla serie).

## Tipografia (D1, D2)

**Tre famiglie, self-hosted, ciascuna nel suo ruolo.** Nessuna CDN: i font sono asset del
prodotto (`web/src/core/theme/tokens.css`, `@font-face` con il solo subset **latin** in peso
variabile — tre woff2 in `dist/assets`, uno per famiglia).

| Famiglia | Chi | Cosa |
| --- | --- | --- |
| **Newsreader Variable** (serif) | titoli e lettura | titoli di vista, titoli di elemento, h2 del lettore, prosa lunga |
| **Inter Variable** (sans) | UI | chat, descrizioni, etichette, stati, campi |
| **JetBrains Mono Variable** (mono) | **solo dati strutturati** | date, orari, contatori, voti, ISBN, codici |

Il costo è nel bundle (tre famiglie variabili invece di una); il beneficio è che la prosa si legge
come prosa e i numeri restano allineati. Il tracking dei ruoli serif e micro è 0; i pesi stanno
fra 400 e 600: `font-medium` per i titoli (di vista, di elemento, dei fogli: sono `text-title` in
serif), `font-semibold` solo per il bottone primario e i titoli dei widget. Niente
`font-extralight` né 700/800.

### La scala chiusa dei 9 ruoli

**Famiglia × misura × interlinea in una classe sola**: `text-<ruolo>`. Se una taglia non è in
questa tabella, **non esiste** (`text-[15px]` è un bug, non una scelta).

| Ruolo | Famiglia | Misura / interlinea | Uso |
| --- | --- | --- | --- |
| `text-display` | serif | 24 / 1.15 | titolo di vista (header workspace, lettore); **uno per schermata** |
| `text-title` | serif | 17 / 1.25 | titolo di elemento in lista e di blocco |
| `text-subtitle` | serif | 19 / 1.3 | h2 del lettore (sezioni lunghe) |
| `text-reading` | serif | 16.5 / 1.6 | prosa lunga: lettore artefatti, trama |
| `text-body` | sans | 14 / 1.6 | chat, descrizioni, etichette |
| `text-meta` | sans | 12 / 1.45 | sottotitoli, stati |
| `text-micro` | sans | 11 / 1.3 | badge, pillole, etichette brevi |
| `text-data` | mono | 11 / 1.4 | date, orari, contatori, voti, codici |
| `text-field` | sans | 16 / 1.5 | **solo** input (requisito iOS: sotto i 16px la pagina si ingrandisce al focus) |

**Come Tailwind le emette.** Tailwind 4.3 non legge `--text-<ruolo>--font-family` (risolve solo
interlinea, tracking, peso): quindi i ruoli **non** stanno in `@theme` come `--text-*`. Sono
`@utility` dichiarate in `tokens.css` (`@utility text-display { font-family: var(--font-serif);
font-size: 24px; line-height: 1.15 }`), una via sola, e ognuna porta la famiglia con sé. Le
famiglie restano in `@theme` come `--font-serif` / `--font-sans` / `--font-mono`, quindi esistono
le utility `font-serif` / `font-sans` / `font-mono` per i casi **fuori ruolo** (i widget, che hanno
una grammatica propria).

**La regola vale solo se il foglio base la rispetta.** `body { font-family: var(--font-sans) }`
sta in `@layer base` — una regola *unlayered* vince su qualsiasi layer e per due giri ha battuto
il preflight (cornice in Segoe UI, widget in mono). Il corpo è **sans** (Inter): non più mono.

**Due misure, un asse.** La colonna della chat è **60rem (960 px)** e contiene messaggi e
composer; dentro la colonna la **prosa** si ferma a **76ch** (`--reading-column`) e il **widget**
usa tutta la colonna. Nel lettore: prosa lunga in `text-reading`, liste in `text-body`, tabelle
dati in mono (D20).

## Spaziatura

Base **4px**, e si usano solo i multipli sulla griglia: `1` (4) · `2` (8) · `3` (12) · `4` (16) ·
`6` (24) · `8` (32).

Eccezione ammessa: i **mezzi passi (`1.5` = 6px, `0.5` = 2px) solo per gruppi inline densi** —
gap tra icona ed etichetta, padding di una pillola. Mai per padding di bolla, inset di sezione o
ritmo verticale: lì il passo è pieno.

Ruoli ricorrenti: inset di barra `px-4 py-2` (mobile) / `px-6 py-3` (desktop); padding di bolla
`px-4 py-3`; pila di messaggi `space-y-3`; gruppo di azioni `gap-2`.

## Forme e profondità (D6, D8)

Raggi dalla scala **2 / 4 / 5 / 8** — angoli netti, il token decide, un componente non sceglie il
proprio raggio:

| Token | Valore | Uso |
| --- | --- | --- |
| `rounded-badge` | 2px | badge, indicatori, swatch |
| `rounded-control` | 4px | bottoni, input, chip, tab, selettori, action card |
| `rounded-card` | 5px | tile Home, copertine, card carosello, bolla, composer |
| `rounded-panel` | 8px | pannello |
| `rounded-sheet` | 8px | sheet, drawer |

Spariscono `rounded-pill` (6) e `rounded-composer` (12): `rounded-pill` → `rounded-control`,
`rounded-composer` → `rounded-card`. **Nessun componente li usa più** (migrazione chiusa in
T17): restano in `tokens.css` solo come alias deprecati dichiarati (`--radius-pill: 4px`,
`--radius-composer: 5px`), con il commento che manda ai ruoli nuovi. **Nessun raggio inventato**
(`rounded-[22px]` è un bug); restano legittimi i raggi direzionali (`rounded-t-[…]`).

Bordi e ombre come in §Colori.

## Contenitori (D5)

Card e superfici ammesse, **e solo queste**:

- **action card HITL** (conferma/proposta, con azioni);
- **modali, dialog, bottom sheet / pannello laterale**;
- **tile fissate in Home**;
- **card luogo nel carosello** (foto).

Tutto il resto è **piatto**: righe di lista, fonti, artefatti, tappe, notifiche, risultati →
sfondo unico + divisori hairline. **Niente card dentro card.** Se un widget è già una card, la
cornice del messaggio si ritira (perde sfondo, ombra e padding orizzontale).

**Chat.**

| Chi | Forma |
| --- | --- |
| **agente** | **nudo sul canvas** con riga d'intestazione (icona + nome + ora) |
| **altri membri** | bolla a sinistra, `bg-elevated`, `rounded-card`, `text-body` |
| **io** | bolla **neutra** (`bg-elevated`, non accento) a destra, `rounded-sm` |

L'azione «Copia» sta in una riga discreta nel footer del messaggio (`.tap-actions`: compare con
hover/focus, sempre visibile su touch), non flottante sopra il testo. Le azioni HITL stanno
**fuori** dalla bolla: la bolla è la risposta, la card è un oggetto su cui agire.

**Dialoghi: popup centrati, non pannelli.** I dialoghi della cornice — **Impostazioni, Aspetto,
Notifiche** — sono popup centrati (`DialogContent`: `max-w-xl`/`max-w-2xl`, `max-h-[85–90dvh]`,
corpo `min-h-0 flex-1 overflow-y-auto`), uguali su telefono e desktop: non pannelli laterali
(`ResponsiveSheet`), non schermate intere. Il `ResponsiveSheet` (bottom sheet su telefono,
pannello destro su desktop) resta per i fogli **contestuali a un pannello** (Filtri, Dettagli) e
per i flussi che devono affiancare il contenuto. La **scheda libro** non è un foglio: è una vista
del pannello (§Componenti).

**Titoli di dialoghi e fogli**: `DialogTitle`/`SheetTitle` in `text-title` (serif 17), sottotitolo
in `text-meta`. Un titolo di foglio in sans 14 è una regressione.

**Su telefono il pannello-tab non ha la X.** Le viste raggiunte dalla bottom bar (Libreria,
Itinerario, Fonti, Artefatti…) non ripetono la chiusura nell'intestazione: si torna dal tab
«Chat». La X resta solo su desktop, dove il pannello è una colonna affiancata.

## Componenti (D7, D8, D15, D17, D18)

- **`UnderlineTabs`** (in `core/ui`): tab testuali sottolineati, sottolineatura d'accento 2px
  sull'attivo, **conteggio opzionale**. Per **filtrare o navigare un elenco**: Libreria (Letti N
  | Da leggere N), Artefatti (Tutte | Bozze | Pubblicate), cronologia sidebar (Recenti |
  Archivio), categorie Home, tag Studio. Scroll orizzontale senza scrollbar visibile.
- **`SegmentedControl`** (esistente): per **cambiare un valore dentro un modulo o una scheda**
  (Letto | Da leggere nella scheda libro). Non si scambiano: due implementazioni dello stesso
  ruolo = bug. Il segmento attivo è una superficie (`bg-surface` + `shadow-soft`), non un colore
  pieno.
- **Icone**: lineari, tratto **1.5 px**, **nude** — via i riquadri/superfici dietro le icone di
  header e barre. Area toccabile **≥ 44×44** (`.tap-target` / `.tap-target-square`, attivi solo
  su `pointer: coarse`): il bottone con testo cresce in altezza, quello quadrato allarga l'area
  che risponde con uno pseudo-elemento.
- **Un bottone è `Button`/`IconButton`; un badge è `Chip`; una riga cliccabile è `ListRow`.** Il
  tono si passa per prop, mai come classi; mai aggiungere una classe che contraddice la classe
  base di un primitivo (si avvolge).
- **`ActionCard`** (HITL): card ammessa, `rounded-control`, azioni esplicite.
- **Bolle**: come in §Contenitori.
- **`useAutosave`** (D15): debounce 400 ms, stato `Salvataggio… → ✓ Salvato` / errore con Riprova;
  niente bottone Salva.
- **Bottom bar Studio** (D18): 2 tab (Chat / Artefatti), nessun cambio strutturale.
- **Sheet**: si dichiara `aria-modal` e lo è (focus dentro all'apertura, `Tab` che non esce, focus
  restituito a chi l'ha aperta — `ResponsiveSheet` + `useFocusTrap`).
- **Home (R7)**: shell `flex h-dvh flex-col overflow-hidden`; l'unico scroller è `main`
  (`min-h-0 flex-1 overflow-y-auto`): il documento non è mai scrollabile e la scrollbar di
  finestra non compare (`html { scrollbar-width: none }` + `::-webkit-scrollbar`). Contenitore
  header+main: `max-w-5xl → lg:max-w-6xl → xl:max-w-7xl`. Fissati:
  `grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]` (3 pin riempiono la riga, niente quarta cella
  vuota). Le due colonne in basso (Chat recenti / App) prendono l'altezza residua
  (`lg:min-h-0 lg:flex-1`) e ognuna scorre in sé (`lg:overflow-y-auto`, `.scroll-slim`).
- **Libreria (R5)**: griglia di copertine `grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]` — le
  copertine restano ~120–190 px e la griglia aggiunge colonne quando lo spazio cresce (mai
  copertine giganti a schermo intero); voto in griglia `★ 7` in `text-data`.
- **Scheda libro (R4)**: è una **vista del pannello Libreria** (sostituisce la lista quando un
  libro è selezionato), non un foglio sopra il pannello: in testa «← Libreria» a sinistra e
  l'indicatore autosave a destra; copertina + titolo `text-subtitle` + metadati `text-data`,
  voto (stepper 0,5 + stelle), Letto/Da leggere, data lettura, trama `text-reading`, flair,
  note. **Niente campo Lingua, niente caricamento foto.** In fondo due azioni affiancate: «Apri in
  Google Books» (link esterno: `books.google.com/books?vid=ISBN<isbn>` o ricerca titolo+autori)
  e «Rimuovi dalla libreria» (conferma a due tempi).
- **Viaggi — mappa (R6)**: la vista Mappa mostra **solo il giorno corrente** (segue le linguette
  «Giorno N» in cima al pannello); niente selettore «Tutto il viaggio» e niente legenda-bottoni
  dei giorni sotto la mappa. Sotto la mappa una riga di recap del viaggio intero
  (`Tutto il viaggio: 2 giorni · 5 tappe`, `text-data`) con l'attribuzione.

## Stati

Un solo vocabolario: in attesa → sto scrivendo → eseguo uno strumento → fatto / errore.
Ogni stato ha un'icona distinta e una frase che dice **cosa sta succedendo**, non come funziona
dentro. Un errore nomina il problema e offre il recupero («Riprova»), non solo la chiusura. Le
letture fallite non tacciono: toast con il motivo (rete assente, 500), mai schermo vuoto muto.

## Copy

Italiano, seconda persona, verbo all'azione: «Apri i file», non «File». Gli errori dicono cosa è
successo e cosa fare. **Niente unità interne all'utente**: i token del contesto stanno nel tooltip
(`chat.compactionTokens`), nel flusso si legge «Conversazione riassunta». Le stringhe stanno in
`web/src/core/i18n/strings.it.ts` (D20); nessuna stringa italiana scritta a mano nei JSX.

## Igiene dei dati in UI (regole implicite)

Le regole che non si vedono in un token ma fanno la differenza fra «editoriale» e «webview
generata»: riguardano **cosa** si mostra, non come. Nessuna di queste è un gusto — sono i difetti
che l'handoff aveva trovato negli screenshot di partenza, e che tornano da soli se non sono scritti.

**1. Un dato si dice una volta, e dove serve.** La data di un artefatto sta in un punto solo (sotto
il titolo), non ripetuta nella riga, nel badge e nel box metadati. Il conteggio sta nel tab
(`Letti 17`) e non anche in una riga sotto («17 libri»). Lo stato è un badge (`Bozza`) **oppure**
una sezione (`Bozze 5`), non tutti e due + un'etichetta «stato: bozza».

**2. Niente oggetti interni in faccia a chi legge.**

| Non si mostra | Si mostra |
| --- | --- |
| path e file (`studio/reti/01-tcp-udp.md`, `briefings/2026-12-16.md`) | il **nome leggibile** della cartella (`Reti`, `Briefings`); il percorso vive solo nel menu ⋯ → **Dettagli** |
| formato/estensione come pillola (`Markdown`, `Pagina HTML`) | niente: il lettore decide da sé come rendere |
| codici e identificatori (`pin_page`, `actionType`, `ctx`, `tok`) | una frase di dominio: «Proposta non più disponibile», «Conversazione riassunta» (i numeri nel tooltip) |
| chiavi grezze del frontmatter (`status: bozza`, `important`) | l'etichetta italiana (`Bozza`, `Importante`); il valore grezzo solo in Dettagli |

**3. Testi normalizzati alla fonte.** La normalizzazione è **una funzione testata**, non una
cura a occhio in ogni schermata.

- **Generi, tag, etichette**: una sola forma canonica — minuscolo, prima voce prima della `/`,
  senza spazi ai bordi (`Fiction / Fantasy` → `fiction`, `Biography & Autobiography` →
  `biography & autobiography`); niente doppioni per caso (`classico` e `classici` sono due
  generi solo se lo sono davvero). La stessa forma vale in lista, nei filtri e nella scheda
  (`normalizeGenre` in `bookUtils`).
- **Nomi di cartella leggibili**: ultimo segmento del path, senza prefissi numerici (`00-`,
  `01_`), `-`/`_` diventano spazi, iniziale maiuscola (`studio/00-python-base` → `Python base`).
- **Stati**: una parola di dominio in italiano, la stessa ovunque (`Bozza`, `Pubblicata`,
  `Sospesa`, `In pausa`). Niente misto italiano/inglese: se il fornitore manda un'etichetta in
  inglese si mostra la nostra o niente.
- **Nomi delle cose**: i sostantivi di `CONTEXT.md` (Istanza, Agente, Chat dell'istanza,
  Artefatto, Proprietà, Fonte, App). Non «spazio», «clone», «scheda», «tab», «file», «spec».

**4. Date, ore, numeri.** Sempre `text-data` (mono), mai in un corpo narrativo.

- date: estese nel lettore (`21 dicembre 2026`), brevi nelle liste (`16 dic`, `21 dic 2026`),
  in testa alla giornata (`gio 14 gen · 2 tappe`); `ieri` solo dove è più chiaro della data
  (chat recenti);
- ore: 24h `HH:MM`, zero davanti (`06:03`, non `6:03`);
- numeri: virgola decimale (`7,5`), voto `★ 7` in mono, plurali corretti (`1 tappa` / `5 tappe`,
  `1 giorno` / `2 giorni`, `1 non letta` / `3 non lette`).

**5. Un fallback solo per ruolo.** Copertina mancante → lo stesso segnaposto (icona `BookOpen`)
nel thumb e nella scheda; avatar mancante → l'iniziale; foto mancante → lo stesso tile grigio.
Tre fallback diversi per la stessa cosa sono tre bug.

**6. Niente decorazione nei controlli.** Niente `✨` sui bottoni AI, niente emoji nei titoli
editoriali, niente stelline decorative. Niente paginazione vuota: sotto N elementi si mostra la
lista, non `< 1 di 1 >`. Niente icona ripetuta su ogni riga quando il tipo è già nel titolo
(l'icona del fumetto nella cronologia). Niente X su una vista che è già un tab della bottom bar.

**7. Un filtro, non due.** Due filtri attivi contemporaneamente che esprimono la stessa cosa
(`Tutti` + `Data`) vanno ridotti a uno. Un'opzione di ordinamento che non ha senso in quel
contesto (`Ordine nel documento` su una lista di briefing) non si mostra.

**8. Deduplicazione.** La foto usata come miniatura di una tappa **non** ricompare nella galleria
espansa (dedup per URL). Lo stesso campo in due punti della schermata: si tiene quello più
informativo. Un elemento già presente altrove (ìIl conteggio del tab, il titolo della vista) non si
ripete in una riga in più.

**9. Stati vuoti ed errori che dicono cosa fare.** «Nessuna fonte: aggiungine una incollando l'URL
di un sito o di un canale YouTube»; «Nessuna app fissata: usa il pin nella lista qui sotto». Mai un
rettangolo vuoto, mai un codice tecnico («Errore 400», «Azione non supportata: pin_page»). Gli
errori di rete dicono cosa è successo e offrono **Riprova**.

**10. Dove si controlla.** `ui:check` misura `unita` (niente `ctx`/`tok` visibili); il resto è
revisione visiva con la skill `test-frontend` (checklist: ruoli tipografici, contenitori, icone
nude, accento primario, niente X su telefono, dati ambigui, copy) e il test che accompagna ogni
normalizzazione.

## Anti-pattern (regressioni note)

1. Valori arbitrari per token registrati: `text-[var(--text-primary)]`, `bg-[var(--bg-surface)]`,
   `rounded-[22px]`. Esistono le utility. Restano legittimi solo i token non registrati in
   `@theme` (ombre di pannello/barra) e i raggi direzionali (`rounded-t-[…]`).
2. **Taglia fuori dalla scala chiusa** (`text-[15px]`, `text-[10px]`): se non è nei 9 ruoli, non
   esiste.
3. **Raggio inventato** o nome deprecato in codice nuovo (`rounded-pill`, `rounded-composer`).
4. **Seconda famiglia fuori ruolo**: `text-data` in sans, un titolo in mono, un fallback di
   sistema visibile (`Arial`, `Segoe UI`).
5. **Card dentro card**, o una card dove basta una riga piatta + hairline.
6. **Secondo componente per lo stesso ruolo** (`UnderlineTabs` e `SegmentedControl` scambiati,
   due bottoni che fanno la stessa cosa).
7. **Accento pieno ripetuto**: due o più elementi `bg-accent` nella stessa schermata.
8. **Icona dentro un riquadro** (superficie bianca dietro ricerca/campana/ingranaggio) e area
   toccabile sotto 44 px.
9. **Etichetta `★ Importante` ripetuta** su ogni riga: il tier si legge dalla sezione.
10. Copy tecnico nel flusso della chat; unità interne all'utente.
11. Più di 4 azioni dello stesso peso in un punto di decisione: una primaria, il resto raggruppato
    o in overflow.

## Aspetto e persistenza (D9)

- **Stato**: `user.appearance = { bgStop, hue, mono, systemOn, lightStop, darkStop }` **sul
  server** (colonna `appearance`, JSON; migrazione `0026_appearance`, additiva, con backfill una
  tantum da `accent_color`). Il server è la fonte: cambiando aspetto da un secondo dispositivo e
  ricaricando, l'aspetto è lo stesso.
- **Specchio locale**: `localStorage["fuegolab:appearance"]` (+
  `localStorage["fuegolab:appearance-tokens"]`, le variabili CSS già risolte per entrambe le
  polarità). Lo script inline di `web/index.html` riapplica quelle variabili su `<html>` **prima
  del bundle**: nessun flash fra primo paint e tema dell'utente. Lo script non fa aritmetica di
  colore: copia valori che il motore ha già calcolato.
- **Default**: Alabastro, tinta 355 (`systemOn: true` nello stato: chi non ha mai scelto segue
  l'OS, chiaro 0 / scuro 5). `tokens.css` porta gli stessi valori in `:root` (più un blocco
  `@media (prefers-color-scheme: dark)` per il primo avvio su sistema scuro) e un test verifica
  che non divergano dal motore.
- **Migrazione locale**: `fuegolab:theme-mode` / `fuegolab:accent` (e le chiavi `personal-os:*`)
  si leggono una volta sola → `appearance`; poi si smettono di scrivere.
- **Dove si applica**: `ThemeProvider` scrive i token dal motore (`appearance.ts`) inline su
  `document.documentElement`, aggiorna `<meta name="theme-color">` (barra PWA = colore del lato
  dello spettro in cui si sta) e `color-scheme`, salva con debounce sul server
  (`authClient.updateUser({ appearance })`) e subito nello specchio locale. Con `systemOn` segue
  `matchMedia('(prefers-color-scheme: dark)')` e reagisce al cambio.
- **`useAppearance()`**: `{ appearance, stop, setBgStop, setHue, setMono, setSystemOn,
  setLightStop, setDarkStop, reset }`. È l'unica sorgente: il vecchio `useTheme()` legacy è stato
  rimosso in T17 (OpenUI e banco widget leggono `useAppearance()`).
- **Ingresso**: il pannello Aspetto si apre **solo da Impostazioni** (riga «Aspetto» del
  `SettingsDialog` e ingranaggio della Home → Impostazioni). **Niente icona nell'header della
  Home.** Il pannello è un **popup** (`Dialog`, ~`max-w-xl`, scroll interno; R1): cursore sfondo
  (10 posizioni nominate, salto di polarità visibile a metà corsa), cursore tinta, toggle
  Mono/Inchiostro, striscia dei 5 toni, anteprima live (durante il drag il backdrop si
  schiarisce), Reset.
- **Niente interruttore «Segui il sistema» (R3)**: lo stato conserva `systemOn` (per chi seguiva
  l'OS), ma in UI non c'è più lo switch né i due hint: il cursore sceglie direttamente uno stop da
  0 a 9 e la **prima scelta manuale spegne `systemOn`** (`setSystemOn(false)` + `setBgStop(n)`).

## Verifica (D10, D19)

`bun run typecheck` · `bun test` · `bun run build:web`. E, quando i server sono accesi:

- **`bun run ui:check`** (`scripts/ui-invariants.ts`) — Chromium vero, misure e stili calcolati:
  - `famiglia` → **`famigliePerRuolo`**: per ogni nodo di testo visibile (escluso
    `[data-openui-devtools-root]`), la `font-family` calcolata è una delle **tre ammesse** e
    corrisponde al **ruolo**: `text-display|title|subtitle|reading` → Newsreader,
    `text-body|meta|micro|field` → Inter, `text-data` → JetBrains Mono; senza classe di ruolo si
    eredita il sans del `body`. Un titolo in mono o un dato in sans è una violazione. Per i widget
    OpenUI (`[data-widget-shell]`, `[data-openui-theme]`) vale la sola regola delle tre famiglie.
    Un fallback di sistema visibile (`Arial`, `Segoe UI`) è sempre una violazione.
  - `bottoni`, `unita`, `shell`, `contenimento`, `clamp`: invarianti geometriche e di contenuto.
  - La polarità si chiede al browser (`colorScheme` di Playwright), non a una chiave locale.
- **Test di contrasto** (`web/src/core/theme/__tests__/contrast.test.ts`, gira in `bun test`):
  per ogni tinta 0–359 × 10 sfondi × 2 polarità → `--accent-ink` ≥ 4.5:1 su `bg`, `--accent-on`
  ≥ 4.5:1 su `accent`, testo primario ≥ 7:1 su `bg`, secondario ≥ 4.5:1 su `bg`. Se un caso non
  sta nella soglia si corregge il clamp della funzione, non il test.
- **Controlli statici** (`web/src/core/theme/__tests__/staticRules.test.ts`, in `bun test`):
  nessun `text-[Npx]`, `rounded-[Npx]`, `bg-[var(--…)]`, `text-[var(--…)]` nei `.tsx` di
  `web/src` e `plugins/*/web`.
- **Il motore è puro e testato** (`appearance.test.ts`, `themeMode.test.ts`): stop → hex, `mix`,
  `mono`, migrazione, coerenza fra motore, `:root` di `tokens.css` e specchio di `index.html`.
- **Fasi (D19)**: cinque, ognuna verde e spedibile — fondamenta, primitivi, superfici core,
  plugin, web e rifinitura. `DESIGN.md` si aggiorna **prima** del codice, a ogni fase.

## Superfici e widget

Le due superfici — **chat** e **schermate dei plugin** — sono pari: il lavoro dell'utente sta metà
e metà. I widget non sono decorazione della chat, sono viste che possono diventare definitive.

### Due stati di cornice del messaggio

| Il messaggio contiene | Cornice |
| --- | --- |
| solo testo | **bolla** (membro/io) o messaggio nudo (agente) — §Contenitori |
| un widget | **superficie**: la cornice perde sfondo, ombra e padding orizzontale; il widget è la card |

Mai card dentro card: è l'errore che rende riconoscibile a colpo d'occhio l'UI generata.

### Larghezza

La colonna chat è 60rem; la prosa si ferma a 76ch; il widget usa tutta la colonna. Con il pannello
aperto la colonna è già stretta; nessun cap ulteriore che spezzi le righe a metà frase.

### Navigazione

La superficie si sceglie dalla **pillola** in alto a destra (`Chat` · `<Vista>` · `File`) su
desktop e dalla barra in basso su telefono; lo stato vive nell'URL (`/books/libreria`,
`/books/file/artefatti`), così indietro, refresh e link funzionano. `SegmentedControl` con
`collapseInactive`: il segmento attivo porta icona e nome, gli altri solo icona (nome in `title` e
`aria-label`); il conteggio compare solo se è un dato (zero non si scrive). **Il segmento acceso è
una superficie, non un colore.**

### Dove vive lo stato (deciso e implementato)

| stato | dove | perché |
| --- | --- | --- |
| superficie, scheda, chat aperta | **URL** | è navigazione |
| agente attivo senza chat | **URL** (`/fitness/a/dietitian`) | con una chat si deriva da lei |
| ultimo agente usato | `localStorage` (`fuegolab:agent:<userId>:<appId>`) | memoria del dispositivo |
| sidebar collassata, larghezza pannello | `localStorage` (`fuegolab:shell:<userId>:<appId>`) | chrome del dispositivo |
| aspetto | **server** `user.appearance` + specchio `localStorage` | §Aspetto e persistenza |
| ricerca, drawer mobile, full screen | da nessuna parte | non si persiste ciò che è effimero |

Due trappole: la larghezza salvata si **clampa** al mount e al resize; la chiave contiene
`userId` (due account nello stesso browser non si scambiano il layout) e si legge dopo il login.

### Grafici

Palette categorica di sei tinte in ordine fisso che alterna le famiglie (nessun rosso accanto a
un verde), derivata dal motore `accentTokens(hue, sfondo)` con l'accento dell'utente in posizione
centrale (e il neutro dal testo secondario): nessun colore letterale in JS, e una serie sola è del
colore del prodotto. Il colore non è mai l'unico portatore d'informazione.

### Voce

**Ibrida.** In chat e nei widget parla l'**agente**, in prima persona («Ti mostro i tuoi
ordini»). Nelle schermate e negli stati parla il **prodotto**, impersonale («Nessun ordine oggi»,
«Salvato»). Italiano, seconda persona singolare, verbo all'azione.

## Ciclo di vita degli artefatti

Tre livelli con proprietari diversi. Un widget nasce effimero e può salire di livello.

| Livello | Chi decide | Dove vive | Dati |
| --- | --- | --- | --- |
| **turno** | l'agente | nel messaggio (spec Lang persistita) | inline o query |
| **personale** | utente («fissa») o agente | riga `scope='user'` + `owner_user_id` | freschi all'apertura |
| **generale** | voi (dev, con review) | **file nel pacchetto del plugin**, versionato in git, seed al boot | freschi all'apertura |

Un widget generale **non** è una riga per utente. **Promozione**: si congela lo **spec** e lo si
rende con lo stesso renderer; un componente React a mano solo per interazioni che il vocabolario
non esprime. **Libreria**: ogni artefatto ricorda quale libreria l'ha generato (`chat` · `canvas`
· `dashboard`); convertirla è una rigenerazione, mai una trasformazione silenziosa.

Nel lettore (D14): header a **una riga** (`←` | `Modifica in chat` + `⋯`); menu `⋯` = Aggiorna,
Scarica, **Dettagli** (sheet con proprietà frontmatter e file); prosa in `text-reading`, liste in
`text-body`, tabelle dati in mono; executive summary con barra verticale accentata. Le cartelle
sono intestazioni di sezione con nomi leggibili; le righe sono piatte (titolo serif, una sola
data, badge `Bozza` solo se bozza).

## Scritture e letture

Simmetria: il plugin dichiara, il modello compone.

- **Letture**: la sorgente sta nello spec: `inline` (calcolata nel turno) o `query` (rotta
  dichiarata dal plugin, riletta all'apertura, con `params` legati a `$variables`). Al fissare si
  sceglie *congela* o *collega a sorgente*.
- **Scritture**: default `continue_conversation` (i valori sono un turno utente). Il plugin può
  dichiarare **azioni di commit** con schema lato server: il modello sceglie *quale*, non *dove*.
  Un form generato non inventa mai la destinazione dei dati.

## Librerie per superficie

| Libreria | Root | Superficie | Quando è attiva |
| --- | --- | --- | --- |
| `openuiChatLibrary` | `Card` | chat | subito |
| `openuiLibrary` | `Stack` | canvas (viste piene) | quando il canvas **genera**, non solo renderizza |
| `dashboard-library` | `Dashboard` | preset di un plugin con dashboard live | per plugin, mai per tutti |

Ogni libreria attiva costa la sua spec nel system prompt: si accendono a stadi.

## Default tecnici

- Tema all'avvio: **aspetto di default** (Alabastro, segui il sistema). Densità: una sola.
- Streaming: il widget si disegna **parzialmente**; i form sono disabilitati finché il turno non
  chiude.
- Telefono: tabelle in **scroll orizzontale** con fade; grafici ad aspect fisso. Nessun reflow
  inventato dentro il widget.
- Stati del widget: **caricamento** (skeleton), **vuoto** (copy di prodotto), **errore** (copy +
  Riprova). Mai schermo bianco.
- Accessibilità: ogni grafico ha un titolo, ogni tabella le intestazioni, nessun significato
  affidato al solo colore.
- Tipografia nei widget: `--openui-text-*` mappata sul ponte (`--font-sans` / `--font-mono`), così
  i widget usano la stessa grammatica del resto dell'app.

## Ponte OpenUI (misurato)

Il sistema visivo dei widget non è un secondo design system: è **lo stesso**, agganciato ai token
`--openui-*`. Due implementazioni, una grammatica.

- `web/src/core/theme/tokens.css` → blocco «Ponte OpenUI»: superfici, testi, semantici, bordi,
  interattivi, raggi (`--openui-radius-full` → `--radius-control`), ombre, famiglie. Specificità
  `:root [data-openui-theme]` (0,2,0): vince sia sul CSS statico del pacchetto sia sullo `<style>`
  iniettato dal loro ThemeProvider.
- `web/src/core/theme/openui-bridge.css` → **generato** da `bun run scripts/gen-openui-theme.ts`:
  riscrive le 37 shorthand `--openui-text-*` con `var(--font-serif)` (heading), `var(--font-sans)`
  (body/label), `var(--font-mono)` (code/numbers) e normalizza il peso 560 → 500. Rigenerato in
  T17; qui non si tocca a mano.
- Ordine dei layer in testa a `tokens.css`: `theme, base, openui, components, utilities`. I
  componenti OpenUI stanno in `openui`, sotto le utility: le classi dell'app possono correggerli.
- Il foglio di stile di OpenUI è importato **dal modulo lazy** (`core/widgets/OpenUIRenderer`),
  non dal CSS globale.

### Override: cosa si è scoperto

Tre override in `web/src/core/widgets/libraryOverrides.tsx`, **solo `component`, mai lo schema**:
grafici (altezza di default 220, tetto 280), Callout (tinta di fondo + icona in testa, niente barra
laterale), `OverviewCardBlock` (card su una riga). **Trappola**: il componente che vedi non è
sempre quello che disegna (`OverviewCardItem` non disegna nulla: il layout lo possiede il
blocco); prima di un override si guarda chi possiede il layout. Palette dei grafici:
`getDistributedColors` con una sola serie prende l'indice centrale, quindi l'accento sta lì.

I componenti della libreria contengono **stringhe inglesi hardcoded** (`Show more`, `Cancel`):
ogni blocco che adottiamo va guardato a schermo. Gli assi dei chart sono SVG con tipografia
inline (non correggibili via token): a 11px restano leggibili, documentato.

## Artefatti OpenUI (ticket 2, rivisto in skill)

OpenUI è una **skill**: il system prompt porta 272 caratteri (`preamble.ts`), il modello legge
solo i file che gli servono (`SKILL.md` + 1–3 reference). `bun run openui:gen` rigenera; il test
fallisce se i file divergono.

| Artefatto | Cosa | Peso |
| --- | --- | --- |
| `chat.json-schema.json` | input del parser (`createParser`) | 84 componenti, 88 kB |
| `chat.spec.json` | libreria serializzata, per varianti di prompt | 128 kB |
| `preamble.ts` | le due righe che restano nel system prompt | 272 caratteri |
| `SKILL.md` della skill `widget` | frontmatter, contratto testo/widget, sintassi, routing | 3.241 caratteri |
| `skill/references/*.md` | 18 file: firme per gruppo, regole, azioni, esempi | 305–6.666 caratteri |

- **Un agente con `ui` deve avere `workspace: true`** (senza `read` non leggerebbe la skill): è una
  regola di validazione.
- Ogni widget costa una lettura in più (solo sui turni che disegnano).
- La skill è in inglese (il materiale è estratto dal prompt OpenUI); l'italiano resta dove lo vede
  l'utente.
- **Vocabolario vs schema**: lo schema valida anche i messaggi salvati (84); il vocabolario che il
  modello vede è 83 (`TextCallout` fuori, reso come `Callout` dal renderer). `FUORI_VOCABOLARIO` in
  `gen-openui-artifacts.ts` è la lista.
- **Preset** `ui.preset`: `full` (18 reference, ~35,6k caratteri) o `minimal` (10 reference,
  ~17k, −52%). Il calcolo dei file è automatico (un gruppo entra se contiene un componente del
  vocabolario minimo).

### Capability dichiarata

```ts
capabilities: {
  tablePrefix: "studio_",
  routePrefix: "/studio",
  ui: {
    library: "chat",                         // "chat" | "canvas" | "dashboard"
    queries: [{ name: "recent", route: "/recent", description: "Ultimi 20 libri" }],
    actions: ["save-answer"],                // schema validato lato server dal plugin
  },
}
```

Validato in `shared/src/pluginValidation.ts` (libreria ammessa, nomi `SLUG`, rotte che iniziano
con `/`, descrizioni obbligatorie). Il manifest dichiara anche `category`
(`quotidiano|conoscenza|vita|strumenti`, D11) e, opzionalmente, `status?: () => string | null`
(hook React per la riga di stato viva in Home, letto da `useAppStatus(app)` in `core/registry`).

## Il giro completo di un widget

1. Il plugin dichiara `capabilities.ui.library`.
2. Al primo turno il core scrive la skill in `<workspace>/skills/openui/` (`seedOpenUiSkill`,
   idempotente) e il Pi SDK la scopre.
3. Nel system prompt entrano il prompt dell'agente e `WIDGET_PREAMBLE` (272 caratteri).
4. Il modello legge `SKILL.md` + reference quando deve disegnare; risponde in prosa quando no.
5. La risposta arriva come testo con il blocco ` ```openui-lang `.
6. `AssistantBody` spezza il testo (`splitFences`) e monta il `<Renderer>` in un chunk lazy, con
   la cornice che si ritira sul widget (una sola card, non card dentro card).
7. Un bottone o un form diventa un **turno utente** (`sendWidgetTurn`): il widget non ha un canale
   di scrittura proprio. Le scritture vere passano dai tool dell'agente e dall'HITL.
8. Se il widget non parsa la persona vede il testo dell'agente, l'errore e «Riprova»; «Riprova»
   manda un turno di riparazione che nomina la skill.

Il confine resta: **la shell non importa `@openuidev/*`**, solo due file (`WidgetRenderer`,
`OpenUIRenderer`) e un tipo nostro (`WidgetAction`). Caricamento invece di render parziale: finché
il blocco non si chiude, il widget mostra uno scheletro.

## Note di ingegneria che restano vere

- **Un solo scrittore per verso**: il drag del pannello scrive `--panel-width` sul nodo e fa
  `setState` una volta al `pointerup` (120 `pointermove` → 0–1 long task); URL → chat lo fa
  `ChatWorkspace`, chat → URL la cornice solo su un evento (`onChatActivated`).
- **Il collasso non anima `width`**: sono due forme dello stesso componente (colonna da 240 px vs
  striscia da 56 px); il contenuto non trasla.
- **La chat non si smonta mai**: lo stream SSE vive lì; le superfici si nascondono (`hidden` +
  `inert`).
- **Una superficie si rilegge quando diventa visibile** (refetch della sola attiva, più
  `visibilitychange`/focus) e **invalidazione di tutte** dopo una mutazione.
- **Il marchio è l'icona dell'app** (`/icons/icon-192.png`), non una lettera disegnata; a 36 px.
- **Lo stacco delle colonne non è un colore in più**: superficie + filo + ombra dal lato della
  chat (`--shadow-sidebar`, `--shadow-panel`); l'ombra sta sul **gruppo** di colonne, non sui
  pezzi. Il popup è un `span[role=tooltip]` CSS (hover + focus-within), non il `title` del browser.
- **`hidden` e i toni**: mai contraddire la classe base di un primitivo (il `Chip` ha `inline-flex`
  e vince per ordine nel foglio: il `hidden` va sul contenitore). Si avvolge.
- **Un token dichiarato e mai applicato è un bug** come un raggio inventato.
- **Dopo ogni modifica testuale, rileggere il file** (o il CSS compilato): il messaggio di successo
  di uno script non è una verifica.
