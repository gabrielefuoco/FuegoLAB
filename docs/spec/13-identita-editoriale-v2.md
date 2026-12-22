# Identità editoriale v2 — decisioni condivise

Documento di riferimento per i ticket dell'identità editoriale (fase 1–5). Nasce da
`C:/Users/gabri/Documents/Second_Brain/tmp/handoff ui.md` e dal prototipo usa-e-getta
`fuegolab_redesign_prototype.html`: **non si copia il prototipo**, si prendono le decisioni qui sotto,
adattate al nostro dominio e al nostro stack. Vale **telefono e web**: l'handoff è stato fatto su
mobile, la derivazione desktop è nostra (vedi D26).

Se un ticket contraddice questo documento, vince il documento. `DESIGN.md` viene riscritto (T01) e da
quel momento è lui la fonte; questo file resta come storia delle decisioni.

## D1 — Tipografia: tre famiglie, self-hosted

- **Newsreader** (serif, `@fontsource-variable/newsreader`) — titoli di vista, titoli di elemento,
  lettura editoriale.
- **Inter** (sans, `@fontsource-variable/inter`) — UI, chat, descrizioni.
- **JetBrains Mono** (già presente) — **solo dati strutturati**: date, orari, contatori, voti, ISBN,
  codici.

Niente CDN (regola del repo). L'invariante `famiglia` di `ui:check` passa da «≤1 famiglia per
schermata» a «solo le 3 famiglie ammesse, ciascuna nel suo ruolo».

## D2 — Scala chiusa a 9 ruoli (famiglia × misura)

| Ruolo | Famiglia | Misura / interlinea | Uso |
| --- | --- | --- | --- |
| `text-display` | serif | 24 / 1.15 | titolo di vista (header workspace, lettore); uno per schermata |
| `text-title` | serif | 17 / 1.25 | titolo di elemento in lista e di blocco |
| `text-subtitle` | serif | 19 / 1.3 | h2 del lettore (sezioni lunghe) |
| `text-reading` | serif | 16.5 / 1.6 | prosa lunga: lettore artefatti, trama |
| `text-body` | sans | 14 / 1.6 | chat, descrizioni, etichette |
| `text-meta` | sans | 12 / 1.45 | sottotitoli, stati |
| `text-micro` | sans | 11 / 1.3 | badge, pillole, etichette brevi |
| `text-data` | mono | 11 / 1.4 | date, orari, contatori, voti, codici |
| `text-field` | sans | 16 / 1.5 | **solo** input (requisito iOS) |

Nessuna taglia fuori tabella. Le ~15 taglie del prototipo non entrano.

## D3 — Polarità e spettro dello sfondo

- Asse unico **0–100**, salto di polarità a 50. I tre modi (`system|light|dark`) spariscono.
- **Default: Alabastro** (stop 0). Migrazione: `light`→Alabastro, `dark`→Grafite, `system`→
  interruttore «Segui il sistema» acceso.
- **«Segui il sistema»** = interruttore che ricorda **due posizioni** (una chiara, una scura) e lascia
  scegliere all'OS.
- **10 posizioni nominate, tutte misurate e documentate in `tokens.css`**:

| # | Nome | Riferimento |
| --- | --- | --- |
| 0 | Alabastro | `#FAFAFB` |
| 1 | Bianco | `#FFFFFF` |
| 2 | Perla | `#F2F3F5` |
| 3 | Pietra | `#EFECE6` |
| 4 | Carta calda | `#F5F1E8` |
| 5 | Grafite | `#1C1D21` |
| 6 | Antracite | `#16171A` |
| 7 | Antracite caldo | `#1A1816` |
| 8 | Ossidiana | `#111113` |
| 9 | Nero profondo | `#0B0C0E` |

- `theme-color` (barra PWA) = colore del lato dello spettro in cui si sta.

## D4 — Accento: tinta continua, niente nomi

- L'accento utente è una **tinta 0–360** + interruttore **Mono** (inchiostro). Niente swatch, niente
  nomi.
