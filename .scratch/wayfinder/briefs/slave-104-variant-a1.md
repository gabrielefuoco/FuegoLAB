Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
La direzione **A («Chiaro e arioso») è stata scelta come base**. Il committente ha chiesto **tre nuove
varianti derivate da A**, che giochino *leggermente* su tre parametri: **profondità, rotondezza,
separazione — usando colori tenui**. Il tuo è **una** delle tre: la **A1 · «Tono su tono»**.

Regola ferrea emersa dal giro precedente: **la responsività è un requisito, non un dettaglio**. Le varianti
precedenti si vedevano solo come colonna mobile anche a 1280 px, e questo non è accettabile.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantA1/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, le app
vere, né `variantA/`, `variantA2/`, `variantA3/`, `variantB/`. Lavori in parallelo con altri due slave.

INTERFACCIA (fissa: altrimenti non si monta)
`web/src/prototype/variantA1/index.tsx` deve esportare:

```tsx
export interface VariantProps { theme: "light" | "dark" }
export function VariantLauncher(props: VariantProps): JSX.Element
export function VariantBooks(props: VariantProps): JSX.Element
```

ESISTE GIÀ (usalo, non riscriverlo)
- `web/src/prototype/PrototypeRoute.tsx` — la rotta `/prototype?variant=A1`, la barra flottante e il toggle
  chiaro/scuro. Non la tocchi.
- `web/src/prototype/fixtures.ts` — i dati finti: 10 libri (titoli lunghi, voti misti, due senza copertina),
  messaggio utente, markdown dell'assistente (elenco + tabella + formula), card HITL. **Usa questi.**
- `web/src/prototype/variantA1/index.tsx` — stub con l'interfaccia: **sostituiscilo**.
- `web/src/prototype/variantA/` — la direzione di partenza: **leggila** per capire il carattere da
  proseguire (aria, tipografia grande, gerarchia per dimensione del testo).

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `UI.md`.
2. `.scratch/wayfinder/tickets/103-prototipi-design.md` (e la sua sezione finale).
3. `docs/research/readability-report.md` — token dei due temi e componente `<Markdown>`.
4. `web/src/core/theme/tokens.css` — i token. Puoi aggiungere **variabili locali al tuo file** (es.
   `--a1-tinta`), ma i colori di base restano del tema.
5. `web/src/core/i18n/strings.it.ts` — le stringhe sono lì.

LA DIREZIONE A1 — «Tono su tono»
Prosegue A, e risponde ai tre parametri così:

- **Profondità**: **nessuna ombra**. La profondità viene da **2–3 livelli di tinta della stessa famiglia**
  (es. sabbia calda: canvas `#f7f5f1`, superficie `#fffdfa`, superficie elevata `#f0ebe2`). Un elemento
  "sopra" è più chiaro, non più ombreggiato.
- **Rotondezza**: raggi **generosi** (16–20 px su card e fogli, 10–12 px su input e bottoni, pillole piene
  sui chip). Niente angoli vivi.
- **Separazione**: **per colore e spazio**, non per bordi. Le card si staccano dal canvas perché sono di
  un tono diverso; i bordi hairline si usano solo dove serve un confine forte (card HITL in attesa).
- **Colori tenui**: tinte desaturate, mai grigio-neutro puro; l'accento resta quello del tema ma in versione
  morbida (soft) per gli sfondi.
- Vale **anche in scuro**: stessa logica, tinte scure leggermente calde/fredde invece di neri puri.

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
- **Screenshot in quattro combinazioni**, salvati in `docs/research/proto-a1-<w>-<theme>.png`:
  `mobile-light` (390×844), `desktop-light` (1280×900), `mobile-dark`, `desktop-dark`.
  Usa Playwright come hanno fatto gli altri (o `bunx playwright screenshot --viewport-size=...`), puntando a
  `http://127.0.0.1:PORT/prototype?variant=A1&surface=books&theme=light`. Avvia `bun --cwd web dev` su una
  porta libera. **Se gli screenshot desktop mostrano ancora l'impaginazione mobile, la variante è sbagliata.**
- Nel report scrivi le misure: raggi usati, livelli di tinta con i valori esadecimali, e come si comporta a
  768 e 1024 px.

OUTPUT
`docs/research/proto-a1-report.md` (max ~40 righe): le scelte su profondità/rotondezza/separazione con i
valori, la tabella dei breakpoint, gli screenshot prodotti, e cosa il master deve sapere per applicarla.
Ultima riga: `REPORT: proto-a1 — <una riga>`, poi stampa solo quella.
