Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
La direzione **A («Chiaro e arioso») è stata scelta come base**. Il committente ha chiesto **tre nuove
varianti derivate da A**, che giochino *leggermente* su tre parametri: **profondità, rotondezza,
separazione — usando colori tenui**. Il tuo è **una** delle tre: la **A3 · «Capsule»**.

Regola ferrea emersa dal giro precedente: **la responsività è un requisito, non un dettaglio**. Le varianti
precedenti si vedevano solo come colonna mobile anche a 1280 px, e questo non è accettabile.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantA3/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, le app
vere, né `variantA/`, `variantA2/`, `variantA3/`, `variantB/`. Lavori in parallelo con altri due slave.

INTERFACCIA (fissa: altrimenti non si monta)
`web/src/prototype/variantA3/index.tsx` deve esportare:

```tsx
export interface VariantProps { theme: "light" | "dark" }
export function VariantLauncher(props: VariantProps): JSX.Element
export function VariantBooks(props: VariantProps): JSX.Element
```

ESISTE GIÀ (usalo, non riscriverlo)
- `web/src/prototype/PrototypeRoute.tsx` — la rotta `/prototype?variant=A3`, la barra flottante e il toggle
  chiaro/scuro. Non la tocchi.
- `web/src/prototype/fixtures.ts` — i dati finti: 10 libri (titoli lunghi, voti misti, due senza copertina),
  messaggio utente, markdown dell'assistente (elenco + tabella + formula), card HITL. **Usa questi.**
- `web/src/prototype/variantA3/index.tsx` — stub con l'interfaccia: **sostituiscilo**.
- `web/src/prototype/variantA/` — la direzione di partenza: **leggila** per capire il carattere da
  proseguire (aria, tipografia grande, gerarchia per dimensione del testo).

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `UI.md`.
2. `.scratch/wayfinder/tickets/103-prototipi-design.md` (e la sua sezione finale).
3. `docs/research/readability-report.md` — token dei due temi e componente `<Markdown>`.
4. `web/src/core/theme/tokens.css` — i token. Puoi aggiungere **variabili locali al tuo file** (es.
   `--a1-tinta`), ma i colori di base restano del tema.
5. `web/src/core/i18n/strings.it.ts` — le stringhe sono lì.

LA DIREZIONE A3 — «Capsule»
Prosegue A, e spinge **la rotondezza** al massimo mentre tiene la profondità quasi a zero:

- **Profondità**: quasi assente. L'unico elemento "in rilievo" è la card HITL, con un'ombra minima; tutto
  il resto vive sullo stesso piano.
- **Rotondezza**: **massima**. Le righe della libreria sono **capsule** (raggio 24 px o pieno) separate da
  6–8 px di spazio; chip, bottoni e input sono pillole; il voto sta in un **cerchio tinto**; lo stepper è
  una capsula.
- **Separazione**: **per spazio e colore alternato**, senza bordi e senza linee. Una riga sì e una no con
  tinta leggerissima, oppure tutte uguali separate dal vuoto: scegli e sii coerente.
- **Colori tenui**: tinte pastello desaturate (pesca, salvia, lavanda, sabbia) usate come sfondi di
  capsule e badge, mai come testo; il testo resta ad alto contrasto.
- Vale **anche in scuro**: capsule con tinte scure desaturate, testo chiaro, stesso ritmo.

RESPONSIVITÀ — requisito, non rifinitura
Progetta **due layout** e rispettali:

| Larghezza | Libri | Launcher |
| --------- | ----- | -------- |
| **< 768 px** (telefono) | una colonna: chat **oppure** libreria, con tab in basso | una colonna, tile a piena larghezza |
| **≥ 1024 px** (desktop) | **split view**: chat a sinistra (~45%), libreria a destra (~55%) — oppure una griglia a 2 colonne se preferisci, ma **lo spazio in larghezza deve essere usato** | griglia a 2–3 colonne, contenuto max ~1100 px centrato |
| 768–1023 px (tablet) | a tua scelta, ma dichiarala | idem |

Il difetto da non ripetere: a 1280 px una colonna stretta centrata con tutto impilato. **Vietato.**

DENTRO `VariantBooks` (con le fixture):
- conversazione con messaggio utente + risposta assistente via `<Markdown>` (elenco, tabella, formula);
- card HITL completa (copertina-tinta, titolo, autori, switch Letto/Da leggere, stepper del voto, data,
  nota, Conferma/Scarta);
- libreria con i 10 libri delle fixture, filtri a chip e badge voto.
Dentro `VariantLauncher`: le due app delle fixture (`PROTO_APPS`) come tile.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- **Screenshot in quattro combinazioni**, salvati in `docs/research/proto-a3-<w>-<theme>.png`:
  `mobile-light` (390×844), `desktop-light` (1280×900), `mobile-dark`, `desktop-dark`.
  Usa Playwright come hanno fatto gli altri (o `bunx playwright screenshot --viewport-size=...`), puntando a
  `http://127.0.0.1:PORT/prototype?variant=A3&surface=books&theme=light`. Avvia `bun --cwd web dev` su una
  porta libera. **Se gli screenshot desktop mostrano ancora l'impaginazione mobile, la variante è sbagliata.**
- Nel report scrivi le misure: raggi usati, livelli di tinta con i valori esadecimali, e come si comporta a
  768 e 1024 px.

OUTPUT
`docs/research/proto-a3-report.md` (max ~40 righe): le scelte su profondità/rotondezza/separazione con i
valori, la tabella dei breakpoint, gli screenshot prodotti, e cosa il master deve sapere per applicarla.
Ultima riga: `REPORT: proto-a3 — <una riga>`, poi stampa solo quella.