- **Spariscono** `ACCENT_COLORS`, il tipo `AccentColor`, il campo `accent` dai manifest dei plugin e
  da `pluginValidation.ts`. Il campo server `accentColor` diventa un intero (tinta) con migrazione
  una tantum dei 6 id storici (fuego→355, green→150, yellow→45, blue→215, purple→272, red→355) e
  poi resta come alias legacy in lettura.
- **Miscela con lo sfondo** (non alfa): la scala soft nasce da `mix(accent, bg)`.
- **Lieve adattamento della base** secondo lo sfondo: sfondo caldo → saturazione −6%, tinta +3° (max);
  freddo → saturazione −2%, tinta −2°; scuro → luminosità +4%, saturazione +2%.
- `accentTokens(hue, sfondo)` è **puro** e testato su 360 tinte × 2 polarità.
- Token: `--accent-softer`, `--accent-soft`, `--accent-border`, `--accent`, `--accent-ink`,
  `--accent-on` (era `--accent-fg`). `--accent-ink` ≥ 4.5:1 sullo sfondo; `--accent-on` automatico
  (bianco o inchiostro scuro) secondo la luminanza.
- Regola d'oro: **un solo elemento ad accento pieno per schermata**; gli stati attivi secondari
  (tab, filtri, badge) usano `--accent-ink` + `--accent-soft`, mai il pieno.

## D5 — Contenitori: elenco chiuso di card

Card/superfici ammesse, e solo queste:

- action card HITL (conferma/proposta, con azioni);
- modali, dialog, bottom sheet / pannello laterale;
- tile fissate in Home;
- card luogo nel carosello (foto).

Tutto il resto è **piatto**: righe di lista, fonti, artefatti, tappe, notifiche, risultati → sfondo
unico + divisori hairline. Niente card dentro card.

**Chat**: messaggio dell'agente **nudo sul canvas** con riga d'intestazione (icona + nome + ora);
messaggi degli **altri membri** in bolla a sinistra (`--bg-elevated`); **la mia bolla** neutra
(`--bg-elevated`) a destra, `r-sm`. L'azione «Copia» sta in una riga discreta nel footer del
messaggio, non flottante.

## D6 — Raggi: 2 / 4 / 5 / 8

| Token | Valore | Uso |
| --- | --- | --- |
| `rounded-badge` | 2px | badge, indicatori, swatch |
| `rounded-control` | 4px | bottoni, input, chip, tab, selettori, action card |
| `rounded-card` | 5px | tile Home, copertine, card carosello, bolla, composer |
| `rounded-panel` | 8px | pannello |
| `rounded-sheet` | 8px | sheet, drawer |

Spariscono: `rounded-pill` (6), `rounded-composer` (12). `rounded-pill` → `rounded-control`.

## D7 — Controlli: due ruoli

