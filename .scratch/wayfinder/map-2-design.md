# Mappa 2 — Design, tema e leggibilità

`wayfinder:map` · aperta 2026-12-09 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `1xx`

Nata da tre richieste fatte dopo aver visto l'app in funzione:
il tema scuro non basta (serve il chiaro, centralizzato), il markdown non è renderizzato, e **lo stile
visivo non piace** — quindi il design va scelto, non indovinato.

## Destination

L'app **si legge**: tema chiaro e scuro entrambi disponibili e centralizzati, nessuna stringa hardcoded
nei componenti, markdown e formule renderizzati come si deve, e uno stile visivo **scelto dall'utente**
guardando prototipi veri costruiti sopra le route esistenti (non tre mockup immaginati).

## Notes

- **Core ↔ plugin**: il tema, i token, i componenti e il guscio (shell, rail, pannello) stanno nel
  **Core web** (`web/src/core/`); un plugin porta solo le sue viste e le sue card con i componenti
  condivisi — niente stile né logica di piattaforma duplicati.
- La mappa 1 è completa (34 ticket, servizio in produzione sul mate). Questa la **sostituisce come
  lavoro attivo**, non la riapre.
- Le route esistono già e funzionano: `/`, `/login`, `/books`, `/fitness`. I prototipi si montano **lì**,
  con `?variant=`, come prescrive la skill `prototype` (sub-shape A): dati veri, densità vera, header
  vero. Mai mockup in isolamento.
- **Ordine vincolante**: prima l'infrastruttura (`101`, `102`), poi i prototipi (`103`), poi il restyle
  (`105`). Scegliere un design su una tipografia che non è quella definitiva significa scegliere due
  volte.
- La scelta del design **è dell'utente**: gli slave producono, l'utente guarda e sceglie. Nessun agente
  decide al posto suo.
- Skill da consultare: `prototype` (UI.md) per `103`, `ponytail` per tenere il restyle minimo su ciò che
  serve.

## Decisions so far

<!-- vuoto: le prime arrivano da 103 -->

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

## Out of scope

- **Un design system nuovo di zecca**: si usano Tailwind + i token esistenti, non si introduce una
  libreria di componenti esterna.
- **Animazioni e micro-interazioni**: nessuna transizione oltre a quelle già presenti.
- **Multilingua** e **RTL**.
- **Ridisegno delle viste Fitness**: il restyle copre le superfici del Core e le due app in quanto
  applicazione dei token, non un ridisegno funzionale.

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **Qualità tipografica della chat**: il markdown introduce titoli, liste, tabelle, blocchi di codice e
  formule dentro una bolla. Le misure (larghezza di riga, spaziatura, scala) vanno tarate sul design
  scelto.
- **Tema per-app**: gli accenti sono per app, la modalità chiaro/scuro è globale. Se servirà un override
  per app, diventa un ticket.
- **Lingua**: il catalogo stringhe è centralizzato ma resta una lingua sola. L'inglese è fuori scope
  finché non serve.
- **Accessibilità del colore**: contrasto AA sui nuovi token chiari: da misurare quando il design è
  scelto, non prima.

## Decisions so far

- [Tema + catalogo stringhe](tickets/101-tema-e-stringhe.md) — due temi con contrasto AA, zero stringhe nei
  componenti.
- [Markdown e KaTeX](tickets/102-markdown-katex.md) — renderer con token, niente HTML raw.
- [Prototipi di design](tickets/103-prototipi-design.md) — A1 e A2 tenuti, **A3 scartata per i colori** ma
  **la sua forma a pillole è stata adottata**; C (pannello denso) scartata.
- **Stile definitivo: A2.2** = colori e tipografia **A2** + forme **A3** (capsule, voto in cerchio, stepper a
  capsula, chip e bottoni a pillola) + **accento visibile** (`#197449` chiaro / `#5CC48B` scuro).
- [Layout del workspace](tickets/106-layout-del-workspace.md) — **focus** è il layout di Libri. La top bar
  definitiva è quella della **A2.2c**: una riga con il **segmented a pillola `Chat | Libreria (n)`**, che su
  desktop apre/chiude il pannello e su mobile cambia tab.
- **Pannello libreria**: **trascinabile** (dalla A2.2b), non a scatti. Larghezza da 360 a 820 px, ricordata
  per sessione, con maniglia sul bordo sinistro.
- **Soglia automatica**: se trascinando la libreria supera il **55% dello spazio di lavoro o 760 px** (il
  minore dei due), la **chat scompare** e la libreria va **a tutto schermo**; tornando sotto la soglia la
  chat riappare. Il controllo resta sempre raggiungibile (segmented e `Esc`).
- **Flessibilità per app**: il manifest dichiara `workspaceLayout: "focus" | "split" | "tabs"`. Libri = focus.
  Un'app che deve mostrare due cose insieme può nascere rigida. Il campo è **sovrascrivibile dall'utente**
  con il segmented, e la scelta è ricordata per app.
- [Applicare la direzione scelta](tickets/105-applicare-design-scelto.md) — **fatto**: `docs/spec/07-design-a22.md`
  è la specifica. Nel Core: `AppHeader` unica (barra della A2.2c con segmented), `WorkspaceShell` con pannello
  **trascinabile** 360–820 px, **soglia** `min(760px, 55%)` oltre la quale la chat sparisce e la libreria va a
  tutto schermo (reversibile: la barra resta sempre), tre layout (`focus`/`split`/`tabs`), `workspaceLayout`
  nel manifest, Launcher e Login restyling, Fitness con barra unica. **Prototipo rimosso** (`/prototype` e
  `?v=` non esistono più). 146 test.

- **Rifinitura grafica (2026-12-10)** — il committente ha respinto la prima resa di composer e pannello («la barra
  dei messaggi è bruttissima · la libreria è separata malissimo»). Due tentativi paralleli in worktree
  isolati (`ui/polish-a`, `ui/polish-b`), poi merge: **composer di A** (capsula + alone d'accento, zero bordi
  interni) e **interni del pannello di B** (niente card annidata, controlli integrati nella testata). Cornice
  del pannello: margin, `--radius-panel`, `--panel-shadow`, ring hairline — la separazione è **profondità**,
  non una riga secca. I due branch restano come fonte primaria del processo, fuori da main.