- **`UnderlineTabs`** (nuovo primitivo, in `core/ui`): tab testuali sottolineati (sottolineatura
  accento 2px sull'attivo), con **conteggio opzionale**. Per **filtrare o navigare un elenco**:
  Libreria (Letti 17 | Da leggere 21), Artefatti (Tutte | Bozze | Pubblicate), cronologia sidebar
  (Recenti | Archivio), categorie Home, tag Studio. Scroll orizzontale senza scrollbar visibile.
- **`SegmentedControl`** (esistente): per **cambiare un valore dentro un modulo/scheda** (Letto | Da
  leggere nella scheda libro).
- Non si scambiano. Due implementazioni dello stesso ruolo = bug.

## D8 — Bordi, ombre, icone

- Bordi hairline traslucidi: `rgba(18,20,26,.075)` chiaro / `rgba(255,255,255,.08)` scuro; `subtle`
  `.045`; `strong` `.13` / `.16`.
- Ombre: due livelli ambientali senza `inset` (card: `0 1px 2px rgba(15,17,22,.03), 0 10px 28px -14px
  rgba(15,17,22,.10)`; sheet: `0 -10px 32px -8px rgba(15,17,22,.14)`), adattate al lato scuro.
  `--panel-shadow` / `--ui-bar-shadow` restano dove servono.
- Icone lineari `1.5px`, **nude** (via i riquadri/superfici dietro le icone di header e barre), area
  toccabile ≥ 44×44.

## D9 — Aspetto: persistenza e ingresso

- Stato: `user.appearance = { bgStop, hue, mono, systemOn, lightStop, darkStop }` lato server (campo
  nuovo; `accentColor` legacy letto per la migrazione). Specchio in `localStorage`
  (`fuegolab:appearance`) letto **prima del primo paint** (script inline in `index.html`).
- `theme-color` calcolata dal lato dello spettro.
- Il pannello Aspetto si apre **solo da Impostazioni** (riga «Aspetto» del `SettingsDialog` e
  ingranaggio della Home → Impostazioni). **Niente icona nell'header della Home.**
- Il pannello: cursore sfondo (10 posizioni nominate), cursore tinta, toggle Mono/Inchiostro, striscia
  dei 5 toni, anteprima live (durante il drag il backdrop si schiarisce), Reset.

## D10 — Guardie (tutte, in questa tornata)

- `ui:check` `famiglia`: solo le 3 famiglie ammesse, ciascuna nel ruolo giusto; nessun fallback di
  sistema visibile.
- Test unitario di contrasto (`web/src/core/theme/__tests__/contrast.test.ts`): per ogni tinta 0–359 ×
  polarità × 10 sfondi → `accent-ink` ≥ 4.5:1 su bg, `accent-on` ≥ 4.5:1 su accent, testo primario
  ≥ 7:1 su bg, secondario ≥ 4.5:1 su bg.
- Controlli statici (in `bun test`): nessun `text-[Npx]` né `rounded-[Npx]` né `bg-[var(--…)]`
  arbitrario nei `.tsx`.

## D11 — Home (Launcher)

- **Fissati = app** (le 7 app del launcher). Pin per utente salvato sul server; cap 4 su telefono
  (griglia 2×2), griglia che cresce su desktop. Modalità «Modifica» per togliere pin.
- **Categorie** (Quotidiano, Conoscenza, Vita, Strumenti) = campo nuovo `category` del manifest di
  plugin, validato come lo era `accent`.
- **Micro-stati vivi**: campo opzionale `status` (hook) nel manifest web; fallback sul conteggio non
  letti; se non c'è niente, nessuna riga.
- **Banner «Ultimo completato»**: ultima **notifica non letta di completamento** (artefatto salvato,
  run di routine finito). Escluse menzioni, HITL, inviti/membri. `×` = segna letta; `Apri →` = link
  della notifica. L'inbox resta «solo oggi»: il banner non promette una cronologia.
- **Chat recenti**: nuovo `GET /api/chats/recent?limit=10` (chat non archiviate delle istanze di cui
  sono membro, per ultimo aggiornamento). In Home 4, «Tutte» espande **in linea** fino a 10; click →
  la chat nella sua app/istanza. (L'auto-titolazione della chat esiste già.)
- Resta la ricerca/comandi, la campana con pallino, l'ingranaggio (Impostazioni). Icone nude.

## D12 — Notifiche (inbox)

- Via il pager `1 di N`.
- Lista unica che scorre, due sezioni: **«In attesa di te»** (proposte HITL come card con azioni) in
  cima, **«Oggi»** (notifiche come righe piatte: pallino non letto, titolo, sottotitolo, ora, ›).
- Tap → deep-link della notifica. «Segna lette» resta come azione di testo in testata.

## D13 — Drawer / sidebar

- Le **istanze restano nel `RailStrip`** (con il suo `+`): nessun dropdown `Vienna ▾`.
- Cronologia: **ricerca come campo a sé** sopra `UnderlineTabs Recenti | Archivio` (via il terzo
  segmento «Cerca»). Via l'icona fumetto ripetuta su ogni riga.

## D14 — Artefatti (core, Briefing + Studio)

- Stato in `UnderlineTabs` (Tutte | Bozze | Pubblicate). Tag, altre proprietà del frontmatter e
  cartella dentro un bottone **`Filtri`** → sheet.
- Cartelle come intestazioni di sezione, con **nomi leggibili** (non path). Righe piatte con hairline:
  titolo serif, una sola data, badge `Bozza` solo se bozza. Niente `.md`, niente pill ridondanti.
- Lettore: header a **una riga** (`←` | `Modifica in chat` + `⋯`). Il menu `⋯`: Aggiorna, Scarica,
  **Dettagli** (sheet con proprietà frontmatter e file). Prosa in `text-reading`, liste in `text-body`,
  tabelle dati in mono. Executive summary con barra verticale accentata.

## D15 — Libri

- **Griglia di partenza**, lista piatta a un tap (icona nell'header). Il blocco «tab con conteggi +
  ricerca + Filtri + lista/griglia» è **`CollectionView`** in `core/ui`, riusabile.
- Tabs `Letti N | Da leggere N`. Ricerca + bottone `Filtri` → sheet (voto, genere, ordinamento).
- Generi: **solo normalizzazione di forma** (minuscolo, prima voce, senza `/`), filtro sulle categorie
  presenti, zero migrazione.
- Scheda libro: **autosave** (`useAutosave`, debounce 400 ms) con indicatore `Salvataggio… → ✓
  Salvato` / errore con Riprova; niente bottone Salva; il cambio stato sposta subito il libro tra le
  tab; resta solo «Rimuovi dalla libreria» (con conferma).
- Copertina: fallback unico (icona del thumb) anche nella scheda; camera discreta al posto dei due `+`;
  via «Chiedi simili in chat». Trama resta (già presente).

## D16 — Viaggi

- **Itinerario**: timeline verticale (orari `text-data` allineati, punto + linea, nota di trasferimento
  fra le tappe), chevron `▾` rotante, foto non ripetuta tra miniatura e galleria. Il resto delle
  funzioni esistenti resta.
- **`PlacesCarousel`** (widget OpenUI in `core/widgets`): via i chip-giorno per card e la barra azione
  in fondo; ogni card ha `Maps ↗` (link esterno da nome + indirizzo) e `Menziona in chat` (scrive
  nell'input «Aggiungi <nome>, <indirizzo> al giorno __ alle __»; l'utente completa e invia; l'agente
  propone HITL). Aggiornare il prompt del Pianificatore di conseguenza.

## D17 — Briefing / Fonti

- Stella del tier **nuda** (icona, tooltip, `aria-pressed`); il tier si legge dalla sezione
  (`Importanti · N` / `Normali · N`), che resta richiudibile.
- Chip (tipo, categoria, «in pausa») → **riga di testo mono** secondaria (`RSS · AI · 21 dic, 06:00`);
  «in pausa» come etichetta di testo.
- «Genera adesso» senza stelline.

## D18 — Studio

- Bottom bar a 2 tab (Chat / Artefatti) già così (`hasPanel: false`): nessun cambio strutturale.
- Sezioni degli artefatti leggibili (D14); lettore editoriale.

## D19 — Ordine e forma del lavoro

Cinque fasi, ognuna **verde** (test + `ui:check`) e spedibile:

1. **Fondamenta** — DESIGN.md v2, font, token, motore colore, ThemeProvider + persistenza, pannello
   Aspetto, guardie.
2. **Primitivi** — `UnderlineTabs`, `CollectionView`, `useAutosave`, `ActionCard`, tile/riga app,
   icone nude; server: pin app, categorie, `/api/chats/recent`, `status`.
3. **Superfici core** — Home, Notifiche, Drawer/sidebar + Chat.
4. **Plugin** — Libri, Viaggi (UI + prompt), Artefatti/Briefing/Studio.
5. **Web e rifinitura** — derivazione desktop, OpenUI bridge rigenerato, `ui:check` verde su 4 viste
   × 2 temi, docs.

## D20 — Residui decisi (salvo obiezione)

- Cap Fissati 4 su telefono (2×2); griglia che cresce su desktop.
- Icone 1.5 px nude, area 44; via i riquadri bianchi attorno a ricerca/campana/ingranaggio in Home.
- Nel lettore: prosa lunga in `text-reading` (serif), liste in `text-body` (sans), tabelle dati in mono.
- `--accent-fg` → `--accent-on`; nuovo `--accent-ink`.
- «Chiedi quiz» dello Studio resta (azione utile che esiste già).
- `openui-bridge.css` rigenerato con i nuovi ruoli; `PlacesCarousel` e gli altri widget leggono i
  token.
- Copy nuova in `web/src/core/i18n/strings.it.ts` (italiano, seconda persona, verbo all'azione).
- `DESIGN.md` aggiornato **prima** del codice, a ogni fase.
- Derivazione desktop: rail + pannello invariati; colonna chat 52rem, prosa 68ch; Home in `max-w-5xl`
  con Fissati a 4 colonne e directory/chat recenti affiancate; niente bottom bar (già così).

## Addendum — rifiniture del 22 dicembre 2026 (dopo T17, in produzione)

Regole nate guardando le schermate vere in produzione; `DESIGN.md` è già aggiornato con ognuna
(§Rifiniture dopo T17, R1–R8). Restano scritto qui perché questo file è la storia delle decisioni.

- **R1 — Dialoghi = popup centrati.** Impostazioni, Aspetto e Notifiche sono `Dialog` centrati con
  scroll interno (`max-w-xl/2xl`, `max-h-[85–90dvh]`), non pannelli laterali né schermate intere.
  Il `ResponsiveSheet` resta per i fogli contestuali a un pannello (Filtri, Dettagli).
  (Notifiche prima era full-screen e non scorrevole; Aspetto apriva un pannello destro dentro un
  popup.)
- **R2 — Titoli e X.** `DialogTitle`/`SheetTitle` in `text-title` (serif 17). Su telefono il
  pannello-tab non mostra la X (si torna dal tab «Chat»): resta solo su desktop.
- **R3 — Aspetto senza «Segui il sistema».** Rimosso lo switch e gli hint; il cursore sfondo sceglie
  uno stop 0–9 e la prima scelta manuale spegne `systemOn` (il campo resta nello stato per i
  default storici).
- **R4 — Scheda libro in-vista.** La scheda libro sostituisce la lista dentro il pannello Libreria
  (con «← Libreria» e indicatore autosave in testa); tolti campo Lingua e caricamento foto;
  «Apri in Google Books» (per ISBN o ricerca titolo+autori) accanto a «Rimuovi dalla libreria».
- **R5 — Libreria.** Griglia auto-fill `minmax(7rem, 1fr)` (mai copertine giganti a schermo
  intero); voto in griglia `★ n` in `text-data`.
- **R6 — Viaggi, mappa.** Solo il giorno corrente (segue le linguette sopra); via il selettore
  «Tutto il viaggio» e la legenda-bottoni sotto la mappa; riga di recap `Tutto il viaggio: …`.
- **R7 — Home.** Shell `h-dvh` + `main` unico scroller (`min-h-0`), documento mai scrollabile,
  scrollbar di finestra nascosta (`html`); contenitore `max-w-5xl → lg:6xl → xl:7xl`; Fissati
  auto-fit `minmax(9rem, 1fr)`; colonne in basso in altezza residua (`lg:flex-1 lg:min-h-0`) con
  scroll proprio.
- **R8 — Chat.** Colonna `52rem → 60rem`, prosa `--reading-column 68ch → 76ch`.
- **Fuori dal design (comportamento, stessa giornata):** fetch Briefing con retry su 429/5xx e
  pacing fra le fonti YouTube; foto Places fino a 10 (anche `/api/places/photo` `i` max 9);
  risveglio degli slave ritirato quando il messaggio è già stato letto nel turno del master
  (`deleteQueuedByClientMessageId` + `retireWake`).
